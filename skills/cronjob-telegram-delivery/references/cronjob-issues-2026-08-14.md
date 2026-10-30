# 2026-08-14 크론잡 이슈 요약 및 조치 기록

## 발견된 문제 (로그 분석)

### 1. `evening-summary` 잡 (Job ID: `ffa9d7db72b8`) — **여전히 에이전트 모드**
- **상태**: `no_agent: false`, `script: null` (기술된 스킬 명세와 불일치)
- **증상**: 2026-08-13 20:07 실행 실패 — `RuntimeError: HTTP 404: Error code: 404`
- **원인**: NVIDIA `nemotron-3-ultra-550b-a55b` 모델 엔드포인트 404 (모델 미존재)
- **로그 증거**:
  ```
  2026-08-13 20:06:58,544 ERROR cron.scheduler: Job 'evening-summary' failed: RuntimeError: HTTP 404: Error code: 404
  2026-08-13 20:06:59,165 WARNING cron.scheduler: Job 'ffa9d7db72b8': origin has thread_id=3093 but delivery target lost it (deliver=telegram:8091068428, target={'platform': 'telegram', 'chat_id': '8091068428', 'thread_id': None})
  ```

### 2. NVIDIA 모델 `nemotron-3-ultra-550b-a55b` — **HTTP 404 상시 발생**
- **모델**: `nvidia/nemotron-3-ultra-550b-a55b`
- **프로바이더**: `nvidia` (base_url: `https://integrate.api.nvidia.com/v1`)
- **에러**: `HTTP 404: Error code: 404` (모든 호출에서 3회 재시도 후 최종 실패)
- **영향 잡**: `daily-horoscope` (09:00), `evening-summary` (20:00), `daily-architect-briefing` (08:00 - 수동 실행 시 재시도 후 성공)
- **중요**: 404는 config.yaml의 `fallback_model` 트리거 조건(429, 529, 503, connection failures)에 **포함되지 않음** → 폴백 미작동 가능성 높음

### 3. `daily-horoscope` 스킬 필수 스크립트 부재
- **스킬 요구사항**: `scripts/analyze_today.py`, `scripts/analyze_month.py`
- **실제 존재**: `/e/withc/Documents/agentbrain/scripts/calculate_ganji.py`만 있음
- **결과**: 스킬 실행 시 `analyze_today.py` 실행 시도 → `No such file or directory` 에러 (로그 확인)

### 4. Thread ID 전달 이슈 (재확인)
- `daily-architect-briefing`: `origin thread_id=190` → `delivery target thread_id=None`
- `evening-summary`: `origin thread_id=3093` → `delivery target thread_id=None`
- **해결**: 모든 잡 `deliver: "telegram:8091068428"` (chat_id만, thread_id 없음) — 이미 적용��이나 재확인 필요

---

## 오늘 조치한 내용 (2026-08-14 세션)

### 1. `evening-summary` 잡 수정 ����
```bash
cronjob action=update job_id=ffa9d7db72b8 no_agent=true script="append_daily_summary.py"
```
- 변경 전: `no_agent: false`, `script: null`
- 변경 후: `no_agent: true`, `script: "append_daily_summary.py"`
- 테스트 실행 성공: `python scripts/append_daily_summary.py` → 정상 출력 확인
- GrowthDiary 2026-08-14.md에 append 완료

### 2. Config.yaml 폴백 모델 추가 ����
```yaml
fallback_model:
  provider: nous
  model: hermes-3-llama-3.1-405b
```
- `nous` = Nous Portal OAuth (별도 API 키 불필요, Hermes 인증으로 동작)
- 트리거: 429, 529, 503, connection failures (404 미포함 주의)
- 주석 처리된 예제 코드 언커��트하여 적용

### 3. `append_daily_summary.py` 동작 검증
- 성장일기 파일 읽기 → 라인번호 프리픽스 제거 → 타임스��프 ��션 파싱 → 동적 요약 생성 → 파일 append + stdout 출력
- 당일 수동 기록이 없어 빈 요약 출력되었으나 구조 정상 작동 확인

---

## 남은 미해결 이슈 (우선순위순)

| 순위 | 이슈 | 권장 조치 |
|------|------|-----------|
| **P0** | NVIDIA 모델 404로 크론잡 실패 반복 | 크론잡 3개 모두 `model: nous/hermes-3-llama-3.1-405b`로 직접 변경 (폴백 의존하지 않음 — 404 트리거 안 ��) |
| **P1** | `daily-horoscope` 필수 스크립트 없음 | `/e/withc/Documents/agentbrain/scripts/analyze_today.py`, `analyze_month.py` 생성 |
| **P2** | `execute_code` 크론잡에서 차단 | 모닝 브리�� 스킬/에이전트에서 `execute_code` 호출 시도 → `terminal`로 대체 또는 크론 전용 로직 분리 |
| **P3** | `append_daily_summary.py` 동적 파싱 로직 검증 | 성장일기 파일 읽기 → 실제 완료 작업 파싱 → 동적 요약 생성 로직 검증 필요 (실제 기록 있을 때 테스트) |

---

## 재발 방지 체크리스트 (기존 스킬에 반영 필요)

### 크론잡 생성/수정 시 필수 검증 항목
- [ ] `deliver: "telegram:8091068428"` — **thread_id 절대 포함 금지** (모든 잡 공통: no_agent/스크립트/스킬+에이전트 구분 없음)
- [ ] `no_agent: true` + `script: "파일명.py"` — **스킬+에이전트 방식 금지** (아침/저녁 잡)
- [ ] 스크립트 로컬 테스트: `python scripts/파일명.py` → stdout 정상 출력 확인
- [ ] 모델이 NVIDIA `nemotron-3-ultra`가 아닌지 확인 — 404 발생 모델 사용 금지
- [ ] `cronjob action=update`로 `deliver`, `script`, `no_agent` 동시 ��신

### 모델 설정 권장사항
- **크론잡 전용**: `nous/hermes-3-llama-3.1-405b` (OAuth, 무료, 안정적, 404 없음)
- **폴백**: config.yaml에 `fallback_model: provider=nous` 설정�� (429/503/연결실패만 트리거, **404 미포함**)
- **NVIDIA `nemotron`**: 사용 중단 권장 — 엔드포인트 404 상시 발생

---

## 참조: 현재 크론잡 구성 (2026-08-14 수정 후)

| 잡 | Job ID | 스케줄 | script | no_agent | deliver | model |
|-----|--------|--------|--------|----------|---------|-------|
| daily-architect-briefing | 2f7761517a38 | 0 8 * * * | (skill 방식) | false | telegram:8091068428 | nvidia/nemotron-3-ultra **변경 필요** |
| daily-horoscope | adb8b4577eb6 | 0 9 * * * | (skill 방식) | false | telegram:8091068428 | nvidia/nemotron-3-ultra **변경 필요** |
| evening-summary | ffa9d7db72b8 | 0 20 * * * | append_daily_summary.py | **true** ���� | telegram:8091068428 | nvidia/nemotron-3-ultra **변경 필요** |

> �������� **모두 NVIDIA 모델 사용 중 — 404 발생. P0로 모델 변경 필요.**

---

## 세션 간 컨텍스트 (차기 세션용)

### 해결된 것
- ✅ `evening-summary` 잡: `no_agent: true` + `script: append_daily_summary.py` 적용 완료
- ✅ config.yaml fallback_model 추가 완료 (`nous/hermes-3-llama-3.1-405b`)
- ✅ 저녁 요약 스크립트 로컬 테스트 통과

### 다음 세션에서 해야 할 것 (순서대로)
1. `cronjob action=update`로 3개 잡 모두 `model: "nous/hermes-3-llama-3.1-405b"`, `provider: "nous"` 변경
2. `daily-horoscope`용 `analyze_today.py`, `analyze_month.py` 생성 (`/e/withc/Documents/agentbrain/scripts/`)
3. `daily-architect-briefing` 스킬/에이전트에서 `execute_code` 호출 부분 제거 또는 `terminal`로 대체
4. 실제 성장일기 기록이 있는 날 저녁 요약 스크립트 테스트 (동적 파싱 검증)

---

## 2026-08-18 실행 검증 완료 (Verified)

### 아침 브리핑(`daily-architect-briefing`) 크론잡 실행 성공
- **실행 시각**: 2026-08-18 08:00 KST
- **실행 결과**: `execute_code` 미사용 → 블록 없음, 정상 완료
- **파일 생성**: `C:\e\withc\Documents\GrowthDiary\2026-08-18.md` (7538 bytes, 68 lines)
- **이중 포맷 출력**: 파일 저장용 상세 포맷 + 텔레그램 전송용 컴팩트 템플릿 동시 생성 확인
- **사용 툴 체인**: `terminal`(date/ls) → `search_files`(경로 확인) → `read_file`(어제 일지) → 분석/작성 → `write_file`(오늘 일지) — `execute_code` 없음
- **핵심 확인**: `morning-briefing-growth` 스킬의 `execute_code` 미사용 패턴이 크론잡 환경에서 검증됨

### 저녁 요약(`evening-summary`) — 대기 중 (20:00 실행 예정)
- 잡 설정: `no_agent: true`, `script: "append_daily_summary.py"` (2026-08-14 수정 완료)
- 20:00 자동 실행 시 성장일기 append + 텔레그램 전송 검증 예정

### 남은 P0 이슈 — 모델 변경 (NVIDIA 404 해결)
- `daily-architect-briefing`, `daily-horoscope`, `evening-summary` 3개 잡 모두 여전히 `nvidia/nemotron-3-ultra` 사용 중
- `cronjob action=update`로 `provider: "nous"`, `model: "hermes-3-llama-3.1-405b"` 변경 필요

---

## 관련 파일 위치 (업데이트)

| 파일 | 경로 |
|------|------|
| 크론잡 설정 | `/c/Users/withc/AppData/Local/hermes/cron/jobs.json` |
| 크론잡 출력 로그 | `/c/Users/withc/AppData/Local/hermes/cron/output/<job_id>/` |
| 에러 로그 | `/c/Users/withc/AppData/Local/hermes/logs/errors.log` |
| 에이전트 로그 | `/c/Users/withc/AppData/Local/hermes/logs/agent.log` |
| 아침 브리�� 스크립트 | `/c/Users/withc/AppData/Local/hermes/scripts/send_morning_briefing.py` |
| 저녁 요약 스크립트 | `/c/Users/withc/AppData/Local/hermes/scripts/append_daily_summary.py` |
| 자미두수 명반 | `/e/withc/Documents/agentbrain/zwd_chart.md` |
| 간지 계산 스크립트 | `/e/withc/Documents/agentbrain/scripts/calculate_ganji.py` |
| `daily-ziwei-fortune` 스킬 | `C:\\Users\\withc\\AppData\\Local\\hermes\\skills\\astrology\\daily-ziwei-fortune\\SKILL.md` |
| Config.yaml | `/c/Users/withc/AppData/Local/hermes/config.yaml` (fallback_model 추가��) |