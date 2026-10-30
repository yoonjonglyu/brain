# 2026-08-26: 아침 브리핑 크론잡 프롬프트 불일치 문제

## 발생한 문제
아침 브리핑 크론잡(`daily-architect-briefing`, job_id: `06193560a5b7`)이 **운세 프롬프트**로 실행되어 자미두수 운세 내용이 브리핑으로 전송됨.

## 원인
크론잡 생성 시 프롬프트 필드에 `morning-briefing-growth` 스킬용 브리핑 생성 지시가 아닌 **운세 생성 지시**가 들어감:
```
morning-briefing-growth 스킬을 로드하여 사용자 Ryu의 자미두수 명반을 기준으로 오늘의 운세를 분석하고 조언을 작성해줘. 역학/사주/간지 관련 내용은 제외하고, 자미두수 기반으로만 분석해줘.
```

## 스킬과의 모순
`morning-briefing-growth` 스킬의 **Pitfall #74**에 명시:
> **절대 운세, 사주, 간지, 역학, 별자리 등 점성술/운명학적 내용을 포함하지 마세요.** 이 명령은 사용자의 반복적이고 명시적인 지시사항임. Workflow에서도 Ganji/Bazi/Zi Wei Dou Shu 관련 단계를 제거했음 — 절대 복원하지 말 것.

## 올바른 프롬프트 (수정 후)
```
morning-briefing-growth 스킬을 로드하여 사용자 Ryu의 오늘(YYYY-MM-DD) 아침 브리핑을 생성해줘. 성장일기(E:/withc/Documents/GrowthDiary/)를 읽고 어제 컨텍스트를 파악한 뒤, 오늘의 할 일(3-5개), 시스템 인사이트, 성장 포인트 1개, 에너지/집중 전략을 템플릿 형식으로 작성해줘. 운세/사주/간지/자미두수 등 역학적 내용은 절대 포함하지 마세요.
```

## 크론잡 분리 현황 (재확인)

| 잡 | 스케줄 | 스킬/방식 | 프롬프트 핵심 |
|----|--------|-----------|--------------|
| `daily-architect-briefing` | 08:00 | `morning-briefing-growth` + 에이전트 | 성장일기 기반 브리핑 생성 (할일/인사이트/성장/에너지) |
| `daily-horoscope` | 09:00 | `daily-ziwei-fortune` + 에이전트 | 자미두수 명반 기반 일일 운세 분석 |
| `evening-summary` | 20:00 | `append_daily_summary.py` + `no_agent: true` | 성장일기 파싱 → 동적 요약 생성 + append |

## 모델 문제 추가 확인
- `daily-horoscope` 잡(job_id: `adb8b4577eb6`)도 `model: nvidia/nemotron-3-ultra-550b-a55b` 사용 중 → **동일 404/500 이슈 발생 가능성 높음**
- 권장: `nvidia/meta-llama-3.1-70b-instruct`로 변경 필요

## 교훈: 크론잡 생성 시 프롬프트 검증 필수 체크리스트 추가
1. **스킬 이름과 프롬프트 내용 일치 확인** — 스킬이 브리핑용이면 프롬프트도 브리핑 생성 지시여야 함
2. **스킬의 Pitfall/금지사항과 프롬프트 모순 없는지 확인** — `morning-briefing-growth`는 운세 금지, 프롬프트가 운세 시키면 안 됨
3. **각 잡의 역할 분리 명확히** — 브리핑/운세/요약 각각 다른 스킬/방식, 프롬프트도 다름
4. **모델 필드** — `nvidia/meta-llama-3.1-70b-instruct` 고정 (크론잡 생성 시 명시, update 시에도 명시)

## 검증 명령어
```bash
# 아침 브리핑 잡 프롬프트 확인
hermes cronjob list | jq '.jobs[] | select(.name=="daily-architect-briefing") | .prompt_preview'

# 운세 잡 모델 확인
hermes cronjob list | jq '.jobs[] | select(.name=="daily-horoscope") | {name, model, skill}'

# 저녁 요약 잡 설정 확인
hermes cronjob list | jq '.jobs[] | select(.name=="evening-summary") | {name, script, no_agent, skill}'
```