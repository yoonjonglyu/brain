import React, { useState } from 'react';
import { Accordion, Button, Divider, Tag } from 'asharyu-design-react';
import { FAQ_ITEMS, PILLARS, SITE_VERSION, type Locale } from '../data/content';
import { RuntimeDiagram } from '../components/RuntimeDiagram';
import { SetupConfigurator } from '../components/SetupConfigurator';

interface LandingPageProps {
  locale: Locale;
  onOpenDoc: (slug: string) => void;
}

export const LandingPage: React.FC<LandingPageProps> = ({ locale, onOpenDoc }) => {
  const [copiedCmd, setCopiedCmd] = useState(false);

  const installCmd = 'npm install -g ryuis-brain@2.0.11';
  const copyHeroCmd = async () => {
    try {
      await navigator.clipboard.writeText(installCmd);
      setCopiedCmd(true);
      setTimeout(() => setCopiedCmd(false), 1800);
    } catch {
      setCopiedCmd(false);
    }
  };

  return (
    <>
      {/* ── Hero (centered 760px thesis) ─────────────────────────────────── */}
      <section className="site-hero">
        <span className="site-eyebrow">
          <Tag variant="earth">{SITE_VERSION}</Tag>
          <span>{locale === 'ko' ? '로컬 퍼스트 · 단일 하네스' : 'Local-First · Single Harness'}</span>
        </span>

        <h1 className="site-hero-title">
          {locale === 'ko'
            ? '내 PC에서 조용히 일하는\n개인용 AGI 하네스'
            : 'A calm, local-first\npersonal AGI harness'}
        </h1>

        <p className="site-hero-subtitle">
          {locale === 'ko'
            ? 'Brain은 모델·도구·기억·승인 정책을 하나의 런타임에 묶습니다. 터미널, 웹 콕핏, 24/7 메신저 게이트웨이, 로컬 오픈소스 음성 STT, 그리고 용연(龍淵) 3D 성소를 원하는 만큼만 켜서 쓰세요.'
            : 'Brain unifies models, tools, persistent memory, and human-in-the-loop safety inside one local runtime. Enable terminal, web cockpit, 24/7 messaging, offline voice STT, or the Yongyeon 3D sanctuary as you need them.'}
        </p>

        <div className="site-hero-actions">
          <Button variant="wood" size="md" onClick={() => onOpenDoc('quickstart')}>
            {locale === 'ko' ? '빠른 시작' : 'Get started'}
          </Button>
          <Button
            variant="secondary"
            size="md"
            onClick={() => {
              document.getElementById('quickstart')?.scrollIntoView({ behavior: 'smooth' });
            }}
          >
            {locale === 'ko' ? '설치 명령 조합' : 'Build install command'}
          </Button>
        </div>

        <div className="site-install-pill" role="region" aria-label={locale === 'ko' ? '설치 명령' : 'Install command'}>
          <code>{installCmd}</code>
          <Button variant="ghost" size="sm" onClick={copyHeroCmd}>
            {copiedCmd ? (locale === 'ko' ? '복사됨' : 'Copied') : (locale === 'ko' ? '복사' : 'Copy')}
          </Button>
        </div>
      </section>

      {/* ── Signature Focal Piece: Interactive Runtime Constellation ─────── */}
      <RuntimeDiagram locale={locale} onOpenDoc={onOpenDoc} />

      {/* ── Three Editorial Architecture Pillars ─────────────────────────── */}
      <section className="site-section-tight">
        <div className="site-container">
          <div className="site-section-head">
            <span className="site-eyebrow">{locale === 'ko' ? '설계 원칙' : 'Design Principles'}</span>
            <h2 className="site-section-title">
              {locale === 'ko'
                ? '단순하고 명확한 경계 위에서 자라는 시스템'
                : 'Built on clear boundaries that stay maintainable'}
            </h2>
          </div>

          <div className="site-pillars">
            {PILLARS.map((pillar) => (
              <article key={pillar.eyebrow.en} className="site-pillar">
                <span className="site-eyebrow">{pillar.eyebrow[locale]}</span>
                <h3>{pillar.title[locale]}</h3>
                <p>{pillar.body[locale]}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <div className="site-container"><Divider /></div>

      {/* ── Aria Doll & Yongyeon 3D Sanctuary Editorial Feature ──────────── */}
      <section className="site-section">
        <div className="site-container">
          <div className="site-companion-row">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--asharyu-spacing-base)', minWidth: 0 }}>
              <span className="site-eyebrow">
                {locale === 'ko' ? '선택적 동행 계층 · Dolls & 龍淵' : 'Optional Companion Layer · Dolls & Yongyeon'}
              </span>
              <h2 className="site-section-title">
                {locale === 'ko'
                  ? '일하는 하네스에 머무는\nAria와 수묵 3D 성소'
                  : 'Aria and the Yongyeon\nink-wash 3D sanctuary'}
              </h2>
              <p className="site-muted" style={{ margin: 0, wordBreak: 'keep-all' }}>
                {locale === 'ko'
                  ? '원할 때만 켜는 단일 하네스 동행자 Aria(dolls.db)와 Three.js 수묵 3D 월드 모델 공간 용연(apps/yongyeon)을 제공합니다. 평소 개발·자동화 코어에는 간섭하지 않고 읽기 전용 미러로 상태를 공유합니다.'
                  : 'Optionally mount Aria (dolls.db) inside the core harness and visit the Yongyeon 3D ink-wash world model (apps/yongyeon). State stays isolated via a read-only SQLite mirror.'}
              </p>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--asharyu-spacing-moderate)' }}>
                <Button variant="wood" size="sm" onClick={() => onOpenDoc('yongyeon')}>
                  {locale === 'ko' ? '용연 문서 보기' : 'Explore Yongyeon'}
                </Button>
                <Button variant="secondary" size="sm" onClick={() => onOpenDoc('voice')}>
                  {locale === 'ko' ? '로컬 음성 STT 보기' : 'Local Voice STT'}
                </Button>
              </div>
            </div>

            <div className="site-companion-visual">
              <img src="./aria-sd.png" alt="Aria — Azure Dragon Companion Mascot" />
            </div>
          </div>
        </div>
      </section>

      <div className="site-container"><Divider /></div>

      {/* ── Interactive Setup Command Configurator ───────────────────────── */}
      <SetupConfigurator locale={locale} />

      <div className="site-container"><Divider /></div>

      {/* ── FAQ Accordion ────────────────────────────────────────────────── */}
      <section className="site-section">
        <div className="site-container" style={{ maxWidth: 'var(--site-reading-width)' }}>
          <div className="site-section-head">
            <span className="site-eyebrow">FAQ</span>
            <h2 className="site-section-title">
              {locale === 'ko' ? '자주 묻는 질문' : 'Frequently asked questions'}
            </h2>
          </div>

          <Accordion
            items={FAQ_ITEMS.map((item) => ({
              id: item.id,
              title: item.title[locale],
              content: item.content[locale],
            }))}
          />
        </div>
      </section>
    </>
  );
};
