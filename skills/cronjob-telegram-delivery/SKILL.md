---
name: cronjob-telegram-delivery
description: Hermes 크론잡을 텔레그램으로 안정적으로 전송하기 위한 설정 패턴, 스크립트 작성 가이드, 트러블슈팅 절차
---

# 크론잡 텔레그램 전송 신뢰성 가이드

이 스킬은 Hermes 크론잡(`cronjob` 도구)이 텔레그램으로 메시지를 **확실하게 전달**하도록 설정하는 패턴을 문서화합니다. 배경 실행 환경에서 발생하는 인코딩, 스레드, 길이 제한, 전송 경로 문제를 해결합니다.

## 핵심 원칙: `no_agent: true` + 명시적 `chat_id`

| 설정 | 값 | 이유 |
|------|-----|------|
| `no_agent` | `true` | 스크립트 stdout이 에이전트 응답 없이 **그대로 메시지 본문**이 됨. 마크다운/이모지 인코딩 이슈(cp949) 회피. |
| `deliver` | `telegram:8091068428` | 홈 채널의 **삭제된 토픽/스레드 의존성 제거**. `origin`은 생성 시점 스레드 바인딩이라 백그라운드에서 깨짐. |
| `script` | `.py` 파일 | 스킬/프롬프트 대신 **결정적 스크립트** 사용. 재현 가능, 디버깅 용이. |

## 스크립트 작성 템플릿

### 1. 기본 구조 (`scripts/` 하위 참조)
```python
#!/usr/bin/env python3
import sys
from pathlib import Path
from datetime import datetime, timezone, timedelta

KST = timezone(timedelta(hours=9))

def truncate_for_telegram(text: str, max_len: int = 4000) -> str:
    """텔레그램 4096자 제한 내 안전 자르기"""
    if len(text) <= max_len:
        return text
    return text[:max_len] + f"\n\n... (전체 {len(text)}자, 파일에서 확인)"

def main():
    # 1. 데이터 수집/생성
    content = generate_content()
    # 2. 길이 제한 적용
    content = truncate_for_telegram(content)
    # 3. stdout 출력 = 텔레그램 메시지
    print(content)

if __name__ == "__main__":
    main()
```

### 2. 파일 읽기형 (아침 브리핑용)
```python
# send_morning_briefing.py 참조
DIARY_DIR = Path(r"E:\withc\Documents\GrowthDiary")
TODAY_STR = datetime.now(KST).strftime("%Y-%m-%d")
BRIEFING_FILE = DIARY_DIR / f"{TODAY_STR}.md"

def main():
    if not BRIEFING_FILE.exists():
        print(f"파일 없음: {BRIEFING_FILE}")
        return
    with open(BRIEFING_FILE, "r", encoding="utf-8") as f:
        print(truncate_for_telegram(f.read()))
```

### 3. 내용 생성형 (저녁 정리용)
```python
# append_daily_summary.py 참조
def main():
    summary = "오늘 하루 일과 정리를 마칩니다.\n\n[운동 알림]..."
    append_to_diary(summary)  # 파일 기록
    print(summary)            # 텔레그램 전송
```

## 크론잡 생성/수정 체크리스트

```bash
# 1. 스크립트 준비 (scripts/ 하위)
hermes terminal "python scripts/send_morning_briefing.py"  # 로컬 테스트

# 2. 크론잡 생성 (no_agent=true, 명시적 chat_id, UTC 스케줄)
# 아침 08:00 KST → 23:00 UTC (전날)
hermes cronjob create \
  --name "daily-architect-briefing" \
  --schedule "0 23 * * *" \
  --script "send_morning_briefing.py" \
  --no-agent true \
  --deliver "telegram:8091068428" \
  --model "nvidia/meta-llama-3.1-70b-instruct"

# 저녁 20:00 KST → 11:00 UTC
hermes cronjob create \
  --name "evening-summary" \
  --schedule "0 11 * * *" \
  --script "append_daily_summary.py" \
  --no-agent true \
  --deliver "telegram:8091068428"

# 운세 09:00 KST → 00:00 UTC
hermes cronjob create \
  --name "daily-horoscope" \
  --schedule "0 0 * * *" \
  --skill "daily-ziwei-fortune" \
  --model "nvidia/meta-llama-3.1-70b-instruct" \
  --deliver "telegram:8091068428"

# 3. 기존 잡 수정
hermes cronjob update --job-id <id> --no-agent true --deliver "telegram:8091068428" --schedule "0 23 * * *" --model "nvidia/meta-llama-3.1-70b-instruct"

## 주요 피트폴 & 해결

| 증상 | 원인 | 해결 |
|------|------|------|
| `cp949 codec can't encode 📋` | 윈도우 에이전트 응답 인코딩 | `no_agent: true`로 스크립트 stdout 직전달 |
| `Message thread not found` | 홈 채널 토픽 삭제됨 | `deliver: "telegram:CHAT_ID"` 명시 |
| `origin`으로 안 옴 | 백그라운드에서 생성 스레드 바인딩 깨짐 | 동일하게 `telegram:CHAT_ID` 사용 |
| 메시지 잘림/안 옴 | 4096자 초과 | `truncate_for_telegram()` 4000자 안전 마진 |
| 스크립트 실행됐는데 메시지 없음 | `no_agent: false`(기본)면 에이전트 응답만 전송 | `no_agent: true` 필수 |
| 한글 깨짐 | 콘솔 인코딩 | 스크립트에서 `encoding="utf-8"` 명시, `print()`만 사용 |
| **아침/저녁 잡만 실패, 운세는 성공** | 운세는 스킬+에이전트(자체 스레드 해결), 아침/저녁은 스크립트+no_agent | **둘 다 `no_agent: true` + 명시적 chat_id로 통일** |
| **수동 실행 성공, 예약 실행 실패** | `origin`은 생성 시점 스레드 바인딩, 백그라운드에서 다른 세션이라 깨짐 | `telegram:CHAT_ID`로 채팅 직접 지정 |
| **아침 브리핑 8KB → 전송 실패** | 텔레그램 4096자 하드 제한 | 파일 읽기 스크립트에 `truncate_for_telegram(4000)` 필수 |
| **`no_agent` 스크립트 stdout 비어서 silent run** | `_sanitize_subprocess_env`가 PATH 등 필수 환경변수 제거 → subprocess 실행 시 stdout 빈 문자열 | 스크립트를 `send_morning_briefing.py` 패턴(파일 읽기 → print)으로 통일; 환경변수 의존 로직 제거 |
| **`deliver`에 thread_id 포함 시 no_agent 잡 전송 안 됨** | `deliver: "telegram:8091068428:190"` 형태면 thread 있는 토픽으로 라우팅 시도 → DM에서 실패 | `deliver: "telegram:8091068428"` (chat_id만, thread_id 없음) 강제 |
| **`deliver`에 thread_id 포함 시 스킬+에이전트 잡도 전송 안 됨** | `daily-horoscope` 잡이 `telegram:8091068428:190`로 설정 → `HTTP 404` / `Response remained truncated` 실패 | **모든 잡 공통: `thread_id 절대 포함 금지`** — 스킬+에이전트도 백그라운드에서 DM 스레드 바인딩 깨짐 |
| **저녁 요약이 성장일기 파일에 append 안 됨** | `evening-summary` 잡이 에이전트+프롬프트 방식(`script: null`, `no_agent: false`) → 텔레그램 전송만 하고 파일 append 로직 없음 | **잡을 `script: append_daily_summary.py`, `no_agent: true`로 변경** (2026-07-27 완료) |
| **`append_daily_summary.py`가 하드코딩 템플릿만 출력** | 스크립트가 성장일기 파일을 읽고 실제 작업 내역을 파싱해 동적 요약 생성하는 로직 없음 | **스크립트 개선 필요**: 성장일기 파일 읽기 → ✅ 완료된 작업/진행 내역 파싱 → 동적 요약 생성 → append + print (작업 예정) |
| **저녁 요약 실행 실패/지연 (2026-07-28~29)** | `evening-summary`가 `no_agent: false`(에이전트 모드)로 남아있어 `HTTP 500: instance_id not found` 실패(07-28), 2시간+ 지연 실행(07-29 22:04) 발생 | **완전 `no_agent: true` + 스크립트 방식으로 전환 필수** — 에이전트 모드는 백엔드 인스턴스 할당 실패 시 실행 자체가 안 됨 |
| **아침/저녁 루프 의존성** | 08:00 모닝 브리핑이 전날 20:00 저녁 요약이 append된 파일을 읽어야 정상 컨텍스트 확보 → 저녁 요약 실패/지연 시 아침 브리핑에 전날 실제 완료 내역 누락 → 괴리감 발생 | **저녁 20:00 정시 실행이 아침 08:00 브리핑 품질의 전제조건** — 스크립트 방식(`no_agent: true`)으로만 보장 가능 |
| **Telegram "Chat not found"** | Delivery fails, cron jobs show `last_delivery_error: "Chat not found"` | Verify bot membership in target chat; update `.env` TELEGRAM_CHAT_ID and all cron job `deliver` fields |
| **Config drift cascade** | All unpinned cron jobs fail after global model/provider change | Pin each job explicitly: `cronjob action=update job_id=<id> provider=<p> model=<m>` |
| **Provider HTTP 500 (server-side)** | Cron jobs fail with `Internal server error`, gateway retries exhaust | Switch provider in `config.yaml` or add fallback model; provider outage is not a config issue |
| **Windows encoding: cp949 vs utf-8** | `UnicodeDecodeError: 'utf-8' codec can't decode byte 0xbf` | Set `PYTHONIOENCODING=utf-8` or `chcp 65001` before running gateway; use `PYTHONIOENCODING=utf-8 hermes gateway run` |

### 검증된 작동 구성 (2026-09-08 현재 — 완료)

| 잡 | 스크립트/스킬 | `no_agent` | `deliver` | 모델 | 비고 |
|-----|--------------|------------|-----------|------|------|
| **생성 07:50 KST** | `morning-briefing-growth` 스킬 | `false` | `telegram:8091068428` | (provider default) | **아침 브리핑 내용 생성** — 어제 일지 읽어 풍부한 브리핑 파일 작성 |
| 전송 08:00 KST | `send_morning_briefing.py` | `true` | `telegram:8091068428` | (no_agent) | 생성된 파일 읽기 + 저녁요약 제외 + 4000자 제한 전송 |
| 저녁 20:00 KST | `append_daily_summary.py` | `true` | `telegram:8091068428` | (no_agent) | 성장일기 파싱 → 동적 요약 생성 + 파일 append + print |
| 운세 09:00 KST | (스킬: daily-ziwei-fortune) | `false` | `telegram:8091068428` | (provider default) | **스킬+에이전트도 thread_id 금지** — DM 직접 전송 |

> ⚠️ **2026-09-08 변경**: 아침 브리핑을 **생성(07:50, 스킬+에이전트) + 전송(08:00, 스크립트+no_agent)** 2단계로 분리. 생성은 `morning-briefing-growth` 스킬로 풍부한 내용(환경데이터, P0~P4 태스크, 시스템 인사이트, 성장 포인트, 에너지 전략) 자동 작성. 전송은 기존 스크립트가 파일 읽어 텔레그램 전송. **모델 고정 해제** — provider default 사용 (nemotron-3-ultra 404 회피 위해 provider fallback 신뢰).

> ✅ **2026-09-01 수정 완료**: 위 세 잡 모두 정상 구성으로 재등록됨. `nemotron-3-ultra` → `meta-llama-3.1-70b-instruct` 통일, `thread_id` 완전 제거, 아침/저녁 `no_agent: true` + 스크립트 패턴 적용.

> ⚠️ **2026-08-13 수정**: **운세 잡도 `thread_id` 제거 필수** — `telegram:8091068428:190` 형태였으나 `HTTP 404` / `Response remained truncated` 실패. 스킬+에이전트 방식도 백그라운드에서 DM 스레드 바인딩이 깨지므로 **모든 잡 공통: `deliver: "telegram:8091068428"` (chat_id만)**.

> ⚠️ **2026-08-19 수정: NVIDIA 모델별 안정성 차이 & 폴백 미작동**
> - **`nvidia/nemotron-3-ultra-550b-a55b`**: HTTP 404 (Not Found) + Internal server error 빈발 → **크론잡 사용 금지**
> - **`nvidia/llama-3.1-nemotron-70b-instruct`**: HTTP 404 (Function not found for account) → **크론잡 사용 금지**
> - **`nvidia/meta-llama-3.1-70b-instruct`**: **작동 확인됨** (2026-08-19 08:09 성공, 2026-09-01 재확인) → **아침 브리핑/운세 권장 모델**
> - **`config.yaml` `fallback_model` (nous/hermes-3-llama-3.1-405b)**: 404/500에서는 **트리거 안 됨** — 주석에 명시된 429/529/503/connection failure만 해당. 404는 별도 처리 필요.
> - **Nous OAuth 인증 미설정 시** (`nous: logged out`) 폴백 불가 → `hermes auth add nous` 필요하나 브라우저 상호작용 필요로 크론 환경에서 설정 곤란.
>
> **결론**: 크론잡용 모델은 **검증된 NVIDIA 모델(`meta/llama-3.1-70b-instruct`)로 고정**하고, 폴백 의존하지 않기.

> ⚠️ **2026-09-01 신규 발견: Hermes 크론 스케줄러는 UTC 기준**
> - **문제**: 크론잡 `schedule` 필드에 KST(UTC+9) 기준 시간(`0 8 * * *` = 08:00 KST)을 적으면 실제로는 08:00 UTC(=17:00 KST)에 실행됨. `last_run_at`이 예정된 시간보다 9시간 늦게 찍히는 현상으로 확인.
> - **원인**: Hermes 백엔드 스케줄러가 UTC로 동작. `next_run_at`은 KST로 표시되지만 실제 실행은 UTC 스케줄 따름.
> - **해결**: 모든 스케줄을 **UTC 기준**으로 변환해서 등록:
>   - 09:00 KST(운세) → `0 0 * * *` (00:00 UTC)
>   - 20:00 KST(저녁) → `0 11 * * *` (11:00 UTC)
>   - 08:00 KST(아침) → `0 23 * * *` (23:00 UTC, 전날)
> - **체크리스트 추가**: 크론잡 생성/수정 시 `schedule` 값이 UTC 기준인지 **반드시 확인** — KST 의도면 +9시간 보정.

> ⚠️ **2026-08-19 수정: 성장일기 파일 경로 해결 차이**
> - `write_file`/`read_file` 도구: `/e/withc/...` → `C:\e\withc\...` 로 해결 (MSYS 경로를 Windows 네이티브로 매핑)
> - `terminal`/`search_files`: `/e/withc/...` 정상 작동 (MSYS 환경)
> - 스크립트 내 하드코딩 경로 `E:\\withc\\Documents\\GrowthDiary`는 **네이티브 Windows 경로**로 동작함
> - **권장**: 스크립트에서 `Path(r"E:\\withc\\Documents\\GrowthDiary")` 네이티브 경로 사용, 도구 호출 시 `/e/withc/...` MSYS 경로 사용

> ⚠️ **2026-08-19 수정: `append_daily_summary.py` 날짜 처리 한계**
> - 스크립트가 `datetime.now(KST).strftime('%Y-%m-%d')`로 **당일 날짜만 처리** → 수동 실행 시 당일 파일만 읽음
> - 과거 날짜(예: 08-18 저녁 요약)를 08-19에 실행하려면 스크립트 수정 또는 환경변수 주입 필요
> - **개선 예정**: `--date` 인자 또는 `TODAY_OVERRIDE` 환경변수로 임의 날짜 처리 지원

> ⚠️ **신규/수정 크론잡 작성 시 필수 체크리스트 (2026-09-08 업데이트)**
> 1. `deliver: "telegram:8091068428"` 명시 (thread_id **절대 포함 금지** — **모든 잡 공통**: no_agent/스크립트/스킬+에이전트 구분 없음)
> 2. 스크립트 방식이면 `no_agent: true`, `print(summary_text)`로 메시지 출력
> 3. 스크립트는 **환경변수 의존 없이** 파일 읽기/생성 → `print()` 패턴 사용
> 4. **에이전트(스킬+LLM) 잡은 모델 명시적 핀 필수** (2026-09-17 교정) — 이전엔 "provider default 사용"으로 권장했으나, **drift_skip 보안 가드** 때문에 unpinned 에이전트 잡은 글로벌 기본 모델이 생성 시점 스냅샷과 달라지면 실패-닫힘(fail closed)으로 스킵됨 (#44585). 증상: `RuntimeError: [drift_skip] ... binary config drifted ... this job is unpinned. No inference call was made.` 결론: **스킬+에이전트 잡(운세, 모닝브리핑 생성)은 `--model <작동모델> --provider <provider>`로 명시 핀**. no_agent 스크립트 잡은 추론 안 하므로 모델 무시(핀 불필요).
> 5. `python -c "..."` 직접 실행해 stdout 확인 후 등록
> 6. 기존 잡 수정 시 `cronjob action=update`로 `deliver`·`script`·`no_agent` 동시 갱신 (no_agent 스크립트 잡은 model/provider 생략 OK, **스킬+에이전트 잡은 `--model`/`--provider`로 작동 모델 명시 핀**)
> 7. 성장일기 경로는 스크립트에서 `E:\\withc\\Documents\\GrowthDiary` 네이티브 경로 사용
> 8. **`schedule`은 반드시 UTC 기준** — KST 의도면 +9시간 보정 (07:50 KST→22:50 UTC 전날, 08:00 KST→23:00 UTC 전날, 09:00 KST→00:00 UTC, 20:00 KST→11:00 UTC)
> 9. `cronjob list` 후 `next_run_at` KST 시각이 의도한 시각과 일치하는지 검증
> 10. **아침 브리핑 2단계(생성→전송) 순서 보장** — 생성(07:50)이 전송(08:00)보다 10분 앞서 실행되도록 스케줄 설정

## 텔레그램 Chat ID 확인법
1. 텔레그램에서 `@userinfobot` 또는 `@getmyid_bot` 대화
2. 또는 웹 텔레그램 URL에서 `https://web.telegram.org/a/#8091068428` 숫자 부분
3. 그룹/채널이면 `-100` 접두사 붙음 (예: `-1001234567890`)

## 스킬 연계
- `growth-diary` — 일지 파일 생성/관리 (이 스크립트들의 데이터 소스)
- `morning-briefing-growth` — 브리핑 내용 생성 로직 (스크립트는 파일만 읽음)
- `daily-ziwei-fortune` — 운세 생성 (스킬 방식 유지, 동일 chat_id 적용)

## 참고 파일
- `scripts/send_morning_briefing.py` — 아침 브리핑 파일 읽기 + 길이 제한
- `scripts/append_daily_summary.py` — **저녁 요약 동적 생성** (성장일기 파싱 → 실제 작업 내역 요약) + 파일 기록 + 출력
- `references/telegram-limits.md` — 텔레그램 API 제한 사항 정리

---

## 2026-07-22 추가 교훈: 크론잡 설정 드리프트 재발 및 모델 프로바이더 레이트 리밋

### 발생한 문제
1. **아침 브리핑 잡(08:00)** — 문서/스킬 명세대로 `send_morning_briefing.py` + `no_agent: true`여야 하나, 실제로는 `morning-briefing-growth` **스킬 + 에이전트 모드**로 등록돼 있었음 (2026-07-21 교정 후에도 재발 또는 미적용)
2. **모델 `nvidia/nemotron-3-ultra` / provider `nvidia`** — 무료 티어 **분당/시간당 요청 제한(HTTP 429)** 빈번 발생 → 아침 08:00 정각 동시 요청 시 실패 확률 높음
3. **수동 `cronjob run`으로 재시도 시** — 동일 프로바이더라 429 지속, 타 프로바이더(OpenRouter)로 변경 시도했으나 크론잡 실행 컨텍스트에 프로바이더 설정 미등록으로 실패
4. **결국 NVIDIA 프로바이더로 복구 후 성공** — 레이트 리밋이 일시적으로 풀린 시점에 우연히 성공

### 원인 분석
| 문제 | 근본 원인 |
|------|----------|
| 스킬 대신 에이전트 모드 실행 | 크론잡 생성/수정 시 `skill` 필드 채우고 `script`/`no_agent` 비움 — 스킬 문서의 **"아침=스크립트+no_agent" 규칙 무시** |
| 429 에러 빈발 | NVIDIA 무료 엔드포인트 레이트 리밋 엄격 + 08:00 정각 다수 잡 동시 실행(브리핑+운세) → 버스트 트리거 |
| 프로바이더 전환 실패 | `hermes config` 전역 설정에 `openrouter` API 키 미등록 → 크론잡 별도 세션에서 프로바이더 초기화 실패 |

### 대응 가이드 (스킬 체크리스트에 반영)
1. **아침 브리핑 잡은 반드시** `script: send_morning_briefing.py`, `no_agent: true`, `skills: []` — `skill` 필드 **절대 사용 금지**
2. **모델 프로바이더 다변화 고려** — NVIDIA 단일 의존 시 08:00 버스트에 취약. `openrouter`(Claude 등) 백업 프로바이더로 `hermes config set providers.openrouter.api_key ...` 사전 등록 필수
3. **크론잡 등록/수정 시** `cronjob-telegram-delivery` 스킬의 **체크리스트 전 항목 검증** 후 적용 — 특히 `deliver`에 `thread_id` 없음, `no_agent: true` + 스크립트 패턴 확인
4. **레이트 리밋 대응** — 아침 08:00/09:00 잡 간격 벌리기(예: 08:00, 08:30) 또는 동일 프로바이더 잡 분산 스케줄링 검토

### 검증 명령어 (업데이트)
```bash
# 아침 브리핑 잡 현재 구성 확인 — skill 비어있고 script=no_agent=true여야 함
hermes cronjob list | jq '.jobs[] | select(.name=="daily-architect-briefing") | {name, skill, script, no_agent, deliver}'

# 로컬 스크립트 테스트
python scripts/send_morning_briefing.py

# 프로바이더 설정 확인
hermes config get providers.openrouter.api_key
hermes config get providers.nvidia.api_key
```