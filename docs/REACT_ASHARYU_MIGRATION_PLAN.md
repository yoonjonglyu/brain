# Asharyu 디자인 시스템 통합 적용 설계서 (Zero-Build Web 권장 · React 19 선택)

> **Status**: **Track A Waves 1–3 완료** (`/mobile`, Web Cockpit, Yongyeon Desktop HUD & Live Studio) — `apps/website`와 동일한 Asharyu 음양오행 디자인 시스템 기준  
> **Target Apps**: `apps/cockpit` (Web Cockpit) · `apps/yongyeon` (Yongyeon `/mobile`, Work Studio, Play/Live HUD)  
> **Reference Packages (npm 검증 완료)**:
> - **Track A (권장 — Zero-Build Web)**: `asharyu-design-web@1.1.0` + `asharyu-design-token@2.1.3`
> - **Track B (선택 — React 19 SPA)**: `asharyu-design-react@1.1.0` (웹사이트 현재 설치 `^1.0.0`) + `asharyu-design-token@2.1.3` (웹사이트 현재 설치 `^2.1.2`)
> **Related Docs**: [Doll · Bot · 용연 통합 설계서](./DOLL_BOT_YONGYEON_UNIFIED_PLAN.md) · [모듈형 i18n 아키텍처](./I18N_ARCHITECTURE.md) · [용연 v2 도메인 분리](./YONGYEON_V2_DOMAIN_ARCHITECTURE.md) · [전체 문서 허브](./README.md)

---

## 1. 두 트랙 비교: 왜 Track A(Zero-Build Web)를 기본 권장하는가

`asharyu-design-web@1.1.0`("Asharyu framework-independent DOM and custom elements")은 `apps/website`에 쓰인 `asharyu-design-react`와 **동일한 29개 컴포넌트 패밀리와 음양오행(`--asharyu-*`) 토큰**을 프레임워크 비의존 커스텀 엘리먼트·CSS로 제공합니다.

| 기준 | **Track A: Zero-Build Web (권장)** | Track B: React 19 + Vite (선택) |
| :--- | :--- | :--- |
| **패키지** | `asharyu-design-web@1.1.0` + `asharyu-design-token@2.1.3` | `asharyu-design-react@1.1.0` + `asharyu-design-token@2.1.3` |
| **빌드 파이프라인** | **불필요** (`./dist/index.es.js` / `./styles.css` 직접 서빙) | Vite 6 + TypeScript 빌드 단계 추가 필요 |
| **기존 앱 호환성** | `apps/cockpit`·`apps/yongyeon`의 Zero-Build ESM 구조 그대로 유지 | 전면 컴포넌트 트리 재작성 또는 점진적 strangler 필요 |
| **번들 스테이징** | `build_workspace.js`가 정적 파일만 복사 (변경 최소) | 앱별 `vite build` → `dist/bundled-apps/*` 스테이징 추가 |
| **3D / 2D 캔버스** | Three.js/VRM·2D Canvas 무수정 공존 | `useRef` 호스트 래퍼 필요 |
| **시각적 일관성** | 웹사이트와 100% 동일 음양오행 토큰·컴포넌트 스타일 | 웹사이트와 100% 동일 |
| **추천 시점** | **즉시 UI/UX 리디자인 착수 시** | 추후 복잡한 클라이언트 라우팅/상태 관리가 필요해질 때 |

### 공통 디자인 토큰 & 로케일 규격
- **테마 전환**: `<html data-theme="light" | "dark">` (양: 월백 / 음: 밤빛)
- **CSS 임포트 순서** (반드시 토큰 CSS 먼저):
  1. `asharyu-design-token/index.css`
  2. `asharyu-design-web/styles.css` (Track A) 또는 `asharyu-design-react/styles.css` (Track B)
  3. 앱 레이아웃 전용 CSS (기하/브레이크포인트/안전영역만 정의, 1,000줄 미만)
- **i18n 저장 키 & 사전**: `localStorage['brain_locale']` + 기존 Pure JSON EN/KO 사전 무손실 재사용 ([cockpit/public/locales/data/](../apps/cockpit/public/locales/data/), [yongyeon i18n/data/](../apps/yongyeon/src/renderers/web-play/i18n/data/))

### Asharyu Mode C 조형 원칙
- **Sharpness**: 구분선 `--asharyu-stroke-weight-sharp`, 주요 경계 `--asharyu-stroke-weight-fine` (포커스 링 가시성 최우선)
- **Void**: 4/8/12/16/24/32/48px 리듬 (`--asharyu-spacing-*`)
- **Typography**: 제목 `--asharyu-font-family-serif` (`Noto Serif KR`), 본문 `--asharyu-font-family-sans` (`Noto Sans KR`), 식별자·버전·코드·수치 `--asharyu-font-family-mono` (`JetBrains Mono`)
- **Nong-dam (농담)**: 평면 여백 + 얇은 선 우선, 필요 시 `--asharyu-elevation-{dam,jung,nong,guk}-muk`
- **Wu Xing (오행)**: 배경/텍스트 semantic background/text, 주요 액션 목(wood), 파괴적 액션 화(fire), 표면 토(earth), 경계 금(metal), 정보 수(water)
- **Radius / Motion**: 패널 `gentle` (8px), 다이얼로그 `smooth` (12px), 아바타 `full`, `prefers-reduced-motion` 준수

---

## 2. Track A 적용법 (`asharyu-design-web@1.1.0` Zero-Build)

`asharyu-design-web@1.1.0`의 npm 검증 exports:
- `.` → `./dist/index.es.js` (ESM) / `./dist/index.umd.js` (UMD)
- `./styles.css` → `./dist/asharyu-design-web.css`
`asharyu-design-token@2.1.3`:
- `./index.css` → `./dist/index.css`

기존 단일 포트 Node 서버(`apps/cockpit/src/server.js`, `apps/yongyeon/src/server/http-server.js`)에서 `/vendor/asharyu/` 경로로 정적 서빙하거나 `node_modules`에서 복사하면 **번들러 없이 즉시 사용** 가능합니다.

```html
<!-- 예시: Zero-Build HTML 엔트리 -->
<link rel="stylesheet" href="/vendor/asharyu/tokens.css" />
<link rel="stylesheet" href="/vendor/asharyu/asharyu-design-web.css" />
<link rel="stylesheet" href="/style.css" />
<script type="module">
  import '/vendor/asharyu/index.es.js';
</script>
<ash-button variant="primary" size="md">실행</ash-button>
```

> **주의**: 비-원시(object/array) props는 HTML 속성 문자열 대신 마운트 후 DOM property 또는 `setProps` API로 전달하고, 커스텀 엘리먼트 이벤트 페이로드는 실제 설치된 빌드에서 1회 확인합니다. 네이티브 폼 접근성이 필요한 경우 토큰 CSS(`--asharyu-*`)를 입힌 시맨틱 HTML 컨트롤(`<button>`, `<input>`, `<select>`, `<dialog>`)을 그대로 조합합니다.

---

## 3. 컴포넌트 패밀리 매핑 (공통 29종)

검증된 Asharyu 29종:
`Box`, `Surface`, `Layout`, `Divider`, `Typography`, `Button`, `Badge`, `Tag`, `Card`, `Avatar`, `Accordion`, `Alert`, `Toast`, `Progress`, `Loading`, `Field`, `Input`, `Textarea`, `Select`, `Checkbox`, `Radio`, `Switch`, `Slider`, `TextField`, `Modal`, `Popover`, `Tooltip`, `Navigation`, `NavigationItem`

### 3.1 Web Cockpit (`apps/cockpit`)

| 기존 바닐라 모듈 / 영역 | Asharyu 매핑 (Web 커스텀 엘리먼트 / React 동일 패밀리) | 비고 |
| :--- | :--- | :--- |
| 셸 / 사이드바 / 탑바 (`index.html`, `cockpit-views.js`) | `Layout`, `Navigation`, `NavigationItem`, `Badge`, `Button` | 탭별 배지·테마·언어 토글 |
| 채팅 / 컴패니언 (`chat-renderer.js`, `companion-ui.js`) | `Surface`, `Card`, `Avatar`, `Tag`, `Textarea`, `Button`, `Loading` | 툴 로그 접기는 `Accordion` |
| Doll / BotRole (`doll-view.js`, `doll-bots-panel.js`) | `Card`, `Badge`, `Tag`, `Progress`, `Switch`, `Divider` | 예산 소진율·연결 헬스·`decision` 배지 |
| 모델 라우팅 (`cockpit-models.js`) | `Select`, `Tag`, `Alert`, `Accordion`, `Tooltip` | `fast`/`decision`/카테고리 정렬 유지 |
| Action Deck / RSI (`cockpit-deck.js`, `cockpit-rsi.js`) | `Card`, `Button`, `Tag`, `Progress`, `Alert`, `Toast` | 비가역 액션은 `Modal` 확인 |
| 설정 / 리소스 모니터 (`companion-settings.js`, `resource-monitor.js`) | `Field`, `Switch`, `Slider`, `Select`, `Progress`, `Checkbox` | 0 무제한 예산 입력 허용 유지 |
| 메모리 / 프로파일 모달 (`modals*.js`) | `Modal`, `Field`, `Input`, `Textarea`, `Checkbox`, `Radio`, `Button` | 키보드 포커스 트랩·Esc 닫기 |
| `apps/cockpit/public/style.css` (3,520줄) | `asharyu-design-token` + 최소 레이아웃 CSS | 1,000줄 미만 모듈화 달성 |

### 3.2 Yongyeon (`apps/yongyeon`)

API 계약은 [apps/yongyeon/src/contracts/api-contracts.d.ts](../apps/yongyeon/src/contracts/api-contracts.d.ts)에 고정되어 있습니다.

| 영역 | Asharyu 매핑 | 사용 계약 |
| :--- | :--- | :--- |
| `/mobile` 3탭 커맨더 (`mobile.html`, `mobile-app.js`) | `Layout`, `Navigation`/`NavigationItem`, `Card`, `Tag`, `Badge`, `Progress`, `Input`, `Button`, `Switch`, `Alert`, `Toast` | `MobileBriefingResponse`, `MobileDispatchRequest`, `MobileCompanionResponse`, `VoiceStatusResponse` |
| Work 오피스 HUD / 존 드로어 (`zone-drawer.js`, `hideout-panel.js`, `feed-panel.js`) | `Surface`, `Card`, `Tag`, `Badge`, `Avatar`, `Accordion`, `Popover`, `Tooltip`, `Progress` | `OfficeProjectionResponse` (`provenance: 'brain-bot-role'` / `'offline'`) |
| 협업 허브 / 모드 관리 / 설정 팝오버 | `Modal`, `Field`, `Input`, `Select`, `Switch`, `Checkbox`, `Slider`, `Divider` | 기존 `/api/work/*`, `/api/mods/*` |
| 3D / 2D 캔버스 (`stage-3d.js`, `canvas-stage.js`, `live-stage.js`) | **엔진 무수정 유지** (Track B 전환 시에만 `useRef` 컨테이너 래핑) | 기존 `EventSource`·Three.js/VRM·2D Canvas 그대로 재사용 |

---

## 4. 단계별 적용 로드맵 (Strangler Fig — 저위험)

1. **Wave 1 (파일럿): Yongyeon `/mobile` 3탭 커맨더** — ✅ 완료 (`4905fc79`)
   - 표면적이 가장 작고 `/api/mobile/*` 타입 계약이 고정되어 있습니다.
   - `asharyu-design-token@2.1.3` + `asharyu-design-web@1.1.0` 정적 벤더 서빙 → 390px / 768px / 1440px, light/dark 대응.
2. **Wave 2: Web Cockpit (`apps/cockpit`) 리스킨 & CSS 다이어트** — ✅ 완료 (`fd8c92be`)
   - 3,520줄 단일 `style.css`를 `--asharyu-*` 토큰 + Asharyu 웹 컴포넌트 + 1,000줄 미만 모듈 CSS(6개 시트)로 교체.
3. **Wave 3: Yongyeon 데스크톱 HUD (Work Studio → Play/Live 오버레이)** — ✅ 완료
   - Three.js/VRM 및 2D Canvas 엔진은 그대로 두고 `style.css`/`styles/tokens.css`/`layout.css`/`popovers.css`/`live.html`/`live.css`에 `--asharyu-*` 토큰 및 통합 `brain_theme` 전환을 적용.
4. **(선택) Track B 전환**: 향후 복잡한 클라이언트 상태/라우팅이 필요해질 때에만 동일 계약(`api-contracts.d.ts`)과 동일 `--asharyu-*` 토큰 위에서 `asharyu-design-react@1.1.0` + React 19 + Vite 6으로 교체.

---

## 5. 빌드·배포 및 품질 게이트

- **오프라인 안전성**: `apps/yongyeon/src/server/routes/static.js`의 `/vendor/*` Three.js/VRM importmap 치환 유지 (`asharyu` 자산도 `/vendor/asharyu/`로 오프라인 서빙).
- **필수 검증 게이트**:
  - `pnpm.cmd audit:i18n --strict` (`parityErrors=0 htmlWarnings=0 ratchetFailures=0`)
  - 모든 수기 `.ts`/`.tsx`/`.js`/`.css` 파일 `< 1,000` 물리 줄
  - `tests/core/architecture-fitness.test.ts` (`sccCount=0`)
  - 기존 HTTP/계약 테스트 전체 PASS
  - Playwright 기반 1440 / 768 / 390px 및 양(light)/음(dark) 시각 검증 (수평 오버플로·대비·포커스 링 확인)
