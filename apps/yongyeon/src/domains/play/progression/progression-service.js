// apps/yongyeon/src/domains/play/progression/progression-service.js
// Unified SQLite Play Progression Economy: Jade balance, idempotent reward ledger, inventory, and codex.
// Architectural invariant: MUST NOT import domains/work, peers, or company.

import crypto from 'node:crypto';

export const DEFAULT_PLAY_PROFILE = Object.freeze({
  jade: 35,
  totalJade: 35,
  sessions: 0,
  streak: 0,
});

export const PLAY_SHOP_CATALOG = Object.freeze([
  Object.freeze({ id: 'petals', cost: 30, icon: '🌸', title: Object.freeze({ ko: '벚꽃 꽃잎 이펙트', en: 'Sakura Petals Cheer' }) }),
  Object.freeze({ id: 'lanterns', cost: 45, icon: '🏮', title: Object.freeze({ ko: '별빛 등불 띄우기', en: 'Starlight Lanterns' }) }),
  Object.freeze({ id: 'matcha', cost: 60, icon: '🍵', title: Object.freeze({ ko: '황금 말차 선물', en: 'Golden Matcha Gift' }) }),
  Object.freeze({ id: 'aurora_filter', cost: 80, icon: '✨', title: Object.freeze({ ko: '오로라 포토 필터', en: 'Aurora Photo Filter' }) }),
  Object.freeze({ id: 'starburst', cost: 100, icon: '🎆', title: Object.freeze({ ko: '축포 스타버스트', en: 'Superchat Starburst' }) }),
  Object.freeze({ id: 'guardian_title', cost: 150, icon: '👑', title: Object.freeze({ ko: '용연 수호자 칭호', en: 'Yongyeon Guardian Title' }) }),
]);

const SHOP_BY_ID = new Map(PLAY_SHOP_CATALOG.map((item) => [item.id, item]));

function normalizeTitle(raw, fallback = '') {
  if (raw && typeof raw === 'object') {
    const ko = String(raw.ko || raw.en || fallback).slice(0, 120);
    const en = String(raw.en || raw.ko || fallback).slice(0, 120);
    return { ko, en };
  }
  const text = String(raw || fallback).slice(0, 120);
  return { ko: text, en: text };
}

function safeJsonParse(raw, fallback) {
  if (!raw || typeof raw !== 'string') return fallback;
  try { return JSON.parse(raw); } catch { return fallback; }
}

function clampInt(val, min, max, fallback = 0) {
  const n = Math.floor(Number(val));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function computePlayerTitle(totalJade = 0, unlocked = []) {
  if (Array.isArray(unlocked) && unlocked.includes('guardian_title')) {
    return Object.freeze({ id: 'guardian_title', ko: '용연의 수호자', en: 'Yongyeon Guardian' });
  }
  if (totalJade >= 200) {
    return Object.freeze({ id: 'sanctuary_master', ko: '신사의 장인', en: 'Sanctuary Master' });
  }
  if (totalJade >= 80) {
    return Object.freeze({ id: 'jade_companion', ko: '청옥의 동행자', en: 'Jade Companion' });
  }
  return Object.freeze({ id: 'shrine_traveler', ko: '용연의 여행자', en: 'Shrine Traveler' });
}

export function createPlayProgressionService({ db, eventBus = null, broadcastScoped = null } = {}) {
  if (!db) throw new Error('createPlayProgressionService requires a SQLite db instance');

  const ensureProfile = () => {
    const nowIso = new Date().toISOString();
    db.prepare(`
      INSERT INTO play_progression (profile_id, jade, total_jade, sessions, streak, equipped_title, migrated_legacy_at, updated_at)
      VALUES ('default', ?, ?, ?, ?, NULL, NULL, ?)
      ON CONFLICT(profile_id) DO NOTHING
    `).run(DEFAULT_PLAY_PROFILE.jade, DEFAULT_PLAY_PROFILE.totalJade, DEFAULT_PLAY_PROFILE.sessions, DEFAULT_PLAY_PROFILE.streak, nowIso);
  };

  ensureProfile();

  const withTx = (fn) => {
    db.exec('BEGIN');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch {}
      throw err;
    }
  };

  const getProfileRow = () => {
    ensureProfile();
    return db.prepare("SELECT * FROM play_progression WHERE profile_id = 'default'").get();
  };

  const upsertCodexRow = ({ entryId, category = 'fish', title, rarity = 'common', score = null, meta = null }, nowIso) => {
    const id = String(entryId || '').trim().slice(0, 120);
    if (!id) return null;
    const cat = String(category || 'fish').trim().slice(0, 40);
    const titleJson = JSON.stringify(normalizeTitle(title, id));
    const safeRarity = String(rarity || 'common').trim().slice(0, 24);
    const safeScore = Number.isFinite(Number(score)) ? Math.floor(Number(score)) : null;
    const metaJson = meta && typeof meta === 'object' ? JSON.stringify(meta) : null;

    const existing = db.prepare('SELECT entry_id, count, best_score FROM play_codex WHERE entry_id = ?').get(id);
    if (existing) {
      const nextCount = Number(existing.count || 0) + 1;
      const prevBest = existing.best_score === null || existing.best_score === undefined ? null : Number(existing.best_score);
      const nextBest = safeScore === null
        ? prevBest
        : prevBest === null
          ? safeScore
          : Math.max(prevBest, safeScore);
      db.prepare(`
        UPDATE play_codex
        SET category = ?, title_json = ?, rarity = ?, count = ?, best_score = ?, meta_json = COALESCE(?, meta_json), last_updated_at = ?
        WHERE entry_id = ?
      `).run(cat, titleJson, safeRarity, nextCount, nextBest, metaJson, nowIso, id);
    } else {
      db.prepare(`
        INSERT INTO play_codex (entry_id, category, title_json, rarity, count, best_score, meta_json, first_discovered_at, last_updated_at)
        VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?)
      `).run(id, cat, titleJson, safeRarity, safeScore, metaJson, nowIso, nowIso);
    }
    return db.prepare('SELECT * FROM play_codex WHERE entry_id = ?').get(id);
  };

  const getSnapshot = () => {
    const p = getProfileRow();
    const invRows = db.prepare('SELECT * FROM play_inventory ORDER BY acquired_at DESC').all();
    const inventory = invRows.map((row) => ({
      itemId: row.item_id,
      kind: row.kind,
      title: normalizeTitle(safeJsonParse(row.title_json, null), row.item_id),
      sourceRef: row.source_ref || null,
      quantity: Number(row.quantity || 1),
      meta: safeJsonParse(row.meta_json, null),
      acquiredAt: row.acquired_at,
    }));
    const unlocked = inventory.filter((i) => i.kind === 'shop_unlock').map((i) => i.itemId);
    const codexRows = db.prepare('SELECT * FROM play_codex ORDER BY last_updated_at DESC').all();
    const codex = codexRows.map((row) => ({
      entryId: row.entry_id,
      category: row.category,
      title: normalizeTitle(safeJsonParse(row.title_json, null), row.entry_id),
      rarity: row.rarity || 'common',
      count: Number(row.count || 1),
      bestScore: row.best_score === null || row.best_score === undefined ? null : Number(row.best_score),
      meta: safeJsonParse(row.meta_json, null),
      firstDiscoveredAt: row.first_discovered_at,
      lastUpdatedAt: row.last_updated_at,
    }));
    const ledgerRows = db.prepare('SELECT * FROM play_reward_ledger ORDER BY created_at DESC LIMIT 20').all();
    const recentRewards = ledgerRows.map((row) => ({
      sourceRef: row.source_ref,
      sourceKind: row.source_kind,
      jadeDelta: Number(row.jade_delta || 0),
      detail: safeJsonParse(row.detail_json, null),
      createdAt: row.created_at,
    }));

    const totalJade = Number(p.total_jade || 0);
    return {
      profile: {
        jade: Number(p.jade || 0),
        totalJade,
        sessions: Number(p.sessions || 0),
        streak: Number(p.streak || 0),
        title: computePlayerTitle(totalJade, unlocked),
        equippedTitle: p.equipped_title || null,
        migratedLegacyAt: p.migrated_legacy_at || null,
        updatedAt: p.updated_at,
      },
      unlocked,
      inventory,
      codex,
      recentRewards,
    };
  };

  const emitUpdated = (snapshot, reason = 'update') => {
    eventBus?.publish?.('play.progression.updated', {
      reason,
      jade: snapshot.profile.jade,
      totalJade: snapshot.profile.totalJade,
      unlockedCount: snapshot.unlocked.length,
    });
    broadcastScoped?.('play', 'progression', { progression: snapshot });
  };

  const creditReward = ({
    sourceRef = null,
    sourceKind = 'play',
    jadeDelta = 0,
    item = null,
    codexEntry = null,
    detail = null,
  } = {}) => {
    const safeRef = typeof sourceRef === 'string' && sourceRef.trim() ? sourceRef.trim().slice(0, 180) : null;
    if (safeRef) {
      const existing = db.prepare('SELECT source_ref FROM play_reward_ledger WHERE source_ref = ?').get(safeRef);
      if (existing) {
        return { ok: true, duplicate: true, sourceRef: safeRef, jadeDelta: 0, snapshot: getSnapshot() };
      }
    }

    const safeJade = clampInt(jadeDelta, 0, 100_000, 0);
    const safeKind = String(sourceKind || 'play').trim().slice(0, 48);
    const finalRef = safeRef || `auto:${safeKind}:${crypto.randomUUID()}`;
    const nowIso = new Date().toISOString();

    withTx(() => {
      db.prepare(`
        INSERT INTO play_reward_ledger (source_ref, source_kind, jade_delta, detail_json, created_at)
        VALUES (?, ?, ?, ?, ?)
      `).run(finalRef, safeKind, safeJade, detail ? JSON.stringify(detail) : null, nowIso);

      if (safeJade > 0) {
        db.prepare(`
          UPDATE play_progression
          SET jade = jade + ?, total_jade = total_jade + ?, updated_at = ?
          WHERE profile_id = 'default'
        `).run(safeJade, safeJade, nowIso);
      }

      if (item && typeof item.itemId === 'string' && item.itemId.trim()) {
        const itemId = item.itemId.trim().slice(0, 160);
        const kind = String(item.kind || 'relic').trim().slice(0, 40);
        const titleJson = JSON.stringify(normalizeTitle(item.title, itemId));
        const metaJson = item.meta && typeof item.meta === 'object' ? JSON.stringify(item.meta) : null;
        const curItem = db.prepare('SELECT item_id, quantity FROM play_inventory WHERE item_id = ?').get(itemId);
        if (curItem) {
          if (item.stackable) {
            db.prepare('UPDATE play_inventory SET quantity = quantity + 1, title_json = ?, meta_json = COALESCE(?, meta_json) WHERE item_id = ?')
              .run(titleJson, metaJson, itemId);
          }
        } else {
          db.prepare(`
            INSERT INTO play_inventory (item_id, kind, title_json, source_ref, quantity, meta_json, acquired_at)
            VALUES (?, ?, ?, ?, 1, ?, ?)
          `).run(itemId, kind, titleJson, finalRef, metaJson, nowIso);
        }
      }

      if (codexEntry && codexEntry.entryId) {
        upsertCodexRow(codexEntry, nowIso);
      }
    });

    const snapshot = getSnapshot();
    emitUpdated(snapshot, safeKind);
    return { ok: true, duplicate: false, sourceRef: finalRef, jadeDelta: safeJade, snapshot };
  };

  const recordCodex = (entry = {}) => {
    const nowIso = new Date().toISOString();
    const row = withTx(() => upsertCodexRow(entry, nowIso));
    if (!row) return null;
    const formatted = {
      entryId: row.entry_id,
      category: row.category,
      title: normalizeTitle(safeJsonParse(row.title_json, null), row.entry_id),
      rarity: row.rarity || 'common',
      count: Number(row.count || 1),
      bestScore: row.best_score === null || row.best_score === undefined ? null : Number(row.best_score),
      meta: safeJsonParse(row.meta_json, null),
      firstDiscoveredAt: row.first_discovered_at,
      lastUpdatedAt: row.last_updated_at,
    };
    emitUpdated(getSnapshot(), 'codex');
    return formatted;
  };

  const unlockShopItem = (itemId) => {
    const id = String(itemId || '').trim();
    const item = SHOP_BY_ID.get(id);
    if (!item) {
      return { ok: false, code: 'UNKNOWN_SHOP_ITEM', error: `Unknown shop item '${id}'` };
    }
    const owned = db.prepare("SELECT item_id FROM play_inventory WHERE item_id = ? AND kind = 'shop_unlock'").get(id);
    if (owned) {
      return { ok: true, alreadyOwned: true, item, snapshot: getSnapshot() };
    }
    const profile = getProfileRow();
    if (Number(profile.jade || 0) < item.cost) {
      return {
        ok: false,
        code: 'INSUFFICIENT_JADE',
        error: `Not enough Jade (have ${profile.jade}, need ${item.cost})`,
        snapshot: getSnapshot(),
      };
    }
    const nowIso = new Date().toISOString();
    withTx(() => {
      db.prepare(`
        UPDATE play_progression
        SET jade = jade - ?,
            equipped_title = CASE WHEN ? = 'guardian_title' THEN 'guardian_title' ELSE equipped_title END,
            updated_at = ?
        WHERE profile_id = 'default'
      `).run(item.cost, id, nowIso);
      db.prepare(`
        INSERT INTO play_inventory (item_id, kind, title_json, source_ref, quantity, meta_json, acquired_at)
        VALUES (?, 'shop_unlock', ?, ?, 1, ?, ?)
      `).run(id, JSON.stringify(item.title), `shop:unlock:${id}`, JSON.stringify({ icon: item.icon, cost: item.cost }), nowIso);
      db.prepare(`
        INSERT INTO play_reward_ledger (source_ref, source_kind, jade_delta, detail_json, created_at)
        VALUES (?, 'shop_unlock', ?, ?, ?)
        ON CONFLICT(source_ref) DO NOTHING
      `).run(`shop:unlock:${id}`, -item.cost, JSON.stringify({ itemId: id }), nowIso);
    });
    const snapshot = getSnapshot();
    emitUpdated(snapshot, 'shop_unlock');
    return { ok: true, alreadyOwned: false, item, snapshot };
  };

  const recordFocusSession = ({ minutes = 25, reward = 60, sessionRef = null } = {}) => {
    const safeMinutes = clampInt(minutes, 1, 240, 25);
    const safeReward = clampInt(reward, 0, 5000, safeMinutes >= 50 ? 130 : safeMinutes >= 25 ? 60 : 15);
    const sourceRef = typeof sessionRef === 'string' && sessionRef.trim()
      ? sessionRef.trim().slice(0, 180)
      : `focus:${Date.now()}:${crypto.randomUUID().slice(0, 8)}`;

    const existing = db.prepare('SELECT source_ref FROM play_reward_ledger WHERE source_ref = ?').get(sourceRef);
    if (existing) {
      return { ok: true, duplicate: true, sourceRef, snapshot: getSnapshot() };
    }

    const nowIso = new Date().toISOString();
    withTx(() => {
      db.prepare(`
        UPDATE play_progression
        SET sessions = sessions + 1,
            streak = streak + 1,
            jade = jade + ?,
            total_jade = total_jade + ?,
            updated_at = ?
        WHERE profile_id = 'default'
      `).run(safeReward, safeReward, nowIso);
      const updated = db.prepare("SELECT sessions FROM play_progression WHERE profile_id = 'default'").get();
      db.prepare(`
        INSERT INTO play_reward_ledger (source_ref, source_kind, jade_delta, detail_json, created_at)
        VALUES (?, 'focus_session', ?, ?, ?)
      `).run(sourceRef, safeReward, JSON.stringify({ minutes: safeMinutes }), nowIso);
      upsertCodexRow({
        entryId: 'milestone:focus_sessions',
        category: 'milestone',
        title: { ko: '공동작업 집중 세션', en: 'Co-Work Focus Sessions' },
        rarity: 'common',
        score: Number(updated?.sessions || 1),
        meta: { lastMinutes: safeMinutes },
      }, nowIso);
    });
    const snapshot = getSnapshot();
    emitUpdated(snapshot, 'focus_session');
    return { ok: true, duplicate: false, sourceRef, jadeDelta: safeReward, snapshot };
  };

  const migrateLegacyProgress = ({ jade = 0, totalJade = 0, sessions = 0, streak = 0, unlocked = [] } = {}) => {
    const safeUnlocked = Array.isArray(unlocked)
      ? unlocked.map((x) => String(x || '').trim()).filter((id) => SHOP_BY_ID.has(id))
      : [];
    const nowIso = new Date().toISOString();
    const cur = getProfileRow();

    if (cur.migrated_legacy_at) {
      let addedUnlock = false;
      withTx(() => {
        for (const id of safeUnlocked) {
          const item = SHOP_BY_ID.get(id);
          const exists = db.prepare("SELECT item_id FROM play_inventory WHERE item_id = ? AND kind = 'shop_unlock'").get(id);
          if (!exists) {
            db.prepare(`
              INSERT INTO play_inventory (item_id, kind, title_json, source_ref, quantity, meta_json, acquired_at)
              VALUES (?, 'shop_unlock', ?, ?, 1, ?, ?)
            `).run(id, JSON.stringify(item.title), `legacy:unlock:${id}`, JSON.stringify({ icon: item.icon, migrated: true }), nowIso);
            addedUnlock = true;
          }
        }
      });
      const snapshot = getSnapshot();
      if (addedUnlock) emitUpdated(snapshot, 'legacy_migration');
      return { ok: true, alreadyMigrated: true, snapshot };
    }

    const safeJade = clampInt(jade, 0, 1_000_000, 0);
    const safeTotalJade = clampInt(totalJade, 0, 1_000_000, 0);
    const safeSessions = clampInt(sessions, 0, 100_000, 0);
    const safeStreak = clampInt(streak, 0, 100_000, 0);

    withTx(() => {
      const nextJade = Math.max(Number(cur.jade || 0), safeJade);
      const nextTotal = Math.max(Number(cur.total_jade || 0), safeTotalJade, nextJade);
      const nextSessions = Math.max(Number(cur.sessions || 0), safeSessions);
      const nextStreak = Math.max(Number(cur.streak || 0), safeStreak);
      db.prepare(`
        UPDATE play_progression
        SET jade = ?, total_jade = ?, sessions = ?, streak = ?,
            equipped_title = CASE WHEN ? = 1 THEN 'guardian_title' ELSE equipped_title END,
            migrated_legacy_at = ?, updated_at = ?
        WHERE profile_id = 'default'
      `).run(nextJade, nextTotal, nextSessions, nextStreak, safeUnlocked.includes('guardian_title') ? 1 : 0, nowIso, nowIso);
      for (const id of safeUnlocked) {
        const item = SHOP_BY_ID.get(id);
        db.prepare(`
          INSERT INTO play_inventory (item_id, kind, title_json, source_ref, quantity, meta_json, acquired_at)
          VALUES (?, 'shop_unlock', ?, ?, 1, ?, ?)
          ON CONFLICT(item_id) DO NOTHING
        `).run(id, JSON.stringify(item.title), `legacy:unlock:${id}`, JSON.stringify({ icon: item.icon, migrated: true }), nowIso);
      }
    });

    const snapshot = getSnapshot();
    emitUpdated(snapshot, 'legacy_migration');
    return { ok: true, alreadyMigrated: false, snapshot };
  };

  return {
    getSnapshot,
    creditReward,
    recordCodex,
    unlockShopItem,
    recordFocusSession,
    migrateLegacyProgress,
    shopCatalog: PLAY_SHOP_CATALOG,
  };
}
