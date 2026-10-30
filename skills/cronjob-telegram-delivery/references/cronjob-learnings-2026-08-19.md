# 2026-08-19 크론잡 추가 학습 — NVIDIA 모델 안정성 & 경로 해결 차이

## 분석 배경
아침 브리핑(`daily-architect-briefing`) 크론잡이 2026-08-19 08:00 실행 실패(Internal server error) 후, 모델 변경 및 수동 실행으로 문제 해결. 이 과정에서 발견된 NVIDIA 모델별 안정성 차이와 경로 해결 차이를 문서화.

---

## 1. NVIDIA 모델별 안정성 검증 결과

| 모델 ID | 상태 | 에러 내용 | 비고 |
|---------|------|-----------|------|
| `nvidia/nemotron-3-ultra-550b-a55b` | ❌ **사용 금지** | HTTP 404 (Not Found) + Internal server error 빈발 | 기존 기본 모델, 2026-08-13부터 실패 반복 |
| `nvidia/llama-3.1-nemotron-70b-instruct` | ❌ **사용 금지** | HTTP 404: `Function '...' not found for account` | 2026-08-19 테스트 실패 |
| `nvidia/meta-llama-3.1-70b-instruct` | ✅ **작동 확인** | 성공 (2026-08-19 08:09 실행 완료) | **크론잡 권장 모델** |

### 검증된 작동 구성 (2026-08-19 현재)

| 잡 | 모델 | 프로바이더 | 비고 |
|-----|------|-----------|------|
| 아침 08:00 | `meta/llama-3.1-70b-instruct` | `nvidia` | 2026-08-19 08:09 성공 검증 |
| 운세 09:00 | `meta/llama-3.1-70b-instruct` | `nvidia` | 변경 권장 (기존 nemotron 404) |
| 저녁 20:00 | N/A (no_agent: true) | N/A | 스크립트 방식, 모델 미사용 |

---

## 2. Fallback 모델 미작동 확인

### `config.yaml` 설정
```yaml
fallback_model:
  provider: nous
  model: hermes-3-llama-3.1-405b
```

### 미작동 사유
1. **트리거 조건 미충족**: 주석에 명시된 429/529/503/connection failure만 해당. **404/500은 트리거 안 됨**
2. **Nous OAuth 미인증**: `hermes auth status nous` → `nous: logged out` 상태
3. **브라우저 상호작용 필요**: `hermes auth add nous` 실행 시 브라우저 인증 필요 → 크론 환경에서 설정 불가

### 결론
- **폴백 의존 금지** — 크론잡용 모델은 검증된 NVIDIA 모델(`meta/llama-3.1-70b-instruct`)로 **고정**
- 폴백은 429(레이트 리밋) 상황에서만 보조 역할로 간주

---

## 3. 성장일기 파일 경로 해결 차이 (Windows/MSYS 환경)

### 도구별 경로 해결 방식

| 도구/방식 | 입력 경로 | 실제 해결 경로 | 비고 |
|-----------|-----------|----------------|------|
| `write_file`/`read_file`/`patch` | `/e/withc/Documents/...` | `C:\e\withc\Documents\...` | MSYS 경로를 Windows 네이티브로 매핑 |
| `terminal`/`search_files` | `/e/withc/Documents/...` | `/e/withc/Documents/...` | MSYS 환경 그대로 정상 작동 |
| 스크립트 하드코딩 | `E:\\withc\\Documents\\GrowthDiary` | `E:\withc\Documents\GrowthDiary` | 네이티브 Windows 경로로 동작 |

### 권장 패턴
- **스크립트 내부**: `Path(r"E:\\withc\\Documents\\GrowthDiary")` 네이티브 경로 사용
- **에이전트 도구 호출**: `/e/withc/Documents/GrowthDiary` MSYS 경로 사용
- **일관성**: 툴별 경로 해결 차이 인지하고 각 컨텍스트에 맞는 경로 사용

### 실제 사례 (2026-08-19)
- `write_file`로 `/e/withc/Documents/GrowthDiary/2026-08-18.md` 작성 → `C:\e\withc\Documents\GrowthDiary\2026-08-18.md`에 생성됨
- `/e/withc/Documents/GrowthDiary/2026-08-18.md` 읽기 → 375 bytes(구버전) 반환
- `E:\withc\Documents\GrowthDiary\2026-08-18.md` 직접 읽기 → 5774 bytes(신버전) 반환
- **두 경로가 서로 다른 파일**을 가리킴 (심볼릭 링크/정션 아님)

---

## 4. `append_daily_summary.py` 날짜 처리 한계

### 현재 동작
```python
TODAY_STR = datetime.now(KST).strftime('%Y-%m-%d')
DIARY_FILE = DIARY_DIR / f'{TODAY_STR}.md'
```
- **당일 날짜만 처리** → 수동 실행 시 당일 파일만 읽음
- 과거 날짜(예: 08-18 저녁 요약)를 08-19에 실행 불가

### 개선 필요 사항
- `--date` 인자 또는 `TODAY_OVERRIDE` 환경변수로 임의 날짜 처리 지원
- 예: `python append_daily_summary.py --date 2026-08-18`

---

## 5. 크론잡 등록/수정 시 필수 체크리스트 (2026-08-19 업데이트)

1. `deliver: "telegram:8091068428"` 명시 (thread_id **절대 포함 금지** — 모든 잡 공통)
2. 스크립트 방식이면 `no_agent: true`, `print(summary_text)`로 메시지 출력
3. 스크립트는 **환경변수 의존 없이** 파일 읽기/생성 → `print()` 패턴 사용
4. **모델은 `nvidia/meta-llama-3.1-70b-instruct` 고정** (NVIDIA에서 검증된 유일한 안정 모델)
5. `python -c "..."` 직접 실행해 stdout 확인 후 등록
6. 기존 잡 수정 시 `cronjob action=update`로 `deliver`·`script`·`no_agent`·`model` 동시 갱신
7. 성장일기 경로는 스크립트에서 `E:\\withc\\Documents\\GrowthDiary` 네이티브 경로 사용

---

## 6. 관련 파일 및 명령어

| 구분 | 경로/명령어 |
|------|-------------|
| 아침 브리핑 잡 ID | `2f7761517a38` |
| 저녁 요약 잡 ID | `ffa9d7db72b8` |
| 운세 잡 ID | `adb8b4577eb6` |
| 저녁 요약 스크립트 | `/c/Users/withc/AppData/Local/hermes/scripts/append_daily_summary.py` |
| 아침 브리핑 스크립트 | `/c/Users/withc/AppData/Local/hermes/scripts/send_morning_briefing.py` |
| 크론잡 설정 파일 | `/c/Users/withc/AppData/Local/hermes/cron/jobs.json` |
| 성장일기 폴더 | `E:\withc\Documents\GrowthDiary\` |

---

## 7. 검증 시나리오 (향후 회귀 테스트용)

```bash
# 1. 아침 브리핑 모델 검증
cronjob action=update job_id=2f7761517a38 model='{"model": "meta/llama-3.1-70b-instruct", "provider": "nvidia"}'
cronjob action=run job_id=2f7761517a38

# 2. 저녁 요약 스크립트 테스트 (당일)
python /c/Users/withc/AppData/Local/hermes/scripts/append_daily_summary.py

# 3. 운세 잡 모델 변경 (권장)
cronjob action=update job_id=adb8b4577eb6 model='{"model": "meta/llama-3.1-70b-instruct", "provider": "nvidia"}'
cronjob action=run job_id=adb8b4577eb6

# 4. 폴백 모델 상태 확인
hermes auth status nous
# → nous: logged out 면 폴백 불가
```