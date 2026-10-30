# 아침 브리핑 2단계 아키텍처 (생성→전송 분리) — 2026-09-08

## 배경
- 기존: 08:00 단일 잡(`daily-architect-briefing`)이 `send_morning_briefing.py`로 파일 읽기만 수행 → 빈 템플릿 전송
- 문제: **브리핑 생성 에이전트가 크론에 없어서 내용이 비어있음**

## 해결: 2단계 파이프라인

| 단계 | 시각(KST) | 시각(UTC) | 잡 이름 | 방식 | 역할 |
|------|-----------|-----------|---------|------|------|
| **1. 생성** | 07:50 | 22:50 (전날) | `morning-briefing-generation` | 스킬+에이전트 (`morning-briefing-growth`) | 어제 일지 읽어 풍부한 브리핑 내용 생성 → 성장일기 파일 작성 |
| **2. 전송** | 08:00 | 23:00 (전날) | `daily-architect-briefing` | 스크립트+no_agent (`send_morning_briefing.py`) | 생성된 파일 읽기 → 저녁요약 제외 → 4000자 제한 → 텔레그램 전송 |

## 크론잡 설정
```bash
# 1단계: 생성 (07:50 KST = 22:50 UTC 전날)
cronjob create \
  --name "morning-briefing-generation" \
  --schedule "50 22 * * *" \
  --skill "morning-briefing-growth" \
  --deliver "telegram:8091068428" \
  --no-agent false

# 2단계: 전송 (08:00 KST = 23:00 UTC 전날) — 기존 유지
cronjob update --job-id <daily-architect-briefing-id> \
  --schedule "0 23 * * *" \
  --script "send_morning_briefing.py" \
  --no-agent true \
  --deliver "telegram:8091068428"
```

## 핵심 포인트
1. **생성 잡은 model/provider 생략** — provider default 사용 (nemotron 404 회피)
2. **전송 잡은 no_agent: true + 스크립트** — 인코딩/길이 제한 안정적
3. **순서 보장**: 생성(07:50) → 전송(08:00) 10분 간격으로 실행 순서 보장
4. **저녁 요약(20:00) 성공이 전제** — 전날 저녁 요약이 append돼야 아침 생성 시 컨텍스트 확보

## 검증 체크리스트
- [ ] `cronjob list`로 두 잡 모두 enabled, schedule UTC 기준 확인
- [ ] `next_run_at` KST 시각이 07:50 / 08:00 인지 확인
- [ ] 생성 잡 실행 후 성장일기 파일에 풍부한 내용(환경데이터, P0~P4, 인사이트, 성장포인트, 에너지전략) 작성되는지 확인
- [ ] 전송 잡이 생성된 파일 읽어 컴팩트 템플릿으로 텔레그램 전송되는지 확인

## 참고
- `morning-briefing-growth` 스킬 Workflow 섹션에 2단계 명시 완료
- `cronjob-telegram-delivery` 스킬 체크리스트에 10번 항목(순서 보장) 추가 완료