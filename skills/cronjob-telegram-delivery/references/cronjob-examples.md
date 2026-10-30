# 크론잡 설정 예시 (hermes cronjob CLI)

## 아침 브리핑 (매일 08:00 KST)
```bash
hermes cronjob create \
  --name "daily-architect-briefing" \
  --schedule "0 8 * * *" \
  --script "send_morning_briefing.py" \
  --no-agent true \
  --deliver "telegram:8091068428"
```

## 저녁 일과 정리 (매일 20:00 KST)
```bash
hermes cronjob create \
  --name "daily-evening-wrapup" \
  --schedule "0 20 * * *" \
  --script "append_daily_summary.py" \
  --no-agent true \
  --deliver "telegram:8091068428"
```

## 자미두수 운세 (매일 09:00 KST) - 스킬 방식 유지
```bash
hermes cronjob create \
  --name "daily-ziwei-fortune" \
  --schedule "0 9 * * *" \
  --skill "daily-ziwei-fortune" \
  --deliver "telegram:8091068428"
```

## 기존 잡 수정
```bash
# job_id 확인 후
hermes cronjob update --job-id <ID> --no-agent true --deliver "telegram:8091068428" --script "send_morning_briefing.py"
```