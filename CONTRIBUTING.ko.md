# Brain 기여 가이드 (Contributing Guide)

> **언어**: [ [English](./CONTRIBUTING.md) | 한국어 ]

**Brain** 프로젝트에 관심을 가져주셔서 감사합니다!  
Brain은 엔터프라이즈급 자율 AI 에이전트 하네스 프레임워크입니다. 버그 수정, 문서 및 다국어(i18n) 번역 개선부터 새로운 에이전트 도구 및 모델 어댑터 개발까지 모든 형태의 오픈소스 기여를 환영합니다.

작업을 시작하기 전 본 문서를 확인해 주세요.

---

## 📜 행동 강령 (Code of Conduct)

모든 기여자 및 참가자는 [Brain 행동 강령](./CODE_OF_CONDUCT.md)을 준수해야 합니다. 부적절하거나 무례한 행위가 발견되면 프로젝트 메인테이너에게 제보해 주시기 바랍니다.

---

## 🛠️ 개발 환경 구축

### 1. 사전 요구사항
- **Node.js**: v20.0.0 이상 (Active LTS)
- **pnpm**: v9.0.0 이상 (강력 권장)
- **Git**

### 2. Fork 및 Clone
```bash
# 1. GitHub에서 본인 계정으로 Fork
# 2. 로컬에 저장소 복제
git clone https://github.com/<본인-계정>/brain.git
cd brain

# 3. upstream 원격 저장소 추가
git remote add upstream https://github.com/yoonjonglyu/brain.git
```

### 3. 의존성 설치
```bash
pnpm install
```

### 4. 환경 변수 설정
```bash
cp .env.example .env
# 테스트를 위해 필요한 API 키를 .env에 입력합니다
```

---

## 🏗️ 아키텍처 및 코딩 규칙

결정론적 실행과 높은 코드 건강성을 유지하기 위해 모든 기여는 다음 아키텍처 규칙을 준수해야 합니다:

1. **`src/` 내 순수 TypeScript 유지**:
   - `src/`에는 오직 TypeScript 소스 코드(`.ts`)와 웹 대시보드 정적 에셋만 위치해야 합니다.
   - 설정 JSON, 마크다운 규칙 파일, 타입 선언 전용 폴더를 `src/`에 직접 두지 마십시오.

2. **서브시스템 격리**:
   - **`config/`**: 모든 선언적 설정(`harness-policy.json`, `models.json`, `profiles/*.json`, `guards/*.md`).
   - **`types/`**: 루트 `types/` 디렉터리에 전역 `.d.ts`를 정의하고 `'types'`로 임포트합니다.
   - **`src/agent-tools/`**: 아토믹 도구는 구현체(`index.ts`)와 스키마(`skill.json`)를 동일 디렉터리에 둡니다.

3. **취약한 상대 경로 하드코딩 금지**:
   - `path.resolve(__dirname, '../../../...')`와 같은 깊은 상대 경로를 하드코딩하지 마십시오.
   - 항상 [`harness/brain/src/infra/paths.ts`](harness/brain/src/infra/paths.ts)의 `PATHS` 상수를 사용하십시오.

4. **원자적이고 안전한 파일 I/O**:
   - 상태, 세션, 설정 저장 시 Windows 환경의 파일 락(`EPERM`) 방지를 위해 [`harness/brain/src/infra/fs-utils.ts`](harness/brain/src/infra/fs-utils.ts)의 `writeJsonAtomic` 및 `readJson`을 사용하십시오.

5. **보안 가드레일 무결성**:
   - Path Guard, Zero-Trust 필터 또는 Tier 4 HITL 승인 요구사항을 우회하거나 비활성화하지 마십시오.

6. **다국어(i18n) 번역 동기화**:
   - 사용자 대면 CLI 메시지나 프롬프트 지침을 수정할 경우 [`harness/brain/src/infra/i18n/index.ts`](harness/brain/src/infra/i18n/index.ts)의 `en` 및 `ko` 사전을 모두 갱신해 주십시오.

---

## 🧪 테스트 및 품질 검증

모든 Pull Request는 정적 타입 검사, 사전 컴파일 빌드, 그리고 전체 헤르메틱 격리 테스트 슈트를 통과해야 합니다:

```bash
# 1. 정적 타입스크립트 검사 (0 에러)
pnpm run typecheck

# 2. 사전 컴파일 배포 빌드
pnpm run build

# 3. 환경 및 모델 제공자 자가 진단
pnpm run doctor

# 4. 전체 34개 헤르메틱 격리 테스트 슈트 실행
pnpm run test:all
```

---

## 📝 커밋 규약 (Commit Conventions)

Brain은 [Conventional Commits](https://www.conventionalcommits.org/) 규약을 엄격히 따릅니다:

- `feat:` 새로운 기능 추가
- `fix:` 버그 수정
- `refactor:` 기능 변경 없는 코드 리팩토링
- `test:` 테스트 추가 및 수정
- `docs:` 문서 변경
- `chore:` 빌드 프로세스, 패키지 매니저 또는 보조 도구 변경

### 커밋 형식
```text
<type>(<scope>): <간결한 설명>

[선택사항: 변경 동기 및 영향에 대한 상세 본문]
```

*참고: GPG 서명이 로컬에 설정되어 있지 않은 환경에서는 커밋 멈춤 현상을 방지하기 위해 `git commit --no-gpg-sign`을 사용하십시오.*

---

## 🚀 Pull Request 절차

1. `main` 브랜치에서 기능 브랜치를 생성합니다:
   ```bash
   git checkout -b feat/기능-명칭
   ```
2. 아키텍처 규칙에 맞게 변경 사항을 구현합니다.
3. 타입 검사와 전체 테스트를 통과하는지 확인합니다:
   ```bash
   pnpm run typecheck && pnpm run test:all
   ```
4. Conventional Commits 형식으로 커밋합니다.
5. Fork한 저장소로 푸시합니다:
   ```bash
   git push origin feat/기능-명칭
   ```
6. `upstream/main` 브랜치를 대상으로 [PR 템플릿](.github/PULL_REQUEST_TEMPLATE.md)을 작성하여 Pull Request를 제출합니다.

Brain을 더 훌륭하게 만드는 데 참여해 주셔서 감사합니다!

