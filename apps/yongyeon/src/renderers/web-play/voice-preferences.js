// The provider must be explicitly selected. Never infer remote authorization from a configured key.
export function resolveVoiceParams(rawVoice) {
  const voice = String(rawVoice || '').trim() || 'browser:local';
  if (voice === 'edge:ko-KR-SunHiNeural@calm') return { voice: 'edge:ko-KR-SunHiNeural', rate: 0.96, pitch: 1.0 };
  if (voice.startsWith('edge:')) return { voice, rate: 1.04, pitch: 1.12 };
  return { voice, rate: 1.0, pitch: 1.0 };
}
export function isVoiceAvailable(value, providers = {}) {
  if (value === 'browser:local') return true;
  if (value === 'windows-sapi') return Boolean(providers.windowsSapi);
  if (value === 'custom-url') return Boolean(providers.customUrl);
  if (value === 'custom-cmd') return Boolean(providers.customCmd);
  if (value.startsWith('gemini:')) return Boolean(providers.geminiTts);
  if (value.startsWith('edge:')) return Boolean(providers.edgeTts);
  return false;
}
