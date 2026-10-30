# Morning Briefing Template Update — 2026-09-04

Added auto-generated 리마인더 (reminder) section to morning briefing template covering the three pillars: 법무사 공부, 사업/프리랜서, 운동.

## Files Modified

### 1. `create_morning_briefing.py` (runs 08:00 KST, creates daily file)
- Added `## ⏰ 리마인더 (자동 생성)` section to TEMPLATE
- Contains three reminders:
  - **📚 법무사 공부**: 08:00~09:00 (민법/민소법/형법 로테이션)
  - **💼 사업/프리랜서**: 클라이언트 미팅·계약·제안서·ISA Archive 개발
  - **🏃 운동**: 저녁 1h (러닝/근력/스트레칭 중 택1, 최소 40분)

### 2. `send_morning_briefing.py` (cron job script, delivers to Telegram)
- Synced template with same 리마인더 section
- Kept emoji→text fallback for Windows cp949 encoding: `replace('📋', '[브리핑]')...`
- Maintains `truncate_for_telegram()` for 4096-char limit

## Template Output (2026-09-04 test)
```
# 데일리 아키텍트 브리핑: 2026-09-04

## 🎯 Mission (오늘의 핵심 미션)
- 

## 🔍 Focus (집중할 영역)
- 

## ⚖️ Balance (균형 잡기)
- 

---

## ⏰ 리마인더 (자동 생성)
- **📚 법무사 공부**: 08:00~09:00 (민법/민소법/형법 로테이션)
- **💼 사업/프리랜서**: 클라이언트 미팅·계약·제안서·ISA Archive 개발
- **🏃 운동**: 저녁 1h (러닝/근력/스트레칭 중 택1, 최소 40분)

---

## 📝 실시간 메모
- 

---

## ✅ 체크박스
- [ ] 08:00~09:00 법무사 공부 1h
- [ ] 오전 집필/업무 블록
- [ ] 오후 집필/업무 블록
- [ ] 저녁 운동 1h
- [ ] 일지 정리
```

## Cron Job Configuration
- Job: `daily-architect-briefing` (ec9c575b50a9)
- Schedule: `0 23 * * *` (UTC) = 08:00 KST
- Script: `send_morning_briefing.py`
- `no_agent: true`
- `deliver: "telegram:8091068428"`
- Model: `nvidia/meta-llama-3.1-70b-instruct` (pinned)

## Integration Notes
- **Evening 20:00 summary must succeed** for morning 08:00 to have correct context (previous day's completed tasks)
- The 리마인더 section is static (auto-generated) — does not depend on evening summary content
- Checkboxes remain manual (user ticks off during day)
- Exercise reminder duplicated in evening summary (both morning + evening)