# 크론잡 구성 교정 사례 — 2026-07-21

## 배경
사용자가 "스케줄 개선" 요청으로 세션 시작. 현재 크론잡 3개 점검 결과, **아침/저녁 잡이 문서화된 검증 구성과 불일치**함이 확인됨.

## 검증된 작동 구성 (기존 스킬 문서와 일치)
| 시간 | 방식 | `no_agent` | `deliver` |
|------|------|------------|-----------|
| 08:00 아침 | `send_morning_briefing.py` 스크립트 | `true` | `telegram:8091068428` |
| 09:00 운세 | `daily-ziwei-fortune` 스킬 | `false` | `telegram:8091068428` |
| 20:00 저녁 | `append_daily_summary.py` 스크립트 | `true` | `telegram:8091068428` |

## 발견된 불일치 (교정 전)
| 잡 | 실제 구성 | 문제 |
|------|------------|------|
| 08:00 아침 | 스킬 `morning-briefing-growth` + 에이전트, `deliver: telegram:8091068428:190` | **문서엔 스크립트+no_agent** — 스킬+에이전트 패턴은 운세용으로만 검증됨 |
| 20:00 저녁 | 스크립트 `append_daily_summary.py` + `no_agent: true`, `deliver: telegram:8091068428:190` | `thread_id:190` 포함 — 문서엔 chat_id만 지정 |
| 09:00 운세 | 스킬 + 에이전트, `deliver: telegram:8091068428:190` | `thread_id:190` 포함 (사용자 요청으로 유지) |

## 피트폴 매핑 (기존 스킬 표와 정확 일치)
| 증상 | 원인 | 해결 |
|------|------|------|
| 아침/저녁 잡만 실패, 운세는 성공 | 운세는 스킬+에이전트(자체 스레드 해결), 아침/저녁은 스크립트+no_agent | **둘 다 `no_agent: true` + 명시적 chat_id로 통일** |
| `origin`으로 안 옴 | 백그라운드에서 생성 스레드 바인딩 깨짐 | `telegram:CHAT_ID`로 채팅 직접 지정 |
| `Message thread not found` | 홈 채널 토픽 삭제됨 | `deliver: "telegram:CHAT_ID"` 명시로 토픽 의존성 제거 |

## 교정 조치
1. **아침 08시**: `morning-briefing-growth` 스킬 제거 → `script: send_morning_briefing.py`, `no_agent: true`, `deliver: telegram:8091068428`, `skills: []`
2. **저녁 20시**: `deliver`에서 `:190` 제거 → `telegram:8091068428`
3. **운세 09시**: 사용자 요청으로 기존 구성 유지 (`thread_id` 포함)

## 교훈
- **스킬 문서가 이미 정확함** — 크론잡 구성이 문서를 따르지 않고 있었음
- `morning-briefing-growth` 스킬은 "브리핑 내용 생성"만 담당, 전송은 별도 스크립트(`send_morning_briefing.py`)가 담당한다는 **구현 분리**가 문서에 명시돼 있었으나 크론잡 등록 시 무시됨
- 신규 크론잡 작성 시 `cronjob-telegram-delivery` 스킬의 **체크리스트 필수 준수** 필요
- `thread_id` 의존성은 **모든 루틴 잡에서 제거**가 정석 (운세도 향후 제거 권장)

## 검증 명령어
```bash
# 아침 브리핑 스크립트 로컬 테스트
python scripts/send_morning_briefing.py

# 저녁 요약 스크립트 로컬 테스트
python scripts/append_daily_summary.py

# 크론잡 목록 확인
hermes cronjob list
```