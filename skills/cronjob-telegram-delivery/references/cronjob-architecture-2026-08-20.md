# 2026-08-20 크론잡 아키텍처 재정립 및 모델 정책 변경

## 변경 배경
- 아침 브리핑 크론잡 실행 시 NVIDIA API 타임아웃(90초) 발생
- 사용자 요청: "모델 고정 설정이 문제 같은데 그냥 현재 모델들 자연히 쓰게 설정변경하자"
- 기존: 크론잡별 `--model meta/llama-3.1-70b-instruct --provider nvidia` 명시적 핀
- 변경: 크론잡 모델 핀 제거 → 전역 `model.default` 자연 적용

## 적용된 변경사항

### 1. 크론잡별 모델 핀 제거
```bash
hermes cron edit 2f7761517a38 --model "" --provider ""
hermes cron edit adb8b4577eb6 --model "" --provider ""
hermes cron edit ffa9d7db72b8 --model "" --provider ""
```

### 2. 전역 기본 모델 설정
```bash
hermes config set model.default nvidia/meta-llama-3.1-70b-instruct
```

### 3. 아침 브리핑 아키텍처 명확화 ("구현 분리" 패턴)
| 요소 | 설정 |
|------|------|
| 크론잡 ID | `2f7761517a38` |
| 이름 | `daily-architect-briefing` |
| 스킬 | `morning-briefing-growth` |
| 스크립트 | `""` (비움) |
| no_agent | `false` |
| 모델 | 전역 기본값 사용 (핀 없음) |

**동작 원리:**
1. 크론잡이 `morning-briefing-growth` 스킬(에이전트)로 브리핑 내용 생성
2. 생성된 내용을 `E:/withc/Documents/GrowthDiary/YYYY-MM-DD.md`에 저장
3. 별도 전송 스크립트 `send_morning_briefing.py`(`no_agent: true`)가 파일 읽어 텔레그램 전송
4. 전송 스크립트는 **별도 크론잡이 아님** — 참고용/수동 실행용

### 4. 저녁 요약 (기존 유지)
| 요소 | 설정 |
|------|------|
| 크론잡 ID | `ffa9d7db72b8` |
| 이름 | `evening-summary` |
| 스크립트 | `append_daily_summary.py` |
| no_agent | `true` |
| 모델 | N/A (스크립트 방식) |

### 5. 운세 (기존 유지)
| 요소 | 설정 |
|------|------|
| 크론잡 ID | `adb8b4577eb6` |
| 이름 | `daily-horoscope` |
| 스킬 | `daily-ziwei-fortune` |
| no_agent | `false` |
| 모델 | 전역 기본값 사용 (핀 없음) |

## NVIDIA 모델 안정성 현황 (2026-08-20 기준)

| 모델 | 상태 | 비고 |
|------|------|------|
| `nvidia/nemotron-3-ultra-550b-a55b` | **사용 금지** | HTTP 404 + Internal server error 빈발 |
| `nvidia/llama-3.1-nemotron-70b-instruct` | **사용 금지** | HTTP 404 (Function not found) |
| `nvidia/meta-llama-3.1-70b-instruct` | **권장** | 작동 확인됨 (2026-08-19 08:09 성공) |

> **중요**: `config.yaml` `fallback_model`(`nous/hermes-3-llama-3.1-405b`)은 404/500에서 트리거 안 됨. 429/529/503/connection failure만 해당. Nous OAuth 미설정 시 폴백 불가.

## 검증된 크론잡 구성 (2026-08-20)

```
hermes cron list

2f7761517a38 [active]  # daily-architect-briefing
  Schedule: 0 8 * * *
  Skills: morning-briefing-growth
  Script: (none)
  Mode: agent (skill)
  Model: (global default)

adb8b4577eb6 [active]  # daily-horoscope
  Schedule: 0 9 * * *
  Skills: daily-ziwei-fortune
  Mode: agent (skill)
  Model: (global default)

ffa9d7db72b8 [active]  # evening-summary
  Schedule: 0 20 * * *
  Script: append_daily_summary.py
  Mode: no-agent (script stdout)
  Model: N/A
```

## 핵심 원칙 재확인
1. **모든 잡 공통**: `deliver: "telegram:8091068428"` (thread_id 절대 금지)
2. **아침 브리핑**: 스킬+에이전트 모드 (내용 생성), 전송은 파일 읽기 스크립트로 별도 처리
3. **저녁 요약**: 스크립트+no_agent 방식 (파일 append + 전송 동시)
4. **운세**: 스킬+에이전트 모드 (thread_id 없이 DM 직접 전송)
5. **모델**: 크론잡별 핀 없음 → 전역 기본값 자연 적용