# Brain: 3D Vampire Survivors (Gothic Horde Survival)

## 1. 개요 (Overview)
**3D Vampire Survivors**는 Brain 에이전트가 외부 도구에 의존하지 않고 프로젝트 내부 환경(`e:\withc\Documents\coding\brain`)만으로 100% 완성한 **3D 쿼터뷰 고딕 뱀파이어 서바이벌 장르 게임**입니다.

Three.js WebGL 렌더러와 Python 기반의 **Blender/프로시저럴 3D 메쉬 생성 파이프라인**, 그리고 브라우저 내장 Web Audio API를 활용한 **8-Bit Chiptune 사운드 신시사이저**를 통합하여 외부 에셋 다운로드 없이 즉시 실행 가능한 고성능 웹 3D 게임을 제공합니다.

---

## 2. 시스템 아키텍처 (Architecture)

```
[ tools/blender_generator.py ] (Python 3.9 Procedural 3D Mesh Engine)
              │
              ▼ (Generates JSON & Wavefront .OBJ 3D Meshes)
[ src/web/games/vampire-survivors-3d/assets/ ]
   ├── hero_hunter (.json / .obj)      (헌터 플레이어)
   ├── monster_bat (.json / .obj)      (날개짓 애니메이션 흡혈박쥐)
   ├── monster_skeleton (.json / .obj) (해골 전사)
   ├── boss_dracula (.json / .obj)     (고위 뱀파이어 로드 드라큘라)
   ├── prop_gravestone (.json / .obj)  (고딕 묘비 프랍)
   └── drop_gem (.json / .obj)         (영혼 보석 경험치)
              │
              ▼ (Async Loaded & Instanced into Three.js Scene)
[ src/web/games/vampire-survivors-3d/game.js ]
   ├── 1. Procedural Audio Engine (Web Audio Chiptune Synth, BGM & SFX)
   ├── 2. Three.js Isometric Camera & Fog Renderer
   ├── 3. Dynamic Horde Spawner (Flocking Swarm AI)
   ├── 4. 4 Automatic Weapons (Whip, Orbs, Garlic, Cross)
   └── 5. Soul Gem Magnet & 3-Choice Level-Up Card Modal
              ▲
              │ HTTP GET /game & /game/*
[ src/server.js ] (Brain Server & Web Dashboard Integration)
```

---

## 3. 핵심 게임 시스템 (Core Mechanics)

### 3.1 3D 블렌더/프로시저럴 에셋 파이프라인 (`tools/blender_generator.py`)
- 독립 실행형 수치 지오메트리 수식과 Blender의 Python Headless 모드(`bpy`)를 모두 지원.
- 헌터, 박쥐, 해골, 드라큘라 보스, 묘비, 옥타헤드론 크리스탈 보석의 버텍스(정점), 노멀, 페이스(면)를 JSON 및 표준 `.obj` 포맷으로 자동 생성.
- `manifest.json`을 통해 런타임에서 필요한 모델을 동적 패치.

### 3.2 4종의 고유 무기 시스템 (Weapons Engine)
| 무기명 | 아이콘 | 효과 및 메커니즘 |
| :--- | :---: | :--- |
| **Holy Whip (성스러운 채찍)** | 🗡️ | 플레이어 전방 부채꼴 범위에 황금빛 빛의 궤적을 투사하여 강력한 관통 대미지와 넉백 부여. |
| **Magic Orbs (회전 마법구체)** | 🔮 | 플레이어 주변을 일정한 궤도로 공전하며 접촉하는 마물들을 튕겨내고 지속 대미지. |
| **Garlic Aura (마늘 결계)** | 🧄 | 플레이어 반경 3.5m에 상시 전개되는 녹색 신성 오라. 범위 내 적에게 초당 도트 대미지 + 30% 감속. |
| **Holy Cross (신성한 십자가)** | ✝️ | 가장 가까운 적을 조준하여 고속 회전 투사체 발사. 일정 거리 비행 후 부메랑처럼 복귀하며 2회 관통. |

### 3.3 마물 무리 & 웨이브 스포너 (Horde AI Spawner)
- **시간 경과 난이도 곡선**:
  - `00:00 ~ 00:45`: 박쥐 떼 (고속, 날개짓 애니메이션, 낮은 체력)
  - `00:45 ~ 01:30`: 해골 보병 (중간 체력, 돌격 근접 공격)
  - `01:30 ~ 02:30`: 박쥐 + 해골 + 좀비 대규모 무리 (Flocking 압박)
  - `02:30 이후`: **최종 보스 드라큘라 (Lord Dracula) 출현!**
    - 전용 상단 보스 체력 게이지 표시.
    - 높은 체력(HP 1200)과 위협적인 대미지(35).
    - 격파 시 영혼 젬 대량 드랍 및 승리(Victory) 판정.

### 3.4 경험치 & 레벨업 시스템 (3-Choice Cards)
- 적 처치 시 3D 크리스탈 영혼 보석 드랍 (부유 및 자전).
- 플레이어의 영혼 자석(Magnet Radius) 내에 진입하면 포물선 가속도로 자동 흡수.
- 레벨업 달성 시 게임 일시정지 및 3개의 랜덤 강화 카드 선택 UI 표시:
  - 무기 습득 / 레벨업
  - 공격력 증강 (+20%)
  - 이동속도 증가 (+18%)
  - 자석 흡수 범위 확대 (+40%)
  - 생명력 즉시 회복 (+50 HP) 및 최대 체력 상향 (+25)

### 3.5 프로시저럴 8-Bit Chiptune 오디오 신시사이저 (SoundEngine)
- 외부 사운드 파일 의존성 제거: 브라우저 자체 `AudioContext`의 오실레이터(Square, Triangle, Sawtooth) 주파수 변조.
- **고딕 아르페지오 BGM 루프**: D 마이너 스케일 베이스라인 및 코드 아르페지오.
- **다이나믹 SFX**:
  - 채찍 쉭 소리 (톱니파 급속 하강)
  - 피격 퍽 사운드 (구형파 저주파 펄스)
  - 젬 획득 핑 (삼각파 D5 ➔ A5 고음 링)
  - 레벨업 팡파르 (C 메이저 6화음 연속 아르페지오)
  - 보스 포효 및 게임 오버 신스.

---

## 4. 조작법 및 실행 방법 (How to Play)

### 4.1 조작법
- **이동**: `W`, `A`, `S`, `D` 키 또는 키보드 방향키 (`↑`, `←`, `↓`, `→`)
- **공격**: **자동 발사** (플레이어는 회피와 위치 선정에 집중)
- **일시정지**: `P` 키 또는 `ESC` 키
- **사운드 제어**: 상단 우측 `BGM ON/OFF` 버튼 클릭

### 4.2 실행 방법
Brain 서버가 기동되어 있는 상태에서 브라우저를 열고 다음 URL에 접속하십시오:
```
http://localhost:3000/game
```
(또는 Brain 메인 웹 대시보드 `http://localhost:3000` 상단 헤더의 `🦇 3D Vampire Survivors` 버튼을 클릭)

---

## 5. 검증 테스트 (Validation)
다음 테스트 스크립트를 통해 에셋 무결성, 클라이언트 DOM, 사운드 신스 및 서버 라우트를 검증할 수 있습니다:
```bash
node scripts/test_vampire_game.js
```
