import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Button, Checkbox, Divider, Select, Tag } from 'asharyu-design-react';
import type { Locale } from '../data/content';

interface SetupConfiguratorProps {
  locale: Locale;
}

type OsChoice = 'windows' | 'posix';
type ProviderChoice = 'openrouter' | 'gemini' | 'openai' | 'anthropic' | 'nvidia' | 'groq' | 'deepseek' | 'ollama';

const PROVIDER_ENV: Record<ProviderChoice, { label: string; envKey?: string }> = {
  openrouter: { label: 'OpenRouter (Claude / DeepSeek / GPT)', envKey: 'OPENROUTER_API_KEY' },
  gemini: { label: 'Google Gemini / Gemma 4', envKey: 'GEMINI_API_KEY' },
  openai: { label: 'OpenAI API (GPT)', envKey: 'OPENAI_API_KEY' },
  anthropic: { label: 'Anthropic Claude API', envKey: 'ANTHROPIC_API_KEY' },
  nvidia: { label: 'NVIDIA NIM', envKey: 'NVIDIA_API_KEY' },
  groq: { label: 'Groq LPU & Whisper', envKey: 'GROQ_API_KEY' },
  deepseek: { label: 'DeepSeek Direct API', envKey: 'DEEPSEEK_API_KEY' },
  ollama: { label: 'Ollama Local (Zero API key)' },
};

export const SetupConfigurator: React.FC<SetupConfiguratorProps> = ({ locale }) => {
  const [osChoice, setOsChoice] = useState<OsChoice>('windows');
  const [provider, setProvider] = useState<ProviderChoice>('gemini');
  const [includeCockpit, setIncludeCockpit] = useState(true);
  const [includeGateway, setIncludeGateway] = useState(false);
  const [includeVoice, setIncludeVoice] = useState(true);
  const [includeLiveControl, setIncludeLiveControl] = useState(false);
  const [includeYongyeon, setIncludeYongyeon] = useState(false);
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  useEffect(() => () => { if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current); }, []);

  const generated = useMemo(() => {
    const bin = osChoice === 'windows' ? 'brain.cmd' : 'brain';
    const cmds: string[] = [
      'npm install -g ryuis-brain@2.2.0',
      `${bin} init`,
      `${bin} doctor`,
    ];
    if (includeGateway) cmds.push(`${bin} gateway setup`, `${bin} gateway ${osChoice === 'windows' ? 'startup' : 'start'}`);
    if (includeCockpit) cmds.push(`${bin} serve 3199`);
    if (includeLiveControl) cmds.push(`${bin} live`);
    if (includeYongyeon) cmds.push(`${bin} yongyeon`);

    const envLines: string[] = [];
    const envMeta = PROVIDER_ENV[provider];
    if (envMeta.envKey) envLines.push(`${envMeta.envKey}="<your-api-key>"`);
    if (includeGateway) {
      envLines.push('TELEGRAM_BOT_TOKEN="<botfather-token>"');
      envLines.push('TELEGRAM_CHAT_ID="<your-chat-id>"');
    }
    if (includeVoice) {
      envLines.push(
        osChoice === 'windows'
          ? 'BRAIN_STT_CMD="E:\\.brain\\tools\\stt\\.venv\\Scripts\\python.exe E:\\.brain\\tools\\stt\\stt_cli.py"'
          : 'BRAIN_STT_CMD="$HOME/.brain/tools/stt/.venv/bin/python $HOME/.brain/tools/stt/stt_cli.py"'
      );
    }
    if (includeCockpit) envLines.push('PORT="3199"');

    const fullText = [
      cmds.join('\n'),
      envLines.length > 0 ? `\n# .env\n${envLines.join('\n')}` : '',
    ].filter(Boolean).join('\n');

    return { cmds: cmds.join('\n'), env: envLines.join('\n'), fullText };
  }, [osChoice, provider, includeCockpit, includeGateway, includeVoice, includeLiveControl, includeYongyeon]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(generated.fullText);
      setCopied(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <section id="quickstart" className="site-section">
      <div className="site-container">
        <div className="site-section-head">
          <span className="site-eyebrow">
            {locale === 'ko' ? '설치 명령 생성기 · .env 미리보기' : 'Interactive Setup Builder · .env Preview'}
          </span>
          <h2 className="site-section-title">
            {locale === 'ko' ? '내 환경에 맞는 설치 스크립트 조합' : 'Generate commands for your setup'}
          </h2>
          <p className="site-muted" style={{ margin: 0 }}>
            {locale === 'ko'
              ? 'OS, 모델 프로바이더, 선택 모듈을 고르면 바로 실행할 명령과 .env 항목을 만들어 줍니다.'
              : 'Choose your OS, provider, and optional modules to generate exact install commands and .env entries.'}
          </p>
        </div>

        <div className="site-config-grid">
          <div className="site-config-controls">
            <div className="site-option-group">
              <span className="site-group-label">{locale === 'ko' ? '운영체제' : 'Operating System'}</span>
              <div className="site-segmented" role="group" aria-label={locale === 'ko' ? '운영체제 선택' : 'Select operating system'}>
                <Button
                  variant={osChoice === 'windows' ? 'wood' : 'secondary'}
                  size="sm"
                  aria-pressed={osChoice === 'windows'}
                  onClick={() => setOsChoice('windows')}
                >
                  Windows PowerShell
                </Button>
                <Button
                  variant={osChoice === 'posix' ? 'wood' : 'secondary'}
                  size="sm"
                  aria-pressed={osChoice === 'posix'}
                  onClick={() => setOsChoice('posix')}
                >
                  macOS / Linux / WSL
                </Button>
              </div>
            </div>

            <div className="site-option-group">
              <label htmlFor="site-provider-select" className="site-group-label">
                {locale === 'ko' ? '기본 AI 프로바이더' : 'Primary AI Provider'}
              </label>
              <Select
                id="site-provider-select"
                value={provider}
                options={(Object.keys(PROVIDER_ENV) as ProviderChoice[]).map((key) => ({
                  value: key,
                  label: PROVIDER_ENV[key].label,
                }))}
                onChange={(val: unknown) => {
                  const next =
                    typeof val === 'string'
                      ? val
                      : (val as { target?: { value?: string }; detail?: { value?: string } })?.detail?.value ||
                        (val as { target?: { value?: string } })?.target?.value;
                  if (next && next in PROVIDER_ENV) {
                    setProvider(next as ProviderChoice);
                  }
                }}
              />
            </div>

            <Divider />

            <div className="site-option-group">
              <span className="site-group-label">{locale === 'ko' ? '선택 모듈' : 'Optional Modules'}</span>
              <div className="site-checkbox-list">
                <Checkbox
                  label={locale === 'ko' ? '웹 콕핏 (Mission Control · 호스트 자원 모니터링 · 원격 데스크톱)' : 'Web Cockpit (Mission Control, Host Resources, Remote Desktop)'}
                  checked={includeCockpit}
                  onChange={(next: unknown) => setIncludeCockpit(typeof next === 'boolean' ? next : !includeCockpit)}
                />
                <Checkbox
                  label={locale === 'ko' ? '24/7 메신저 게이트웨이 (Telegram / Slack / Discord)' : '24/7 Messenger Gateway (Telegram / Slack / Discord)'}
                  checked={includeGateway}
                  onChange={(next: unknown) => setIncludeGateway(typeof next === 'boolean' ? next : !includeGateway)}
                />
                <Checkbox
                  label={locale === 'ko' ? '로컬 오픈소스 음성 STT (sherpa-onnx + SenseVoice 2024-07-17)' : 'Local Open-Source Voice STT (sherpa-onnx + SenseVoice 2024-07-17)'}
                  checked={includeVoice}
                  onChange={(next: unknown) => setIncludeVoice(typeof next === 'boolean' ? next : !includeVoice)}
                />
                <Checkbox
                  label={locale === 'ko' ? '독립 Live Control (brain live · Gemini Live 스트리밍 :3200)' : 'Standalone Live Control (brain live · Gemini Live streaming :3200)'}
                  checked={includeLiveControl}
                  onChange={(next: unknown) => setIncludeLiveControl(typeof next === 'boolean' ? next : !includeLiveControl)}
                />
                <Checkbox
                  label={locale === 'ko' ? '용연 v0.2.0 (4-Shell Play/Work · 14도구 MCP · 모드)' : 'Yongyeon v0.2.0 (4-Shell Play/Work · 14-tool MCP · Mods)'}
                  checked={includeYongyeon}
                  onChange={(next: unknown) => setIncludeYongyeon(typeof next === 'boolean' ? next : !includeYongyeon)}
                />
              </div>
            </div>
          </div>

          <div className="site-output-panel">
            <div className="site-output-head">
              <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--asharyu-spacing-fine)', flexWrap: 'wrap' }}>
                <Tag variant="earth">{osChoice === 'windows' ? 'PowerShell' : 'POSIX Shell'}</Tag>
                <span className="site-mono site-muted" style={{ fontSize: '0.78rem' }}>
                  {provider === 'ollama' ? 'zero-key local' : PROVIDER_ENV[provider].envKey}
                </span>
              </div>
              <Button variant="wood" size="sm" onClick={handleCopy} aria-live="polite">
                {copied ? (locale === 'ko' ? '✓ 복사됨' : '✓ Copied') : (locale === 'ko' ? '전체 복사' : 'Copy snippet')}
              </Button>
            </div>

            <div className="site-code-wrap">
              <span className="site-group-label">{locale === 'ko' ? '설치 및 실행 명령' : 'Install & launch commands'}</span>
              <pre className="site-code-block"><code>{generated.cmds}</code></pre>
            </div>

            {generated.env ? (
              <div className="site-code-wrap">
                <span className="site-group-label">{locale === 'ko' ? '.env 예시 (BRAIN_HOME/.env)' : '.env example (BRAIN_HOME/.env)'}</span>
                <pre className="site-code-block"><code>{generated.env}</code></pre>
              </div>
            ) : null}

            {osChoice === 'windows' ? (
              <Alert
                variant="water"
                title={locale === 'ko' ? 'Windows 실행 정책 팁' : 'Windows execution policy tip'}
                description={
                  locale === 'ko'
                    ? 'AllSigned 정책에서 brain.ps1이 차단되는 것을 피하려면 brain.cmd를 그대로 사용하세요.'
                    : 'Using brain.cmd avoids PowerShell AllSigned/Restricted blocks on brain.ps1.'
                }
              />
            ) : null}
          </div>
        </div>
      </div>
    </section>
  );
};
