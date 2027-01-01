# 게이트웨이와 서비스 운영

[English](GATEWAY_OPERATIONS.md) | [게이트웨이 아키텍처](GATEWAY.md)

Brain은 하나의 게이트웨이 런타임을 사용한다. 독립 데몬, Windows 로그인 작업, NSSM, systemd는 같은 런타임을 관리하는 실행 방식이다. 같은 데이터 경로나 메신저 토큰으로 중복 실행하지 않는다. Windows의 기본 IPC 파이프는 머신에서 공유된다.

## 경로와 명령

- 소스 레포의 하네스는 `harness/brain/`에 있다. 루트의 `scripts/run_gateway.js`는 호환 실행 진입점이며, 소스 서비스는 이 경로에 등록한다. 빌드 결과물 경로를 직접 등록하지 않는다.
- 기존 npm 설치의 `brain`, `brain-gateway` 명령은 유지한다.
- `BRAIN_HOME`(기본값 `~/.brain`), `BRAIN_DATA_DIR`, `BRAIN_WORKSPACE`는 각각 사용자 설정, 런타임 데이터, 작업 공간을 담당한다. 레포 재구성으로 사용자 데이터를 이전하지 않는다.
- PID, heartbeat, 로그는 데이터 경로 아래 `gateway/`에 있다.

| 명령 | 동작 |
| --- | --- |
| `brain gateway setup` | 메신저 설정 및 연결 확인 |
| `brain gateway plan [--service]` | 실행·등록·파일 생성 없이 예정 경로 및 서비스 설정 확인 |
| `brain gateway foreground` | 터미널 또는 컨테이너에서 직접 실행 |
| `brain gateway start` | 기존 서비스 또는 독립 데몬 시작 |
| `brain gateway status` | 서비스 상태, PID, IPC 및 최근 로그 확인 |
| `brain gateway restart` | 현재 방식 재시작 및 IPC 준비 확인 |
| `brain gateway stop` | 실행만 중지하고 등록 유지 |
| `brain gateway startup [--service]` | 자동 시작 등록 또는 기존 설정 갱신 |
| `brain gateway shutdown` | 자동 시작 등록 제거 및 중지, 데이터 보존 |

레포 루트에서 `pnpm run gateway:plan`, `gateway:setup`, `gateway:start`, `gateway:stop`, `gateway:status`, `gateway:restart`, `gateway:startup`, `gateway:shutdown`도 동일 런타임을 사용한다.

## 실행 방식

**Windows**: 기본 `brain gateway startup`은 로그인 사용자의 데스크톱 세션에서 실행하는 Interactive Logon Task를 등록한다. GUI 컴퓨터 사용에는 이 방식이 적합하다. `brain gateway startup --service`는 관리자 권한이 필요한 NSSM 헤드리스 서비스(Session 0)이며 데스크톱 GUI 접근에는 적합하지 않다. 두 방식을 전환하려면 먼저 `brain gateway shutdown`을 실행한다.

**Linux**: 사용자 홈을 소유한 계정에서 `sudo brain gateway startup`으로 systemd 서비스를 등록한다. sudo는 사용자 환경변수를 제거할 수 있으므로 커스텀 경로를 사용하는 경우 명시적으로 전달한다. `journalctl -u brain-harness-gateway`로 서비스 로그를 확인한다. 패키지의 정적 서비스 파일은 예제이며 실제 등록 명령은 계정 및 설치 경로에 맞는 유닛을 생성한다.

**Docker**: 레포 루트에서 `docker compose up -d --build`로 웹/게이트웨이 컨테이너를 실행한다. 동일한 Brain 홈 볼륨을 사용하며 호스트 자동 시작 서비스는 등록하지 않는다. `docker compose down`은 기본적으로 볼륨 데이터를 보존한다.

## 기존 설치 마이그레이션

1. 이전 게이트웨이를 중지하고 소스 업데이트 또는 npm 업데이트를 수행한다. Windows의 네이티브 모듈 잠금 예방에도 필요하다.
2. 사용하는 방식대로 `brain gateway startup`, 관리자 터미널에서 `brain gateway startup --service`, 또는 `sudo brain gateway startup`을 다시 실행해 구 등록 경로를 갱신한다.
3. `brain gateway status`로 IPC가 응답하는지 확인한다.

기존 빌드 경로를 참조하는 서비스는 조용히 재시작하지 않고 등록 갱신을 안내한다. 업데이트 중 권한이 필요한 경우 백그라운드 자동 권한 상승을 하지 않으며, 재시작 실패를 명시적으로 보고한다.


`brain update apply --restart-gateway`는 실행 중인 게이트웨이의 재시작을 요청한다. 정지 상태이면 재시작 단계를 건너뛰므로 업데이트 완료 후 명시적으로 시작해야 한다. 패키지 업데이트와 재시작 결과는 별도로 확인한다.

### 번들 런타임 모듈 해석

Gateway·Unified API·Cockpit·용연의 소스 워크스페이스 매니페스트는 유지하되 npm 배포 시에는 단일 `ryuis-brain` 패키지 내부 파일로 스테이징한다. 번들 앱 내부에 별도 `package.json`을 복사하지 않아 부모 패키지의 `ryuis-brain/runtime`을 별도 설치나 junction 없이 참조할 수 있다.

번들 앱에서 `ERR_MODULE_NOT_FOUND` 오류가 발생하면 수정된 소스 체크아웃에서 `pnpm run build` 및 `pnpm run test:smoke`를 실행하거나 수정된 npm 릴리스를 설치한다. 수동 junction을 영구 해결책으로 사용하지 않는다. 검증 후 기존 모드로 시작 또는 재시작하고 `brain gateway status`에서 IPC 응답을 확인한다. 빌드 자체는 실행 중인 프로세스를 재시작하지 않는다.

## 제거

`brain uninstall --dry-run`으로 확인 후 `brain uninstall`을 실행한다. 서비스/로그인 작업을 중지·등록 해제하고 기본적으로 데이터를 보존한다. 실패 시 데이터 삭제를 진행하지 않는다. 전역 CLI 자체는 안내에 따라 `npm uninstall -g ryuis-brain`으로 제거한다. `--purge-data`를 명시한 경우에만 Brain 홈을 삭제하며 소스 체크아웃, 다른 플러그인 및 별도로 지정된 데이터 경로는 자동 삭제하지 않는다.

## 명령 메뉴 및 Action Deck (미출시 개발 브랜치)

/help는 현재 등록된 명령을 표시한다. Telegram·Discord는 등록 변경에 맞춰 메뉴를 자동 갱신하고, Slack은 앱의 기존 slash entrypoint를 유지한다. /deck은 허용된 버튼을 표시하며 actor 등록과 승인은 로컬 전용이다. [커맨드 정본](COMMAND_REGISTRY.md) · [Action Deck](ACTION_DECK_ARCHITECTURE.md).
