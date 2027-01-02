// src/agent-tools/self/inspect-scopes.ts
// Live read-only introspection collectors for Brain self-awareness & zero-drift harness knowledge.
// Never returns raw secrets, API keys, or .env contents.

import fs from 'fs';
import path from 'path';
import PATHS from '../../infra/paths.js';
import config from '../../infra/config/index.js';
import { getSelfConfigHistory, listSettingSchemas } from '../../infra/config/self-registry.js';
import { PACKAGE_VERSION, PROTOCOL_VERSION } from '../../infra/version.js';
import dataManager from '../../infra/data-manager.js';
import { listBackupArchives } from '../../infra/backup/index.js';
import { getSelfIntrospectionHooks } from './introspection-hooks.js';
import { getVoiceStatusAsync } from '../voice/index.js';
import { projectDeckCapability, projectSelfCapabilities } from '../../core/self-awareness/index.js';

export type CapabilityCategory = 'all' | 'tools' | 'skills' | 'commands' | 'config' | 'plugins' | 'mcp' | 'docs' | 'voice' | 'deck';

function listAllowlistedHarnessDocs(): Array<{ id: string; relPath: string; absPath: string; bytes: number }> {
  const pkgRoot = PATHS.packageRoot;
  const results: Array<{ id: string; relPath: string; absPath: string; bytes: number }> = [];
  const rootDocs = ['README.md', 'README.ko.md', 'BRAIN.md', 'CHANGELOG.md'];
  for (const name of rootDocs) {
    const absPath = path.join(pkgRoot, name);
    if (fs.existsSync(absPath) && fs.statSync(absPath).isFile()) {
      results.push({ id: name.replace(/\.md$/i, '').toLowerCase(), relPath: name, absPath, bytes: fs.statSync(absPath).size });
    }
  }
  const docsDir = path.join(pkgRoot, 'docs');
  if (fs.existsSync(docsDir) && fs.statSync(docsDir).isDirectory()) {
    for (const entry of fs.readdirSync(docsDir, { withFileTypes: true })) {
      if (!entry.isFile() || !/\.md$/i.test(entry.name)) continue;
      const absPath = path.join(docsDir, entry.name);
      const relPath = `docs/${entry.name}`;
      results.push({ id: `docs/${entry.name.replace(/\.md$/i, '').toLowerCase()}`, relPath, absPath, bytes: fs.statSync(absPath).size });
    }
    for (const sub of ['methodology', 'doll-bot']) {
      const subDir = path.join(docsDir, sub);
      if (!fs.existsSync(subDir) || !fs.statSync(subDir).isDirectory()) continue;
      for (const entry of fs.readdirSync(subDir, { withFileTypes: true })) {
        if (!entry.isFile() || !/\.md$/i.test(entry.name)) continue;
        const absPath = path.join(subDir, entry.name);
        const relPath = `docs/${sub}/${entry.name}`;
        results.push({ id: `docs/${sub}/${entry.name.replace(/\.md$/i, '').toLowerCase()}`, relPath, absPath, bytes: fs.statSync(absPath).size });
      }
    }
  }
  return results.sort((a, b) => a.relPath.localeCompare(b.relPath));
}

export async function collectModelsDiagnostics() {
  const { default: modelManager } = await import('../../models/index.js');
  const routing = modelManager.getRoutingSummary?.() || {};
  const endpoints = (modelManager.listEndpoints?.() || []).map((ep: any) => ({
    name: ep.name,
    protocol: ep.protocol || ep.type || 'openai',
    baseURL: ep.baseURL || null,
    isLocal: Boolean(ep.isLocal),
    apiKeyEnv: ep.apiKeyEnv || null,
    hasKey: Boolean(ep.hasKey ?? ep.configured),
  }));

  const activeId = modelManager.getActiveModelId?.() || null;
  const fallbackPreview = activeId ? modelManager.getFallbackChainPreview?.(activeId) || [] : [];

  const circuitStates: Record<string, any> = {};
  const cb = (modelManager as any).circuitBreaker;
  if (cb) {
    for (const id of Array.from(modelManager.models.keys())) {
      const penalty = typeof cb.getHealthPenalty === 'function' ? cb.getHealthPenalty(id) : 0;
      const isOpen = typeof cb.isOpen === 'function' ? cb.isOpen(id) : false;
      if (isOpen || penalty > 0) {
        circuitStates[id] = { open: isOpen, penalty };
      }
    }
  }

  return {
    activeModel: activeId,
    defaultModel: modelManager.defaultModelId || null,
    totalModels: modelManager.models.size,
    endpoints,
    stageModels: modelManager.getStageModels?.() || {},
    specializedModels: modelManager.getSpecializedModels?.() || {},
    routing,
    fallbackChainPreview: fallbackPreview,
    degradedModels: circuitStates,
  };
}

export async function collectConfigDiagnostics() {
  const masked = config.getAll(true);
  const envStatus = config.getEnvStatus(true);
  const envSummary = (envStatus.variables || []).map((v: any) => ({
    key: v.key,
    category: v.category,
    isSet: Boolean(v.isSet),
    secret: Boolean(v.secret),
    value: v.secret ? (v.isSet ? '[SET]' : '[UNSET]') : v.value || '',
  }));
  const schemas = await listSettingSchemas();
  return {
    settingsFile: config.getSettingsFilePath(),
    envFile: config.getEnvFilePath(),
    needsOnboarding: Boolean(envStatus.needsOnboarding),
    hasAnyApiKey: Boolean(envStatus.hasAnyApiKey),
    runtime: {
      system: masked.system || {},
      default: masked.default || {},
      harness: masked.harness || {},
      server: masked.server || {},
      voice: masked.voice || {},
    },
    envSummary,
    controllableSettingsCount: schemas.length,
    recentChanges: getSelfConfigHistory(5),
  };
}

export async function collectSecurityDiagnostics() {
  const { default: approvalGrantManager } = await import('../../guards/approval-grants.js');
  const { sandboxManager } = await import('../../core/sandbox/index.js');
  const { default: selfBoundaryGuard } = await import('../../guards/rsi-boundary.js');
  const grants = typeof approvalGrantManager.listGrants === 'function' ? approvalGrantManager.listGrants() : [];
  let sandboxStatus: Record<string, any> = {};
  try {
    sandboxStatus = await sandboxManager.getStatus();
  } catch {
    sandboxStatus = { activeDriver: sandboxManager.getActiveDriverName?.() || 'host-jail' };
  }
  return {
    approvalMode: approvalGrantManager.getMode(),
    persistentGrantCount: Array.isArray(grants) ? grants.length : 0,
    sandbox: sandboxStatus,
    rsiBoundary: selfBoundaryGuard.getSummary(),
  };
}

export async function collectCapabilitiesDiagnostics(category: CapabilityCategory = 'all') {
  const include = (target: CapabilityCategory) => category === 'all' || category === target;
  const out: Record<string, any> = {
    version: PACKAGE_VERSION,
    protocolVersion: PROTOCOL_VERSION,
    packageRoot: PATHS.packageRoot,
  };

  if (include('tools')) {
    const toolRegistry = getSelfIntrospectionHooks().getToolRegistry?.();
    const skillsMap = (toolRegistry as any)?.skills as Map<string, any> | undefined;
    const tools: Array<{ name: string; description: string; functions: string[] }> = [];
    if (skillsMap && typeof skillsMap.entries === 'function') {
      for (const [name, entry] of skillsMap.entries()) {
        const fns = Array.isArray(entry?.metadata?.functions)
          ? entry.metadata.functions.map((f: any) => f.name)
          : [];
        tools.push({
          name,
          description: String(entry?.metadata?.description || '').slice(0, 120),
          functions: fns,
        });
      }
      tools.sort((a, b) => a.name.localeCompare(b.name));
    }
    out.tools = tools;
  }

  if (include('skills')) {
    const { default: skillLoader } = await import('../../core/skills/skill-loader.js');
    const loaded = typeof skillLoader.listSkills === 'function' ? skillLoader.listSkills() : [];
    out.skills = loaded.map((s: any) => ({
      name: s.name,
      version: s.version || '1.0.0',
      description: String(s.description || '').slice(0, 140),
      source: s.source || 'project',
    }));
  }

  if (include('commands')) {
    const commandRegistry = getSelfIntrospectionHooks().getCommandRegistry?.();
    out.commands = (commandRegistry?.list?.() || [])
      .map((c: any) => ({
        name: `/${c.name}`,
        aliases: c.aliases || [],
        category: c.category || 'system',
        description: c.description,
      }))
      .sort((a: any, b: any) => a.name.localeCompare(b.name));
  }

  if (include('config')) {
    out.settings = await listSettingSchemas();
  }

  if (include('plugins')) {
    const pluginLoader = getSelfIntrospectionHooks().getPluginLoader?.();
    const list = typeof pluginLoader?.getLoadedPlugins === 'function' ? pluginLoader.getLoadedPlugins() : [];
    out.plugins = list.map((p: any) => ({ id: p.id || p.name, version: p.version || '?', status: 'loaded' }));
  }

  if (include('mcp')) {
    const mcpClientManager = getSelfIntrospectionHooks().getMcpClientManager?.();
    const servers = typeof mcpClientManager?.listServers === 'function' ? mcpClientManager.listServers() : [];
    out.mcpServers = servers.map((s: any) => ({
      name: s.name,
      transport: s.transport,
      connected: Boolean(s.connected),
      toolCount: s.toolCount ?? (Array.isArray(s.tools) ? s.tools.length : 0),
    }));
  }

  if (include('docs')) {
    out.docs = listAllowlistedHarnessDocs().map((d) => ({ id: d.id, path: d.relPath, bytes: d.bytes }));
  }

  if (include('voice')) {
    out.voice = await collectVoiceDiagnostics();
  }

  if (include('deck')) {
    out.deck = await collectDeckDiagnostics();
  }

  return out;
}

export async function collectVoiceDiagnostics() {
  const status = await getVoiceStatusAsync();
  return {
    ...status,
    capabilitySnapshots: status.capabilitySnapshots,
  };
}

export async function collectDeckDiagnostics() {
  const deck = getSelfIntrospectionHooks().getActionDeck?.();
  const snapshot = projectDeckCapability({ transport: 'cli' });
  if (!deck || typeof deck.listHandlers !== 'function' || typeof deck.listActions !== 'function') {
    return { available: false, snapshot, handlerIds: [], actions: [] };
  }
  const handlers = deck.listHandlers();
  const actionsRes = deck.listActions({ actorId: 'agent-observer', role: 'viewer', transport: 'cli' }, { includeRevoked: false });
  const actions: any[] = actionsRes?.ok && Array.isArray(actionsRes.data) ? actionsRes.data : [];
  return {
    available: true,
    agentAccess: 'read_only',
    snapshot,
    handlerCount: handlers.length,
    handlerIds: handlers.map((h: any) => h.id),
    actionCount: actions.length,
    enabledActionCount: actions.filter((a: any) => a.state === 'enabled').length,
    actions: actions.slice(0, 20).map((a: any) => ({
      slug: a.slug,
      state: a.state,
      revision: a.revision,
      executionKind: a.executionKind,
      handlerId: a.handlerId,
    })),
  };
}

export async function getSelfCapabilitiesSnapshot(channel?: string) {
  return {
    version: PACKAGE_VERSION,
    protocolVersion: PROTOCOL_VERSION,
    observedAt: new Date().toISOString(),
    capabilities: projectSelfCapabilities({ channel }),
  };
}

export async function collectDollDiagnostics() {
  const dollManager = getSelfIntrospectionHooks().getDollManager?.();
  if (!dollManager || typeof dollManager.getStatusSnapshot !== 'function') {
    return { mounted: false, initialized: false };
  }
  const snap = dollManager.getStatusSnapshot();
  if (!snap.genome) {
    return { mounted: false, initialized: false };
  }
  return {
    mounted: Boolean(snap.genome.enabled),
    initialized: true,
    id: snap.genome.id,
    name: snap.genome.anchor.name,
    channel: {
      mode: snap.genome.channel?.mode || 'shared',
      interactionDensity: snap.genome.channel?.interactionDensity || 'milestone',
      sendStickers: snap.genome.channel?.sendStickers !== false,
    },
    drives: snap.genome.drives,
    autonomy: {
      heartbeatIntervalMinutes: snap.genome.autonomy?.heartbeatIntervalMinutes ?? null,
      quietHours: snap.genome.autonomy?.quietHours || null,
      timezone: snap.genome.autonomy?.timezone || null,
      dailyTokenBudget: snap.genome.autonomy?.dailyTokenBudget ?? null,
    },
  };
}

export async function collectStorageDiagnostics() {
  const { costLedger } = await import('../../core/budget/cost-ledger.js');
  const storage = dataManager.getStorageStats();
  const backups = listBackupArchives();
  return {
    storage,
    backupCount: backups.length,
    latestBackup: backups[0]
      ? { fileName: backups[0].fileName, bytes: backups[0].bytes, createdAt: backups[0].createdAt }
      : null,
    budget: costLedger.getSummary(),
  };
}

export async function collectMethodologyDiagnostics() {
  const {
    loadMethodologyRules,
    resolveMethodologyRulesPath,
    METHODOLOGY_ARCHETYPE_CATEGORY,
    METHODOLOGY_VERIFICATION_CATEGORY,
  } = await import('../../core/methodology/index.js');
  const { default: intentDictionary } = await import('../../core/intent/intent-dictionary.js');
  const rules = loadMethodologyRules();
  const archStats = intentDictionary.getCategoryStats(METHODOLOGY_ARCHETYPE_CATEGORY);
  const verStats = intentDictionary.getCategoryStats(METHODOLOGY_VERIFICATION_CATEGORY);
  return {
    enabled: config.get('harness.methodology.enabled', true) !== false,
    rulesVersion: rules.version,
    rulesPath: resolveMethodologyRulesPath(),
    precedenceLadder: rules.precedenceLadder.map((s) => s.level),
    archetypes: Object.keys(rules.archetypes),
    closedLoop: rules.closedLoop,
    dynamicSignals: {
      [METHODOLOGY_ARCHETYPE_CATEGORY]: {
        keys: archStats.keys,
        totalEntries: archStats.totalEntries,
        bySource: archStats.bySource,
      },
      [METHODOLOGY_VERIFICATION_CATEGORY]: {
        keys: verStats.keys,
        totalEntries: verStats.totalEntries,
        bySource: verStats.bySource,
      },
    },
  };
}

export function readHarnessDoc(
  topic: string,
  sectionQuery?: string,
  maxChars: number = 6000
): { success: boolean; doc?: string; path?: string; availableDocs?: string[]; content?: string; truncated?: boolean; error?: string } {
  const docs = listAllowlistedHarnessDocs();
  const available = docs.map((d) => d.relPath);
  const query = String(topic || '').trim();
  if (!query || query.toLowerCase() === 'list') {
    return { success: true, availableDocs: available };
  }
  if (query.includes('..') || path.isAbsolute(query)) {
    return { success: false, error: 'Path traversal or absolute paths are not allowed for harness docs.', availableDocs: available };
  }

  const norm = query.replace(/\\/g, '/').toLowerCase().replace(/^\.\//, '');
  const matched = docs.find(
    (d) =>
      d.id === norm ||
      d.relPath.toLowerCase() === norm ||
      d.relPath.toLowerCase() === `docs/${norm}` ||
      d.relPath.toLowerCase() === `docs/${norm}.md` ||
      d.relPath.toLowerCase() === `${norm}.md`
  );

  if (!matched) {
    return { success: false, error: `Unknown harness doc '${topic}'.`, availableDocs: available };
  }

  const raw = fs.readFileSync(matched.absPath, 'utf8');
  const clampedMax = Math.max(500, Math.min(20000, Number(maxChars) || 6000));

  let content = raw;
  if (sectionQuery && sectionQuery.trim()) {
    const q = sectionQuery.trim().toLowerCase();
    const lines = raw.split(/\r?\n/);
    const hitIdx = lines.findIndex((l) => l.toLowerCase().includes(q));
    if (hitIdx !== -1) {
      const start = Math.max(0, hitIdx - 5);
      content = lines.slice(start, start + 140).join('\n');
    }
  }

  const truncated = content.length > clampedMax;
  return {
    success: true,
    doc: matched.id,
    path: matched.relPath,
    content: truncated ? `${content.slice(0, clampedMax)}\n... [truncated]` : content,
    truncated,
  };
}
