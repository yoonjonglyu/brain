// src/server/routes/memory-routes.ts
// Unified Memory Management REST API (/v1/memory/*)
// Manages Long-Term Memory (memories.md), Profile/Character Memory (profiles.db), Chronicle, and Domain Library

import http from 'http';
import url from 'url';
import longTermMemory from '../../core/memory/long-term-memory.js';
import profileMemory from '../../core/memory/profile-memory.js';
import domainLib from '../../core/memory/domain-library.js';
import { agentChronicle } from '../../modules/chronicle/index.js';
import { calculateRelationshipTier } from '../../core/profile/profile-utils.js';
import { sendJson, parseJsonBody } from '../middleware/http-utils.js';

export async function handleMemoryRoutes(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  pathname: string,
  method: string,
  parsedUrl: url.UrlWithParsedQuery
): Promise<boolean> {
  if (!pathname.startsWith('/v1/memory')) {
    return false;
  }

  // GET /v1/memory — Unified overview (or ?q= search across LTM, profile, chronicle)
  if (pathname === '/v1/memory' && method === 'GET') {
    const query = typeof parsedUrl.query?.q === 'string' ? parsedUrl.query.q.trim() : '';
    const activeProfileId = typeof parsedUrl.query?.profileId === 'string' && parsedUrl.query.profileId.trim()
      ? parsedUrl.query.profileId.trim()
      : 'developer';

    domainLib.refreshFromDb();

    if (query) {
      sendJson(res, 200, {
        success: true,
        query,
        ltmMatches: longTermMemory.search(query),
        profileMatches: profileMemory.search(activeProfileId, query),
        chronicleMatches: agentChronicle.recallChronicle(query, { limit: 10 }),
      });
      return true;
    }

    const sections = longTermMemory.getSections();
    const storedProfiles = profileMemory.listStoredProfiles();
    const chronicle = agentChronicle.getChronicle();
    const domains = Array.from(domainLib.cache.keys()).map((name) => ({
      name,
      lessonsCount: domainLib.cache.get(name)?.lessons?.length || 0,
    }));

    sendJson(res, 200, {
      success: true,
      ltm: {
        path: longTermMemory.memoryPath,
        sections,
        totalEntries: longTermMemory.listEntries().length,
      },
      profiles: storedProfiles,
      chronicle: {
        total: chronicle.episodes.length,
        recent: chronicle.episodes.slice(-15).reverse(),
      },
      domains,
    });
    return true;
  }

  // POST /v1/memory/ltm — Append/update an LTM entry (or save raw markdown)
  if (pathname === '/v1/memory/ltm' && method === 'POST') {
    const body = await parseJsonBody(req);
    if (typeof body.raw === 'string') {
      const ok = longTermMemory.saveMemory(body.raw);
      sendJson(res, ok ? 200 : 500, {
        success: ok,
        sections: longTermMemory.getSections(),
      });
      return true;
    }
    const entry = typeof body.entry === 'string' ? body.entry.trim() : '';
    if (!entry) {
      sendJson(res, 400, { error: 'entry is required' });
      return true;
    }
    const section = typeof body.section === 'string' && body.section.trim()
      ? body.section.trim()
      : 'User Preferences & Guidelines';
    const ok = longTermMemory.appendEntry(section, entry);
    sendJson(res, ok ? 201 : 500, {
      success: ok,
      section,
      entry,
      sections: longTermMemory.getSections(),
    });
    return true;
  }

  // DELETE /v1/memory/ltm — Forget entries matching keyword
  if (pathname === '/v1/memory/ltm' && method === 'DELETE') {
    let keyword = typeof parsedUrl.query?.keyword === 'string' ? parsedUrl.query.keyword.trim() : '';
    if (!keyword) {
      try {
        const body = await parseJsonBody(req);
        if (typeof body?.keyword === 'string') keyword = body.keyword.trim();
      } catch (_) {}
    }
    if (!keyword) {
      sendJson(res, 400, { error: 'keyword is required' });
      return true;
    }
    const result = longTermMemory.forget(keyword);
    sendJson(res, 200, {
      success: true,
      removed: result.removed,
      removedEntries: result.removedEntries,
      sections: longTermMemory.getSections(),
    });
    return true;
  }

  // GET /v1/memory/profiles/:id — Inspect full profile/character memory + structured atoms + memoryPolicy
  const profMatch = pathname.match(/^\/v1\/memory\/profiles\/([^/]+)$/);
  if (profMatch && method === 'GET') {
    const profileId = decodeURIComponent(profMatch[1]);
    const record = profileMemory.load(profileId);
    const atoms = profileMemory.queryAtoms(profileId, '', { status: 'active', limit: 30, touchRecall: false });
    const openCommitments = profileMemory.listOpenCommitments(profileId);
    const { default: orchestrator } = await import('../../core/skills/orchestrator.js');
    const { default: unifiedTimeline } = await import('../../core/memory/unified-timeline.js');
    const prof = orchestrator.getProfile(profileId);
    const readScopes = prof?.memoryPolicy?.readScopes?.length ? prof.memoryPolicy.readScopes : [profileId];
    const timeline = unifiedTimeline.listRecent(readScopes, { limit: 12, maxAgeHours: 168 });
    sendJson(res, 200, {
      success: true,
      profileId,
      memory: record,
      atoms,
      openCommitments,
      memoryPolicy: prof?.memoryPolicy || null,
      timeline,
    });
    return true;
  }

  // PATCH /v1/memory/profiles/:id — Update focus, scene, relational state, facts, shared memories, episodes
  if (profMatch && (method === 'PATCH' || method === 'POST')) {
    const profileId = decodeURIComponent(profMatch[1]);
    const body = await parseJsonBody(req);
    const record = profileMemory.load(profileId);

    if (typeof body.currentFocus === 'string') {
      record.currentFocus = body.currentFocus.trim().slice(0, 150);
    }
    if (typeof body.recentBlocker === 'string') {
      record.recentBlocker = body.recentBlocker.trim().slice(0, 150);
    }
    if (typeof body.currentScene === 'string') {
      record.currentScene = body.currentScene.trim().slice(0, 300);
    }

    if (typeof body.affinity === 'number' || typeof body.mood === 'string' || typeof body.addMemory === 'string') {
      if (!record.relational) {
        record.relational = { affinity: 0, mood: 'neutral', sharedMemories: [] };
      }
      if (typeof body.affinity === 'number' && Number.isFinite(body.affinity)) {
        record.relational.affinity = Math.max(0, Math.min(100, Math.round(body.affinity)));
        record.relational.tier = calculateRelationshipTier(record.relational.affinity);
      }
      if (typeof body.mood === 'string' && body.mood.trim()) {
        record.relational.mood = body.mood.trim().slice(0, 50);
      }
      if (typeof body.addMemory === 'string' && body.addMemory.trim()) {
        if (!Array.isArray(record.relational.sharedMemories)) record.relational.sharedMemories = [];
        const cleanMem = body.addMemory.trim().slice(0, 150);
        if (!record.relational.sharedMemories.includes(cleanMem)) {
          record.relational.sharedMemories.unshift(cleanMem);
          if (record.relational.sharedMemories.length > 20) record.relational.sharedMemories.pop();
        }
      }
    }

    if (body.fact && typeof body.fact.key === 'string' && body.fact.key.trim()) {
      if (!record.userFacts) record.userFacts = {};
      record.userFacts[body.fact.key.trim()] = String(body.fact.value ?? '').trim();
    }

    if (typeof body.removeFactKey === 'string' && record.userFacts) {
      delete record.userFacts[body.removeFactKey];
    }

    if (typeof body.removeMemoryIndex === 'number' && Array.isArray(record.relational?.sharedMemories)) {
      if (body.removeMemoryIndex >= 0 && body.removeMemoryIndex < record.relational!.sharedMemories!.length) {
        record.relational!.sharedMemories!.splice(body.removeMemoryIndex, 1);
      }
    }

    if (typeof body.removeEpisodeIndex === 'number' && Array.isArray(record.episodes)) {
      if (body.removeEpisodeIndex >= 0 && body.removeEpisodeIndex < record.episodes.length) {
        record.episodes.splice(body.removeEpisodeIndex, 1);
      }
    }

    profileMemory.save(profileId, record);
    let updatedPolicy: any = null;
    if (body.memoryPolicy && typeof body.memoryPolicy === 'object') {
      try {
        const { default: orchestrator } = await import('../../core/skills/orchestrator.js');
        const upd = orchestrator.updateMemoryPolicy(profileId, body.memoryPolicy);
        updatedPolicy = upd.memoryPolicy || null;
      } catch (_) {}
    } else {
      try {
        const { default: orchestrator } = await import('../../core/skills/orchestrator.js');
        updatedPolicy = orchestrator.getProfile(profileId)?.memoryPolicy || null;
      } catch (_) {}
    }
    sendJson(res, 200, {
      success: true,
      profileId,
      memory: profileMemory.load(profileId),
      memoryPolicy: updatedPolicy,
    });
    return true;
  }

  // GET /v1/memory/chronicle — Query or list chronicle entries
  if (pathname === '/v1/memory/chronicle' && method === 'GET') {
    const q = typeof parsedUrl.query?.q === 'string' ? parsedUrl.query.q.trim() : '';
    const limit = Math.max(1, Math.min(50, Number(parsedUrl.query?.limit) || 20));
    const episodes = agentChronicle.recallChronicle(q, { limit });
    sendJson(res, 200, {
      success: true,
      query: q,
      total: episodes.length,
      episodes,
    });
    return true;
  }

  // POST /v1/memory/chronicle — Record manual milestone
  if (pathname === '/v1/memory/chronicle' && method === 'POST') {
    const body = await parseJsonBody(req);
    const event = typeof body.event === 'string' ? body.event.trim() : '';
    if (!event) {
      sendJson(res, 400, { error: 'event is required' });
      return true;
    }
    const record = agentChronicle.recordEntry({
      event,
      outcome: typeof body.outcome === 'string' ? body.outcome.trim() : undefined,
      roleUsed: typeof body.roleUsed === 'string' ? body.roleUsed.trim() : undefined,
      significance: body.significance === 'general' ? 'general' : 'milestone',
    });
    sendJson(res, 201, {
      success: true,
      record,
    });
    return true;
  }

  // GET /v1/memory/atoms — Query structured MemoryAtoms (Dot + Orca Memoryset FTS5 hybrid search)
  if (pathname === '/v1/memory/atoms' && method === 'GET') {
    const scopeParam = typeof parsedUrl.query?.scopeId === 'string' && parsedUrl.query.scopeId.trim()
      ? parsedUrl.query.scopeId.split(',').map((s) => s.trim()).filter(Boolean)
      : ['developer'];
    const q = typeof parsedUrl.query?.q === 'string' ? parsedUrl.query.q.trim() : '';
    const status = (typeof parsedUrl.query?.status === 'string' ? parsedUrl.query.status.trim() : 'active') as any;
    const kind = typeof parsedUrl.query?.kind === 'string' && parsedUrl.query.kind.trim()
      ? [parsedUrl.query.kind.trim() as any]
      : undefined;
    const limit = Math.max(1, Math.min(100, Number(parsedUrl.query?.limit) || 30));

    const atoms = profileMemory.queryAtoms(scopeParam, q, {
      kinds: kind,
      status,
      limit,
      touchRecall: false,
    });
    sendJson(res, 200, {
      success: true,
      scopes: scopeParam,
      query: q,
      total: atoms.length,
      atoms,
    });
    return true;
  }

  // POST /v1/memory/atoms — Upsert a structured MemoryAtom
  if (pathname === '/v1/memory/atoms' && method === 'POST') {
    const body = await parseJsonBody(req);
    const content = typeof body.content === 'string' ? body.content.trim() : '';
    if (!content) {
      sendJson(res, 400, { error: 'content is required' });
      return true;
    }
    const atom = profileMemory.upsertAtom({
      scopeId: typeof body.scopeId === 'string' && body.scopeId.trim() ? body.scopeId.trim() : 'developer',
      kind: body.kind || 'fact',
      slotKey: typeof body.slotKey === 'string' ? body.slotKey.trim() : undefined,
      content,
      importance: typeof body.importance === 'number' ? body.importance : 3,
      emotionTag: typeof body.emotionTag === 'string' ? body.emotionTag.trim() : undefined,
      dueAt: typeof body.dueAt === 'string' ? body.dueAt.trim() : undefined,
    });
    sendJson(res, 201, { success: true, atom });
    return true;
  }

  // PATCH/DELETE /v1/memory/atoms/:id — Resolve or remove a MemoryAtom
  const atomMatch = pathname.match(/^\/v1\/memory\/atoms\/([^/]+)$/);
  if (atomMatch && method === 'PATCH') {
    const atomId = decodeURIComponent(atomMatch[1]);
    const body = await parseJsonBody(req);
    const updated = profileMemory.resolveAtom(atomId, body.status || 'resolved');
    if (!updated) {
      sendJson(res, 404, { error: `MemoryAtom [${atomId}] not found` });
      return true;
    }
    sendJson(res, 200, { success: true, atom: updated });
    return true;
  }
  if (atomMatch && method === 'DELETE') {
    const atomId = decodeURIComponent(atomMatch[1]);
    const removed = profileMemory.deleteAtom(atomId);
    if (!removed) {
      sendJson(res, 404, { error: `MemoryAtom [${atomId}] not found` });
      return true;
    }
    sendJson(res, 200, { success: true, removed: atomId });
    return true;
  }

  // GET /v1/memory/snapshots/:profileId — Export self-state snapshot JSON
  const snapGetMatch = pathname.match(/^\/v1\/memory\/snapshots\/([^/]+)$/);
  if (snapGetMatch && method === 'GET') {
    const profileId = decodeURIComponent(snapGetMatch[1]);
    const snapshot = profileMemory.exportSnapshot(profileId);
    sendJson(res, 200, { success: true, snapshot });
    return true;
  }

  // POST /v1/memory/snapshots — Import or merge self-state snapshot JSON
  if (pathname === '/v1/memory/snapshots' && method === 'POST') {
    const body = await parseJsonBody(req);
    const snapshotPayload = body.snapshot || body;
    try {
      const resImport = profileMemory.importSnapshot(snapshotPayload, {
        merge: body.merge === true,
        targetProfileId: typeof body.targetProfileId === 'string' ? body.targetProfileId.trim() : undefined,
      });
      sendJson(res, 200, { success: true, ...resImport });
    } catch (err: any) {
      sendJson(res, 400, { error: err.message });
    }
    return true;
  }

  // POST /v1/memory/impulses/probe — Probe (and optionally dispatch) Dot-style proactive check-ins
  if (pathname === '/v1/memory/impulses/probe' && method === 'POST') {
    const body = await parseJsonBody(req);
    const { default: proactiveSensor } = await import('../../modules/tasks/proactive-sensor.js');
    const impulses = await proactiveSensor.probeCompanionImpulses({
      profileId: typeof body.profileId === 'string' ? body.profileId.trim() : undefined,
      forceOptIn: body.forceOptIn === true,
      ignoreQuietHours: body.ignoreQuietHours === true,
      deliverTarget: typeof body.deliverTarget === 'string' ? body.deliverTarget.trim() : undefined,
    });
    let delivered = 0;
    if (body.deliver === true && impulses.length > 0) {
      delivered = await proactiveSensor.notifyCompanionImpulses(impulses, body.deliverTarget);
    }
    sendJson(res, 200, { success: true, impulses, delivered });
    return true;
  }

  // POST /v1/memory/ingest — Absorb URL, workspace file, or raw text into MemoryAtoms & DomainLibrary
  if (pathname === '/v1/memory/ingest' && method === 'POST') {
    const body = await parseJsonBody(req);
    const { default: inboxIngestor } = await import('../../modules/knowledge/inbox-ingestor.js');
    const scopeId = typeof body.scopeId === 'string' && body.scopeId.trim() ? body.scopeId.trim() : 'developer';
    const domain = typeof body.domain === 'string' && body.domain.trim() ? body.domain.trim() : undefined;

    let result;
    if (typeof body.url === 'string' && body.url.trim()) {
      result = await inboxIngestor.ingestUrlAsync(body.url.trim(), { scopeId, domain });
    } else if (typeof body.filePath === 'string' && body.filePath.trim()) {
      result = await inboxIngestor.ingestFileAsync(body.filePath.trim(), { scopeId, domain });
    } else if (typeof body.text === 'string' && body.text.trim()) {
      result = await inboxIngestor.ingestTextContent(
        typeof body.label === 'string' && body.label.trim() ? body.label.trim() : 'api-ingest',
        body.text,
        { scopeId, domain }
      );
    } else {
      sendJson(res, 400, { error: 'Provide one of "url", "filePath", or "text".' });
      return true;
    }

    sendJson(res, result.success ? 200 : 400, result);
    return true;
  }

  // GET /v1/memory/domains — List accumulated DomainLibrary records
  if (pathname === '/v1/memory/domains' && method === 'GET') {
    domainLib.refreshFromDb();
    const domains = (Array.from(domainLib.cache?.entries() || []) as [string, any][]).map(([name, data]) => ({
      name,
      lessonsCount: (data.lessons || []).length,
      description: data.description || '',
    }));
    sendJson(res, 200, { success: true, domains });
    return true;
  }

  // GET /v1/memory/domains/guidance?domain=... — Retrieve domain lessons
  if (pathname === '/v1/memory/domains/guidance' && method === 'GET') {
    const domain = (parsedUrl.query?.domain as string) || 'general';
    const guidance = domainLib.getDomainGuidance(domain, 20);
    sendJson(res, 200, { success: true, domain, guidance });
    return true;
  }

  // POST /v1/memory/domains/reflect — Record a domain lesson
  if (pathname === '/v1/memory/domains/reflect' && method === 'POST') {
    const body = await parseJsonBody(req);
    const lesson = domainLib.reflect({
      taskPrompt: body.taskPrompt || body.lesson || '',
      resultOutput: body.resultOutput || 'Reflection recorded via API',
      success: body.success !== false,
      domain: body.domain || 'general',
    });
    sendJson(res, 201, { success: true, lesson });
    return true;
  }

  // POST /v1/memory/inbox/scan — Trigger immediate scan of ~/.brain/inbox/
  if (pathname === '/v1/memory/inbox/scan' && method === 'POST') {
    const body = await parseJsonBody(req, { requireContentType: false }).catch(() => ({}));
    const { default: inboxIngestor } = await import('../../modules/knowledge/inbox-ingestor.js');
    const summary = await inboxIngestor.scanInboxAsync({
      scopeId: typeof body?.scopeId === 'string' ? body.scopeId.trim() : undefined,
      moveProcessed: body?.moveProcessed !== false,
    });
    sendJson(res, 200, { success: true, summary });
    return true;
  }

  return false;
}

export default handleMemoryRoutes;
