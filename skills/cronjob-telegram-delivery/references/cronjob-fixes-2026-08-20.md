# 크론잡 설정 수정 세션 기록 — 2026-08-20

## 문제 요약
크론잡 3개 모두 설정 드리프트 상태였음. `cronjob-telegram-delivery` 스킬 문서의 검증된 작동 구성과 실제 구성이 불일치.

## 발견된 문제 & 수정 내역

| 잡 | 문제 | 수정 |
|-----|------|------|
| **daily-architect-briefing** (08:00) | 스크립트 모드(`send_morning_briefing.py` + `no_agent: true`)로 설정돼 있었으나, 브리핑 *내용 생성*은 `morning-briefing-growth` 스킬(에이전트)이 담당해야 함. 스크립트는 파일 읽기/전송만 수행. | `script: ""`, `skills: ["morning-briefing-growth"]`, `no_agent: false`(에이전트 모드)로 변경 |
| **evening-summary** (20:00) | 에이전트+프롬프트 방식(`script: null`, `no_agent: false`) → 성장일기 append 안 됨, 모델 404 에러 | `script: "append_daily_summary.py"`, `no_agent: true`, 모델 `meta/llama-3.1-70b-instruct`로 변경 |
| **daily-horoscope** (09:00) | 모델 `nvidia/nemotron-3-ultra-550b-a55b` (HTTP 404 빈발), `script: "placeholder.py"` 잔재 | 모델 `nvidia/meta-llama-3.1-70b-instruct`로 변경, `script: ""`로 클리어 |

## 모델 표준화
- **검증된 유일한 NVIDIA 모델**: `nvidia/meta-llama-3.1-70b-instruct` (2026-08-19 08:09 성공 확인)
- `nemotron-3-ultra`: HTTP 404 + Internal server error 빈발 → 크론잡 사용 금지
- `llama-3.1-nemotron-70b-instruct`: HTTP 404 (Function not found) → 크론잡 사용 금지
- `config.yaml` `fallback_model` (nous/hermes-3-llama-3.1-405b): 404/500에서는 트리거 안 됨(429/529/503/connection failure만). Nous OAuth 미설정 시 폴백 불가.

## 누락 스크립트 복구
- `daily-ziwei-fortune` 스킬 필수 스크립트 `analyze_month.py`가 `/e/withc/Documents/agentbrain/scripts/`에 부재
- 스킬 디렉토리(`C:\Users\withc\AppData\Local\hermes\skills\astrology\daily-ziwei-fortune\scripts\analyze_month.py`)에서 복사해 배치
- `analyze_today.py`, `analyze_month.py`, `calculate_ganji.py` 모두 동작 검증 완료

## thread_id 완전 제거
- 모든 잡 `deliver: "telegram:8091068428"`로 통일 (thread_id `:190` 등 제거)
- 스킬+에이전트 방식도 백그라운드에서 DM 스레드 바인딩 깨지므로 thread_id 금지

## 크론잡 도구 업데이트 시 주의사항
- `cronjob` 도구(에이전트 내부)의 `update` 액션은 `model`/`provider` 필드 변경 시 종종 "No updates provided" 반환
- `hermes cron edit <job_id> --model <model> --provider <provider>` CLI 명령이 더 안정적
- 스크립트 모드 ↔ 에이전트 모드 전환 시 `--script ""` / `--agent` 플래그 필요

## 최종 검증된 구성 (2026-08-20)

| 잡 | 방식 | 모델 | 스크립트/스킬 | no_agent | deliver |
|-----|------|------|--------------|----------|---------|
| 08:00 아침 | 스킬+에이전트 | `meta/llama-3.1-70b-instruct` | `morning-briefing-growth` | false | `telegram:8091068428` |
| 09:00 운세 | 스킬+에이전트 | `meta/llama-3.1-70b-instruct` | `daily-ziwei-fortune` | false | `telegram:8091068428` |
| 20:00 저녁 | 스크립트 | `meta/llama-3.1-70b-instruct` | `append_daily_summary.py` | true | `telegram:8091068428` |

## 아침/저녁 루프 의존성 재확인
- 08:00 브리핑이 20:00 저녁 요약이 append된 파일을 읽어야 정상 컨텍스트 확보
- 저녁 요약 실패 시(스크립트 미실행/에러) → 다음 날 아침 브리핑에 전날 실제 완료 내역 누락
- **저녁 20:00 정시 실행이 아침 08:00 브리핑 품질의 전제조건** → 스크립트 방식(`no_agent: true`)으로만 보장 가능