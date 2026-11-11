# 샌드박스 격리 및 도구 실행 계층

## 1. 개요
Brain은 호스트 운영체제와 사용자의 프로젝트 자산을 보호하기 위해 3단계 실행 격리 모드를 지원합니다.

---

## 2. 격리 드라이버 종류
1. **Host-Jail (`host-jail`)**:
   - 호스트 머신의 프로세스를 직접 사용하되, `path-guard`와 `env-sanitizer`가 위험 환경변수와 민감 파일 접근을 런타임에 통제합니다.
2. **Docker Sandbox (`docker`)**:
   - 로컬 Docker 컨테이너 내부에서 코드를 실행하여 파일시스템과 네트워크를 컨테이너 단위로 분리합니다.
3. **Cloud MicroVM (`cloud-microvm`)**:
   - 원격 격리 가상머신(Firecracker / MicroVM)에 태스크를 위임하여 호스트 자원을 전혀 건드리지 않고 완전 분리된 공간에서 실행합니다.

---

## 3. 도구 실행 원칙
- 코드 수정: `editor.replaceInFileAsync` (Fuzzy 인덴트 및 줄바꿈 불일치 자동 보정)
- 코드 스니펫 검증: `editor.executeSnippetAsync` (메모리 내 REPL 즉시 실행)
- 파일 탐색: `file.findFilesAsync`, 디렉터리 구조 확인: `file.inspectDirectoryOverview`
- 시스템 상태 점검: `system.getDiagnosticsAsync`, `system.checkPortAsync`

