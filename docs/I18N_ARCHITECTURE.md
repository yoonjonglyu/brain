# Brain 모노레포 모듈형 i18n & Locale 아키텍처 설계서

> **상태:** Phase 0~4 전체 완료 (CI 래칫 활성화 · React 19 · `asharyu-design-react` 이관 대비) · **작성일:** 2026-12-30  
> **대상:** `harness/brain` · `apps/cockpit` · `apps/yongyeon` · `apps/gateway` · `apps/live-control` · `apps/website` (향후 React 통합 웹)  
> **빠른 이동:** [전체 문서 허브](README.md) · [코어 i18n 런타임 명세](../harness/brain/docs/I18N.md) · [용연 v2 도메인 분리 설계](YONGYEON_V2_DOMAIN_ARCHITECTURE.md) · [앱 개요](../apps/README.md) · [공식 웹사이트](../apps/website/README.md)

---

## 1. 현행 모노레포 실측 진단 (2026-12-30 기준)

세부 명령어·상태·UI 요소에서 번역 누락이 반복되는 원인을 전수 실측한 결과, 단순 번역문 부족이 아니라 **4중 파편화 + 저장 키 불일치 + CI 누락 감시 부재**가 근본 원인으로 확인되었다.

| 영역 | 실측 현황 | 핵심 누락 · 결합 지점 |
| :--- | :--- | :--- |
| **Harness CLI 명령어** (`harness/brain/src/commands/`) | **25/25 적용 (`commandsRawOnly=0`)** | Phase 1 완료 (`ingest.ts`는 순수 alias 위임). 6개 모듈 카탈로그(`670` EN/KO 키, HTML 경고 `0`) |
| **Harness 코어 사전** ([`infra/i18n/index.ts`](../harness/brain/src/infra/i18n/index.ts)) | **670키 (6개 모듈)** | `catalogs/{common,cli-core,commands-ops,commands-ai,commands-trust,commands-ext}.ts` |
| **Web Cockpit** ([`apps/cockpit/public/`](../apps/cockpit/README.md)) | **657키 · Pure JSON 3개 네임스페이스 · `viewsWithZeroT=0`** | Phase 2 완료. `locales/data/{core,chat-doll,ops}.{en,ko}.json` → `sync:locales`, HTML 경고 `14 → 0`, `SUPPORTED_LOCALES`/`onLocaleChange`/`formatNumber`/`formatDateTime` 탑재, `static-i18n.js` 신규 셀렉터 `0건` |
| **Yongyeon Web UI** ([`web-play/i18n/`](../apps/yongyeon/src/renderers/web-play/i18n/index.js)) | **759키 · Pure JSON 4개 네임스페이스 · `withI18n=28`, `rawKoOnly=0`** | Phase 3 완료 (`shared=122`, `play=145`, `work=358`, `live-mobile=134` JSON 분리 + `brain_locale` 통일/`yongyeon_lang` 자동 이관 + 전 28개 파일 i18n 전환, `totalRawKoLines 910→421` — 잔여 줄은 서버 HTML 기본 fallback 및 봇 이름 매칭 정규식) |
| **Live Control Web** ([`apps/live-control/web/`](../apps/live-control/README.md)) | **39키 · Pure JSON (`studio.{en,ko}.json`)** | Phase 4 완료. `i18n/{index.js,bundle.generated.js,data/studio.{en,ko}.json}`, `brain_locale` 연동, `live-stream.js` 언어 토글·실시간 라벨 갱신 |
| **Gateway** ([`apps/gateway/src/i18n/`](../apps/gateway/README.md)) | **27키 · `GATEWAY_CATALOG` 중앙화** | Phase 4 완료. `gt(locale, key, params)` 도입(`gatewayLabel` 호환 유지), `daemon`, `gateway-core`, `progress-updater`, `session-queue`, `doll-companion-hook`, Discord/Slack/Telegram 프로바이더 전환 |
| **브라우저 저장 키** | **`brain_locale` 전 앱 통일** | Cockpit · Yongyeon(`yongyeon_lang` 자동 이관) · Live Control · Website(`brain-site-locale` 자동 이관) 전원 `brain_locale` 사용 |

---

## 2. 목표 4계층 아키텍처

현재 무번들러(Zero-build) 웹 앱을 안정적으로 유지하면서도, **향후 React 19 + `asharyu-design-react` + `asharyu-design-token` 전환 시 번역 사전을 100% 재사용**할 수 있도록 4계층으로 설계한다.

```mermaid
flowchart TB
    subgraph L1["Layer 1: Shared Locale Contract"]
        RES["6단계 우선순위 사다리 (명시 -> 세션/brain_locale -> 채널 -> system.locale -> env -> en)"]
        SEP["Presentation Locale vs /locale response 분리 (XML/도구/페르소나 불변)"]
        FMT["Intl 포맷터 (날짜, 숫자, 상대시간, 복수형)"]
        KEY["통합 브라우저 키 brain_locale (레거시 1회 자동 이관)"]
    end

    subgraph L2["Layer 2: Framework-Agnostic Pure Data Catalogs"]
        H_CAT["Harness catalogs/ (common, cli-core, ops, ai, trust, guards)"]
        C_CAT["Cockpit locales/data/ (core, chat-doll, ops JSON)"]
        Y_CAT["Yongyeon i18n/data/ (shared, play, work, live-mobile JSON)"]
        G_CAT["Gateway and Live Control catalogs/"]
    end

    subgraph L3["Layer 3: Code-First Status and Thin Runtime Adapters"]
        ENUM["서버 정규화 코드 반환 (status.enum.*, error.code.*)"]
        VAN["현재: Zero-Build Vanilla Adapter (t(), data-i18n*, onLangChange)"]
        RCT["미래: React 19 Adapter (I18nProvider, useI18n, useT(ns))"]
    end

    subgraph L4["Layer 4: Automated Audit Gate"]
        AUD["scripts/audit-i18n.mjs (pnpm run audit:i18n)"]
    end

    L1 --> L2
    L2 --> ENUM
    ENUM --> VAN
    ENUM --> RCT
    L2 --> AUD
```

### 핵심 설계 불변식
1. **네임스페이스 키 규약 (`<domain>.<feature>.<item>`)**:
   - 예: `common.action.save`, `status.enum.working`, `a11y.closeModal`, `cmd.status.header`, `cockpit.resources.cpu`, `yy.play.jade.balance`, `yy.work.dag.title`.
   - `en` / `ko` 100% 패리티를 우선 강제하되, 런타임과 스키마는 `SUPPORTED_LOCALES` 기반으로 향후 언어 확장에 열려 있다.
2. **Presentation Locale ↔ Model Response Locale 완전 분리**:
   - UI·CLI 출력 언어는 `brain_locale` / 세션 표시 로케일 / `system.locale`을 따르며, LLM 답변 언어는 오직 `/locale response en|ko|auto` 명시 설정 또는 사용자의 현재 발화 언어만 따른다.
   - XML 태그, 도구 이름/인자, 페르소나 원문 프롬프트, 코드, 인용문은 절대 번역하지 않는다.
3. **Code-First 상태 계약**:
   - API·커널·게이트웨이는 `"작업 중"` 같은 번역문을 하드코딩해 내려보내지 않고, 정규화 상태 코드(`working`, `needs_approval`, `connected`, `stale`, `guard`)와 구조화 파라미터를 내려보내 각 클라이언트가 `t('status.enum.' + code)`로 렌더링한다.
4. **통일된 브라우저 저장 키 (`brain_locale`)**:
   - Cockpit · Yongyeon · Live Control · 향후 React 앱은 모두 `brain_locale`을 표준 키로 사용한다.
   - 기존 `yongyeon_lang`(Yongyeon) 및 `brain-site-locale`(Website)는 최초 로드 시 값이 있으면 `brain_locale`로 1회 자동 이관한다.
   - 문서 루트는 항상 `<html lang="ko|en">` 및 `<html data-theme="light|dark">` 표준 속성을 유지한다.

---

## 3. React 19 + `asharyu-design-react` 이관 대비 설계 규약

지금 당장 React로 전환하지 않더라도, 아래 4가지 규약을 Phase 1~3부터 지키면 추후 **번역문 재작업 0건**으로 디자인 시스템 기반 React 앱에 그대로 연결할 수 있다.

1. **사전은 프레임워크 비종속 순수 데이터(Pure JSON / Plain Object)**
   - 사전 파일 안에 `window`, `document`, `localStorage`, React import, JSX를 절대 넣지 않는다.
   - `apps/cockpit/public/locales/data/*.json`과 `apps/yongyeon/src/renderers/web-play/i18n/data/*.json`은 오늘 무번들러 어댑터가 `fetch`/로드하고, 추후 React/Vite에서는 `import`로 바로 번들링한다.
2. **번역 문자열 내 HTML 태그 금지**
   - `<strong>`, `<br>`, `<code>` 등을 번역 문자열에 넣지 않고 순수 텍스트 + `{placeholder}` 치환만 허용한다.
   - React JSX에서는 안전하게 컴포넌트로 조합하므로 `dangerouslySetInnerHTML`이 필요 없다.
3. **CSS 셀렉터 기반 DOM 패치 동결 (`static-i18n.js` 확장 금지)**
   - 기존 `static-i18n.js`는 유지하되 신규 키는 절대 추가하지 않는다.
   - 신규/수정 코드는 항상 `t('ns.key', params)` 또는 표준 `data-i18n*` 속성만 사용하고, `onLangChange()` 이벤트로 열린 팝오버·드로어·캔버스를 즉시 리렌더한다.
4. **디자인 시스템 공용 네임스페이스 고정**
   - `asharyu-design-react` 공용 컴포넌트(Button, Modal, Badge, Table, EmptyState, Toast)에 1:1 매핑되도록 `common.action.*`, `common.state.*`, `status.enum.*`, `a11y.*` 네임스페이스를 공통 규격으로 유지한다.

### 목표 React 어댑터 계약 (추후 교체 지점 — 사전 변경 0건)

```ts
// 프레임워크 비종속 코어 (Vanilla / React 공용)
export interface I18nCore {
  locale: 'en' | 'ko';
  t: (key: string, params?: Record<string, string | number>) => string;
  formatNumber: (value: number, opts?: Intl.NumberFormatOptions) => string;
  formatDate: (value: Date | number | string, opts?: Intl.DateTimeFormatOptions) => string;
}

// React + asharyu-design-react 이관 시 추가할 얇은 래퍼 예시
// <I18nProvider catalogs={catalogs} storageKey="brain_locale">
//   <App />
// </I18nProvider>
// const t = useT('cockpit.resources'); // t('cpu') -> 'cockpit.resources.cpu'
```

---

## 4. 앱별 모듈화 디렉터리 구조

```text
harness/brain/src/infra/i18n/
├── index.ts                  # resolveLocale, withLocale(AsyncLocalStorage), translate, Intl helpers
├── session-locale.ts         # 세션·채널·설정 로케일 해석
└── catalogs/                 # 도메인별 분할 사전 (Phase 1)
    ├── common.ts             # common.action.*, status.enum.*, a11y.*
    ├── cli-core.ts           # welcome, help, prompt, session, /status, /info
    ├── commands-ops.ts       # doctor, backup, update, gateway, desktop, workspace
    ├── commands-ai.ts        # model, budget, compact, memory, skill, mcp, plugin, task, council
    ├── commands-trust.ts     # approval, receipt, identity, rsi, sandbox, doll
    └── guards-engine.ts      # guard.*, error.*, prompt.directive.*

apps/cockpit/public/locales/
├── data/                     # Pure JSON (React 이관 시 그대로 import) (Phase 2)
│   ├── core.{en,ko}.json
│   ├── chat-doll.{en,ko}.json
│   └── ops.{en,ko}.json      # Bento, Live Inspector, RSI, Resource Monitor
├── en.js                     # 호환 로더
└── ko.js                     # 호환 로더

apps/yongyeon/src/renderers/web-play/i18n/
├── index.js                  # brain_locale 통합(yongyeon_lang 이관) + onLangChange() + applyI18n()
└── data/                     # Yongyeon v2 도메인 1:1 정합 Pure JSON (Phase 3)
    ├── shared.{en,ko}.json
    ├── play.{en,ko}.json     # 3D 신사, 모드, 게임, 성장, 포토부스
    ├── work.{en,ko}.json     # 2D 오피스, 작업 보드/DAG, 협업실, 컴퍼니 운영
    └── live-mobile.{en,ko}.json

apps/live-control/web/i18n/   # Phase 4
apps/gateway/src/i18n/        # Phase 4
scripts/audit-i18n.mjs        # Phase 0 (전 워크스페이스 패리티·커버리지·HTML 태그 감사기)
```

---

## 5. 단계별 실행 로드맵 및 검증 게이트

| 단계 | 범위 | 완료 기준 (검증 게이트) |
| :--- | :--- | :--- |
| **Phase 0 (완료)** | 본 설계서(`docs/I18N_ARCHITECTURE.md`) + 상호 링크 + [`scripts/audit-i18n.mjs`](../scripts/audit-i18n.mjs) (`pnpm run audit:i18n`) | 전 앱 기준선 자동 계측, EN/KO 키 패리티·`{param}`·HTML 태그 검증 동작 |
| **Phase 1 (완료)** | Harness `src/infra/i18n/catalogs/` (6개 모듈) 구축 + 미적용 21개 커맨드 전체 및 `cli/main.ts --help` 전면 전환 | CLI 커맨드 **25/25** 다국어 적용 (`commandsRawOnly=0`, `ingest.ts`는 순수 alias 위임), `cli-locale.test.ts` 통과, `audit:i18n` 통과 |
| **Phase 2 (완료)** | Cockpit `locales/data/` Pure JSON 분할 + `t()=0`인 6개 핵심 뷰(`cockpit-views`, `cockpit-inspector`, `cockpit-rsi`, `resource-monitor`, `companion-ui`, `store`) + `modals-memory/profiles` 전환 + HTML 태그 경고 `14 → 0` + `onLocaleChange()` 리렌더 | **657키 100% EN/KO 패리티**, `htmlWarnings=0`, `viewsWithZeroT=0`, `cockpit-assets.test.mjs` Pure-JSON/sync/runtime 검증 통과, `static-i18n.js` 신규 셀렉터 **0건** |
| **Phase 3A (완료)** | Yongyeon `i18n/{index.js,bundle.generated.js,data/*.json}` 4개 네임스페이스(`shared`, `play`, `work`, `live-mobile`) 분할 + `brain_locale` 통일(`yongyeon_lang` 자동 이관) + Live/Mobile(`live.html`, `live-app.js`, `mobile.html`) + Work/Office/Collab(`company-ops-popover`, `office-popovers`, `collab-hub`, `collab-rooms-view`, `collab-dag-view`, `office2d/*`) 전환 | **492키 100% EN/KO 패리티**, `htmlWarnings=0`, `rawKoOnly 24→14`, `totalRawKoLines 910→661`, `tests/i18n.test.mjs` 및 `test:yongyeon` 전체 통과 |
| **Phase 3B (완료)** | Yongyeon 잔여 `rawKoOnly=14` 파일 전체(`zone-drawer.js`, `mods-panel.js`, `coop-game-hud.js`, `ui/chat-voice-controller.js`, `ui/avatar-controller.js`, `avatars/agent-archetypes.js`, `app.js`, `ui/state.js`, `stage3d/*`, `mod-play-hud.js`, `canvas-stage.js`) 전환 | **759키 100% EN/KO 패리티**, `htmlWarnings=0`, **`rawKoOnly=0`** (`withI18n=28`), `totalRawKoLines 910→421`, `test:yongyeon` 전체 통과 |
| **Phase 4 (완료)** | Live Control `web/i18n/` Pure-JSON 도입 + Gateway `src/i18n/catalog.ts` 중앙화(`gt()`) + Website `brain-site-locale` → `brain_locale` 자동 이관 + `audit:i18n` CI 래칫(`.github/workflows/ci.yml`) 잠금 | 전 5개 표면(`harness`, `cockpit`, `yongyeon`, `live-control`, `gateway`) **`parityErrors=0`, `htmlWarnings=0`, `ratchetFailures=0`**, CI `typecheck` 잡 편입 완료 |
