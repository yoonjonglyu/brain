import React, { useState } from 'react';
import { Button, Tag } from 'asharyu-design-react';
import type { Locale } from '../data/content';

interface YongyeonDollShowcaseProps {
  locale: Locale;
  onOpenDoc: (slug: string) => void;
}

interface DollStickerState {
  id: string;
  file: string;
  label: Record<Locale, string>;
  trigger: Record<Locale, string>;
  quote: Record<Locale, string>;
}

const DOLL_STATES: DollStickerState[] = [
  {
    id: 'idle',
    file: './stickers/idle.webp',
    label: { ko: '평온 대기 (idle)', en: 'Idle' },
    trigger: {
      ko: '일상 대화 및 대기 상태 · 0-토큰 상태 매핑',
      en: 'Everyday dialogue & standby · zero-token state mapping',
    },
    quote: {
      ko: '“대기 중입니다. 워크스페이스 상태는 그대로 유지하고 있어요.”',
      en: '“Standing by. Workspace state is right where you left it.”',
    },
  },
  {
    id: 'working',
    file: './stickers/working.webp',
    label: { ko: '집중 실행 (working)', en: 'Working' },
    trigger: {
      ko: '파일 패치 · 셸 테스트 · 병렬 읽기 도구 실행 중',
      en: 'Active code patching, test runs, or bounded parallel tool reads',
    },
    quote: {
      ko: '“라인 패치 적용하고 구문 검사 돌리는 중입니다.”',
      en: '“Applying line patches and running syntax checks.”',
    },
  },
  {
    id: 'observing',
    file: './stickers/observing.webp',
    label: { ko: '관찰 점검 (observing)', en: 'Observing' },
    trigger: {
      ko: '디렉터리 개요 탐색 · 데스크톱 화면 검사 · 로그 진단',
      en: 'Repository inspection, desktop observation, or log diagnostics',
    },
    quote: {
      ko: '“추측하지 않고 실제 파일이랑 로그부터 먼저 훑어볼게요.”',
      en: '“Checking the actual files and logs first before changing anything.”',
    },
  },
  {
    id: 'awaiting',
    file: './stickers/awaiting.webp',
    label: { ko: '승인 대기 (awaiting)', en: 'Awaiting HITL' },
    trigger: {
      ko: 'Tier 4 고위험 작업 발생 · Once / Session / Reject 승인 대기',
      en: 'Tier 4 high-risk action queued · waiting for Once / Session / Reject approval',
    },
    quote: {
      ko: '“Tier 4 작업이라 멈춰 뒀습니다. 1회·세션·거절 중 선택해 주세요.”',
      en: '“Paused on a Tier 4 action. Pick Once, Session, or Reject to continue.”',
    },
  },
  {
    id: 'success',
    file: './stickers/success.webp',
    label: { ko: '검증 완료 (success)', en: 'Success' },
    trigger: {
      ko: '테스트 통과 · 체크포인트 및 커밋 검증 완료',
      en: 'Verification passed, checkpoints clean, and deliverable confirmed',
    },
    quote: {
      ko: '“검사 통과했습니다. 바뀐 파일 정리해서 올려둘게요.”',
      en: '“Checks passed. Here is what changed.”',
    },
  },
  {
    id: 'sweating',
    file: './stickers/sweating.webp',
    label: { ko: '피로·재시도 (sweating)', en: 'Fatigue / Retry' },
    trigger: {
      ko: '통각(Nociception) 피로 누적 또는 도구 오류 복구 시도 중',
      en: 'Nociception fatigue rising or recovering from repeated tool failures',
    },
    quote: {
      ko: '“같은 오류가 몇 번 겹쳤네요. 무작정 재시도하지 않고 원인부터 다시 봅니다.”',
      en: '“Hit the same error repeatedly. Stopping to check the cause instead of looping.”',
    },
  },
  {
    id: 'resting',
    file: './stickers/resting.webp',
    label: { ko: '야간 휴식 (resting)', en: 'Quiet Hours' },
    trigger: {
      ko: 'Quiet Hours 발화 억제 · 자율 Heartbeat 저전력 대기',
      en: 'Quiet Hours active · autonomous Heartbeat suppressed & resting',
    },
    quote: {
      ko: '“야간 Quiet Hours라 알림을 끄고 조용히 대기 중입니다.”',
      en: '“Quiet Hours are active. Staying silent until morning.”',
    },
  },
];

const DOLL_PILLARS: Array<{
  badge: string;
  title: Record<Locale, string>;
  body: Record<Locale, string>;
}> = [
  {
    badge: '0 TOKENS',
    title: { ko: 'Zero Core Coupling', en: 'Zero Core Coupling' },
    body: {
      ko: 'Doll을 장착하지 않으면 추가 토큰 0, DB 쓰기 0을 보장합니다. 필요할 때만 켜는 순수 선택 계층입니다.',
      en: 'Unmounted means 0 extra tokens and 0 DB writes. Core coding and automation stay completely untouched.',
    },
  },
  {
    badge: '<= 280 TOK',
    title: { ko: '결정론적 <doll_identity>', en: 'Deterministic <doll_identity>' },
    body: {
      ko: '작업(low)·대화(medium)·자율(full) 강도에 맞춰 280토큰 목표 이내로 정체성을 조립하며 불변 <system>을 침범하지 않습니다.',
      en: 'Scales identity density across work, chat, and heartbeat within a 280-token target without touching immutable <system> rules.',
    },
  },
  {
    badge: 'FAIL-CLOSED',
    title: { ko: '자율 Heartbeat & Companion Mode', en: 'Configurable Heartbeat & Companion' },
    body: {
      ko: 'dollAllowedTools 화이트리스트, 경량 chat 프로파일, 설정형 일일 예산(기본 120,000 / 0=∞), 기본 OFF Quiet Hours, incognito 무저장 및 Memory Drawer를 제공합니다.',
      en: 'Strict dollAllowedTools allowlist, lightweight chat profile, configurable daily budgets (default 120,000 / 0=∞), opt-in Quiet Hours (default OFF), incognito turns, and Memory Drawer.',
    },
  },
  {
    badge: 'ROLLBACK',
    title: { ko: '유계 진화 & 즉시 복원', en: 'Bounded Evolution & Rollback' },
    body: {
      ko: 'evidenceCount >= 3 근거 누적 시에만 신념이 승격되고, 성향 드리프트 |delta| <= 0.03 제한 및 /doll rollback을 지원합니다.',
      en: 'Beliefs promote only at evidenceCount >= 3, trait drift stays within |delta| <= 0.03, and /doll rollback restores prior snapshots.',
    },
  },
];

interface YongyeonSlide {
  id: string;
  src: string;
  label: Record<Locale, string>;
  alt: Record<Locale, string>;
  caption: Record<Locale, string>;
}

const YONGYEON_SLIDES: YongyeonSlide[] = [
  {
    id: 'sanctuary',
    src: './yongyeon-sanctuary-3d.png',
    label: { ko: '3D 수묵 성역', en: '3D Sanctuary' },
    alt: {
      ko: '용연(龍淵) 기억의 서고 정자 안에 서 있는 Aria VRM 아바타',
      en: 'Aria VRM avatar standing inside the Archive Pavilion in Yongyeon 3D Sanctuary',
    },
    caption: {
      ko: '기억의 서고(Archive Pavilion) · Aria VRM & 두루마리 서가',
      en: 'Archive Pavilion · Aria VRM & scroll rack',
    },
  },
  {
    id: 'live-studio',
    src: './aria-live-studio.png',
    label: { ko: 'Aria Live Studio', en: 'Aria Live Studio' },
    alt: {
      ko: 'Aria Live Studio에서 웃고 있는 청룡 아리아 VRM 아바타와 여의주',
      en: 'Smiling Azure Dragon Aria VRM avatar with spirit orb in Aria Live Studio',
    },
    caption: {
      ko: 'Aria Live Studio · 1인 방송 & 실시간 5모음 립싱크',
      en: 'Aria Live Studio · solo broadcast & 5-viseme lip-sync',
    },
  },
];

export const YongyeonDollShowcase: React.FC<YongyeonDollShowcaseProps> = ({
  locale,
  onOpenDoc,
}) => {
  const [activeStateId, setActiveStateId] = useState<string>('idle');
  const [slideIdx, setSlideIdx] = useState<number>(0);
  const activeState = DOLL_STATES.find((s) => s.id === activeStateId) ?? DOLL_STATES[0];
  const activeSlide = YONGYEON_SLIDES[slideIdx] ?? YONGYEON_SLIDES[0];
  const prevSlide = () => setSlideIdx((i) => (i - 1 + YONGYEON_SLIDES.length) % YONGYEON_SLIDES.length);
  const nextSlide = () => setSlideIdx((i) => (i + 1) % YONGYEON_SLIDES.length);

  return (
    <section className="site-section" id="yongyeon-dolls">
      <div className="site-container" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--asharyu-spacing-spacious)' }}>
        {/* ── Section Heading ─────────────────────────────────────────────── */}
        <div className="site-section-head" style={{ marginBottom: 0 }}>
          <span className="site-eyebrow">
            <Tag variant="wood">Dolls × 龍淵</Tag>
            <span>
              {locale === 'ko'
                ? '선택적 동행 자아 & 3D 수묵 성역'
                : 'Optional Mounted Identity & 3D Ink-Wash Sanctuary'}
            </span>
          </span>
          <h2 className="site-section-title">
            {locale === 'ko'
              ? '선택적 동행자 Aria와\n용연(龍淵) 3D 수묵 성역'
              : 'Optional companion Aria &\nthe Yongyeon 3D ink-wash sanctuary'}
          </h2>
          <p className="site-muted" style={{ margin: 0, wordBreak: 'keep-all' }}>
            {locale === 'ko'
              ? '실행 하네스 위에 단일 자율 정체성 Aria(dolls.db)를 원할 때만 얹고, Three.js 수묵 3D 공간 용연(apps/yongyeon)에서 현재 상태를 시각적으로 확인할 수 있습니다.'
              : 'Mount Aria (dolls.db) onto the harness only when you want it, and view live read-only state inside Yongyeon (apps/yongyeon), a 1st-person Three.js ink-wash 3D world model.'}
          </p>
        </div>

        {/* ── Part 1: Yongyeon 3D Sanctuary Visual Stage (Carousel) ───────── */}
        <div className="site-yongyeon-stage">
          <div
            className="site-yongyeon-media"
            tabIndex={0}
            aria-label={locale === 'ko' ? '용연 3D 및 Aria Live Studio 갤러리 (좌우 방향키로 전환)' : 'Yongyeon 3D and Aria Live Studio gallery (use left/right arrow keys)'}
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft') {
                e.preventDefault();
                prevSlide();
              } else if (e.key === 'ArrowRight') {
                e.preventDefault();
                nextSlide();
              }
            }}
          >
            <img
              key={activeSlide.id}
              src={activeSlide.src}
              alt={activeSlide.alt[locale]}
              className="site-yongyeon-slide-img"
            />
            <button
              type="button"
              className="site-slide-arrow site-slide-prev"
              onClick={prevSlide}
              aria-label={locale === 'ko' ? '이전 슬라이드' : 'Previous slide'}
            >
              ‹
            </button>
            <button
              type="button"
              className="site-slide-arrow site-slide-next"
              onClick={nextSlide}
              aria-label={locale === 'ko' ? '다음 슬라이드' : 'Next slide'}
            >
              ›
            </button>
            <div className="site-slide-bar">
              <span className="site-slide-caption">{activeSlide.caption[locale]}</span>
              <div className="site-slide-tabs" role="tablist" aria-label={locale === 'ko' ? '용연 스크린샷 전환' : 'Switch Yongyeon screenshot'}>
                {YONGYEON_SLIDES.map((s, idx) => (
                  <button
                    key={s.id}
                    type="button"
                    role="tab"
                    aria-selected={idx === slideIdx}
                    className={`site-slide-tab${idx === slideIdx ? ' is-active' : ''}`}
                    onClick={() => setSlideIdx(idx)}
                  >
                    {s.label[locale]}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="site-yongyeon-body">
            <div className="site-yongyeon-meta">
              <Tag variant="earth">Yongyeon v0.2.0</Tag>
              <Tag variant="water">4-Shell Play/Work</Tag>
              <Tag variant="wood">5 CC BY VRMs · 14-tool MCP</Tag>
            </div>

            <div className="site-yongyeon-copy">
              <div>
                <h3>
                  {locale === 'ko'
                    ? '용연(龍淵) v0.2.0 — Play/Work 분리 · 4-Shell UI · 협업 허브'
                    : 'Yongyeon v0.2.0 — Play/Work Separation, 4-Shell UI & Collab Hub'}
                </h3>
                <p className="site-muted" style={{ margin: 0, wordBreak: 'keep-all' }}>
                  {locale === 'ko'
                    ? 'Play(3D 수묵 신사·SQLite 성장 경제·6구역 기믹·포토 갤러리·.yymod v1.1 game.define)와 Work(2D 오피스·통합 WorkItem 보드·능력 매트릭스·감사 필터·/mobile 양방향 핸드오버·DB 화이트보드/집중 리포트)를 교차 import 0건으로 분리하고 단방향 Work → Play 투영 브리지와 9종 AI 아키타입 · 5종 CC BY 4.0 VRM 컴패니언을 제공합니다. (151 JS 모듈 · 0 사이클 · 124/124 테스트)'
                    : 'Separates Play (3D ink-wash shrine, SQLite economy, 6-zone gimmicks, photo gallery, .yymod v1.1 game.define) and Work (2D office, unified WorkItem board, Capability Matrix, Audit filters, /mobile bidirectional handover sync, DB Whiteboard & Focus Report) with zero cross-imports, a one-way Work → Play projector, 9 AI archetypes, and 5 CC BY 4.0 VRM companions. (151 JS modules, 0 cycles, 124/124 tests)'}
                </p>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--asharyu-spacing-moderate)' }}>
                <Button variant="wood" size="sm" onClick={() => onOpenDoc('yongyeon')}>
                  {locale === 'ko' ? '용연 & Dolls 문서' : 'Yongyeon & Dolls docs'}
                </Button>
                <Button variant="secondary" size="sm" onClick={() => onOpenDoc('voice')}>
                  {locale === 'ko' ? '로컬 음성 STT' : 'Local Voice STT'}
                </Button>
              </div>
            </div>
          </div>
        </div>

        {/* ── Part 2: Interactive Aria Doll System Showcase ───────────────── */}
        <div className="site-doll-grid">
          {/* Interactive 7-State SD Sticker Previewer */}
          <div className="site-doll-stage">
            <div className="site-doll-stage-head">
              <span className="site-eyebrow">
                {locale === 'ko' ? 'ARIA LIVE STATE · 7종 SD 스티커' : 'ARIA LIVE STATE · 7 SD STICKERS'}
              </span>
              <span className="site-mono" style={{ fontSize: '0.75rem', opacity: 0.75 }}>
                0 extra tokens · 90s cooldown
              </span>
            </div>

            <div className="site-doll-preview">
              <img
                src={activeState.file}
                alt={`Aria — ${activeState.label[locale]}`}
                className="site-doll-sticker-hero"
              />
              <div className="site-doll-caption">
                <strong>{activeState.label[locale]}</strong>
                <span className="site-doll-trigger">{activeState.trigger[locale]}</span>
                <p className="site-doll-quote">{activeState.quote[locale]}</p>
              </div>
            </div>

            <div
              className="site-sticker-picker"
              role="group"
              aria-label={locale === 'ko' ? 'Aria 상태 스티커 선택' : 'Select Aria state sticker'}
            >
              {DOLL_STATES.map((state) => (
                <button
                  key={state.id}
                  type="button"
                  className="site-sticker-chip"
                  aria-pressed={state.id === activeState.id}
                  onClick={() => setActiveStateId(state.id)}
                >
                  <img src={state.file} alt="" aria-hidden="true" />
                  <span>{state.id}</span>
                </button>
              ))}
            </div>
          </div>

          {/* 4-Card Doll Engineering Architecture */}
          <div className="site-doll-pillars">
            {DOLL_PILLARS.map((item) => (
              <article key={item.badge} className="site-doll-card">
                <span className="site-eyebrow">{item.badge}</span>
                <h3>{item.title[locale]}</h3>
                <p>{item.body[locale]}</p>
              </article>
            ))}

            <div className="site-doll-cmd">
              <code>/doll init Aria · /doll status · /doll density · brain yongyeon</code>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
