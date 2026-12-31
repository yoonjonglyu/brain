# Doll & Bot architecture evolution — draft

> Status: proposal only / 설계 초안, 구현되지 않음
> Baseline: Brain v2.2.1, source commit `97d33d7`, 2026-12-31
> Decision: **one mounted self, many bounded roles and channel endpoints.**

## 읽는 순서

1. [Doll architecture: 정체성 및 안정성 개선](DOLL_ARCHITECTURE.md)
2. [Bot architecture: 동일한 자아의 다중 역할 및 채널](BOT_ARCHITECTURE.md)
3. [Implementation roadmap: 이관·검증·출시 단계](ROADMAP.md)

기존 [DOLLS_ARCHITECTURE](../DOLLS_ARCHITECTURE.md), [DOLL_EMBODIMENT](../DOLL_EMBODIMENT.md), [GATEWAY](../GATEWAY.md), [CORE_ARCHITECTURE](../CORE_ARCHITECTURE.md) 및 [인지 방법론 후속 초안](../methodology/README.md)을 계승한다. 이 폴더는 기존 배포 기능에 대한 변경 명세가 아니라 향후 설계의 근거다. 현재 동작은 기존 문서를 따르며, 발견된 불일치는 본 초안에서 명시한다.

## 설계 결정

Doll을 여러 봇의 공통 데이터베이스로 축소하거나 Bot을 복수의 독립 인격으로 만들지 않는다. Brain의 기존 단일 Mounted Self라는 목적을 지킨다. Bot은 동일한 Doll의 사회적 역할을 실행하는 인터페이스이며, 개별 역할의 기억과 권한을 구분하되 정체성의 주체는 하나다.

| 계층 | 책임 | 소유하지 않는 것 |
| --- | --- | --- |
| Doll | 단일 자아, 가치·신념·장기 자율 의도, 진화 이력 | 플랫폼 인증·세션 라우팅·별도 실행기 |
| Bot | 역할, 업무 범위, 표현, 대상별 채널 연결, 역할의 제한된 상태 | 독자적인 자아·전역 신념·자율 권한 확장 |
| Harness | Runner, 도구, 정책, HITL, 비용, 체크포인트, 실행 증거 | 채널별 인격 구현 |
| Gateway | 인증된 수신/발신, 프로바이더 연결, 전달 상태 | 정체성과 권한의 결정 |
| Embodiment (Yongyeon/Cockpit) | 동일 자아 및 선택한 역할의 표현·관측 | 별도 기억·실행·승인 엔진 |

```mermaid
flowchart TD
  Owner[Owner policy and consent] --> D[One active Doll: self and revision]
  D --> I[Scoped identity projection]
  I --> R1[Development Bot]
  I --> R2[Community Bot]
  I --> R3[Personal Bot]
  R1 --> H[Shared BrainRunner and guardrails]
  R2 --> H
  R3 --> H
  H --> E[Verified execution evidence]
  E --> D
  G[Gateway adapters] <--> R1
  G <--> R2
  G <--> R3
  D --> UI[Yongyeon and Cockpit]
```

**다중 역할은 다중 자아가 아니다.** 외부 사용자에게 같은 이름이나 동일한 비밀을 공개하는 것 또한 동일 자아의 필수 조건이 아니다. 공개 역할에서 전역 인격의 공개 허용 속성만 투영하며, 역할 간 권한·대화·사용자 관계는 합쳐지지 않는다. Doll 미활성 시 기존 Brain 직무/캐릭터 프로파일은 기존대로 작동하며 Doll 연결 Bot은 기본적으로 실행을 보류한다. 별도 자아 유형을 만들지 않는다.

## 개발 순서의 핵심

먼저 기존 Doll 정체성·임대·권한·진화 결함을 해결한 뒤 Bot 모델을 확장한다. 초기에는 읽기 전용으로 역할 투영을 검증하고, 수신 한 개 → 독립 연결 여러 개 → 제한된 자율 발신 순으로 늘린다. 다른 인지 방법론 초안 전체를 선행 구현할 필요는 없다. 실제 운영 전에는 사용자의 명시적인 대상·연결·권한 승인이 필요하다.
