# Brain 보안 가드레일 및 시크릿(.env) 보호 원칙

## 1. 개요
Brain은 자율 에이전트가 안전하게 로컬 환경 및 클라우드 환경에서 작업할 수 있도록 다계층 보안 가드레일(`path-guard`, `env-sanitizer`, `output-interceptor`)을 운용합니다.

---

## 2. 시크릿 및 민감 파일 보호 정책
### 접근 금지 대상
- **환경 변수 시크릿 파일**: `.env`, `.env.local`, `.env.production` 등 (단, 템플릿 파일인 `.env.example`, `.env.sample`은 구조 확인용으로 열람 허용).
- **버전 관리 메타데이터**: `.git/`, `.git/config` 등.
- **개인키 및 인증서**: `*.pem`, `*.key`, `id_rsa`, `id_ed25519` 등.
- **시스템 주요 디렉터리**: Windows 시스템 폴더(`C:\Windows`), Unix 루트(`/etc`, `/proc` 등).

### 보호 메커니즘
1. **도구 호출 파라미터 검사**:
   - `file.readFileAsync`, `file.writeFileAsync`, `editor.replaceInFileAsync` 등의 파일 경로에 민감 파일이 포함되면 사전에 차단됩니다.
2. **쉘 명령어 필터링**:
   - `shell.executeCommandAsync`로 `cat .env`, `type .env`, `Get-Content .env` 등의 직접 출력을 시도해도 즉시 탐지되어 차단됩니다.
3. **환경 변수 새너타이저**:
   - 자식 프로세스나 샌드박스 쉘을 실행할 때 민감한 API 키나 마스터 패스워드가 유출되지 않도록 새너타이징됩니다.

---

## 3. 에이전트 행동 지침
- **시크릿이 필요할 때**:
  - 에이전트는 API 토큰, 데이터베이스 비밀번호, 메신저 인증키 등을 직접 읽으려 하지 마십시오.
  - 시스템 내부 모듈(`config`, `delivery`, `gateways`)이 이미 안전하게 주입하여 실행하므로, 에이전트는 해당 기능을 수행하는 상위 도구(`cron`, `task`, `gateway`)의 표준 인터페이스를 그대로 활용하십시오.
- **보안 차단 발생 시**:
  - 동일한 금지 파일에 대한 접근을 반복해서 시도하지 마십시오.
  - 보안 위반 에러를 수신하면 즉시 시도를 멈추고, 시스템 지식(`system.readSystemGuideAsync`)을 확인하거나 사용자에게 안전한 대안을 제시하십시오.

