# Command registry and Action Deck composition

**Status:** implemented in the 2.2.1 development branch, not a release. Updated 2027-01-02 (KST).

## 목적

명령 추가·수정·플러그인 등록 때 CLI, 슬래시 도움말, Telegram, Discord의 별도 목록을 수정하지 않는다.
실행 권한은 표시 정책과 별도이며, Action Deck은 일반 slash command를 임의 호출하는 범용 shell/LLM 우회 통로가 아니다.

## 1. 하나의 명령 정의

- `kernel/contracts/command.ts`: `SlashCommandHandler` (name, aliases, category, description, usage, execute). 선택적 `descriptionKo`, `examples`, `renderHelp` (순수 문자열 생성), `menu` (명시적 메신저 표시), `parseArguments`와 `serializeArguments`를 제공한다.
- `commands/index.ts`: 내장 명령의 명시적인 composition root. 신규 내장 명령은 여기에서 한 번 조립하고, 플러그인은 kernel registry로 등록/해제한다. 임의 디렉터리 검색으로 코드 실행을 허용하지 않는다.
- `kernel/registry.ts` 및 `commands/registry.ts`: 이름/별칭, 소유자 및 변경 구독. `/help`, `/help <command>`, `brain help`, `brain help <command>` 및 CLI command map은 현재 등록된 명령으로부터 합성된다. 도움말 표시가 명령 execute나 모델 호출을 발생시키지 않는다.
- `apps/gateway/src/providers/command-menu.ts`: Telegram/Discord에 명시적으로 opt-in한 명령의 canonical 이름과 설명만 투영한다. `menu` 미설정은 미노출, `transports` 생략은 양쪽, 빈 배열은 양쪽 미노출. 별칭은 help/dispatch에는 반영되지만 메뉴에는 자동 확장하지 않는다. provider 이름·설명 길이·100개 제한, 중복 및 잘못된 항목 제거를 적용한다.
- Gateway 메뉴는 초기 연결과 registry 변경에 debounce 및 직렬화된 재등록을 수행하고 종료 시 구독을 해제한다. 동일 projection은 다시 발행하지 않는다. 오류 시 명령 실행 권한에 영향을 주지 않는다. 다음 변경 시 재시도하며 무한 재호출하지 않는다. Slack 메뉴 명령은 Slack 앱 설정의 별도 영역이며 기존 slash ingress는 유지된다.

```ts
const sample: SlashCommandHandler = {
  name: 'sample',
  aliases: ['example'],
  category: 'tools',
  description: 'Read a sample value',
  descriptionKo: '예시 값 조회',
  usage: '[id]',
  menu: { description: 'Read sample', args: { description: 'Optional ID' } },
  async execute(args, ctx) { /* existing service / authorization checks */ },
};
commandRegistry.register(sample);
```

CLI/REPL 도움말과 덱 메시지, Cockpit의 버튼·상태·경고 안내는 한영 locale을 따르며 실행 상태 enum, errorCode, handler ID, JSON 및 동적 사용자 데이터는 번역으로 변경하지 않는다. Cockpit의 로케일 전환은 캐시된 타일/이력도 즉시 다시 렌더링한다.

메뉴 등록은 RBAC 승인이나 실행 허가가 아니다. 기존 deny/allow 정책은 유지하고 별칭·봇 멘션은 실제 canonical 명령 기준으로도 검사한다. 민감한 명령을 신규 opt-in할 때 반드시 권한 검토를 수행한다.

## 2. Action Deck

`commands/deck.ts`의 하위 명령 정의마다 이름·별칭·사용법·설명·입력 옵션·허용 표면 및 로컬 실행 콜백을 한 곳에 둔다. `renderDeckHelp`와 `resolveDeckSubcommand`를 Gateway와 공유한다. 메신저 기본값은 panel, 명시적인 조회·버튼만 허용하며 로컬 CLI/API가 등록·수정·권한 관리·승인 역할을 맡는다. `brain deck handlers`와 `GET /v1/deck/handlers`는 실제 설치된 typed handler registry에서 목록을 읽는다.

```text
brain deck setup
brain help deck
brain deck handlers
brain deck register host-status builtin.read.system-status --label "Host status" --enable
brain deck register open-gpt builtin.control.open-url --label "ChatGPT" --input '{"url":"https://chatgpt.com"}' --enable
brain deck update open-gpt --label "ChatGPT Web" --input '{"url":"https://chatgpt.com"}'
brain deck list
brain deck run host-status --rev 1 --key read-001
brain deck assist "Check voice status" --kind direct
brain deck disable host-status
```

`--input`은 JSON 객체를 하나의 인자로 전달한다. 채팅 slash에서는 작은따옴표로 감싼 JSON을 쓰고, 터미널에서는 해당 shell의 quoting 규칙을 적용한다. argv serialization과 structured tokenizer는 공백, 따옴표, 백슬래시, [plan] 등의 리터럴을 보존한다. 중복/미정의 flag, 잘못된 revision/role/approval 값은 실행 전에 거절한다. `--enable=false`는 draft 상태를 유지한다. Assist는 제안/차이 미리보기일 뿐 등록·활성화·실행하지 않으며 모델 사용은 명시적 assist 요청에만 허용된다.

초기 등록은 `brain deck setup`을 권장한다. 자세한 설정 절차, 앱 실행 미지원 범위, i18n 표면별 규칙은 [Action Deck 사용자 가이드](ACTION_DECK_ARCHITECTURE.md#3-사용-및-등록)를 참고한다.

## 3. 권한 및 안전 경계

- 일반 slash registry, deck subcommand catalog, ActionDeckService typed handler registry, 사용자 SQLite action definition은 서로 다른 책임을 가진다. 명령 표시가 handler/action을 등록하지 않으며 일반 명령을 일괄 deck handler로 노출하지 않는다.
- 원격 actor binding은 명시적 actor/transport/channel/thread/action으로 검증하며 remote admin도 action별 바인딩 범위를 넘겨 목록이나 다른 사용자의 실행 이력을 읽지 않는다. lifecycle/승인은 로컬 CLI/API 전용이다.
- 등록된 handler version/실행 종류와 실제 실행 레지스트리 불일치, action revision 불일치는 fail-closed. 승인 대기 중 제출한 입력과 실제 실행 입력의 fingerprint가 어긋나면 실행하지 않는다. 현재 pending row에 runtime input body를 보관하지 않으므로 승인-required 액션은 등록된 입력만 허용한다. 다른 입력은 Cockpit/API 등에서 action definition을 수정하고 다시 활성화한다. 승인 입력 snapshot을 영속화하는 더 유연한 기능은 별도 설계 과제다.
- 기존 멱등성, opaque callback, 권한/승인, resource fence, zero-LLM direct invariants를 유지한다. 테스트는 외부 계정/실사용 모델 호출 없이 fixture/mock 및 격리 DB에서 검증한다. 실제 Discord/Telegram 등록 및 운영 Gateway 재시작은 별도 운영 확인 항목이다.

## 4. 동적 확장 체크리스트

1. 명령 이름·alias 충돌을 거절하는 registry에 descriptor 등록.
2. localized 설명·사용법·순수 help와 필요시 menu opt-in 선언.
3. 권한 및 handler 종류·risk·revision을 정의하고 기존 서비스에 위임.
4. 신규 등록/해제가 help/CLI/menu에서 각각 반영되는 테스트, 직접 실행 및 권한 실패에 LLM 호출 0을 검증.
5. `pnpm run build`, `pnpm run test:all`, Gateway/API/Cockpit test, dist smoke로 검사. 운영 배포는 별개.

관련: [Action Deck](ACTION_DECK_ARCHITECTURE.md), [Interfaces](INTERFACES.md), [Gateway](GATEWAY.md).
