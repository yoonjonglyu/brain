# Skillbook System (Enterprise Tools & Agent Capabilities)

Brain의 `skillbook`은 대형 언어 모델(LLM)이 함수 호출(Function Calling)을 통해 로컬 시스템, 브라우징, 형상 관리, 샌드박스 코딩 등을 자율 수행할 수 있도록 지원하는 **모듈러 도구 생태계**입니다.

Google Research의 **Harness²** 8대 컴포넌트(`c4` Skills, `c5` Tool Guidance)와 **Hermes Agent**의 실전형 펑션 콜링 도구셋을 벤치마킹하여 총 7개의 엔터프라이즈급 스킬을 제공합니다.

---

## 🛠️ 지원 스킬 카탈로그 (7 Built-in Skills)

| 스킬명 | 분류 | 핵심 함수 목록 | 참조 아키텍처 및 역할 |
|:---|:---:|:---|:---|
| **`file`** | I/O | `readFileAsync`, `writeFileAsync`, `appendFileAsync`, `fileExistsAsync`, `deleteFileAsync` | 경로 격리 및 안전한 파일 생성/읽기 |
| **`shell`** | OS | `executeCommandAsync`, `executeCommand` | 백그라운드 프로세스 제어, 빌드, 테스트 실행 |
| **`editor`** | Code | `grepSearchAsync`, `replaceInFileAsync`, `executeSnippetAsync` | **Hermes Agent 핵심**: 정밀 코드 검색, Search & Replace 인플레이스 패치, Node.js/Python 인라인 REPL 즉시 실행 |
| **`git`** | VCS | `getStatusAsync`, `commitAsync`, `getDiffAsync`, `getLogAsync`, `createBranchAsync` | **Harness² Checkpoint**: `--no-gpg-sign` 논블로킹 원자적 커밋, 브랜치 분기, diff 검사 |
| **`web`** | Network | `searchWebAsync`, `fetchUrlContentAsync`, `downloadFileAsync` | **Harness² Search/Browser**: DuckDuckGo 실시간 라이브 검색, 웹페이지 마크다운 스크래핑, 원격 에셋 다운로드 |
| **`system`** | Diagnostics | `getDiagnosticsAsync`, `checkPortAsync`, `checkDependenciesAsync` | **Substrate 런타임 진단**: OS, CPU, 메모리, 포트 점유 여부, package.json 의존성 무결성 검사 |
| **`blender`** | 3D | `executeBlenderScriptAsync`, `generate3DMeshAsync`, `inspect3DAssetAsync` | **3D 그래픽스**: Blender 헤드리스 Python(-b -P), 프로시저럴 .obj/.json 메쉬 생성, 3D 파일 유효성 검사 |

---

## 📂 디렉토리 구조 및 확장 규약

```text
src/agent-tools/
├── index.ts          # 자동 디렉토리 스캐너 및 동적 바인딩 진입점
├── [tool-name]/      # 개별 독립 도구 모듈
│   ├── index.ts      # 실행 함수 구현체 (Async 함수 모음)
│   └── skill.json    # JSON Schema 기반 LLM 파라미터 명세 및 Risk Tier
```

### 새로운 도구 추가 3단계:
1. `src/agent-tools/<도구명>/` 디렉토리 생성
2. `index.ts`에 비즈니스 로직 작성 후 `export default`
3. `skill.json`에 함수 설명, 위험도(`riskTier`), 인자 스키마 정의 ➔ 시스템 기동 시 자동 등록

---

## 🛡️ 가드레일 및 보안 정책 (Risk Tiering)

각 스킬의 함수는 위험도에 따라 4단계 티어로 분류되어 관리됩니다:
- **Tier 1 (Safe Read)**: `readFileAsync`, `grepSearchAsync`, `getStatusAsync`, `getDiagnosticsAsync`, `searchWebAsync` (무제한 자율 호출)
- **Tier 2 (Safe Mutation)**: `appendFileAsync`, `createBranchAsync` (추가/로그성 작업)
- **Tier 3 (State Change)**: `writeFileAsync`, `replaceInFileAsync`, `commitAsync`, `executeSnippetAsync` (파일 변경 및 코드 실행, 자동 감사 로깅)
- **Tier 4 (High Risk / Critical)**: `deleteFileAsync`, 파괴적 쉘 커맨드 등 (인간 승인 Human-In-The-Loop 세션 동결 트리거)

---

## 🧪 검증 테스트
모든 스킬의 동작 무결성은 전용 테스트 스위트로 지속 검증됩니다:
```bash
node tests/test_skills_suite.js
```
- Editor (Grep 검색, 인플레이스 패치, JS/Python REPL) 검증
- Git (Status, Log, Diff, Branch, 자동 커밋) 검증
- System (OS/메모리/런타임 진단, 포트 점유 확인, 의존성 검사) 검증
- Web (실시간 라이브 검색, 콘텐츠 파싱) 검증