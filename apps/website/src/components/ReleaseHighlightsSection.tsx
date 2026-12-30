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
            <span>{locale === 'ko' ? '이번 릴리스의 핵심 변화' : "What's New in This Release"}</span>
          </span>
          <h2 className="site-section-title">
            {locale === 'ko'
              ? '인지 방법론, 독립 앱 분리,\n용연 v0.2.0까지 한 번에'
              : 'Cognitive methodology, standalone apps,\nand Yongyeon v0.2.0'}
          </h2>
          <p className="site-muted" style={{ margin: 0, wordBreak: 'keep-all' }}>
            {locale === 'ko'
              ? 'Brain v2.2.0은 동적 Key-Value 인지 방법론 커널 v1, 2단계 기억 다이어트, 독립 앱 분리, 모듈형 i18n(CI 래칫), 용연 v0.2.0 Play/Work 도메인 분리를 실측 검증된 기준선으로 묶었습니다.'
              : 'Brain v2.2.0 consolidates the dynamic Key-Value Cognitive Methodology Kernel v1, Tier 2 Memory Diet, extracted standalone apps, modular i18n with CI ratchets, and Yongyeon v0.2.0 Play/Work separation.'}
          </p>
        </div>

        <div className="site-metrics-strip" role="list" aria-label={locale === 'ko' ? '검증된 v2.2.0 지표' : 'Verified v2.2.0 metrics'}>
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
