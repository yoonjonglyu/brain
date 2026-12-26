# 용연(龍淵) Mod Platform — 설계 초안 v0.1

> 작성일: 2026-12-27 · 상태: 제안(RFC), 미구현 · 기준: Brain main `5f05c4e`
> 목적: 용연을 AI 동행·버추얼 오피스에 게임성을 더하는 개인 성역으로 발전시키고, 사용자가 직접 제작한 모드와 공식 유료 콘텐츠를 안전하게 확장한다.
> 류의 기획을 바탕으로 GPT Dot 메리(AI)가 설계 초안을 정리했다.

## 1. 제품 방향 및 범위

Brain은 무료 오픈소스 하네스로 유지한다. 용연 역시 기본 성역, Aria와의 대화·작업, 모드 로더와 제작 규격은 무료로 제공한다. 유료화 대상은 기본 기능의 인위적인 잠금이 아니라 새로운 공간, 캐릭터·외형, 모션, 시나리오·퀘스트, 독립 창작물 및 운영 편의 서비스다.

기본 루프: **성역 방문 → 함께 할 활동 선택 → 짧은 도전/상호작용 → 결과·보상 → 성역 꾸미기/새 활동 발견**. 작업 성공은 실제 브레인 이벤트로 시각화하되 게임 진행과 실제 작업의 권한·실패·보상은 분리한다. 게임 플레이 없이 기존 업무 기능을 쓸 수 있어야 한다. 연속 접속 강요·감정적 압박·확률형 구매를 사용하지 않는다.

| 모드 그룹 | 콘텐츠 예시 | 초기 범위 |
| --- | --- | --- |
| World | 산사, 별빛 도서관, 비경 탐험, 버추얼 오피스 | 데이터형 구역/장식 |
| Avatar & Motion | VRM/GLB 캐릭터·의상·표정·모션 팩 | 로컬 자산 및 프리셋 |
| Story & Quest | 짧은 에피소드, 선택지, 다회차 도전, 퀘스트 | 제한된 상태 머신 |
| Social & Activity | 방문자, 협동 의식, 함께 공부/작업 | 로컬 동행부터, 외부 방문은 별도 승인 |
| Game Rules | 새 미니게임·보상 규칙 | 허용된 선언형 규칙만; 임의 코드는 후속 RFC |

**첫 버티컬 슬라이스:** 무료 샘플 '달빛 정원' + 유료 후보 '청옥 서원' (가칭). 같은 규격으로 설치하며, 서원은 독립 창작 배경, 소품, NPC 대화, 3단계 짧은 퀘스트를 제공한다. 결제 없이 테스트용 잠금/구매 권한 fixture로 end-to-end 확인한다. 유료 콘텐츠는 실제 판매 전 제3자 저작물 및 라이선스 검토가 필요하다.

## 2. 현재 코드와 통합 위치

현재 앱은 [용연 아키텍처](YONGYEON_ARCHITECTURE.md), [버추얼 오피스](YONGYEON_VIRTUAL_OFFICE.md)의 구조를 유지한다.

- `apps/yongyeon/src/kernel/world-kernel.js`, `rules.js`, `seed.js`: 결정론적 세계 커널 및 기존 규칙.
- `apps/yongyeon/src/store/sqlite-store.js`: 이벤트/스냅샷/롤아웃과 원자적 전이 저장(`expectedSeq` 검사).
- `apps/yongyeon/src/server/http-server.js`: 루프백 HTTP/SSE, 아바타 및 세계 액션. Host/Origin 검증을 유지한다.
- `apps/yongyeon/src/renderers/`: 기존 Three.js, Canvas 폴백 및 VRM 렌더링에 콘텐츠만 공급.
- `plugins/yongyeon-bridge`: 루프백·Aria 한정 도구. 모드가 이를 통해 신규 하네스 권한을 얻지 못한다.
- `plugins/sdk`: GPL-3.0-or-later인 하네스 플러그인 SDK. 용연 데이터 모드의 실행 엔진으로 재사용하지 않는다.

아래는 **추가 제안 구조**다. 초기에는 앱 내부 모듈로 유지하고 실제 외부 제작자가 생긴 뒤 공개 SDK/CLI로 분리한다. 기존 하네스 수정과 복잡한 VM 도입을 피한다.

```text
apps/yongyeon/
  src/mods/
    manifest.js       # schemaVersion 검증, 규격/호환성
    package-reader.js # ZIP 제한, 경로 검증, 해시, 서명
    registry.js       # 설치 목록, 활성화/비활성화, 버전 고정
    resolver.js       # 선언 ID 충돌, 의존성/콘텐츠 해석
    capabilities.js  # 허용 범위, owner consent
    commands.js      # 검증된 데이터 → 기존 커널 액션
    assets.js        # 읽기 전용 해시 기반 에셋 URL
  tests/mods.test.mjs
  examples/mods/moon-garden/
docs/YONGYEON_MOD_PLATFORM_RFC.md
```

```mermaid
flowchart LR
  Pack["로컬 .yymod / 공식 카탈로그"] --> Check["검증·리뷰·동의"]
  Check --> Registry["설치 레지스트리 + 고정 해시"]
  Registry --> Resolve["허용된 데이터 해석"]
  Resolve --> World["기존 World Kernel / Event Store"]
  Resolve --> Asset["격리된 정적 에셋"]
  World --> View["WorldViewModel / SSE"]
  Asset --> View
  Bridge["Brain bridge: 기존 권한만"] --> World
  Store["향후 구매 권한(테스트 adapter부터)"] -. 다운로드 승인 .-> Check
```

## 3. Mod Pack 규격 (v1 제안)

`.yymod`는 ZIP 호환 컨테이너. UTF-8 `manifest.json`, 콘텐츠 JSON과 허용된 정적 에셋만 포함한다. JS/TS/WASM/HTML/쉘/네이티브 바이너리, 임의 URL·원격 스크립트, 실행 후크는 v1에서 금지한다. 3D 파일의 외부 URI/스크립트 확장도 금지한다.

```json
{
  "schemaVersion": 1,
  "id": "ryuislabs.moon-garden",
  "version": "0.1.0",
  "title": "달빛 정원",
  "kind": ["world", "quest"],
  "engineApi": "1",
  "requires": [],
  "author": "Ryuislabs",
  "license": {
    "content": "CC-BY-4.0",
    "notice": "LICENSE.txt",
    "provenance": "PROVENANCE.json"
  },
  "rating": "general",
  "capabilities": ["world.zone.add", "quest.define", "asset.render"],
  "entry": "content/world.json",
  "files": [
    { "path": "content/world.json", "sha256": "<64 hex>", "bytes": 1024 },
    { "path": "assets/garden.glb", "sha256": "<64 hex>", "bytes": 2048 }
  ]
}
```

위 예시는 설명용이며 해시·크기는 실제 패키징 단계에서 생성한다. manifest 자체 및 라이선스/출처 파일까지 무결성 검증 대상에 포함한다. ID는 소문자 reverse-DNS 형태, semver 고정. 파일은 정규화된 상대 경로만. 작품의 유명 캐릭터 이름·상표·모델·목소리는 원저작권 및 이용허락 확인 없이 출시하지 않는다.

### 선언형 퀘스트 예시

```json
{
  "id": "ryuislabs.moon-garden:lantern",
  "start": "greet",
  "steps": [
    { "id": "greet", "trigger": "interact", "target": "ryuislabs.moon-garden:guide", "next": "light" },
    { "id": "light", "trigger": "interact", "target": "ryuislabs.moon-garden:lantern", "next": "return" },
    { "id": "return", "trigger": "interact", "target": "ryuislabs.moon-garden:guide", "reward": "ryuislabs.moon-garden:jade-lantern" }
  ]
}
```

상태 머신은 고정된 연산자와 유한 단계/전이 수, 명시적 조건·이벤트만 사용한다. LLM 대화는 데이터/캐릭터 표현으로 취급하고 시스템 명령이나 도구 실행으로 연결하지 않는다. 보상은 게임 내 수집물이며 결제 가능한 화폐/실제 권한과 분리한다.

## 4. 설치 수명주기와 데이터 보존

설치 흐름: import → 임시 스테이징 → 검증 → 위험·권한·호환성 미리보기 → 사용자의 확정 → 원자적 설치 → 활성화(별도 선택) → 월드에서 적용. 설치만으로 실행/외부 접속/권한 변경이 발생하지 않아야 한다.

- 저장 위치(제안): `<BRAIN_DATA_DIR>/yongyeon/mods/`의 content-addressed blob + registry. 앱 코드를 수정하거나 기존 `avatars/`를 덮어쓰지 않는다.
- `mod_installs`(id/version/digest/status), `world_mod_pins`(world/id/version/digest), `mod_state`(world/id/schema/data), `mod_events`(활성화·비활성화·마이그레이션)을 앱 DB에 추가한다. 구매 권한은 게임 저장과 별도.
- 런타임 레지스트리는 ID/버전/해시 기준으로 해석하고, 에셋 URL은 파일 해시를 사용한다. 유실 또는 비활성 모드의 객체는 placeholder로 표시; 원본 progression은 보존한다.
- 적용 시 `expectedSeq` + 트랜잭션을 사용하며, world event에 모드 버전/해시/규칙 버전을 기록한다. 동일 입력·seed·pin에 동일 결과. 시뮬레이션은 실제 모드 데이터나 구매 권한을 쓰지 않는다.
- 업데이트: 새 버전을 별도로 다운로드/검증하고 영향을 안내한 뒤 world pin 전환. 상태 마이그레이션은 허용된 필드 rename/default 같은 선언적 연산만. 이전 버전과 상태 백업을 유지해 롤백 가능.
- 삭제는 기본적으로 비활성화 및 참조 없는 파일 정리. 세이브를 파괴하는 완전 삭제는 별도로 사용자 확인. 백업 내 모드 pin, 상태·라이선스 메타데이터 포함. 설치 실패/전원 중단 후 불완전 패키지를 로드하지 않는다.
- 충돌: v1 모드는 기존 core ID를 override할 수 없다. 서로 다른 모드는 namespace 분리. 의존성은 없거나 명시된 정확한 버전만(순환/누락/해시 불일치 거절).
- 기존 세이브는 모드 없는 상태로 hydrate. 모드를 끄거나 앱이 종료되어도 Brain CLI, 게이트웨이, DOLL은 기존대로 동작.

## 5. 권한·격리·개인정보

| 권한 | v1 정책 |
| --- | --- |
| `asset.render`, `world.zone.add`, `quest.define` | 검증된 선언형 데이터, owner 미리보기 |
| `dialogue.define`, `avatar.preset` | 콘텐츠 설정만, 기본 DOLL 정체성/시스템 프롬프트 불변 |
| file read/write, network, shell, device, MCP, core profile/credential, HITL 처리 | 전부 금지 |

신뢰 수준: 내장/공식(배포 서명) / 외부 제작자(서명·출처 표시) / 로컬 미서명(경고·명시 승인). 서명은 출처와 무결성을 보증할 뿐 안전성 자체를 보증하지 않는다. 공식 catalogue는 서명된 manifest와 해시를 제공하고 키 교체/폐기 정책을 마련한다. 검증 실패 시 폐쇄적으로 거절한다.

- ZIP 슬립(절대경로·상위경로·UNC·ADS), 심볼릭 링크, 중복 및 대소문자 충돌, 압축 폭탄, 파일 개수/크기/해상도/메시·텍스처 자원 폭주 검증. 초기 예산 제안: 60MiB 압축, 150MiB 해제, 256파일. 실제 성능 테스트 뒤 조정.
- 콘텐츠 문자열은 escape/sanitize. 텍스트는 명령으로 실행하지 않는다. CSP와 외부 URI 거부, 에셋은 MIME 및 파일 시그니처 검증. 민감한 로그/세션/호스트 파일 경로를 콘텐츠나 원격 카탈로그로 전송하지 않는다.
- 모드 설정은 월드 범위로 제한하고 사용자 설치·활성화만 로컬 owner가 수행. 기존 loopback Host/Origin 제한에 더해 변경 API는 owner 세션/CSRF 검증 도입 전 외부 연동 금지. 브리지의 자동 설치, 권한 부여, 결제 금지.
- 외부 DOLL 방문자는 공개 객청 경계를 유지하고 자신의 이름/텍스트·허용된 아바타만 표현; 호스트 메모리/도구/구매/설치/비공개 월드 접근 불가.
- 콘텐츠 등급은 general / mature 등으로 표시하고 기본은 general. 성인 테마는 별도 opt-in, 성인 확인, 동의 및 신고·차단, 국가/스토어/결제 사업자 정책 검토가 끝난 후에만 배포한다. 미성년·비동의·실존인물 무단 성적 묘사 등은 금지한다. 성인 테마를 MVP 성공 조건으로 삼지 않는다.

## 6. UI / CLI / API (제안)

- 용연 `모드` 탭: 설치됨/찾아보기, 카드에 썸네일·설명·제작자·버전·출처·등급·무료/유료·호환성·요구 권한. 상세에서 실제 월드 미리보기, 스크린샷, 설치/활성화/업데이트/되돌리기/비활성화/삭제.
- 설치 위험 리뷰 화면에는 요청된 권한과 변경되는 월드/세이브를 표시. 다크/라이트, 작은 화면, 키보드·스크린리더·reduced motion 지원.
- CLI: `brain yongyeon mod list|inspect <pack>|install <pack>|enable <id>|disable <id>|update <id>|rollback <id>|remove <id>`. 먼저 `inspect` 및 `--dry-run` 제공. 대상 world와 예상 해시 명시.
- HTTP: `GET /api/mods`, `POST /api/mods/inspect`, `POST /api/mods/install`, `POST /api/mods/:id/enable|disable|rollback`; 설치 자체는 로컬 owner만. 반환값은 검증 오류/호환성/필요 액션을 구조화. SSE는 mod-registry changed 또는 view delta만 전송.
- 제작자 도구: `manifest validate`, preview, pack, hash/provenance report. 초기에는 앱 내 CLI 스크립트; 문서 + 샘플 + 테스트가 안정되면 별도 SDK 확대.

## 7. 수익 모델·라이선스 경계

현재 루트 [LICENSE](../LICENSE)의 GPLv3 및 §7 저작자 표시·출처/상표 관련 추가 조건, 앱과 [plugin SDK](../plugins/sdk/package.json)의 GPL-3.0-or-later 표기를 확인했다. GPL은 판매 자체를 금지하지 않지만, GPL 대상 배포물을 받은 고객의 복제·수정·재배포 권리 및 상응 소스 제공 의무를 배제할 수 없다. GPL 대상 코드에 유료 재배포 금지나 강제 인증을 얹지 않는다.

| 분류 | 제안 |
| --- | --- |
| Brain/용연 코어/로더·코어 결합 규칙 | 현 GPL 유지, 소스 제공 및 표시 준수 |
| 공개 선언 규격/샘플 | 현 라이선스 준수; 새 독립 규격의 permissive 라이선스는 권리 확인 후 결정 |
| 독립적으로 제작한 배경·아바타·소품·문학·음향 등 | 저작권 및 사용허락 확인 후 별도 상업 콘텐츠 라이선스 후보 |
| 외부 플러그인·코드 모드 | GPL 결합물 여부 검토. 직접 SDK import, 깊게 결합된 런타임은 특히 주의 |
| 향후 마켓·클라우드 서비스 | 선택적 운영/전달·동기화·지원의 가치 판매. 무료 로컬 런타임 사용은 보장 |

별도 ZIP, 프로세스/HTTP 분리 자체가 상업적 비공개 라이선스를 보장하지 않는다. 독립 콘텐츠와 GPL 코드/파생 데이터의 경계를 실제 결합 방식 및 권리별로 검토한다. 모든 유료 모드에 별도의 `LICENSE.txt`와 `PROVENANCE.json`(원본 출처, 작성자, 변경, 이용 범위, 상업 배포 가능 여부)을 포함한다. README의 CC0 VRoid 샘플 주장과 GNM 관련 모션 원본·모델·번들 에셋의 재배포 권리는 출시 전 원문으로 재확인한다. 기존 공개 GPL 버전의 권리는 소급 취소할 수 없다. 듀얼라이선스/SDK 예외는 모든 필요한 권리 확보 및 전문가 검토 후 별도 결정한다. 이 문서는 제품 설계 제안이지 법률 의견이 아니다.

참조: [GNU GPLv3 본문](https://www.gnu.org/licenses/gpl-3.0.en.html), [FSF GPLv3 결합물·aggregate 설명](https://www.gnu.org/licenses/gpl3-final-rationale.pdf#page=10).

### 유료 전달 프로토콜 (추후)

무료 샘플로 수요 검증 → 첫 독립 콘텐츠 1회 구매 → 창작자 도구 → 마켓플레이스. 가격 가설: 첫 공식 독립 팩 4,900~9,900원 테스트(가격 결정을 의미하지 않음). 구독은 반복적으로 제공하는 신규 콘텐츠/호스팅·관리 가치가 증명된 뒤 검토한다.

- Product SKU와 pack id/version/digest 분리, 결제 provider의 서명된 webhook + 서버측 ledger/idempotency로 entitlements 생성. 클라이언트 성공 화면으로 권한 부여 금지.
- Download ticket은 만료되는 범위 좁은 토큰으로 발급하고 구매자 식별·무결성 검증. 설치된 독립 에셋은 오프라인 사용 및 복구 정책을 명시한다. GPL 코드의 권리를 제한하는 DRM 금지. 완벽한 복제 방지 가정 대신 품질·지원·편의로 경쟁한다.
- 환불/취소/분쟁은 ledger에 반영, 향후 다운로드/서비스 권한을 제한하되 합법적 기존 콘텐츠·세이브를 임의 파괴하지 않는다. 구매/사용권/버전 정책, 환불·세금·소비자 보호는 출시 국가 정책에 따라 별도 검토.
- 개인정보 최소화, API 키와 결제 정보는 별도 서버에 보관. v1은 로컬 fixture만, 결제·계정·외부 마켓·실제 구매자 데이터 없음.

## 8. 단계와 검증 기준

| 단계 | 산출물 | 종료 조건 |
| --- | --- | --- |
| P0 | schema v1, sample, inspect/validate CLI | 유효 패키지/거절 사례 테스트, 기존 앱 불변 |
| P1 | install/enable/disable/rollback 및 registry UI | 설치 실패 원자성, 기존 세이브, 모바일/데스크톱, 2D 폴백 |
| P2 | World+Quest+Avatar 1개 조합 | 실제 5~10분 플레이로 선택·피드백·회수·재도전 확인 |
| P3 | 무료 샘플·공식 프리미엄 mock 카탈로그 | 구매/환불·권한·오프라인·만료 fixture, 외부 결제 없음 |
| P4 | 배포 권리 및 사업 검토 통과한 1개 유료 팩 | 저작권·결제·개인정보 정책, 실제 유료 테스트 및 고객지원 검토 |
| P5 | 창작자 생태계/외부 방문·코드 모드 별도 RFC | 수요 증거, moderation 및 격리·보안 검증 |

회귀 기준: 기존 용연/브리지 테스트 및 Brain hermetic/빌드 통과; 모드 없는 이전 DB 계속 작동. 새 테스트는 정상 세이브·리플레이 동일성, 경로 탈출/ZIP 폭탄/깨진 GLB/외부 URI/XSS/주입, 미지원 스키마/취약 서명/해시, 충돌·순환, 설치 중 중단/중복·롤백/복구, 공개 객청 권한, 오프라인 및 렌더러 자원 제한을 포함한다. 실제 3D 기기/모바일/보조기술 플레이 검증은 자동 테스트와 구별해 기록한다.

## 9. 미결정 사항

- 정체성이 변하는 캐릭터 모드는 단순 외형/세계 NPC부터 시작하고 기존 DOLL의 Anchor, 기억, Drive 수정은 하지 않는다. 독립 DOLL 추가는 별도 owner 승인 및 독립 프로필 생성으로 설계한다.
- 에셋 제작 형식(GLB vs VRM, 모션), 모드 규격 배포 라이선스, 실제 가격/결제 사업자·정산, 공개 마켓 여부, 성인 등급 국가 정책은 다음 검토에서 결정한다.
- 성공 지표: 무료 샘플 설치→활성화율, 자발적 2회 방문, 1회 완료율, 성역 복귀, 사용자 제작 팩 1개, 유료 희망/첫 구매. DAU만으로 판단하지 않는다.
- 핵심 결정: **먼저 모드 한 개가 정말 재미있고 안전하게 설치·복원되는지를 증명**한다. 범용 게임 엔진, 임의 코드 모드, 복잡한 멀티플레이, 결제 인프라는 이 증명 뒤 확장한다.
