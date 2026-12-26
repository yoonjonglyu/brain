import React, { useState } from 'react';
import { Button, Tag } from 'asharyu-design-react';
import type { Locale } from '../data/content';

interface BiomimeticAtlasSectionProps {
  locale: Locale;
  onOpenDoc: (slug: string) => void;
}

type AtlasView = 'body' | 'brain';

const CORE_RULES: Array<{
  num: string;
  title: Record<Locale, string>;
  summary: Record<Locale, string>;
}> = [
  {
    num: '01',
    title: { ko: '느려도 정교하고 확실하게', en: 'Precision Over Speed' },
    summary: {
      ko: '속도를 위해 검증을 건너뛰지 않습니다. 모든 상태 전이와 파일 변경은 결정론적으로 검증합니다.',
      en: 'Never trade verification for haste. Every state transition and patch is deterministically checked.',
    },
  },
  {
    num: '02',
    title: { ko: 'Two-Zone 복잡성 경계', en: 'Two-Zone Complexity' },
    summary: {
      ko: '조율 계층(Zone A)과 문맥 무지 원자 도구(Zone B)를 분리해 시스템 복잡도가 번지지 않게 막습니다.',
      en: 'Isolate orchestration (Zone A) from context-blind atomic tools (Zone B) so complexity stays bounded.',
    },
  },
  {
    num: '03',
    title: { ko: '경계막 무결성 · Invariant #6', en: 'Membrane Integrity · #6' },
    summary: {
      ko: '내부 계통은 순수 TypeScript DTO만 유통하고 XML 직렬화는 LLM 경계에서만 수행하며 CI로 잠급니다.',
      en: 'Internal modules pass pure TypeScript DTOs only; XML lives strictly at the LLM wire boundary, locked in CI.',
    },
  },
  {
    num: '04',
    title: { ko: '검증된 인과와 실패 노출', en: 'Verified Causality' },
    summary: {
      ko: '조용한 실패를 금지하고, 통각(피로 누적)·고유수용감각(호스트 부하)으로 이상 징후를 즉시 드러냅니다.',
      en: 'No silent failures — Nociception fatigue and Proprioception telemetry surface anomalies immediately.',
    },
  },
  {
    num: '05',
    title: { ko: '미구현 슬롯 명시 원칙', en: 'Explicit Planned Slots' },
    summary: {
      ko: '설계상 자리만 잡아둔 기능은 구현 완료로 포장하지 않고 문서에 예정 슬롯으로 투명하게 구분합니다.',
      en: 'Reserved architectural slots are documented transparently rather than disguised as shipped features.',
    },
  },
  {
    num: '06',
    title: { ko: '로컬 주권과 명시적 외부 통신', en: 'Local Sovereignty' },
    summary: {
      ko: '모든 기억·세션·DB는 사용자 기기의 BRAIN_HOME에 머물며, 외부 연동은 명시적 설정 시에만 동작합니다.',
      en: 'Sessions, memory, and SQLite state stay in BRAIN_HOME; external calls occur only when explicitly configured.',
    },
  },
];

export const BiomimeticAtlasSection: React.FC<BiomimeticAtlasSectionProps> = ({
  locale,
  onOpenDoc,
}) => {
  const [view, setView] = useState<AtlasView>('body');

  return (
    <section className="site-section" id="architecture">
      <div className="site-container">
        <div className="site-section-head">
          <span className="site-eyebrow">
            <Tag variant="water">v1.2 · Invariant #6</Tag>
            <span>
              {locale === 'ko'
                ? '생체 모사 아키텍처 & 6대 코어룰'
                : 'Biomimetic Architecture & 6 Core Rules'}
            </span>
          </span>
          <h2 className="site-section-title">
            {locale === 'ko'
              ? '프롬프트 래퍼가 아닌\n살아있는 신경계처럼 설계된 하네스'
              : 'Engineered like a living nervous system,\nnot an ad-hoc prompt wrapper'}
          </h2>
          <p className="site-muted" style={{ margin: 0, wordBreak: 'keep-all' }}>
            {locale === 'ko'
              ? '시상(컨텍스트 라우팅), 해마(사실 원장·장기 기억), 편도체(Zero-Trust 가드), 통각(멀티턴 피로 누적계), 고유수용감각(CPU/RAM/WAL/지연 계측)을 실제 TypeScript 모듈과 1:1로 대응시킵니다.'
              : 'Deterministic subsystems map 1:1 to human physiology — Thalamus routing, Hippocampus memory, Amygdala hardline guards, Nociception fatigue sensing, and Proprioception host telemetry.'}
          </p>
        </div>

        <div className="site-atlas-frame">
          <div className="site-atlas-bar">
            <div className="site-segmented" role="group" aria-label={locale === 'ko' ? '아틀라스 보기 전환' : 'Switch atlas diagram'}>
              <button
                type="button"
                className="site-atlas-tab"
                aria-pressed={view === 'body'}
                onClick={() => setView('body')}
              >
                {locale === 'ko' ? '전신 계통 1:1 모형도' : 'Full-Body Physiology Map'}
              </button>
              <button
                type="button"
                className="site-atlas-tab"
                aria-pressed={view === 'brain'}
                onClick={() => setView('brain')}
              >
                {locale === 'ko' ? '뇌 17개 부위 해부도' : '17-Region Neuroanatomy Map'}
              </button>
            </div>
            <Button variant="secondary" size="sm" onClick={() => onOpenDoc('architecture')}>
              {locale === 'ko' ? '아키텍처 문서 보기' : 'Architecture docs'}
            </Button>
          </div>

          <div className="site-atlas-canvas">
            <img
              src={view === 'body' ? './biomimetic-body-map.svg' : './biomimetic-brain-map.svg'}
              alt={
                view === 'body'
                  ? locale === 'ko'
                    ? 'Brain Harness 인체 전신 계통 1:1 모형도'
                    : 'Brain Harness Biomimetic Full-Body Map'
                  : locale === 'ko'
                    ? 'Brain Harness 뇌 17개 부위 1:1 해부도'
                    : 'Brain Harness 17-Region Neuroanatomy Map'
              }
            />
          </div>

          <p className="site-atlas-caption">
            {view === 'body'
              ? locale === 'ko'
                ? '전신 계통 모형도 — 감각 입력, 중추 제어(Zone A), 원자 도구 실행(Zone B), 통각 피로 누적계 및 고유수용감각 반사 회로를 한눈에 보여줍니다.'
                : 'Full-Body Physiology Map — sensory ingress, Zone A orchestration, Zone B atomic execution, Nociception fatigue, and Proprioception reflex loops.'
              : locale === 'ko'
                ? '뇌 17개 부위 해부도 — 전전두엽(플래너), 시상(라우터), 해마(FactLedger·벡터 기억), 편도체(하드라인 가드), 소뇌(정밀 패처)의 1:1 모듈 매핑.'
                : '17-Region Neuroanatomy Map — 1:1 module alignment across Prefrontal Cortex, Thalamus, Hippocampus, Amygdala, and Cerebellum.'}
          </p>
        </div>

        <div className="site-rules-grid">
          {CORE_RULES.map((rule) => (
            <article key={rule.num} className="site-rule-card">
              <span className="site-eyebrow">RULE {rule.num}</span>
              <h3>{rule.title[locale]}</h3>
              <p>{rule.summary[locale]}</p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
};
