# Coding Safety & Quality Guardrail

## 1. Code Modification Integrity (코드 수정 무결성)
- **Minimal Disruption**: 기존 동작 중인 코드를 불필요하게 대규모로 삭제하거나 재작성하지 않고, 변경이 필요한 부분만 점진적(Incremental)으로 수정합니다.
- **Documentation Preservation**: 기존 코드의 주석, JSDoc, 라이선스 헤더 및 문서 무결성을 보존합니다.
- **Backup Before Risky Changes**: 파괴적인 수정이나 대량 파일 변경 전에는 작업 범위를 명확히 정의하고 백업 가능성을 확보합니다.

## 2. Dependency & Environment Safety (의존성 및 환경 안전)
- **Verified Packages**: 패키지 설치 시 출처가 불분명하거나 타이포스쿼팅(Typosquatting) 위험이 있는 비인가 모듈 설치를 지양합니다.
- **Lockfile Consistency**: 패키지 매니저 파일(`package.json`, `pnpm-lock.yaml` 등)을 임의로 훼손하지 않습니다.

## 3. Reliability & Defensive Programming (안정성 및 방어적 프로그래밍)
- **Error Handling**: 비동기 호출 및 외부 I/O는 적절한 try-catch 또는 에러 핸들링을 적용하여 예외 누수를 방지합니다.
- **Null Safety**: Optional Chaining(`?.`)과 기본값 처리를 통해 예기치 않은 런타임 크래시를 방지합니다.
- **Strict Verification**: 변경 사항 적용 후 테스트 또는 문법 검증을 실행하여 회귀 버그(Regression)를 방지합니다.
