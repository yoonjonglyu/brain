# 저녁 요약 크론잡 수정 기록 (2026-07-27)

## 문제 상황
- **07-26 20:00** 저녁 요약 크론잡(`evening-summary`) 실행됨
- 텔레그램으로는 정상 전송됨
- 하지만 **성장일지 파일(`2026-07-26.md`)에는 저녁 요약이 append되지 않음**
- → **07-27 08:00** 모닝 브리핑 생성 시 전날 저녁 요약 없음 → **브리핑 내용과 실제 진행 내역 간 괴리 발생**

## 원인 분석

### 기존 구성 (`evening-summary` 잡 설정)
```json
{
  "script": null,
  "no_agent": false,
  "skills": [],
  "prompt": "성장일기 파일을 읽고 요약 생성해줘...",
  "deliver": "telegram:8091068428"
}
```
- **에이전트 모드**로 실행 (`no_agent: false`)
- 프롬프트에 따라 성장일기 읽고 요약 생성 → **텔레그램 전송만 수행**
- **파일 append 로직 전혀 없음** (`append_daily_summary.py` 미호출)

### 아침 브리핑도 동일 문제
- `daily-architect-briefing` 잡이 `morning-briefing-growth` **스킬 + 에이전트 모드**로 실행
- `send_morning_briefing.py` 스크립트 미사용

## 해결: 스크립트 + `no_agent: true` 방식으로 통일

### 변경된 크론잡 설정

| 잡 | 변경 전 | 변경 후 |
|-----|---------|---------|
| 아침 08:00 | 스킬(`morning-briefing-growth`) + 에이전트 | 스크립트(`send_morning_briefing.py`) + `no_agent: true` |
| 저녁 20:00 | 에이전트 + 프롬프트 | 스크립트(`append_daily_summary.py`) + `no_agent: true` |

### 핵심 원칙 (재확인)
1. `no_agent: true` → 스크립트 stdout이 **바로 텔레그램 메시지 본문**
2. `deliver: "telegram:8091068428"` → 명시적 chat_id (thread_id 금지)
3. 스크립트는 **파일 읽기/생성 → `print()`** 패턴만 사용 (환경변수 의존 금지)
4. `truncate_for_telegram(4000)` 필수 적용

## 수정된 스크립트: `append_daily_summary.py`

### 핵심 개선사항
1. **성장일기 파일 읽기** (`E:/withc/Documents/GrowthDiary/YYYY-MM-DD.md`)
2. **실제 데이터 파싱**:
   - ✅ 체크박스 항목 (`- [x]` 또는 `✅`)
   - 실시간 메모 영역 (`> *여기에...` 이후 내용)
   - `## [작업 성과 정리]` 섹션
3. **동적 요약 생성** (하드코딩 템플릿 → 실제 데이터 기반)
4. **파일 append + stdout 출력** (텔레그램 전송용)

### 파싱 로직
```python
def parse_diary(file_path: Path) -> dict:
    content = file_path.read_text(encoding='utf-8')
    
    # 1. 완료된 작업 (체크박스)
    completed = re.findall(r'[-*] \[[xX✅]\]\s*(.+)', content)
    
    # 2. 실시간 메모
    memo_match = re.search(r'### 📝 실시간 메모.*?\n>(.+)', content, re.DOTALL)
    
    # 3. 작업 성과 정리 섹션
    performance = re.findall(r'## \[작업 성과 정리.*?\n(.*?)(?=\n## |\Z)', content, re.DOTALL)
    
    return {"completed": completed, "memo": memo_match, "performance": performance}
```

## 검증 체크리스트 (향후 크론잡 등록/수정 시)

- [ ] `deliver: "telegram:8091068428"` 명시 (thread_id **포함 금지**)
- [ ] `no_agent: true` + `script: xxx.py` 패턴 사용
- [ ] 스크립트 내 `truncate_for_telegram(4000)` 적용
- [ ] `python scripts/xxx.py` 로컬 실행 테스트 후 등록
- [ ] 아침/저녁 잡 모두 동일 패턴 적용 (`send_morning_briefing.py`, `append_daily_summary.py`)

## 관련 파일
- `scripts/send_morning_briefing.py` — 아침 브리핑 파일 읽기 + 길이 제한
- `scripts/append_daily_summary.py` — **저녁 요약 동적 생성** (성장일기 파싱 → 실제 작업 내역 요약) + 파일 기록 + 출력
- `references/telegram-limits.md` — 텔레그램 API 제한 사항 정리

## 교훈
> **"에이전트 모드로 요약 생성 → 텔레그램 전송"만 하면 파일 기록이 안 된다.**
> **"스크립트 모드로 파일 append + stdout 출력"이 텔레그램 전송과 파일 기록을 동시에 보장한다.**

이 패턴은 `cronjob-telegram-delivery` 스킬에 문서화되어 있으나, 실제 크론잡 설정이 스킬 문서를 따르지 않아 재발함. 크론잡 등록/수정 시 **스킬 체크리스트 필수 검증** 필요.

---
*기록일: 2026-07-27 | 관련 스킬: cronjob-telegram-delivery, growth-diary*