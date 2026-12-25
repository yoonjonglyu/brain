# 용연(龍淵 · Yongyeon) — `apps/yongyeon`

청룡 `Aria`(Brain DOLL)의 보금자리이자 결정론적 **월드모델(World Model)** 및 교체 가능한 하이브리드 뷰어 앱입니다.  
아키텍처 상세: [docs/YONGYEON_ARCHITECTURE.md](../../docs/YONGYEON_ARCHITECTURE.md)

## 빠른 시작 (플레이 테스트)

루트 워크스페이스(`E:\withc\Documents\coding\brain`)에서 실행:

```bash
# 플레이 가능한 웹 성역 실행 (기본 http://127.0.0.1:3299)
npm run yongyeon:serve

# 헤드리스 CLI 인스펙터 / 시뮬레이션 / 리플레이
npm run yongyeon -- inspect
npm run yongyeon -- sim "다음 최적 행동 탐색"
npm run yongyeon -- tick
npm run yongyeon -- replay
```

## Brain 하네스 연동 모드

용연은 아래 3단계로 자동 폴백 연결됩니다:
1. **`brain-api`**: `BRAIN_API_URL`(기본 `http://127.0.0.1:3199`)이 열려 있을 때 live REST 채팅(`/v1/sessions/:id/chat`) + 상태 동기화.
   - `brain serve 3199` 또는 게이트웨이 `BRAIN_GATEWAY_API=true`로 활성화.
2. **`local-db-mirror`**: Brain HTTP API가 꺼져 있어도 `<BRAIN_DATA_DIR>/dolls/dolls.db`, `tasks/tasks.db`를 **읽기 전용**으로 미러링해 Aria 상태·크론/태스크 정령을 반영.
3. **`standalone`**: Brain 데이터 없이 독립 성역으로 즉시 플레이 가능.

## 테스트

```bash
npm run test:yongyeon
```
