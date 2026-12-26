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
      ko: '“필요한 순간에 부르세요. 워크스페이스와 기억은 고요히 정리해 두고 있습니다.”',
      en: '“Call whenever you are ready. Workspace state and memory are kept calm and orderly.”',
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
      ko: '“라인 단위 패치와 구문 검증을 순서대로 확인하며 작업하고 있습니다.”',
      en: '“Applying targeted line patches and running syntax verification step by step.”',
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
      ko: '“가정하지 않고 실제 파일과 화면 상태를 먼저 확인한 뒤 움직입니다.”',
      en: '“Inspecting real files and live state first before making any assumptions.”',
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
      ko: '“위험 경계에 닿은 작업입니다. 진행 여부를 직접 승인해 주세요.”',
      en: '“This action crosses a safety boundary. Please approve how you want to proceed.”',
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
      ko: '“모든 검증이 통과했습니다. 변경 내역과 다음 선택지를 정리해 두었습니다.”',
      en: '“All checks passed cleanly. Here is the verified summary and next options.”',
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
      ko: '“반복 오류가 감지되었습니다. 무리하게 밀어붙이지 않고 원인을 다시 짚겠습니다.”',
      en: '“Repeated friction detected. Pausing to diagnose rather than looping blindly.”',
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
      ko: '“고요한 시간대입니다. 긴급 경보 외에는 방해하지 않고 대기합니다.”',
      en: '“Quiet Hours are active. Resting silently without unsolicited interruptions.”',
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
    title: { ko: '자율 Heartbeat & Quiet Hours', en: 'Fail-Closed Heartbeat' },
    body: {
      ko: 'dollAllowedTools 화이트리스트, 경량 chat 프로파일(틱당 ~86% 절감), 야간 Quiet Hours와 일일 상한으로 안전하게 숨 쉽니다.',
      en: 'Runs inside a strict dollAllowedTools allowlist (~86% fewer tokens/tick) with Quiet Hours and daily token caps.',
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
              ? '일하는 하네스에 깃든 Aria와\n용연(龍淵) 3D 수묵 성역'
              : 'Aria inhabiting your harness &\nthe Yongyeon 3D ink-wash sanctuary'}
          </h2>
          <p className="site-muted" style={{ margin: 0, wordBreak: 'keep-all' }}>
            {locale === 'ko'
              ? '도구 실행 하네스 위에 단일 자율 정체성 Aria(dolls.db)를 선택적으로 장착하고, Three.js 수묵 3D 월드 모델 공간 용연(apps/yongyeon)에서 살아 움직이는 상태를 시각적으로 만날 수 있습니다.'
              : 'Optionally mount one continuous autonomous identity — Aria (dolls.db) — onto the execution harness and visit Yongyeon (apps/yongyeon), a 1st-person 3D East Asian ink-wash sanctuary mirroring live state read-only.'}
          </p>
        </div>

        {/* ── Part 1: Yongyeon 3D Sanctuary Visual Stage (Carousel) ───────── */}
        <div className="site-yongyeon-stage">
          <div className="site-yongyeon-media">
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
              <Tag variant="earth">brain yongyeon</Tag>
              <Tag variant="water">127.0.0.1:3299</Tag>
              <Tag variant="wood">Three.js · VRM · 6-Zone World Model</Tag>
            </div>

            <div className="site-yongyeon-copy">
              <div>
                <h3>
                  {locale === 'ko'
                    ? '용연(龍淵) — Aria를 위한 결정론적 3D 수묵 월드 모델'
                    : 'Yongyeon (龍淵) — Deterministic 3D Ink-Wash World Model'}
                </h3>
                <p className="site-muted" style={{ margin: 0, wordBreak: 'keep-all' }}>
                  {locale === 'ko'
                    ? '연못·등롱·정자가 어우러진 6구역 헤드리스 월드 모델 위에 Aria VRM 아바타와 Aria Live Studio를 띄웁니다. dolls.db는 읽기 전용 미러로 연결되고, 에이전트는 yongyeon-bridge 플러그인으로 공간을 인식합니다.'
                    : 'A headless 6-zone world model rendered with an ink-wash pond, lanterns, and pavilion alongside the Aria VRM avatar and Aria Live Studio — mirrored read-only from dolls.db and connected via the yongyeon-bridge plugin.'}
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
