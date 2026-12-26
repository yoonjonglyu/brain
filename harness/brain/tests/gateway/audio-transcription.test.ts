// tests/gateway/audio-transcription.test.ts
import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { test } from 'node:test';
import {
  analyzeVideoAttachmentsAsync,
  analyzeVideoFilePathAsync,
  extractAttachmentsFromMessage,
  inferAudioMimeType,
  inferVideoMimeType,
  transcribeAudioAttachmentsAsync,
  transcribeAudioFilePathAsync,
  formatAttachmentPromptContext,
  setAudioFetchForTest,
  setMediaSttRunnerForTest,
  type GatewayAttachment,
} from '../../src/gateway/media-handler.js';
import pathGuard from '../../src/guards/path-guard.js';
import { analyzeVideoFileAsync, transcribeAudioFileAsync } from '../../src/agent-tools/voice/index.js';

test('inferAudioMimeType normalizes Telegram voice (.ogg/.opus) and music (.mp3/.m4a/.flac/.wav) extensions', () => {
  assert.strictEqual(inferAudioMimeType('voice.ogg'), 'audio/ogg');
  assert.strictEqual(inferAudioMimeType('voice.oga'), 'audio/ogg');
  assert.strictEqual(inferAudioMimeType('song.mp3'), 'audio/mpeg');
  assert.strictEqual(inferAudioMimeType('memo.m4a'), 'audio/mp4');
  assert.strictEqual(inferAudioMimeType('track.flac'), 'audio/flac');
  assert.strictEqual(inferAudioMimeType('clip.wav'), 'audio/wav');
  assert.strictEqual(inferAudioMimeType('unknown', 'audio/x-opus+ogg'), 'audio/ogg');
});

test('transcribeAudioAttachmentsAsync transcribes Telegram .ogg voice note via Gemini multimodal audio when no local CLI is set', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-audio-gem-'));
  const oggPath = path.join(tmpDir, 'telegram-voice-123.ogg');
  fs.writeFileSync(oggPath, Buffer.from('OggS-fake-opus-audio-bytes'));

  let calledUrl = '';
  let capturedMime = '';
  let capturedBase64 = '';

  const mockFetch = (async (url: any, init: any) => {
    calledUrl = String(url);
    const body = JSON.parse(String(init?.body || '{}'));
    const inlinePart = body?.contents?.[0]?.parts?.find((p: any) => p.inlineData);
    capturedMime = inlinePart?.inlineData?.mimeType || '';
    capturedBase64 = inlinePart?.inlineData?.data || '';
    return new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: '오늘 오후 3시에 회의 잡아줘' }] } }],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  }) as any;

  try {
    const att: GatewayAttachment = {
      platform: 'telegram',
      name: 'telegram-voice-123.ogg',
      mimeType: 'audio/ogg',
      localPath: oggPath,
      isAudio: true,
      durationSeconds: 4,
    };
    const res = await transcribeAudioAttachmentsAsync([att], {
      sttCmd: '',
      geminiApiKey: 'test-gemini-key',
      openaiApiKey: '',
      groqApiKey: '',
      fetchFn: mockFetch,
    });

    assert.match(calledUrl, /generativelanguage\.googleapis\.com\/v1beta\/models\/.*:generateContent/);
    assert.strictEqual(capturedMime, 'audio/ogg');
    assert.strictEqual(Buffer.from(capturedBase64, 'base64').toString('utf8'), 'OggS-fake-opus-audio-bytes');
    assert.strictEqual(res.combinedTranscript, '오늘 오후 3시에 회의 잡아줘');
    assert.strictEqual(res.attachments[0].transcript, '오늘 오후 3시에 회의 잡아줘');
    assert.match(formatAttachmentPromptContext(res.attachments), /transcript: "오늘 오후 3시에 회의 잡아줘"/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('transcribeAudioFilePathAsync falls back to OpenAI Whisper API when Gemini fails or is absent', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-audio-oai-'));
  const mp3Path = path.join(tmpDir, 'sample-song.mp3');
  fs.writeFileSync(mp3Path, Buffer.from('ID3-fake-mp3-data'));

  let calledUrl = '';
  let authHeader = '';
  const mockFetch = (async (url: any, init: any) => {
    calledUrl = String(url);
    authHeader = String(init?.headers?.Authorization || '');
    return new Response(JSON.stringify({ text: 'Hello from OpenAI Whisper' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as any;

  try {
    const res = await transcribeAudioFilePathAsync(mp3Path, {
      sttCmd: '',
      geminiApiKey: '',
      openaiApiKey: 'sk-test-openai',
      groqApiKey: '',
      fetchFn: mockFetch,
    });
    assert.strictEqual(res.success, true);
    assert.strictEqual(res.provider, 'openai-whisper');
    assert.strictEqual(res.transcript, 'Hello from OpenAI Whisper');
    assert.strictEqual(calledUrl, 'https://api.openai.com/v1/audio/transcriptions');
    assert.strictEqual(authHeader, 'Bearer sk-test-openai');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('voice.transcribeAudioFileAsync reads local audio files using injected audio transport', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-voice-tool-'));
  const wavPath = path.join(tmpDir, 'note.wav');
  fs.writeFileSync(wavPath, Buffer.from('RIFF-fake-wav'));

  const prevGem = process.env.GEMINI_API_KEY;
  const prevSttCmd = process.env.BRAIN_STT_CMD;
  process.env.GEMINI_API_KEY = 'test-gem-env';
  delete process.env.BRAIN_STT_CMD;
  setAudioFetchForTest((async () =>
    new Response(
      JSON.stringify({ candidates: [{ content: { parts: [{ text: '로컬 음성 파일 분석 완료' }] } }] }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    )) as any);
  setMediaSttRunnerForTest(null);

  try {
    const isolatedWorkspace = fs.mkdtempSync(path.join(tmpDir, 'workspace-'));
    await assert.rejects(pathGuard.runWithWorkspaceRoot(isolatedWorkspace, () => transcribeAudioFileAsync(wavPath)), /inside the active workspace/);
    const res = await pathGuard.runWithWorkspaceRoot(tmpDir, () => transcribeAudioFileAsync(wavPath, 'ko-KR', '음성 내용을 요약해줘'));
    assert.strictEqual(res.success, true);
    assert.strictEqual(res.provider, 'gemini-audio');
    assert.strictEqual(res.transcript, '로컬 음성 파일 분석 완료');
  } finally {
    setAudioFetchForTest(null);
    if (prevSttCmd === undefined) delete process.env.BRAIN_STT_CMD;
    else process.env.BRAIN_STT_CMD = prevSttCmd;
    if (prevGem === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevGem;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Telegram video & video_note extraction and Gemini multimodal video analysis work end-to-end', async () => {
  assert.strictEqual(inferVideoMimeType('clip.mp4'), 'video/mp4');
  assert.strictEqual(inferVideoMimeType('screen.webm'), 'video/webm');

  const extracted = extractAttachmentsFromMessage('telegram', {
    video: { file_id: 'vid-1', file_unique_id: 'u1', mime_type: 'video/mp4', duration: 6 },
    video_note: { file_id: 'vnote-2', file_unique_id: 'u2', duration: 3 },
  });
  assert.strictEqual(extracted.length, 2);
  assert.strictEqual(extracted[0].isVideo, true);
  assert.strictEqual(extracted[1].isVideo, true);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-video-gem-'));
  const mp4Path = path.join(tmpDir, 'telegram-videonote-u2.mp4');
  fs.writeFileSync(mp4Path, Buffer.from('ftypmp42-fake-video-bytes'));

  const mockFetch = (async (_url: any, init: any) => {
    const body = JSON.parse(String(init?.body || '{}'));
    const inlinePart = body?.contents?.[0]?.parts?.find((p: any) => p.inlineData);
    assert.strictEqual(inlinePart?.inlineData?.mimeType, 'video/mp4');
    return new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: '발화: 화면 확인해줘 / 장면: 코드 에디터 화면' }] } }],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  }) as any;

  const prevGem = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-gem-vid';
  setAudioFetchForTest(mockFetch);
  try {
    const attRes = await analyzeVideoAttachmentsAsync(
      [{ ...extracted[1], localPath: mp4Path }],
      { geminiApiKey: 'test-gem-vid', fetchFn: mockFetch }
    );
    assert.match(attRes.combinedSummary, /코드 에디터 화면/);
    assert.match(formatAttachmentPromptContext(attRes.attachments), /video_summary:/);

    const toolRes = await pathGuard.runWithWorkspaceRoot(tmpDir, () => analyzeVideoFileAsync(mp4Path, 'ko-KR'));
    assert.strictEqual(toolRes.success, true);
    assert.strictEqual(toolRes.provider, 'gemini-video');
    assert.match(toolRes.summary, /화면 확인해줘/);
  } finally {
    setAudioFetchForTest(null);
    if (prevGem === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevGem;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('transcribeAudioFilePathAsync retries fallback Gemini audio model on HTTP 404', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-audio-gem-404-'));
  const oggPath = path.join(tmpDir, 'voice-404-fallback.ogg');
  fs.writeFileSync(oggPath, Buffer.from('OggS-fake-opus-audio'));

  const calledUrls: string[] = [];
  const prevAudioModel = process.env.BRAIN_AUDIO_MODEL;
  delete process.env.BRAIN_AUDIO_MODEL;

  const mockFetch = (async (url: any) => {
    const u = String(url);
    calledUrls.push(u);
    if (calledUrls.length === 1) {
      return new Response(
        JSON.stringify({
          error: {
            code: 404,
            message: 'This model is no longer available to new users.',
          },
        }),
        { status: 404, headers: { 'content-type': 'application/json' } }
      );
    }
    return new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: '폴백 모델 음성 인식 성공' }] } }],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  }) as any;

  try {
    const res = await transcribeAudioFilePathAsync(oggPath, {
      sttCmd: '',
      geminiApiKey: 'test-gemini-key',
      openaiApiKey: '',
      groqApiKey: '',
      fetchFn: mockFetch,
    });
    assert.strictEqual(res.success, true);
    assert.strictEqual(res.provider, 'gemini-audio');
    assert.strictEqual(res.transcript, '폴백 모델 음성 인식 성공');
    assert.strictEqual(calledUrls.length, 2);
    assert.match(calledUrls[0], /gemini-3\.5-flash-lite/);
    assert.match(calledUrls[1], /gemini-3\.8-flash/);
  } finally {
    if (prevAudioModel === undefined) delete process.env.BRAIN_AUDIO_MODEL;
    else process.env.BRAIN_AUDIO_MODEL = prevAudioModel;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});


test('explicit OpenAI STT and unavailable local STT never send audio to Gemini', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-stt-policy-'));
  const audio = path.join(tmpDir, 'synthetic.wav');
  fs.writeFileSync(audio, Buffer.from('fixture'));
  const calls: string[] = [];
  const fetchFn = (async (url: any) => {
    calls.push(String(url));
    return new Response(JSON.stringify({ text: 'fixture' }), { status: 200 });
  }) as typeof fetch;
  try {
    const selected = await transcribeAudioFilePathAsync(audio, {
      provider: 'openai', sttCmd: '', geminiApiKey: 'fixture-gemini',
      openaiApiKey: 'fixture-openai', groqApiKey: '', fetchFn,
    });
    assert.equal(selected.provider, 'openai-whisper');
    assert.deepEqual(calls, ['https://api.openai.com/v1/audio/transcriptions']);
    calls.length = 0;
    const local = await transcribeAudioFilePathAsync(audio, {
      provider: 'local', sttCmd: '', geminiApiKey: 'fixture-gemini',
      openaiApiKey: 'fixture-openai', fetchFn,
    });
    assert.equal(local.success, false);
    assert.equal(calls.length, 0);
    const ambiguous = await transcribeAudioFilePathAsync(audio, { provider: 'auto', sttCmd: '', geminiApiKey: 'fixture-gemini', openaiApiKey: 'fixture-openai', groqApiKey: '', fetchFn });
    assert.equal(ambiguous.success, false);
    assert.equal(calls.length, 0);
    const disabledVideo = await analyzeVideoFilePathAsync(audio, {
      provider: 'openai', geminiApiKey: 'fixture-gemini', fetchFn,
    });
    assert.equal(disabledVideo.success, false);
    assert.equal(calls.length, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
