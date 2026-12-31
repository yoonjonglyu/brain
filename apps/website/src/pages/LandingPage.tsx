import React, { useState } from 'react';
import { Accordion, Button, Divider, Tag } from 'asharyu-design-react';
import { FAQ_ITEMS, PILLARS, SITE_VERSION, type Locale } from '../data/content';
import { RuntimeDiagram } from '../components/RuntimeDiagram';
import { ReleaseHighlightsSection } from '../components/ReleaseHighlightsSection';
import { BiomimeticAtlasSection } from '../components/BiomimeticAtlasSection';
import { YongyeonDollShowcase } from '../components/YongyeonDollShowcase';
import { SetupConfigurator } from '../components/SetupConfigurator';

interface LandingPageProps {
  locale: Locale;
  onOpenDoc: (slug: string) => void;
}

export const LandingPage: React.FC<LandingPageProps> = ({ locale, onOpenDoc }) => {
  const [copiedCmd, setCopiedCmd] = useState(false);

  const installCmd = 'npm install -g ryuis-brain@2.2.1';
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
            ? '내 PC에서 직접 돌리는\n퍼스널 AGI 하네스'
            : 'A local-first personal AGI\nharness on your machine'}
        </h1>

        <p className="site-hero-subtitle">
          {locale === 'ko'
            ? '동적 KV 인지 방법론 커널, 결정론적 도구, 로컬 SQLite 기억, 승인 경계를 한 런타임에 담았습니다. 독립 분리된 apps/api·게이트웨이·웹 콕핏·Live Control·용연 v0.2.0 중 쓰는 앱만 켜면 됩니다.'
            : 'Brain puts a dynamic KV cognitive methodology kernel, deterministic tools, local SQLite memory, and approval guards in one runtime. Enable only the standalone apps you need: API, Gateway, Cockpit, Live Control, or Yongyeon v0.2.0.'}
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

      <div className="site-container"><Divider /></div>

      {/* ── v2.2.1 Release Highlights & Verified Metrics ─────────────────── */}
      <ReleaseHighlightsSection locale={locale} onOpenDoc={onOpenDoc} />

      <div className="site-container"><Divider /></div>

      {/* ── Three Editorial Architecture Pillars ─────────────────────────── */}
      <section className="site-section-tight">
        <div className="site-container">
          <div className="site-section-head">
            <span className="site-eyebrow">{locale === 'ko' ? '설계 원칙' : 'Design Principles'}</span>
            <h2 className="site-section-title">
              {locale === 'ko'
                ? '경계가 분명해서 오래 유지되는 구조'
                : 'Clear boundaries that stay maintainable'}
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
