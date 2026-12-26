# Brain 모노레포

기존 실행 하네스와 플러그인 생태계를 한 저장소에서 관리합니다. 기존 npm 배포 패키지 이름은 `ryuis-brain`입니다.

- [하네스 전체 및 개발 안내](harness/brain/README.ko.md)
- [플러그인 개발·배포](plugins/README.md)
- [애플리케이션 그룹](apps/README.md)
- [아키텍처 및 전환 문서](docs/README.md) · [코어 아키텍처 설계 규격](harness/brain/docs/CORE_ARCHITECTURE.md)
- [미출시 변경 내역](harness/brain/CHANGELOG.md#unreleased) · [용연/Aria Live Studio](apps/yongyeon/README.md#aria-live-studio)

`pnpm install --frozen-lockfile`, `pnpm run typecheck`, `pnpm run test:all`, `pnpm run build` 명령은 저장소 루트에서 실행할 수 있습니다. 기존 사용자 데이터는 이동하지 않습니다.

- [게이트웨이 및 서비스 운영](harness/brain/docs/GATEWAY_OPERATIONS.ko.md)
