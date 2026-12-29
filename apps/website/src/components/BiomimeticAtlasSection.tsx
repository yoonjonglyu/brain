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
      ko: '빨리 넘어가려고 검증을 빼지 않습니다. 파일 패치와 상태 전이는 실행 전후로 직접 확인합니다.',
      en: 'Do not skip verification to save seconds. Check file patches and state transitions before and after running.',
    },
  },
  {
    num: '02',
    title: { ko: 'Two-Zone 복잡성 경계', en: 'Two-Zone Complexity' },
    summary: {
      ko: '상태를 조율하는 Zone A와 상위 문맥을 모르는 원자 도구(Zone B)를 갈라 복잡도가 새지 않게 합니다.',
      en: 'Keep stateful orchestration (Zone A) separate from context-blind atomic tools (Zone B).',
    },
  },
  {
    num: '03',
    title: { ko: '경계막 무결성 · Invariant #6', en: 'Membrane Integrity · #6' },
    summary: {
      ko: '코어 내부는 순수 TypeScript DTO만 주고받습니다. XML 직렬화는 LLM 입출력 경계로만 제한하고 CI에서 검사합니다.',
      en: 'Core modules exchange plain TypeScript DTOs only. XML serialization stays at the LLM wire boundary, enforced in CI.',
    },
  },
  {
    num: '04',
    title: { ko: '검증된 인과와 실패 노출', en: 'Verified Causality' },
    summary: {
      ko: '오류를 덮고 넘어가지 않습니다. 통각(피로 누적)과 고유수용감각(호스트 부하)이 이상 신호를 바로 기록합니다.',
      en: 'Never swallow errors. Nociception fatigue and Proprioception telemetry surface friction as soon as it builds.',
    },
  },
  {
    num: '05',
    title: { ko: '미구현 슬롯 명시 원칙', en: 'Explicit Planned Slots' },
    summary: {
      ko: '자리만 잡아둔 모듈은 구현된 것처럼 적지 않습니다. 문서에 예정 슬롯으로 따로 표시합니다.',
      en: 'Reserved modules stay marked as planned slots in docs until they ship with tests.',
    },
  },
  {
    num: '06',
    title: { ko: '로컬 주권과 명시적 외부 통신', en: 'Local Sovereignty' },
    summary: {
      ko: '세션, 기억, SQLite DB는 전부 기기의 BRAIN_HOME에 남습니다. 클라우드와 원격 연동은 직접 켠 것만 나갑니다.',
      en: 'Sessions, memory, and SQLite databases live in BRAIN_HOME. External traffic runs only for integrations you configure.',
    },
  },
];

export const BiomimeticAtlasSection: React.FC<BiomimeticAtlasSectionProps> = ({
  locale,
  onOpenDoc,
}) => {
  const [view, setView] = useState<AtlasView>('body');
  const [zoomed, setZoomed] = useState<boolean>(false);
  const atlasSrc = view === 'body' ? './biomimetic-body-map.svg' : './biomimetic-brain-map.svg';

  return (
    <section className="site-section" id="architecture">
      <div className="site-container">
        <div className="site-section-head">
          <span className="site-eyebrow">
            <Tag variant="water">0 Cycles · 0 Mutual Pairs · Invariant #6</Tag>
            <span>
              {locale === 'ko'
                ? '생체 모사 아키텍처 & 6대 코어룰'
                : 'Biomimetic Architecture & 6 Core Rules'}
            </span>
          </span>
          <h2 className="site-section-title">
            {locale === 'ko'
              ? '상태 머신과 경계막으로 제어하는\n생체 모사형 하네스'
              : 'A biomimetic harness governed by\nstate machines and hard boundaries'}
          </h2>
          <p className="site-muted" style={{ margin: 0, wordBreak: 'keep-all' }}>
            {locale === 'ko'
              ? '시상(컨텍스트 라우팅), 해마(사실 원장·장기 기억), 편도체(하드라인 가드), 통각(멀티턴 피로 누적계), 고유수용감각(실시간 CPU%·RAM·Disk·GPU·WAL·지연 계측)을 370개 순수 TS 모듈(JS shim 0개·순환 0건·1,000줄 초과 0개·코어 109 + 앱 27(API 9 · 게이트웨이 7 · 콕핏 2 · 라이브 9) 테스트)에 1:1로 대응시켰습니다.'
              : 'Each control layer maps 1:1 to a pure-DAG module across 370 pure TS files (0 JS shims, 0 cycles, 0 files >= 1,000 lines, 109 core + 27 app (9 API, 7 gateway, 2 cockpit, 9 live-control) hermetic suites): Thalamus routing, Hippocampus memory, Amygdala hardline guards, Nociception fatigue sensing, and Proprioception CPU%/RAM/Disk/GPU/WAL/latency telemetry.'}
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
            <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--asharyu-spacing-fine)', flexWrap: 'wrap' }}>
              <Button
                variant="secondary"
                size="sm"
                aria-pressed={zoomed}
                onClick={() => setZoomed((z) => !z)}
              >
                {zoomed
                  ? locale === 'ko' ? '축소 (100%)' : 'Fit (100%)'
                  : locale === 'ko' ? '확대 보기 (160%)' : 'Zoom (160%)'}
              </Button>
              <Button variant="secondary" size="sm" onClick={() => onOpenDoc('architecture')}>
                {locale === 'ko' ? '아키텍처 문서 보기' : 'Architecture docs'}
              </Button>
            </div>
          </div>

          <div
            className={`site-atlas-canvas${zoomed ? ' is-zoomed' : ''}`}
            onClick={() => setZoomed((z) => !z)}
            title={locale === 'ko' ? '클릭하여 다이어그램 확대/축소' : 'Click to toggle diagram zoom'}
          >
            <img
              src={atlasSrc}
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
