// tests/gateway/outbound-voice.test.ts
import assert from 'assert';
import { test } from 'node:test';
import { bumpSessionCancelEpoch, enqueueSessionTask } from '../src/session-queue.js';
import { config, globalEventBus, synthesizeAudioFileAsync, getVoiceStatusAsync, type EffectClaimMismatchPayload } from 'ryuis-brain/runtime';
import { handlePostTurnVoiceEffect } from '../src/voice-effect-guard.js';
import TelegramProvider from '../src/providers/telegram.js';
import HarnessGateway from '../src/index.js';

test('synthesizeAudioFileAsync respects disabled mode and keeps browser:local offline without silent cloud fallback', async () => {
  const disabled = await synthesizeAudioFileAsync('안녕하세요', { provider: 'disabled' });
  assert.strictEqual(disabled.success, false);
  assert.strictEqual(disabled.provider, 'disabled');

  // Headless outbound call with browser:local stays local (os:local mock in test env), never jumps to cloud
  const localFallback = await synthesizeAudioFileAsync('테스트 음성 응답입니다.', { provider: 'browser:local' });
  assert.strictEqual(localFallback.success, true);
  assert.strictEqual(localFallback.mimeType, 'audio/wav');
  assert.ok(Buffer.isBuffer(localFallback.buffer) && localFallback.buffer.length > 44);

  const status = await getVoiceStatusAsync();
  assert.strictEqual(status.channels.telegramOutboundVoiceSupported, true);
});

test('TelegramProvider.sendVoice routes OGG/OPUS to /sendVoice and WAV/MP3 to /sendAudio automatically', async () => {
  const originalFetch = globalThis.fetch;
  const calledUrls: string[] = [];
  (globalThis as any).fetch = async (url: string | URL) => {
    calledUrls.push(String(url));
    return {
      ok: true,
      status: 200,
      json: async () => ({ ok: true, result: { message_id: 101 } }),
    };
  };

  try {
    const tg = new TelegramProvider({ botToken: 'test-token', chatId: '12345' });
    const dummy = Buffer.from('RIFF0000WAVEfmt ', 'utf8');

    // OGG/OPUS -> /sendVoice
    await tg.sendVoice({ base64: dummy.toString('base64'), mimeType: 'audio/ogg', filename: 'reply.ogg' }, '');
    assert.ok(calledUrls[0].endsWith('/sendVoice'));

    // WAV -> auto-routed to /sendAudio so Telegram accepts it
    await tg.sendVoice({ base64: dummy.toString('base64'), mimeType: 'audio/wav', filename: 'reply.wav' }, '');
    assert.ok(calledUrls[1].endsWith('/sendAudio'));

    // Direct sendAudio -> /sendAudio
    await tg.sendAudio({ base64: dummy.toString('base64'), mimeType: 'audio/mpeg', filename: 'reply.mp3' }, 'caption');
    assert.ok(calledUrls[2].endsWith('/sendAudio'));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('GatewayManager.sendVoiceToPlatform delegates to provider.sendVoice and falls back to text when unsupported', async () => {
  const gw = new HarnessGateway();
  let voiceCalled = false;
  let textFallbackCalled = false;

  gw.registerProvider({
    platform: 'telegram',
    initialize: () => {},
    sendMessage: async () => ({ ok: true }),
    sendApprovalKeyboard: async () => ({ ok: true }),
    sendHitlKeyboard: async () => ({ ok: true }),
    webhook: () => {},
    stop: async () => {},
    sendVoice: async () => {
      voiceCalled = true;
      return { ok: true };
    },
  });

  gw.registerProvider({
    platform: 'slack',
    initialize: () => {},
    sendMessage: async () => {
      textFallbackCalled = true;
      return { ok: true };
    },
    sendApprovalKeyboard: async () => ({ ok: true }),
    sendHitlKeyboard: async () => ({ ok: true }),
    webhook: () => {},
    stop: async () => {},
  });

  await gw.sendVoiceToPlatform('telegram', '12345', Buffer.from('audio'), 'hi');
  assert.strictEqual(voiceCalled, true);

  await gw.sendVoiceToPlatform('slack', 'C123', Buffer.from('audio'), 'fallback text');
  assert.strictEqual(textFallbackCalled, true);
});

test('Gateway queue cancels only the matching synthesis and never retries ambiguous uploads', async () => {
  const gw = new HarnessGateway();
  const tg = new TelegramProvider({ botToken:'fixture', chatId:'123' });
  gw.registerProvider(tg);
  const originalGet = config.get;
  const originalFetch = globalThis.fetch;
  const settings: Record<string,string> = { 'voice.tts.provider': 'custom-url', 'voice.tts.url': 'https://fixture.invalid/speech',
    'voice.tts.model':'fixture-model', 'voice.tts.voice':'fixture-voice', 'voice.tts.protocol':'openai-compatible' };
  const prior = process.env.BRAIN_TTS_API_KEY;
  process.env.BRAIN_TTS_API_KEY = 'fixture-key';
  config.get = ((k:string, fallback?:unknown) => settings[k] ?? originalGet.call(config,k,fallback)) as typeof config.get;
  const requests: any[] = [], sends: any[] = [];
  let ready!: () => void;
  const waiting = new Promise<void>(r => ready = r);
  const run = (id:string, output:string, flags:object = {}) => enqueueSessionTask(id, signal =>
    gw.replyWithVoiceIfEnabled('telegram', '123', { input:'음성으로', msg:{}, mode:'on-request',
      result:{output,...flags}, threadId:42, signal }));
  globalThis.fetch = async (url, init) => {
    if (String(url).endsWith('/sendAudio')) {
      sends.push(init);
      throw Error('ack lost after acceptance');
    }
    requests.push({url, init});
    if (requests.length === 1) {
      ready();
      await new Promise<void>(resolve => init!.signal!.addEventListener('abort', () => resolve()));
    }
    return new Response(new Uint8Array(200), { headers:{'content-type':'audio/wav'} });
  };
  try {
    for (const flag of ['error','isAborted','isSafetyRefusal','limitReached','isLoopBreaker','interrupted']) {
      assert.equal(await run('failed','never',{[flag]:true}),'skipped');
    }
    assert.equal(requests.length,0);
    const first = run('A','cancelled');
    await waiting;
    const queued = run('A','queued');
    assert.equal(await run('B','allowed'),'unconfirmed');
    bumpSessionCancelEpoch('A');
    assert.equal(await first,'skipped');
    assert((await queued as any).isAborted);
    assert.equal(requests.length,2);
    assert.equal(requests[0].init.signal.aborted,true);
    assert.equal(requests[1].init.signal.aborted,false);
    assert.equal(requests[1].url,settings['voice.tts.url']);
    assert.equal(requests[1].init.redirect,'error');
    assert.equal(requests[1].init.headers.Authorization,'Bearer fixture-key');
    const body = JSON.parse(requests[1].init.body);
    assert.equal(body.model,'fixture-model');
    assert.equal(body.voice,'fixture-voice');
    assert.equal(body.input,'allowed');
    assert.equal(sends.length,1);
    assert.equal(sends[0].body.get('message_thread_id'),'42');
    assert.equal(sends[0].body.get('chat_id'),'123');
    settings['voice.tts.url']='http://fixture.invalid/private';
    assert.equal((await synthesizeAudioFileAsync('blocked')).success,false);
    assert.equal(requests.length,2);
    settings['voice.tts.url']='https://fixture.invalid/private';
    globalThis.fetch = async () => Response.json({error:'fixture-secret'});
    const invalid = await synthesizeAudioFileAsync('not audio');
    assert.equal(invalid.success,false);
    assert(!JSON.stringify(invalid).includes('fixture-secret'));
  } finally {
    globalThis.fetch = originalFetch;
    config.get = originalGet;
    if (prior === undefined) delete process.env.BRAIN_TTS_API_KEY;
    else process.env.BRAIN_TTS_API_KEY = prior;
  }
});

test('replyWithVoiceDetailed and voice-effect-guard emit typed outcomes, localized notices, and claim-mismatch events', async () => {
  const gw = new HarnessGateway();
  const tg = new TelegramProvider({ botToken: 'fixture', chatId: '123' });
  gw.registerProvider(tg);
  const originalFetch = globalThis.fetch;
  const mismatched: EffectClaimMismatchPayload[] = [];
  const off = globalEventBus.on<EffectClaimMismatchPayload>('effect:claim_mismatch', (p) => {
    mismatched.push(p);
  });

  try {
    const controller = new AbortController();
    // 1. policy_disabled
    const disabled = await gw.replyWithVoiceDetailed('telegram', '123', {
      mode: 'disabled',
      input: '음성으로 답장해줘',
      msg: { message_id: 1 },
      result: { output: '음성 메시지를 보냈습니다.' },
      signal: controller.signal,
    });
    assert.strictEqual(disabled.status, 'skipped');
    assert.strictEqual(disabled.requested, true);
    assert.strictEqual(disabled.outcome.state, 'skipped');
    assert.strictEqual(disabled.outcome.reasonCode, 'policy_disabled');

    const guardFalseClaim = handlePostTurnVoiceEffect({
      platform: 'telegram',
      sessionId: 'telegram-123',
      turnId: disabled.outcome.turnId,
      locale: 'ko',
      runOutput: '음성 메시지를 보냈습니다.',
      requested: disabled.requested,
      incomingVoice: disabled.incomingVoice,
      outcome: disabled.outcome,
    });
    assert.strictEqual(guardFalseClaim.mismatchDetected, true);
    assert.ok(guardFalseClaim.notice?.includes('비활성화'));
    assert.strictEqual(mismatched.length, 1);

    // 2. Honest disabled explanation produces notice without mismatch event
    const guardHonest = handlePostTurnVoiceEffect({
      platform: 'telegram',
      sessionId: 'telegram-123',
      turnId: '2',
      locale: 'ko',
      runOutput: '음성 설정이 꺼져 있어 보내지 못했습니다.',
      requested: true,
      incomingVoice: false,
      outcome: disabled.outcome,
    });
    assert.strictEqual(guardHonest.mismatchDetected, false);
    assert.strictEqual(mismatched.length, 1);

    // 3. Accepted transport produces no notice and no mismatch
    globalThis.fetch = async () => Response.json({ ok: true, result: { message_id: 55 } });
    const accepted = await gw.replyWithVoiceDetailed('telegram', '123', {
      mode: 'on-request',
      input: '음성으로 답장해줘',
      msg: { message_id: 3 },
      result: { output: '안녕하세요.' },
      signal: controller.signal,
    });
    assert.strictEqual(accepted.status, 'sent');
    assert.strictEqual(accepted.outcome.state, 'accepted');
    assert.strictEqual(accepted.outcome.reasonCode, 'transport_accepted');
    const guardAccepted = handlePostTurnVoiceEffect({
      platform: 'telegram',
      sessionId: 'telegram-123',
      turnId: accepted.outcome.turnId,
      locale: 'en',
      runOutput: 'I sent a voice reply!',
      requested: true,
      incomingVoice: false,
      outcome: accepted.outcome,
    });
    assert.strictEqual(guardAccepted.notice, null);
    assert.strictEqual(guardAccepted.mismatchDetected, false);

    // 4. Transport error -> uncertain + notice, never retried
    let sendCalls = 0;
    globalThis.fetch = async () => { sendCalls += 1; throw new Error('network dropped'); };
    const uncertain = await gw.replyWithVoiceDetailed('telegram', '123', {
      mode: 'on-request',
      input: 'reply with voice',
      msg: { message_id: 4 },
      result: { output: 'Hello.' },
      signal: controller.signal,
    });
    assert.strictEqual(sendCalls, 1);
    assert.strictEqual(uncertain.outcome.state, 'uncertain');
    assert.strictEqual(uncertain.outcome.reasonCode, 'transport_uncertain');
    const guardUncertain = handlePostTurnVoiceEffect({
      platform: 'telegram',
      sessionId: 'telegram-123',
      turnId: uncertain.outcome.turnId,
      locale: 'en',
      runOutput: 'Hello.',
      requested: true,
      incomingVoice: false,
      outcome: uncertain.outcome,
    });
    assert.ok(guardUncertain.notice?.includes('could not be confirmed'));
  } finally {
    off();
    globalThis.fetch = originalFetch;
  }
});

test('Gemini uses selected model, default voice and only a valid audio part', async () => {
  const originalFetch = globalThis.fetch;
  const prior = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY='fixture-secret';
  const calls:any[]=[];
  globalThis.fetch=async (url,init) => {
    calls.push({url:String(url),init});
    return Response.json({candidates:[{content:{parts:[
      {inlineData:{mimeType:'image/png',data:'AA=='}},
      {inlineData:{mimeType:'audio/L16;rate=16000',data:Buffer.alloc(256).toString('base64')}}
    ]}}]});
  };
  try {
    const result=await synthesizeAudioFileAsync('fixture',{provider:'gemini-tts',model:'models/selected',voice:'default'});
    assert.equal(result.success,true);
    assert.equal(result.buffer?.readUInt32LE(24),16000);
    assert.equal(calls.length,1);
    assert(calls[0].url.endsWith('/models/selected:generateContent'));
    assert.equal(calls[0].init.headers['x-goog-api-key'],'fixture-secret');
    assert.equal(JSON.parse(calls[0].init.body).generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName,'Kore');
  } finally {
    globalThis.fetch=originalFetch;
    if(prior===undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY=prior;
  }
});

test('Discord and Slack providers support sendVoice/sendAudio and replyWithVoiceIfEnabled detects voice messages and STT transcripts', async () => {
  const { DiscordBotProvider } = await import('../src/providers/discord.js');
  const { SlackBotProvider } = await import('../src/providers/slack.js');
  const originalFetch = globalThis.fetch;
  const calls: Array<{ url: string; method?: string; body?: any }> = [];

  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
    const urlStr = String(url);
    calls.push({ url: urlStr, method: init?.method, body: init?.body });
    if (urlStr.includes('files.getUploadURLExternal')) {
      return new Response(JSON.stringify({ ok: true, upload_url: 'https://files.slack.test/upload', file_id: 'F123' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (urlStr.includes('files.slack.test/upload')) {
      return new Response('OK', { status: 200 });
    }
    return new Response(JSON.stringify({ ok: true, id: 'msg-1' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    const gw = new HarnessGateway();
    gw.registerProvider(new DiscordBotProvider({ botToken: 'discord-tok', channelId: 'D1' }));
    gw.registerProvider(new SlackBotProvider({ botToken: 'xoxb-tok', channelId: 'C1' }));
    gw.registerProvider(new TelegramProvider({ botToken: 'tg-tok', chatId: '123' }));

    const ac = new AbortController();

    // 1. Discord voice message (flags bit 13 + content_type audio/ogg) in mirror-voice mode
    const discordStatus = await gw.replyWithVoiceIfEnabled('discord', 'D1', {
      mode: 'mirror-voice',
      input: '[Attached media]',
      msg: { flags: 1 << 13, attachments: [{ filename: 'voice-message.ogg', content_type: 'audio/ogg' }] },
      result: { output: '디스코드 음성 응답입니다.' },
      signal: ac.signal,
    });
    assert.strictEqual(discordStatus, 'sent');
    assert.ok(calls.some((c) => c.url.includes('/channels/D1/messages')));

    // 2. Slack audio clip (msg.files[].mimetype) in mirror-voice mode with thread_ts
    const slackStatus = await gw.replyWithVoiceIfEnabled('slack', 'C1', {
      mode: 'mirror-voice',
      input: '[Attached file]',
      msg: { files: [{ name: 'clip.m4a', mimetype: 'audio/mp4' }] },
      result: { output: '슬랙 음성 응답입니다.' },
      signal: ac.signal,
      threadId: '1700000000.000100',
    });
    assert.strictEqual(slackStatus, 'sent');
    assert.ok(calls.some((c) => c.url.includes('files.getUploadURLExternal')));
    assert.ok(calls.some((c) => c.url.includes('files.completeUploadExternal')));

    // 3. Telegram on-request via STT transcript with spaced Korean ("음성 으로") when input is placeholder
    const tgStatus = await gw.replyWithVoiceIfEnabled('telegram', '123', {
      mode: 'on-request',
      input: '[Attached media]',
      transcript: '그럼 안녕 이라고 대답해 줄 수 있 어 음성 으로 텔레그램을 보내죠.',
      msg: {},
      result: { output: '그럼 안녕!' },
      signal: ac.signal,
    });
    assert.strictEqual(tgStatus, 'sent');
    assert.ok(calls.some((c) => c.url.endsWith('/sendAudio') || c.url.endsWith('/sendVoice')));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('P1 #1 & #3: inboundStt=false blocks STT before external fetch, and AbortSignal cancels download/STT/Slack upload completion', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { downloadGatewayAttachment, transcribeAudioAttachmentsAsync } = await import('../src/media-handler.js');
  const { SlackBotProvider } = await import('../src/providers/slack.js');

  const tmpFile = path.join(os.tmpdir(), `brain-stt-test-${Date.now()}.ogg`);
  fs.writeFileSync(tmpFile, Buffer.from('OggS-fixture-audio'));

  const originalGet = config.get;
  const originalFetch = globalThis.fetch;
  const priorGeminiKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'fixture-gemini-key';

  try {
    // 1. P1 #1: voice.channels.telegram.inboundStt = false blocks STT before any fetchFn call
    config.get = ((k: string, fallback?: unknown) => {
      if (k === 'voice.channels.telegram.inboundStt') return false;
      return originalGet.call(config, k, fallback);
    }) as typeof config.get;

    let sttFetchCalls = 0;
    const mockSttFetch = (async () => {
      sttFetchCalls++;
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'should not run' }] } }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    const blocked = await transcribeAudioAttachmentsAsync(
      [{ platform: 'telegram', name: 'voice.ogg', mimeType: 'audio/ogg', isAudio: true, localPath: tmpFile }],
      { provider: 'gemini', fetchFn: mockSttFetch }
    );
    assert.strictEqual(sttFetchCalls, 0, 'inboundStt=false must block STT before calling external fetch');
    assert.strictEqual(blocked.combinedTranscript, '');
    assert.ok(blocked.attachments[0].transcriptionError?.includes('Inbound STT is disabled'));

    // 2. P1 #3a: downloadGatewayAttachment skips fetch when signal is already aborted
    let downloadFetchCalls = 0;
    globalThis.fetch = (async () => {
      downloadFetchCalls++;
      return new Response(new Uint8Array(10), { status: 200 });
    }) as typeof fetch;

    const preAborted = new AbortController();
    preAborted.abort();
    const dlRes = await downloadGatewayAttachment(
      { platform: 'discord', name: 'voice.ogg', mimeType: 'audio/ogg', url: 'https://fixture.invalid/voice.ogg' },
      'sess-abort',
      {},
      { signal: preAborted.signal }
    );
    assert.strictEqual(downloadFetchCalls, 0, 'aborted download must not issue fetch');
    assert.strictEqual(dlRes.localPath, undefined);

    // 3. P1 #3b: transcribeAudioAttachmentsAsync propagates AbortSignal to cloud STT fetchFn
    config.get = originalGet;
    const sttAc = new AbortController();
    let observedSignal: AbortSignal | null | undefined;
    const abortingSttFetch = (async (_url: string | URL, init?: RequestInit) => {
      observedSignal = init?.signal;
      sttAc.abort();
      throw new Error('aborted');
    }) as typeof fetch;

    const abortedStt = await transcribeAudioAttachmentsAsync(
      [{ platform: 'telegram', name: 'voice.ogg', mimeType: 'audio/ogg', isAudio: true, localPath: tmpFile }],
      { provider: 'gemini', fetchFn: abortingSttFetch, signal: sttAc.signal }
    );
    assert.ok(observedSignal, 'cloud STT fetch must receive an AbortSignal');
    assert.strictEqual(observedSignal?.aborted, true, 'aborting turn signal must abort cloud STT fetch signal');
    assert.strictEqual(abortedStt.combinedTranscript, '');

    // 4. P1 #3c: Slack sendAudio aborts before files.completeUploadExternal when aborted after binary upload
    const slackAc = new AbortController();
    const slackCalls: string[] = [];
    globalThis.fetch = (async (url: string | URL) => {
      const urlStr = String(url);
      slackCalls.push(urlStr);
      if (urlStr.includes('files.getUploadURLExternal')) {
        return new Response(JSON.stringify({ ok: true, upload_url: 'https://files.slack.test/upload', file_id: 'F999' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (urlStr.includes('files.slack.test/upload')) {
        slackAc.abort();
        return new Response('OK', { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    const slack = new SlackBotProvider({ botToken: 'xoxb-tok', channelId: 'C1' });
    await assert.rejects(
      () => slack.sendAudio(Buffer.from('RIFF0000WAVE'), '', { channel: 'C1', signal: slackAc.signal }),
      /aborted/i
    );
    assert.ok(
      !slackCalls.some((u) => u.includes('files.completeUploadExternal')),
      'aborted Slack sendAudio must not call files.completeUploadExternal'
    );
  } finally {
    globalThis.fetch = originalFetch;
    config.get = originalGet;
    if (priorGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = priorGeminiKey;
    try { fs.unlinkSync(tmpFile); } catch {}
  }
});

test('handlePostTurnVoiceEffect emits failure notice for failed incomingVoice and false voice-delivery claims', () => {
  const incomingFail = handlePostTurnVoiceEffect({
    platform: 'telegram',
    sessionId: 'telegram-123',
    turnId: 'inc-fail-1',
    locale: 'ko',
    runOutput: '답변 텍스트입니다.',
    requested: false,
    incomingVoice: true,
    outcome: {
      operationId: 'op-1',
      idempotencyKey: 'idem-1',
      turnId: 'inc-fail-1',
      capabilityId: 'voice.outbound',
      scopeRef: 'telegram:123',
      runtimeRevision: 'rev-1',
      state: 'failed',
      reasonCode: 'synthesis_failed',
      evidenceRefs: [],
      observedAt: new Date().toISOString(),
    },
  });
  assert.ok(incomingFail.notice && incomingFail.notice.includes('음성'), 'Failed incomingVoice must emit a warning notice');

  const falseClaim = handlePostTurnVoiceEffect({
    platform: 'telegram',
    sessionId: 'telegram-123',
    turnId: 'false-claim-1',
    locale: 'ko',
    runOutput: '음성 메시지를 보내드렸습니다.',
    requested: false,
    incomingVoice: false,
    outcome: {
      operationId: 'op-2',
      idempotencyKey: 'idem-2',
      turnId: 'false-claim-1',
      capabilityId: 'voice.outbound',
      scopeRef: 'telegram:123',
      runtimeRevision: 'rev-1',
      state: 'skipped',
      reasonCode: 'policy_not_matched',
      evidenceRefs: [],
      observedAt: new Date().toISOString(),
    },
  });
  assert.equal(falseClaim.mismatchDetected, true);
  assert.ok(falseClaim.notice && falseClaim.notice.includes('음성'), 'False delivery claim must emit a warning notice');
});
