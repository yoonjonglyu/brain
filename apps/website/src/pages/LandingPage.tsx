import React, { useState } from 'react';
import { Accordion, Button, Divider, Tag } from 'asharyu-design-react';
import { FAQ_ITEMS, PILLARS, SITE_VERSION, type Locale } from '../data/content';
import { RuntimeDiagram } from '../components/RuntimeDiagram';
import { BiomimeticAtlasSection } from '../components/BiomimeticAtlasSection';
import { YongyeonDollShowcase } from '../components/YongyeonDollShowcase';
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
          <span>{locale === 'ko' ? '로컬 퍼스트 · 생체 모사 퍼스널 AGI' : 'Local-First · Biomimetic Personal AGI'}</span>
        </span>

        <h1 className="site-hero-title">
          {locale === 'ko'
            ? '내 PC에서 정교하게 살아 숨 쉬는\n퍼스널 AGI 하네스'
            : 'A biomimetic, local-first\npersonal AGI harness'}
        </h1>

        <p className="site-hero-subtitle">
          {locale === 'ko'
            ? 'Brain은 언어 모델·결정론적 도구·영구 기억·승인 경계·감각 반사 회로를 하나의 로컬 런타임에 묶습니다. 터미널, 웹 콕핏, 24/7 메신저 게이트웨이, 로컬 오픈소스 음성 STT, 그리고 Aria와 용연(龍淵) 3D 성역을 원하는 만큼만 켜서 쓰세요.'
            : 'Brain unifies language models, deterministic tools, persistent memory, safety boundaries, and sensory reflex loops inside one local runtime. Enable terminal, web cockpit, 24/7 messaging, offline voice STT, or Aria and the Yongyeon 3D sanctuary as you need them.'}
        </p>

        <p className="site-hero-motto">
          {locale === 'ko'
            ? '“느려도 정교하고 확실해야 한다. 경계가 선명한 시스템만이 오래 살아남는다.”'
            : '“Precision and certainty over speed. Boundaries define integrity.”'}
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

      {/* ── Biomimetic Visual Atlas & 6 Core Engineering Rules ──────────── */}
      <BiomimeticAtlasSection locale={locale} onOpenDoc={onOpenDoc} />

      <div className="site-container"><Divider /></div>

      {/* ── Yongyeon 3D Sanctuary & Interactive Aria Doll Showcase ───────── */}
      <YongyeonDollShowcase locale={locale} onOpenDoc={onOpenDoc} />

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
