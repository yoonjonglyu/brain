import React from 'react';
import { Button, Tag } from 'asharyu-design-react';
import { RELEASE_HIGHLIGHTS, SITE_VERSION, VERIFIED_METRICS, type Locale } from '../data/content';

interface ReleaseHighlightsSectionProps {
  locale: Locale;
  onOpenDoc: (slug: string) => void;
}

export const ReleaseHighlightsSection: React.FC<ReleaseHighlightsSectionProps> = ({
  locale,
  onOpenDoc,
}) => {
  return (
    <section className="site-section" id="whats-new">
      <div className="site-container">
        <div className="site-section-head">
          <span className="site-eyebrow">
            <Tag variant="earth">{SITE_VERSION}</Tag>
            <span>{locale === 'ko' ? '이번 릴리스의 핵심 변화' : "Release & Verified Baseline"}</span>
          </span>
          <h2 className="site-section-title">
            {locale === 'ko'
              ? '인지 방법론, 독립 앱 분리,\n용연 v0.2.0까지 한 번에'
              : 'Cognitive methodology, standalone apps,\nand Yongyeon v0.2.0'}
          </h2>
          <p className="site-muted" style={{ margin: 0, wordBreak: 'keep-all' }}>
            {locale === 'ko'
              ? 'Brain v2.2.2에는 Action Deck, Dolls R1–R7, 컴패니언 모드, 음성 자동 설치, 클린 업데이트, 다중 프로바이더 모델 라우팅이 들어갔습니다. 이후 개발 브랜치에서는 로컬 Ollama 보정, System 1 판단 모델, 모바일 3탭 커맨더(/mobile), Gateway /bot, Asharyu 웹 테마 적용을 이어서 마쳤습니다.'
              : 'Brain v2.2.2 ships Action Deck, Dolls R1–R7, Companion Mode, voice auto-install, Clean Update, and multi-provider model routing. Recent work adds local Ollama agent-loop fixes, System 1 decision routing, the /mobile 3-tab Commander, Gateway /bot, and Asharyu Web theming.'}
          </p>
        </div>

        <div className="site-metrics-strip" role="list" aria-label={locale === 'ko' ? '검증된 기준 지표' : 'Verified baseline metrics'}>
          {VERIFIED_METRICS.map((metric) => (
            <div key={metric.label.en} className="site-metric-tile" role="listitem">
              <strong className="site-metric-value site-mono">{metric.value}</strong>
              <span className="site-metric-label">{metric.label[locale]}</span>
              <span className="site-metric-detail">{metric.detail[locale]}</span>
            </div>
          ))}
        </div>

        <div className="site-highlights-grid">
          {RELEASE_HIGHLIGHTS.map((item) => (
            <article key={item.id} className="site-highlight-card">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--asharyu-spacing-fine)' }}>
                <Tag variant={item.variant}>{item.tag}</Tag>
              </div>
              <h3>{item.title[locale]}</h3>
              <p>{item.summary[locale]}</p>
              <div style={{ marginTop: 'auto' }}>
                <Button variant="secondary" size="sm" onClick={() => onOpenDoc(item.docSlug)}>
                  {locale === 'ko' ? '자세히 보기' : 'Read guide'}
                </Button>
              </div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
};
