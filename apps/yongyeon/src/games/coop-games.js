// apps/yongyeon/src/games/coop-games.js
// Zero-dependency Co-Op Sanctuary Games (User x Aria / Hideout Agents):
// 1. Lantern Resonance Relay (`lantern_relay`): 3-round elemental signal memory game with partner agent assists
// 2. Jade Gomoku (`jade_gomoku`): 9x9 five-in-a-row board game against Aria/Architect/Builder/Researcher + ally hint

export const RELAY_BEACONS = Object.freeze([
  Object.freeze({ id: 'jade', ko: '청옥', en: 'Jade', emoji: '🟢', colorHex: 0x44ebb5, x: -3.4, z: -2.6 }),
  Object.freeze({ id: 'ink', ko: '묵향', en: 'Ink', emoji: '🔵', colorHex: 0x60a5fa, x: 3.4, z: -2.6 }),
  Object.freeze({ id: 'gold', ko: '금빛', en: 'Gold', emoji: '🟡', colorHex: 0xf3c96b, x: -3.4, z: 2.6 }),
  Object.freeze({ id: 'moon', ko: '달빛', en: 'Moon', emoji: '🟣', colorHex: 0xc084fc, x: 3.4, z: 2.6 }),
]);

export const COOP_AGENTS = Object.freeze({
  aria: {
    id: 'aria',
    nameKo: '아리아',
    nameEn: 'Aria',
    style: 'balanced',
    attackWeight: 1.05,
    defenseWeight: 1.05,
    lines: {
      start: { ko: '좋아요! 연못 위에서 같이 호흡을 맞춰 봐요.', en: "Let's sync our rhythm over the jade pond!" },
      move: { ko: '여기에 한 수 둘게요. 다음 흐름이 기대돼요!', en: "I'll place a stone here—curious how you'll respond!" },
      assist: { ko: '제가 이번 박자를 이어받을게요! 다음 불빛을 눌러주세요.', en: "I've got this beat! Tap the next beacon." },
      winUser: { ko: '멋진 한 수였어요! 완승이에요 ✨', en: 'Brilliant move! You win cleanly ✨' },
      winAgent: { ko: '이번 판은 제가 조금 앞섰네요. 바로 재대결할까요?', en: 'I edged ahead this time—ready for a rematch?' },
    },
  },
  bot_architect: {
    id: 'bot_architect',
    nameKo: '아키텍트',
    nameEn: 'Architect',
    style: 'defensive',
    attackWeight: 0.92,
    defenseWeight: 1.35,
    lines: {
      start: { ko: '구조적으로 견고한 판을 만들어 보죠.', en: "Let's construct a structurally sound match." },
      move: { ko: '측면 방어선을 먼저 닫아두겠습니다.', en: 'Closing off the flank first.' },
      assist: { ko: '패턴 구조를 읽었습니다. 제가 한 박자 보강할게요.', en: 'Pattern analyzed—reinforcing this beat.' },
      winUser: { ko: '방어선을 깔끔하게 돌파하셨네요. 훌륭합니다.', en: 'Clean breakthrough past my defense. Well played.' },
      winAgent: { ko: '균형이 무너진 틈을 잡았습니다.', en: 'Found the structural gap.' },
    },
  },
  bot_builder: {
    id: 'bot_builder',
    nameKo: '빌더',
    nameEn: 'Builder',
    style: 'aggressive',
    attackWeight: 1.35,
    defenseWeight: 0.92,
    lines: {
      start: { ko: '빠르게 몰아붙여 볼게요! 준비되셨죠?', en: "Going fast and aggressive—ready?" },
      move: { ko: '공격 라인을 바로 이어갑니다!', en: 'Extending the attack line!' },
      assist: { ko: '불빛 바로 점화했습니다! 이어서 가시죠!', en: 'Ignited that beat—keep rolling!' },
      winUser: { ko: '와, 속공을 받아치시다니 대단해요!', en: 'Whoa, you countered the rush—nice!' },
      winAgent: { ko: '속도전 성공! 한 판 더 붙어요!', en: 'Speed push worked! One more round!' },
    },
  },
  bot_researcher: {
    id: 'bot_researcher',
    nameKo: '리서처',
    nameEn: 'Researcher',
    style: 'tactical',
    attackWeight: 1.15,
    defenseWeight: 1.2,
    lines: {
      start: { ko: '흥미로운 수읽기 실험이 되겠네요.', en: 'This should be a fun tactical experiment.' },
      move: { ko: '기대값이 가장 높은 교차점을 선택했습니다.', en: 'Selected the highest-value intersection.' },
      assist: { ko: '확률상 다음 신호는 여기입니다. 제가 밟아둘게요.', en: 'Verified the next signal—stepping in for you.' },
      winUser: { ko: '예측 범위를 넘는 멋진 수였어요!', en: 'That move beat my forecast!' },
      winAgent: { ko: '계산한 분기대로 흘러갔네요.', en: 'That followed the projected branch.' },
    },
  },
});

export const GOMOKU_SIZE = 9;
const DIRS = [
  [0, 1],
  [1, 0],
  [1, 1],
  [1, -1],
];

function createEmptyBoard() {
  return Array.from({ length: GOMOKU_SIZE }, () => Array(GOMOKU_SIZE).fill(0));
}

function inBounds(r, c) {
  return r >= 0 && r < GOMOKU_SIZE && c >= 0 && c < GOMOKU_SIZE;
}

export function checkGomokuWinner(board) {
  for (let r = 0; r < GOMOKU_SIZE; r++) {
    for (let c = 0; c < GOMOKU_SIZE; c++) {
      const stone = board[r][c];
      if (!stone) continue;
      for (const [dr, dc] of DIRS) {
        const line = [[r, c]];
        for (let k = 1; k < 5; k++) {
          const nr = r + dr * k;
          const nc = c + dc * k;
          if (!inBounds(nr, nc) || board[nr][nc] !== stone) break;
          line.push([nr, nc]);
        }
        if (line.length === 5) {
          return { winner: stone, line };
        }
      }
    }
  }
  const hasEmpty = board.some((row) => row.some((v) => v === 0));
  if (!hasEmpty) return { winner: 'draw', line: [] };
  return null;
}

function scoreCellForPlayer(board, r, c, player) {
  let total = 0;
  for (const [dr, dc] of DIRS) {
    let count = 1;
    let openEnds = 0;

    let nr = r + dr;
    let nc = c + dc;
    while (inBounds(nr, nc) && board[nr][nc] === player) {
      count++;
      nr += dr;
      nc += dc;
    }
    if (inBounds(nr, nc) && board[nr][nc] === 0) openEnds++;

    nr = r - dr;
    nc = c - dc;
    while (inBounds(nr, nc) && board[nr][nc] === player) {
      count++;
      nr -= dr;
      nc -= dc;
    }
    if (inBounds(nr, nc) && board[nr][nc] === 0) openEnds++;

    if (count >= 5) total += 100_000;
    else if (count === 4 && openEnds === 2) total += 12_000;
    else if (count === 4 && openEnds === 1) total += 2_600;
    else if (count === 3 && openEnds === 2) total += 1_400;
    else if (count === 3 && openEnds === 1) total += 260;
    else if (count === 2 && openEnds === 2) total += 110;
    else if (count === 2 && openEnds === 1) total += 24;
    else if (openEnds > 0) total += 5;
  }
  // Prefer center control subtly
  const centerDist = Math.abs(r - 4) + Math.abs(c - 4);
  total += Math.max(0, 8 - centerDist);
  return total;
}

export function pickBestGomokuMove(board, forPlayer, { attackWeight = 1.05, defenseWeight = 1.05 } = {}) {
  const opp = forPlayer === 1 ? 2 : 1;
  let best = null;
  let bestScore = -1;

  for (let r = 0; r < GOMOKU_SIZE; r++) {
    for (let c = 0; c < GOMOKU_SIZE; c++) {
      if (board[r][c] !== 0) continue;
      const atk = scoreCellForPlayer(board, r, c, forPlayer);
      const def = scoreCellForPlayer(board, r, c, opp);
      // Immediate winning move always takes top priority
      const score = atk >= 100_000 ? 1_000_000 : def >= 100_000 ? 500_000 : atk * attackWeight + def * defenseWeight;
      if (score > bestScore) {
        bestScore = score;
        best = { row: r, col: c, score: Math.round(score) };
      }
    }
  }
  return best;
}

function generateRelaySequence(length, rng = Math.random) {
  const seq = [];
  for (let i = 0; i < length; i++) {
    const idx = Math.floor(rng() * RELAY_BEACONS.length) % RELAY_BEACONS.length;
    seq.push(RELAY_BEACONS[idx].id);
  }
  return seq;
}

const DEFAULT_STATS = Object.freeze({
  relayClears: 0,
  bestCombo: 0,
  gomokuWins: 0,
  gomokuLosses: 0,
  gomokuDraws: 0,
  fishingCatches: 0,
  caughtSpecies: [],
  totalJadeEarned: 0,
});

export const FISHING_CATCHES = Object.freeze([
  Object.freeze({ id: 'ink-minnow', ko: '먹구름 송사리', en: 'Ink-Wash Minnow', rarity: 'common', jade: 8, emoji: '🐟' }),
  Object.freeze({ id: 'jade-carp', ko: '청옥 잉어', en: 'Jade Pond Carp', rarity: 'common', jade: 10, emoji: '🐠' }),
  Object.freeze({ id: 'moon-koi', ko: '달빛 비단잉어', en: 'Moonlit Koi', rarity: 'rare', jade: 16, emoji: '🎏' }),
  Object.freeze({ id: 'star-lotus', ko: '별빛 연꽃 봉오리', en: 'Starlit Lotus Bud', rarity: 'rare', jade: 18, emoji: '🪷' }),
  Object.freeze({ id: 'dragon-scale', ko: '고대 용비늘 조각', en: 'Ancient Dragon Scale', rarity: 'mythic', jade: 28, emoji: '🐉' }),
  Object.freeze({ id: 'wish-pearl', ko: '천년 여의주 진주', en: 'Millennium Wish Pearl', rarity: 'mythic', jade: 32, emoji: '🔮' }),
]);

export class CoopGamesEngine {
  constructor({ db = null, rng = Math.random, onGameReward = null } = {}) {
    this.db = db;
    this.rng = typeof rng === 'function' ? rng : Math.random;
    this.onGameReward = typeof onGameReward === 'function' ? onGameReward : null;
    this._sessionSeq = 0;
    this.activeGame = null; // 'lantern_relay' | 'jade_gomoku' | 'jade_fishing' | null
    this.relay = null;
    this.gomoku = null;
    this.fishing = null;
    this.stats = this._loadStats();
  }

  _loadStats() {
    if (!this.db) return { ...DEFAULT_STATS };
    try {
      const row = this.db.prepare('SELECT value FROM world_meta WHERE key = ?').get('coop_games_stats');
      if (row?.value) {
        return { ...DEFAULT_STATS, ...JSON.parse(row.value) };
      }
    } catch {}
    return { ...DEFAULT_STATS };
  }

  _saveStats() {
    if (!this.db) return;
    try {
      this.db
        .prepare(
          'INSERT INTO world_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
        )
        .run('coop_games_stats', JSON.stringify(this.stats));
    } catch {}
  }

  _agent(id) {
    return COOP_AGENTS[id] || COOP_AGENTS.aria;
  }

  getState() {
    return {
      ok: true,
      activeGame: this.activeGame,
      beacons: RELAY_BEACONS,
      agents: Object.values(COOP_AGENTS).map((a) => ({
        id: a.id,
        nameKo: a.nameKo,
        nameEn: a.nameEn,
        style: a.style,
      })),
      relay: this.relay ? { ...this.relay, sequence: [...this.relay.sequence] } : null,
      gomoku: this.gomoku
        ? {
            ...this.gomoku,
            board: this.gomoku.board.map((r) => [...r]),
            winLine: [...(this.gomoku.winLine || [])],
          }
        : null,
      fishing: this.fishing ? { ...this.fishing } : null,
      stats: { ...this.stats, caughtSpecies: [...(this.stats.caughtSpecies || [])] },
    };
  }

  // ── 1. Lantern Resonance Relay ──────────────────────────────────
  startRelay({ partnerId = 'aria' } = {}) {
    const partner = this._agent(partnerId);
    const sessionId = `${Date.now()}_${++this._sessionSeq}`;
    this.activeGame = 'lantern_relay';
    this.relay = {
      sessionId,
      status: 'active',
      partnerId: partner.id,
      partnerName: { ko: partner.nameKo, en: partner.nameEn },
      round: 1,
      maxRounds: 3,
      sequence: generateRelaySequence(3, this.rng),
      cursor: 0,
      combo: 0,
      assistUsedThisRound: false,
      lastMessage: partner.lines.start,
      jadeReward: 0,
    };
    return { ok: true, state: this.getState() };
  }

  stepRelay({ beaconId } = {}) {
    if (!this.relay || this.relay.status !== 'active') {
      return { ok: false, error: 'No active Lantern Relay session' };
    }
    const valid = RELAY_BEACONS.find((b) => b.id === beaconId);
    if (!valid) {
      return { ok: false, error: `Unknown beacon '${beaconId}'` };
    }
    const partner = this._agent(this.relay.partnerId);
    const expected = this.relay.sequence[this.relay.cursor];

    if (beaconId !== expected) {
      this.relay.cursor = 0;
      this.relay.combo = 0;
      this.relay.lastMessage = {
        ko: `조금 어긋났어요! (${valid.ko} 대신 첫 신호부터 다시 호흡 맞춰 봐요)`,
        en: `Slightly off-beat—let's restart this round's rhythm together!`,
      };
      return { ok: true, matched: false, roundCleared: false, completed: false, jadeReward: 0, state: this.getState() };
    }

    this.relay.cursor += 1;
    this.relay.combo += 1;
    if (this.relay.combo > this.stats.bestCombo) {
      this.stats.bestCombo = this.relay.combo;
      this._saveStats();
    }

    // Round still in progress
    if (this.relay.cursor < this.relay.sequence.length) {
      this.relay.lastMessage = {
        ko: `좋아요! ${valid.ko} 공명 성공 (${this.relay.cursor}/${this.relay.sequence.length})`,
        en: `Nice! ${valid.en} resonated (${this.relay.cursor}/${this.relay.sequence.length})`,
      };
      return { ok: true, matched: true, roundCleared: false, completed: false, jadeReward: 0, state: this.getState() };
    }

    // Round cleared!
    if (this.relay.round < this.relay.maxRounds) {
      this.relay.round += 1;
      const nextLen = 2 + this.relay.round; // 4, 5
      this.relay.sequence = generateRelaySequence(nextLen, this.rng);
      this.relay.cursor = 0;
      this.relay.assistUsedThisRound = false;
      this.relay.lastMessage = {
        ko: `라운드 클리어! 이제 ${this.relay.round}라운드 (${nextLen}박자)로 넘어가요 ✨`,
        en: `Round cleared! Advancing to Round ${this.relay.round} (${nextLen} beats) ✨`,
      };
      return { ok: true, matched: true, roundCleared: true, completed: false, jadeReward: 0, state: this.getState() };
    }

    // All 3 rounds cleared!
    const reward = 25;
    this.relay.status = 'completed';
    this.relay.jadeReward = reward;
    this.relay.lastMessage = {
      ko: `${partner.nameKo}와 3라운드 공명 대성공! 청옥 +${reward} 💎 획득!`,
      en: `All 3 resonance rounds cleared with ${partner.nameEn}! +${reward} 💎 Jade!`,
    };
    this.stats.relayClears += 1;
    this.stats.totalJadeEarned += reward;
    this._saveStats();
    try {
      this.onGameReward?.({
        gameId: 'lantern_relay',
        sourceRef: `game:lantern_relay:${this.relay.sessionId || Date.now()}`,
        jadeDelta: reward,
        codexEntry: {
          entryId: 'game:lantern_relay',
          category: 'game_record',
          title: { ko: '등불 공명 릴레이', en: 'Lantern Resonance Relay' },
          rarity: 'rare',
          score: this.relay.combo,
        },
      });
    } catch {}
    return { ok: true, matched: true, roundCleared: true, completed: true, jadeReward: reward, state: this.getState() };
  }

  assistRelay() {
    if (!this.relay || this.relay.status !== 'active') {
      return { ok: false, error: 'No active Lantern Relay session' };
    }
    if (this.relay.assistUsedThisRound) {
      return { ok: false, error: 'Partner assist already used in this round' };
    }
    const partner = this._agent(this.relay.partnerId);
    const nextBeaconId = this.relay.sequence[this.relay.cursor];
    this.relay.assistUsedThisRound = true;
    const stepRes = this.stepRelay({ beaconId: nextBeaconId });
    if (stepRes.ok && this.relay.status === 'active') {
      this.relay.lastMessage = partner.lines.assist;
    }
    return {
      ...stepRes,
      assistedBeaconId: nextBeaconId,
      state: this.getState(),
    };
  }

  // ── 2. Jade Gomoku (9x9 vs. Agent + Ally Hint) ──────────────────
  startGomoku({ opponentId = 'aria' } = {}) {
    const opp = this._agent(opponentId);
    const sessionId = `${Date.now()}_${++this._sessionSeq}`;
    this.activeGame = 'jade_gomoku';
    this.gomoku = {
      sessionId,
      status: 'active', // 'active' | 'user_win' | 'agent_win' | 'draw'
      size: GOMOKU_SIZE,
      opponentId: opp.id,
      opponentName: { ko: opp.nameKo, en: opp.nameEn },
      opponentStyle: opp.style,
      board: createEmptyBoard(),
      moveCount: 0,
      lastUserMove: null,
      lastAgentMove: null,
      hint: null,
      winLine: [],
      commentary: opp.lines.start,
      jadeReward: 0,
    };
    return { ok: true, state: this.getState() };
  }

  playGomoku({ row, col } = {}) {
    if (!this.gomoku || this.gomoku.status !== 'active') {
      return { ok: false, error: 'No active Jade Gomoku match' };
    }
    const r = Number(row);
    const c = Number(col);
    if (!Number.isInteger(r) || !Number.isInteger(c) || !inBounds(r, c)) {
      return { ok: false, error: 'Move coordinates out of bounds (0..8)' };
    }
    if (this.gomoku.board[r][c] !== 0) {
      return { ok: false, error: 'Cell is already occupied' };
    }

    const opp = this._agent(this.gomoku.opponentId);
    this.gomoku.board[r][c] = 1;
    this.gomoku.moveCount += 1;
    this.gomoku.lastUserMove = { row: r, col: c };
    this.gomoku.hint = null;

    const afterUser = checkGomokuWinner(this.gomoku.board);
    if (afterUser) {
      if (afterUser.winner === 1) {
        const reward = 25;
        this.gomoku.status = 'user_win';
        this.gomoku.winLine = afterUser.line;
        this.gomoku.jadeReward = reward;
        this.gomoku.commentary = opp.lines.winUser;
        this.stats.gomokuWins += 1;
        this.stats.totalJadeEarned += reward;
        this._saveStats();
        try {
          this.onGameReward?.({
            gameId: 'jade_gomoku',
            sourceRef: `game:jade_gomoku:${this.gomoku.sessionId || Date.now()}`,
            jadeDelta: reward,
            codexEntry: {
              entryId: 'game:jade_gomoku:user_win',
              category: 'game_record',
              title: { ko: '청옥 오목 승리', en: 'Jade Gomoku Victory' },
              rarity: 'rare',
              score: this.gomoku.moveCount,
            },
          });
        } catch {}
        return { ok: true, userMove: { row: r, col: c }, agentMove: null, jadeReward: reward, state: this.getState() };
      }
      const reward = 12;
      this.gomoku.status = 'draw';
      this.gomoku.jadeReward = reward;
      this.gomoku.commentary = { ko: '팽팽한 무승부네요! 두 분 다 훌륭했어요.', en: 'A tight draw—well played!' };
      this.stats.gomokuDraws += 1;
      this.stats.totalJadeEarned += reward;
      this._saveStats();
      try {
        this.onGameReward?.({
          gameId: 'jade_gomoku',
          sourceRef: `game:jade_gomoku:${this.gomoku.sessionId || Date.now()}`,
          jadeDelta: reward,
          codexEntry: {
            entryId: 'game:jade_gomoku:draw',
            category: 'game_record',
            title: { ko: '청옥 오목 무승부', en: 'Jade Gomoku Draw' },
            rarity: 'common',
            score: this.gomoku.moveCount,
          },
        });
      } catch {}
      return { ok: true, userMove: { row: r, col: c }, agentMove: null, jadeReward: reward, state: this.getState() };
    }

    // Agent counter-move
    const aiPick = pickBestGomokuMove(this.gomoku.board, 2, {
      attackWeight: opp.attackWeight,
      defenseWeight: opp.defenseWeight,
    });
    if (aiPick) {
      this.gomoku.board[aiPick.row][aiPick.col] = 2;
      this.gomoku.moveCount += 1;
      this.gomoku.lastAgentMove = { row: aiPick.row, col: aiPick.col };
    }

    const afterAgent = checkGomokuWinner(this.gomoku.board);
    if (afterAgent) {
      if (afterAgent.winner === 2) {
        const reward = 6;
        this.gomoku.status = 'agent_win';
        this.gomoku.winLine = afterAgent.line;
        this.gomoku.jadeReward = reward;
        this.gomoku.commentary = opp.lines.winAgent;
        this.stats.gomokuLosses += 1;
        this.stats.totalJadeEarned += reward;
        this._saveStats();
        try {
          this.onGameReward?.({
            gameId: 'jade_gomoku',
            sourceRef: `game:jade_gomoku:${this.gomoku.sessionId || Date.now()}`,
            jadeDelta: reward,
            codexEntry: {
              entryId: 'game:jade_gomoku:agent_win',
              category: 'game_record',
              title: { ko: '청옥 오목 대국', en: 'Jade Gomoku Match' },
              rarity: 'common',
              score: this.gomoku.moveCount,
            },
          });
        } catch {}
        return { ok: true, userMove: { row: r, col: c }, agentMove: aiPick, jadeReward: reward, state: this.getState() };
      }
      const reward = 12;
      this.gomoku.status = 'draw';
      this.gomoku.jadeReward = reward;
      this.gomoku.commentary = { ko: '팽팽한 무승부네요!', en: 'A tight draw!' };
      this.stats.gomokuDraws += 1;
      this.stats.totalJadeEarned += reward;
      this._saveStats();
      try {
        this.onGameReward?.({
          gameId: 'jade_gomoku',
          sourceRef: `game:jade_gomoku:${this.gomoku.sessionId || Date.now()}`,
          jadeDelta: reward,
          codexEntry: {
            entryId: 'game:jade_gomoku:draw',
            category: 'game_record',
            title: { ko: '청옥 오목 무승부', en: 'Jade Gomoku Draw' },
            rarity: 'common',
            score: this.gomoku.moveCount,
          },
        });
      } catch {}
      return { ok: true, userMove: { row: r, col: c }, agentMove: aiPick, jadeReward: reward, state: this.getState() };
    }

    this.gomoku.commentary = opp.lines.move;
    return { ok: true, userMove: { row: r, col: c }, agentMove: aiPick, jadeReward: 0, state: this.getState() };
  }

  hintGomoku() {
    if (!this.gomoku || this.gomoku.status !== 'active') {
      return { ok: false, error: 'No active Jade Gomoku match' };
    }
    const suggestion = pickBestGomokuMove(this.gomoku.board, 1, { attackWeight: 1.15, defenseWeight: 1.25 });
    if (!suggestion) return { ok: false, error: 'No available moves' };
    const allyId = this.gomoku.opponentId === 'bot_researcher' ? 'aria' : 'bot_researcher';
    const ally = this._agent(allyId);
    this.gomoku.hint = {
      row: suggestion.row,
      col: suggestion.col,
      allyId: ally.id,
      allyName: { ko: ally.nameKo, en: ally.nameEn },
    };
    return {
      ok: true,
      hint: this.gomoku.hint,
      state: this.getState(),
    };
  }

  // ── 3. Jade Pond Co-Op Fishing (`jade_fishing`) ─────────────────
  startFishing({ partnerId = 'aria' } = {}) {
    const partner = this._agent(partnerId);
    this.activeGame = 'jade_fishing';
    const roll = this.rng();
    const pool =
      roll >= 0.85
        ? FISHING_CATCHES.filter((c) => c.rarity === 'mythic')
        : roll >= 0.5
          ? FISHING_CATCHES.filter((c) => c.rarity === 'rare')
          : FISHING_CATCHES.filter((c) => c.rarity === 'common');
    const target = pool[Math.floor(this.rng() * pool.length) % pool.length] || FISHING_CATCHES[0];

    const sessionId = `${Date.now()}_${++this._sessionSeq}`;
    this.fishing = {
      sessionId,
      status: 'biting',
      partnerId: partner.id,
      partnerName: { ko: partner.nameKo, en: partner.nameEn },
      progress: 0,
      tension: 20,
      partnerNetUsed: false,
      targetRarity: target.rarity,
      _target: target,
      caught: null,
      jadeReward: 0,
      lastMessage: {
        ko: `${partner.nameKo}와 낚싯대를 드리웠어요! 수면이 흔들립니다 (${target.rarity.toUpperCase()} 입질!)`,
        en: `Cast a line with ${partner.nameEn}! Something is biting (${target.rarity.toUpperCase()} ripple!)`,
      },
    };
    return { ok: true, state: this.getState() };
  }

  reelFishing({ action = 'pull' } = {}) {
    if (!this.fishing || this.fishing.status !== 'biting') {
      return { ok: false, error: 'No active fishing cast' };
    }
    const act = String(action || 'pull').toLowerCase();
    const partner = this._agent(this.fishing.partnerId);

    if (act === 'pull') {
      this.fishing.progress = Math.min(100, this.fishing.progress + 34);
      this.fishing.tension = Math.min(100, this.fishing.tension + 28);
      this.fishing.lastMessage = {
        ko: '힘차게 당겼어요! 줄 장력이 올라가고 있어요.',
        en: 'Strong pull! Line tension is rising.',
      };
    } else if (act === 'steady') {
      this.fishing.progress = Math.min(100, this.fishing.progress + 12);
      this.fishing.tension = Math.max(0, this.fishing.tension - 22);
      this.fishing.lastMessage = {
        ko: '호흡을 고르며 줄 장력을 안정시켰어요.',
        en: 'Steadied the rod and eased line tension.',
      };
    } else if (act === 'partner_net') {
      if (this.fishing.partnerNetUsed) {
        return { ok: false, error: 'Partner spirit net already used on this cast' };
      }
      this.fishing.partnerNetUsed = true;
      this.fishing.progress = Math.min(100, this.fishing.progress + 45);
      this.fishing.tension = Math.max(0, this.fishing.tension - 8);
      this.fishing.lastMessage = {
        ko: `${partner.nameKo}가 청옥 뜰채로 도와줬어요! (+45% 진행)`,
        en: `${partner.nameEn} swept in with a Jade Spirit Net! (+45% progress)`,
      };
    } else {
      return { ok: false, error: `Unknown fishing action '${action}'` };
    }

    if (this.fishing.tension >= 100 && this.fishing.progress < 100) {
      this.fishing.status = 'snapped';
      this.fishing.lastMessage = {
        ko: '앗, 줄 장력이 넘쳐서 놓쳐버렸어요! 다음엔 호흡 고르기를 섞어 봐요.',
        en: 'Oh! The line snapped from too much tension—mix in Steady next cast!',
      };
      return { ok: true, caught: null, snapped: true, jadeReward: 0, state: this.getState() };
    }

    if (this.fishing.progress >= 100) {
      const target = this.fishing._target || FISHING_CATCHES[0];
      this.fishing.status = 'caught';
      this.fishing.caught = target;
      this.fishing.jadeReward = target.jade;
      this.fishing.lastMessage = {
        ko: `${target.emoji} ${target.ko} 낚시 성공! 청옥 +${target.jade} 💎 획득!`,
        en: `${target.emoji} Landed ${target.en}! +${target.jade} 💎 Jade!`,
      };
      this.stats.fishingCatches = (this.stats.fishingCatches || 0) + 1;
      const species = new Set(this.stats.caughtSpecies || []);
      species.add(target.id);
      this.stats.caughtSpecies = Array.from(species);
      this.stats.totalJadeEarned += target.jade;
      this._saveStats();
      try {
        this.onGameReward?.({
          gameId: 'jade_fishing',
          sourceRef: `game:jade_fishing:${this.fishing.sessionId || Date.now()}`,
          jadeDelta: target.jade,
          codexEntry: {
            entryId: `fish:${target.id}`,
            category: 'fish',
            title: { ko: target.ko, en: target.en },
            rarity: target.rarity,
            meta: { emoji: target.emoji, jade: target.jade },
          },
        });
      } catch {}
      return { ok: true, caught: target, snapped: false, jadeReward: target.jade, state: this.getState() };
    }

    return { ok: true, caught: null, snapped: false, jadeReward: 0, state: this.getState() };
  }
}
