# Archived Architecture & Planning Documents

이 디렉터리는 현역 구현 문서로 대체되었거나, 완료된 리팩터링/현대화 계획, 특정 시점 점검 스냅샷, 초기 리서치 노트를 보관합니다.

| 문서 | 원래 역할 / 기준 시점 | 아카이브 사유 | 대체 현역 문서 |
| :--- | :--- | :--- | :--- |
| [`ASSISTANT_ARCHITECTURE.md`](./ASSISTANT_ARCHITECTURE.md) | 초기 어시스턴트 아키텍처 설계 | 기존 아카이브 | [`../CORE_ARCHITECTURE.md`](../CORE_ARCHITECTURE.md) |
| [`CLI_MODERNIZATION_PLAN.md`](./CLI_MODERNIZATION_PLAN.md) | CLI 현대화 계획서 | 기존 아카이브 | [Command registry](../COMMAND_REGISTRY.md) · [APP](../APP.md) |
| [`system_architecture.md`](./system_architecture.md) | v2.0.11 시스템 아키텍처 명세 | 헤더에 historical overview로 명시됨 | [`../CORE_ARCHITECTURE.md`](../CORE_ARCHITECTURE.md), [`../CORE_ARCHITECTURE_ATLAS.md`](../CORE_ARCHITECTURE_ATLAS.md) |
| [`system_architecture.ko.md`](./system_architecture.ko.md) | v2.0.11 시스템 아키텍처 명세 (국문) | 영문 원본과 함께 구버전 스냅샷 | [`../CORE_ARCHITECTURE.md`](../CORE_ARCHITECTURE.md), [`../CORE_ARCHITECTURE_ATLAS.md`](../CORE_ARCHITECTURE_ATLAS.md) |
| [`ARCHITECTURE_REFACTOR_PLAN.md`](./ARCHITECTURE_REFACTOR_PLAN.md) | 2026-12-26 리팩터링 마스터 플랜 (`f34c3e7`) | 6계층 구조·피트니스 테스트 반영 완료 | [`../CORE_ARCHITECTURE.md`](../CORE_ARCHITECTURE.md), [`../CORE_ARCHITECTURE_ATLAS.md`](../CORE_ARCHITECTURE_ATLAS.md) |
| [`HARNESS_AUDIT_2026.md`](./HARNESS_AUDIT_2026.md) | 2026-12-26 전체 점검 보고서 (`61cae99`) | 특정 커밋 시점의 일회성 점검 스냅샷 | [`../../CHANGELOG.md`](../../CHANGELOG.md) |
| [`google-harness2.md`](./google-harness2.md) | 2026-10-20 Harness² 논문 분석 노트 | 외부 논문 리서치 메모 | [`../HARNESS.md`](../HARNESS.md) |
| [`HARNESS2_IMPLEMENTATION.md`](./HARNESS2_IMPLEMENTATION.md) | 초기 Harness² 구현 명세 | 구 경로(`src/core/execution/engine.ts` 등) 기준 | [`../HARNESS.md`](../HARNESS.md), [`../COGNITIVE_METHODOLOGY.md`](../COGNITIVE_METHODOLOGY.md) |
| [ACTION_DECK_DESIGN_DRAFT_2027-01-02.md](./ACTION_DECK_DESIGN_DRAFT_2027-01-02.md) | Phase 0–5 초기 설계 및 장기 로드맵 | 실제 구현과 미구현 계획 분리 | [현역 Action Deck](../ACTION_DECK_ARCHITECTURE.md) |
| [CLI_COMMAND_CATALOG_2027-01-02.md](./CLI_COMMAND_CATALOG_2027-01-02.md) | 기존 한국어·영어 README 고정 명령 목록 | 동적 registry 도움말로 대체 | [Command registry](../COMMAND_REGISTRY.md) |
