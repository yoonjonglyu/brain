# Brain Workspace Documentation

> **A local-first, biomimetic Personal AGI harness** — *"Precision and certainty over speed. Boundaries define integrity."*

## Start Here
- [Getting Started (English)](GETTING_STARTED.md) — 2-minute setup from clean machine to REPL, Web Cockpit, 24/7 Gateway, local STT & Yongyeon
- [시작 가이드 (한국어)](GETTING_STARTED.ko.md) — 설치부터 온보딩 마법사, 웹 콕핏, 게이트웨이, 로컬 STT, 용연 3D 성역까지 단계별 안내
- [Brain Harness Documentation Index](../harness/brain/docs/README.md) / [한국어](../harness/brain/docs/README.ko.md) — Complete subsystem specifications

## Core Philosophy & Biomimetic Architecture
- [Core Engineering Rules (`CORE_RULES.md`)](../harness/brain/docs/CORE_RULES.md) — The 6 engineering rules & RyuisLabs design philosophy
- [Core Architecture Design Specification (`CORE_ARCHITECTURE.md`)](../harness/brain/docs/CORE_ARCHITECTURE.md) — 1:1 biomimetic system & brain-region mapping, typed internal contracts (Invariant #6), two-zone complexity rules, and planned slots
- [Biomimetic Visual Architecture Atlas (`CORE_ARCHITECTURE_ATLAS.md`)](../harness/brain/docs/CORE_ARCHITECTURE_ATLAS.md) — Full-body & 17-region neuroanatomy SVGs, role-alignment audit, signal flow, Two-Zone map, and Kernel IoC DAG
- [Monorepo Migration](MONOREPO.md)
- [Adaptive Context Policy Proposal](../harness/brain/docs/ADAPTIVE_CONTEXT_POLICY.md)

## Product Website & Apps
- [Official Product Website (`apps/website`)](../apps/website/README.md) — Built with `asharyu-design-react` & `asharyu-design-token` (`pnpm run website:dev`)
- [Apps Overview (`apps/README.md`)](../apps/README.md)

## Yongyeon (龍淵) & World Model
- [용연(龍淵 · Yongyeon) 아키텍처 설계서](YONGYEON_ARCHITECTURE.md)
- [용연 아지트 (에이전트 컴퍼니 / 버추얼 오피스 & VRChat 게임플레이)](YONGYEON_VIRTUAL_OFFICE.md) — Phase 1–5 구현 완료 (권한 3단계·작업 큐·선기록 감사·Skill/Routine·브라우저 MCP 핸드오버·`/mobile` PWA)
- [월드 모델 × System 1 판단 모델(Jev) 연동 설계 플랜](WORLD_MODEL_DECISION_PLAN.md)
- [google/GNM 연동 기술 검토 (모션 리타게팅 · 표정 사이드카)](GNM_INTEGRATION_REVIEW.md)
- [용연 모드 플랫폼 설계 초안 (RFC)](YONGYEON_MOD_PLATFORM_RFC.md) — 선언형 모드·게임성·안전한 설치·상업 콘텐츠 모델
- [용연 모듈화 및 확장 아키텍처 설계서](YONGYEON_MODULARIZATION_PLAN.md) — 129개 JS 모듈·0 사이클·0 상호 의존 달성 기록 및 4대 확장 규약
- [Brain 하네스 모듈화 점검 및 로드맵](HARNESS_MODULARIZATION_PLAN.md) — 431개 소스 파일·1,000줄 초과 0개·0 사이클·정적/동적 상호 의존 0쌍 달성 기록 (현재 기준: **370개 순수 TS 파일(JS shim 0개) · 1,000줄 초과 0개 · 700줄 초과 14개 · 0 사이클 · 최대 스크립트 505줄 · 코어 109 + 앱 27 헤르메틱 슈트 · 30개 `--baseline` Golden Eval**)
