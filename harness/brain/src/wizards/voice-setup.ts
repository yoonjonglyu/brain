// src/wizards/voice-setup.ts
// Friendly, readiness-aware /voice & /setup 10 configuration command with voice presets,
// automatic edge-tts installation, configurable local fallback, and honest synthesis testing.

import config from '../infra/config/index.js';
import { getScopedLocale } from '../infra/i18n/index.js';
import { OUTBOUND_VOICE_REPLY_MODES, STT_PROVIDERS, TTS_PROVIDERS } from '../infra/config/schema.js';
import {
  ensureEdgeTtsInstalledAsync,
  probeEdgeTtsAsync,
  synthesizeAudioFileAsync,
} from '../agent-tools/voice/index.js';
import type { CommandContext, CommandExecutionResult } from '../commands/types.js';

export interface VoicePresetEntry {
  id: string;
  labelEn: string;
  labelKo: string;
  recommended?: boolean;
}

export const VOICE_PRESETS: Record<string, VoicePresetEntry[]> = {
  gemini: [
    { id: 'Leda', labelEn: 'Bright & clear (recommended)', labelKo: '밝고 맑은 톤 · 추천', recommended: true },
    { id: 'Aoede', labelEn: 'Soft & calm', labelKo: '부드럽고 차분한 톤' },
    { id: 'Zephyr', labelEn: 'Lively conversational', labelKo: '경쾌한 대화형 톤' },
    { id: 'Callirrhoe', labelEn: 'Late-night calm', labelKo: '잔잔한 심야 톤' },
    { id: 'Kore', labelEn: 'Standard neutral', labelKo: '표준 기본 톤' },
  ],
  'edge-tts': [
    { id: 'ko-KR-SunHiNeural', labelEn: 'Korean female (recommended)', labelKo: '한국어 여성 · 추천', recommended: true },
    { id: 'ko-KR-InJoonNeural', labelEn: 'Korean male', labelKo: '한국어 남성' },
    { id: 'en-US-AriaNeural', labelEn: 'English female', labelKo: '영어 여성' },
    { id: 'en-US-JennyNeural', labelEn: 'English conversational', labelKo: '영어 대화형' },
  ],
  openai: [
    { id: 'nova', labelEn: 'Natural conversational (recommended)', labelKo: '자연스러운 대화 · 추천', recommended: true },
    { id: 'alloy', labelEn: 'Balanced neutral', labelKo: '균형 잡힌 중립 톤' },
    { id: 'shimmer', labelEn: 'Bright & expressive', labelKo: '밝은 톤' },
    { id: 'coral', labelEn: 'Warm friendly', labelKo: '따뜻한 톤' },
    { id: 'sage', labelEn: 'Calm steady', labelKo: '차분한 톤' },
  ],
};

const TTS_ALIAS_MAP: Record<string, string> = {
  'gemini-tts': 'gemini',
  sapi: 'os:local',
  local: 'os:local',
  edge: 'edge-tts',
  silent: 'disabled',
};

function label(en: string, ko: string): string {
  return getScopedLocale() === 'ko' ? ko : en;
}

function ok(output: string): CommandExecutionResult {
  return { output, stats: { apiCalls: 0, tokens: 0 } };
}

function normalizeTtsProvider(raw: string): string {
  const low = raw.trim().toLowerCase();
  return TTS_ALIAS_MAP[low] || low;
}

function hasApiKey(envKey: string): boolean {
  const v = (process.env[envKey] || String(config.get(envKey, '') || '')).trim();
  return Boolean(v && v !== 'EMPTY');
}

function defaultVoiceForProvider(provider: string): string | null {
  const presets = VOICE_PRESETS[provider];
  if (!presets || presets.length === 0) return null;
  if (provider === 'edge-tts') {
    const lang = String(config.get('voice.language', 'ko-KR') || 'ko-KR').toLowerCase();
    return lang.startsWith('ko') ? 'ko-KR-SunHiNeural' : 'en-US-AriaNeural';
  }
  return (presets.find((p) => p.recommended) || presets[0]).id;
}

function formatPresetLines(provider: string): string[] {
  const presets = VOICE_PRESETS[provider];
  if (!presets) return [];
  return presets.map(
    (p) => `    • ${p.id} — ${label(p.labelEn, p.labelKo)}`
  );
}

export async function executeVoiceSetupCommand(
  args: string[],
  ctx: CommandContext
): Promise<CommandExecutionResult> {
  const sub = (args[0] || '').toLowerCase();
  const val = (args[1] || '').trim();
  const extra = (args[2] || '').trim();
  const { runner, session } = ctx;

  // /voice set <key> [value]
  if (sub === 'set' && val) {
    const key = val.startsWith('voice.') ? val : `voice.${val}`;
    const restVal = args.slice(2).join(' ').trim();
    return runner.handleSlashCommand(session, restVal ? `/config set ${key} ${restVal}` : `/config get ${key}`);
  }

  // /voice voices [provider]
  if (sub === 'voices' || sub === 'presets') {
    const target = val ? normalizeTtsProvider(val) : '';
    const providers = target && VOICE_PRESETS[target] ? [target] : Object.keys(VOICE_PRESETS);
    const lines = [label('=== 🎤 Recommended TTS Voice Presets ===', '=== 🎤 추천 TTS 목소리 프리셋 ===')];
    for (const p of providers) {
      lines.push(`\n[${p}]`);
      lines.push(...formatPresetLines(p));
    }
    lines.push('');
    lines.push(label('Apply in one step: /voice tts <provider> <voice>', '한 번에 적용: /voice tts <제공자> <목소리>'));
    return ok(lines.join('\n'));
  }

  // /voice voice <name>
  if (sub === 'voice' && val) {
    config.setPersistent('voice.tts.voice', val);
    return ok(`✅ ${label('TTS voice saved:', 'TTS 목소리 저장:')} voice.tts.voice = '${val}'`);
  }

  // /voice fallback <on|off|status>
  if (sub === 'fallback') {
    const mode = val.toLowerCase();
    if (!mode || mode === 'status' || mode === 'show') {
      const cur = config.get('voice.tts.fallbackToLocal', false) === true;
      return ok(
        `• voice.tts.fallbackToLocal = \`${cur}\` ` +
        label(
          '(toggle with /voice fallback on|off)',
          '(변경: /voice fallback on|off)'
        )
      );
    }
    if (!['on', 'off', 'true', 'false', '1', '0'].includes(mode)) {
      return ok(`❌ ${label("Usage: /voice fallback <on|off|status>", '사용법: /voice fallback <on|off|status>')}`);
    }
    const enabled = ['on', 'true', '1'].includes(mode);
    config.setPersistent('voice.tts.fallbackToLocal', enabled);
    return ok(
      `✅ ${label('TTS local fallback saved:', 'TTS 로컬 폴백 저장:')} voice.tts.fallbackToLocal = \`${enabled}\``
    );
  }

  // /voice install [edge-tts]
  if (sub === 'install') {
    const pkg = (val || 'edge-tts').toLowerCase();
    if (pkg !== 'edge-tts' && pkg !== 'edge') {
      return ok(`❌ ${label('Only optional package `edge-tts` supports auto-install.', '자동 설치는 선택 패키지 `edge-tts`만 지원합니다.')}`);
    }
    const res = await ensureEdgeTtsInstalledAsync();
    if (res.ok) {
      const tag = res.alreadyInstalled
        ? label('already installed', '이미 설치됨')
        : label(`installed via ${res.method || 'auto-installer'}`, `자동 설치 완료 (${res.method || 'auto'})`);
      return ok(`✅ edge-tts ${tag} (${res.probe.mode || 'cli'}${res.probe.version ? ` v${res.probe.version}` : ''})`);
    }
    return ok(`❌ ${label('edge-tts install failed:', 'edge-tts 자동 설치 실패:')} ${res.error || 'unknown error'}`);
  }

  // /voice test [sample text]
  if (sub === 'test') {
    const sample = args.slice(1).join(' ').trim() || label('Hello. This is a Brain voice test.', '안녕하세요. Brain 음성 테스트입니다.');
    const res = await synthesizeAudioFileAsync(sample);
    if (res.success) {
      const fbNote = res.fallbackUsed
        ? ` (${label(`fallback from ${res.fallbackFrom}`, `${res.fallbackFrom} 실패 → 로컬 폴백`)})`
        : '';
      return ok(`✅ ${label('TTS test succeeded:', 'TTS 테스트 성공:')} provider=\`${res.provider}\`, bytes=${res.buffer?.length || 0}${fbNote}`);
    }
    return ok(`❌ ${label('TTS test failed:', 'TTS 테스트 실패:')} provider=\`${res.provider}\` — ${res.error || 'synthesis unavailable'}`);
  }

  // /voice tts <provider> [voice]
  if (sub === 'tts' && val) {
    const normalized = normalizeTtsProvider(val);
    const allowedTts = new Set<string>(TTS_PROVIDERS);
    if (!allowedTts.has(normalized)) {
      return ok(
        `❌ ${label(`Invalid TTS provider '${val}'. Allowed:`, `잘못된 TTS 제공자 '${val}'. 허용 값:`)} ${TTS_PROVIDERS.join(' | ')}`
      );
    }

    const notes: string[] = [];
    if (normalized === 'edge-tts') {
      const ensured = await ensureEdgeTtsInstalledAsync();
      if (!ensured.ok) {
        return ok(
          `❌ ${label('edge-tts is not installed and auto-install failed:', 'edge-tts 미설치 및 자동 설치 실패:')} ${ensured.error || 'pip install "edge-tts>=6.1.0"'}\n` +
          `  👉 ${label('Try manually: pip install "edge-tts>=6.1.0" or use `/voice tts gemini Leda`.', '수동 설치: pip install "edge-tts>=6.1.0" 또는 `/voice tts gemini Leda` 사용')}`
        );
      }
      notes.push(
        ensured.alreadyInstalled
          ? `edge-tts ready (${ensured.probe.mode}${ensured.probe.version ? ` v${ensured.probe.version}` : ''})`
          : `edge-tts auto-installed (${ensured.method || ensured.probe.mode})`
      );
    }

    config.setPersistent('voice.tts.provider', normalized);
    let activeVoice = String(config.get('voice.tts.voice', 'default') || 'default');
    if (extra) {
      config.setPersistent('voice.tts.voice', extra);
      activeVoice = extra;
    } else if (VOICE_PRESETS[normalized]) {
      const belongsToProvider = VOICE_PRESETS[normalized].some((p) => p.id === activeVoice);
      if (activeVoice === 'default' || !belongsToProvider) {
        const rec = defaultVoiceForProvider(normalized);
        if (rec) {
          config.setPersistent('voice.tts.voice', rec);
          activeVoice = rec;
          notes.push(label(`auto-selected voice '${rec}'`, `추천 목소리 '${rec}' 자동 선택`));
        }
      }
    }

    const lines = [
      `✅ ${label('Unified TTS saved:', '통합 TTS 저장:')} voice.tts.provider = '${normalized}', voice = '${activeVoice}'`,
      ...(notes.length > 0 ? [`  • ${notes.join(' · ')}`] : []),
    ];
    if (VOICE_PRESETS[normalized]) {
      lines.push(`\n${label(`Available '${normalized}' voices:`, `선택 가능한 '${normalized}' 목소리:`)}`);
      lines.push(...formatPresetLines(normalized));
      lines.push(`  👉 ${label(`Switch: /voice tts ${normalized} <voice>`, `변경: /voice tts ${normalized} <목소리>`)}`);
    }
    return ok(lines.join('\n'));
  }

  // /voice stt <provider>
  if (sub === 'stt' && val) {
    const allowedStt = new Set<string>(STT_PROVIDERS);
    if (!allowedStt.has(val)) {
      return ok(`❌ ${label(`Invalid STT provider '${val}'. Allowed:`, `잘못된 STT 제공자 '${val}'. 허용 값:`)} ${STT_PROVIDERS.join(' | ')}`);
    }
    config.setPersistent('voice.stt.provider', val);
    return ok(`✅ ${label('Unified STT provider saved:', '통합 STT 제공자 저장:')} voice.stt.provider = '${val}'`);
  }

  // /voice <telegram|slack|discord> <mode | stt on|off>
  if ((sub === 'telegram' || sub === 'slack' || sub === 'discord') && val) {
    const extraLow = extra.toLowerCase();
    if (val.toLowerCase() === 'stt' && extraLow) {
      if (!['on', 'off', 'true', 'false'].includes(extraLow)) {
        return ok(`❌ ${label(`Invalid inbound STT flag '${extra}'. Allowed: on | off | true | false`, `잘못된 수신 STT 값 '${extra}'. 허용 값: on | off | true | false`)}`);
      }
      const enabled = extraLow === 'on' || extraLow === 'true';
      config.setPersistent(`voice.channels.${sub}.inboundStt`, enabled);
      return ok(`✅ ${label('Inbound STT policy saved:', '수신 STT 정책 저장:')} voice.channels.${sub}.inboundStt = ${enabled}`);
    }
    if (!(OUTBOUND_VOICE_REPLY_MODES as readonly string[]).includes(val)) {
      return ok(`❌ ${label(`Invalid voice reply mode '${val}'. Allowed: ${OUTBOUND_VOICE_REPLY_MODES.join(' | ')} (or '${sub} stt on|off')`, `잘못된 음성 응답 모드 '${val}'. 허용 값: ${OUTBOUND_VOICE_REPLY_MODES.join(' | ')} (또는 '${sub} stt on|off')`)}`);
    }
    config.setPersistent(`voice.channels.${sub}.outboundVoiceReply`, val);
    return ok(`✅ ${label('Outbound voice reply policy saved:', '발신 음성 응답 정책 저장:')} voice.channels.${sub}.outboundVoiceReply = '${val}'`);
  }

  // Default overview: /voice
  const ttsProv = String(config.get('voice.tts.provider', 'browser:local'));
  const ttsVoice = String(config.get('voice.tts.voice', 'default'));
  const fallbackLocal = config.get('voice.tts.fallbackToLocal', false) === true;
  const sttProv = String(config.get('voice.stt.provider', 'auto'));
  const tgMode = config.get('voice.channels.telegram.outboundVoiceReply', 'disabled');
  const tgStt = config.get('voice.channels.telegram.inboundStt', true) !== false;
  const slMode = config.get('voice.channels.slack.outboundVoiceReply', 'disabled');
  const slStt = config.get('voice.channels.slack.inboundStt', true) !== false;
  const dcMode = config.get('voice.channels.discord.outboundVoiceReply', 'disabled');
  const dcStt = config.get('voice.channels.discord.inboundStt', true) !== false;

  const edgeProbe = await probeEdgeTtsAsync();
  const geminiReady = hasApiKey('GEMINI_API_KEY');
  const openaiReady = hasApiKey('OPENAI_API_KEY');

  return ok(
    [
      label('=== 🎙️ Unified Voice & Channel Reply Settings ===', '=== 🎙️ 통합 음성 및 채널 응답 설정 ==='),
      `• TTS Provider   : ${ttsProv} (voice: ${ttsVoice})`,
      `• Local Fallback : ${fallbackLocal ? label('ON (auto os/browser fallback on error)', 'ON (실패 시 로컬 음성으로 자동 폴백)') : label('OFF (fail-closed)', 'OFF (실패 시 조용히 오류 반환)')}`,
      `• STT Provider   : ${sttProv}`,
      `• Telegram       : reply=${tgMode}, inboundStt=${tgStt ? 'ON' : 'OFF'}`,
      `• Slack          : reply=${slMode}, inboundStt=${slStt ? 'ON' : 'OFF'}`,
      `• Discord        : reply=${dcMode}, inboundStt=${dcStt ? 'ON' : 'OFF'}`,
      '',
      label('[TTS Providers & Readiness]', '[TTS 제공자 준비 상태 & 추천 목소리]'),
      `  • gemini   : ${geminiReady ? label('✅ ready', '✅ 키 준비됨') : label('❌ GEMINI_API_KEY needed', '❌ 키 필요')} — Leda · Aoede · Zephyr · Callirrhoe · Kore`,
      `  • edge-tts : ${edgeProbe.installed ? label(`✅ installed (${edgeProbe.mode})`, `✅ 설치됨 (${edgeProbe.mode})`) : label('⬇️ auto-installs on select', '⬇️ 선택 시 자동 설치')} — ko-KR-SunHiNeural · ko-KR-InJoonNeural · en-US-AriaNeural`,
      `  • openai   : ${openaiReady ? label('✅ ready', '✅ 키 준비됨') : label('❌ OPENAI_API_KEY needed', '❌ 키 필요')} — nova · alloy · shimmer · coral · sage`,
      `  • os:local / browser:local : ${label('✅ free local default', '✅ 무료 로컬 기본')}`,
      '',
      label('👉 Quick Setup:', '👉 빠른 설정:'),
      '  • /voice tts gemini Leda',
      '  • /voice tts edge-tts',
      '  • /voice voices [gemini|edge-tts|openai]',
      '  • /voice fallback on|off',
      '  • /voice install edge-tts',
      '  • /voice test',
      `  • /voice <telegram|slack|discord> <${OUTBOUND_VOICE_REPLY_MODES.join('|')}>`,
      `  • /voice stt <${STT_PROVIDERS.join('|')}>`,
    ].join('\n')
  );
}
