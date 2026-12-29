# 용연(龍淵) 모드 창작자 가이드 (`.yymod` Schema v1)

용연 모드 플랫폼은 **코드 실행 없는 선언형 데이터 팩(`.yymod`)** 구조로 설계되어 있습니다.  
외부 창작자는 **무료 · 유료 · 자유 라이선스(CC0, CC-BY-4.0, MIT, 상용 독점 라이선스 등)** 중 원하는 방식을 자유롭게 선택할 수 있으며, 웹(Three.js/2D)뿐 아니라 향후 데스크톱·모바일·게임 엔진 클라이언트로도 그대로 이식할 수 있습니다.

## 1. 2분 퀵스타트

```bash
# 1) 새 모드 스캐폴딩 (라이선스 프리셋: cc0 | cc-by | mit | commercial)
node apps/yongyeon/src/cli.js mod init ./my-tea-house --id alice.tea-house --license cc0 --author "Alice" --title "달빛 다실"

# 2) 스키마 · SHA-256 · 퀘스트 FSM 정적 검증
node apps/yongyeon/src/cli.js mod validate ./my-tea-house

# 3) 권한 · 위험 미리보기 확인
node apps/yongyeon/src/cli.js mod inspect ./my-tea-house

# 4) 배포용 .yymod 아카이브 패키징 (files[] SHA-256 자동 갱신)
node apps/yongyeon/src/cli.js mod pack ./my-tea-house ./my-tea-house.yymod

# 5) 로컬 용연 월드에 설치 및 활성화
node apps/yongyeon/src/cli.js mod install ./my-tea-house.yymod --allow-unsigned
node apps/yongyeon/src/cli.js mod enable alice.tea-house
```

## 2. 디렉터리 구조

```text
my-tea-house/
├── manifest.json          # 메타데이터, 라이선스, 권한, files[] SHA-256 목록
├── LICENSE.txt            # 창작자가 선택한 라이선스 전문
├── PROVENANCE.json        # 에셋 출처 및 저작권 표기
├── assets/                # (선택) 커스텀 3D .glb 프롭, .png/.webp/.ktx2 텍스처
└── content/
    ├── world.json         # 추가 구역(zones), 오브젝트(objects), NPC(npcs)
    ├── quests.json        # 정적 상태 머신(FSM) 퀘스트 및 보상
    ├── dialogues.json     # 정적 대화 트리(nodes & choices)
    └── avatars.json       # (선택) 커스텀 아바타 프리셋(Aria / AI 에이전트 슬롯)
```

## 3. 공간 확장(`world.json`) & 커스텀 3D `.glb` 프롭 연결 (`meshRef`)

1. `zones[]`에 `pos3d`, 선택적 `radius`(`2.2~6.5`), `adjacent`(다른 모드 구역 또는 `"pond"`), `ambient.palette`(`jade-bamboo` · `bamboo-mist` · `moonlit-tea` · `celestial-jade` · `star-archive` · `observatory-gold`)를 지정하면 징검다리와 테마 환경이 자동 연결됩니다.
2. `objects[]`는 `kind`(`lantern`, `incense`, `tea_table`, `wind_chime`, `astrolabe`, `telescope`, `lectern`, `stele`, `altar`, `seal_chest`, `collectible`)별 기본 실루엣을 제공하며, `"affordances": ["collect"]`를 지정하면 `collect_item` 퀘스트 트리거로 동작합니다.
3. `npcs[]`에 선택적 `pos3d`와 `avatarArchetype`을 지정할 수 있습니다.
4. 커스텀 `.glb`를 쓰려면 `assets/lantern.glb`(외부 `uri` 없는 순수 GLB v2, 단일 파일 상한 준수)를 추가하고 `manifest.json`의 `capabilities`에 `"asset.render"`, 오브젝트에 `"meshRef": "assets/lantern.glb"`를 지정합니다.
5. `yongyeon mod pack`으로 패키징하면 `files[]` 해시가 자동 계산되며, 런타임은 격리된 `/api/mods/assets/:sha256` 엔드포인트(`CSP: default-src 'none'`)로 3D 스테이지에 로드합니다. 로드 실패 시 자동으로 프로시저럴 폴백 메시로 표시됩니다.

## 4. 커스텀 아바타 프리셋 (`avatar.preset`)

1. `assets/gemini.vrm` 등 VRM/GLB 파일(25 MiB 이하, 외부 URI 없음)을 추가하고 `capabilities`에 `"asset.render"`, `"avatar.preset"`을 선언합니다.
2. `manifest.json`의 `entries`에 `"avatars": "content/avatars.json"`을 지정합니다.
3. `content/avatars.json`에 항목을 추가합니다.
   - `"archetype"` **생략**: 좌측 모드 HUD에서 착용 시 메인(Aria) 아바타를 교체합니다.
   - `"archetype"` **지정** (예: `"gemini"`, `"claude"`, `"codex"`): Aria를 건드리지 않고 해당 AI 에이전트 슬롯을 교체합니다. (`all_vrm` 정책 기준 우선순위: `개별 업로드 > 활성 모드 archetype > 기본 VRoid 프리셋`)
4. 공식 무료 아바타 팩 예시: `apps/yongyeon/examples/mods/ai-companions` (`ryuislabs.ai-companions.free` v1.2.0, CC BY 4.0, GPT/Codex·Claude·Grok·DeepSeek·Gemini VRM 5종 포함).

## 5. 플랫폼 중립성 및 보안 규칙

- **네임스페이스 필수**: 모든 구역·오브젝트·NPC·퀘스트·대화·보상 ID는 반드시 `<modId>:<localId>` 형식이어야 하며, 코어 예약 ID(`nest`, `pond`, `study` 등)는 덮어쓸 수 없습니다.
- **엔진 종속 키 금지**: `threeJs`, `threeMaterial`, `domHtml`, `customCss`, `webglShader`, `jsEval` 등 특정 렌더러/웹 전용 키는 검증 단계에서 거부됩니다(`ERR_MOD_SCHEMA`).
- **허용 권한(v1)**: `asset.render`, `world.zone.add`, `quest.define`, `dialogue.define`, `avatar.preset`만 허용됩니다.
- **자유 라이선스 & 비파괴 세이브**: `manifest.license.content`에 SPDX 또는 상용 라이선스를 명시하고 `LICENSE.txt`·`PROVENANCE.json`을 동봉하세요. 모드가 비활성화되거나 환불되어도 사용자의 기존 진행도(`mod_state`)는 삭제되지 않고 자리표시자로 보존됩니다.
