// src/commands/memory.ts
// Memory & Reflection Slash Commands: /memory, /memories, /remember, /forget, /chronicle

import { t } from '../infra/i18n/index.js';
import longTermMemory from '../core/memory/long-term-memory.js';
import profileMemory, { type MemoryAtomKind } from '../core/memory/profile-memory.js';
import domainLibrary from '../core/memory/domain-library.js';
import orchestrator from '../core/skills/orchestrator.js';
import { agentChronicle } from '../modules/chronicle/index.js';
import inboxIngestor from '../modules/knowledge/inbox-ingestor.js';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types.js';

const VALID_ATOM_KINDS = new Set<MemoryAtomKind>(['fact', 'preference', 'commitment', 'episode', 'emotion', 'person']);

function parseBoolFlag(raw?: string): boolean | null {
  const s = (raw || '').trim().toLowerCase();
  if (['on', 'true', '1', 'enable', 'yes'].includes(s)) return true;
  if (['off', 'false', '0', 'disable', 'no'].includes(s)) return false;
  return null;
}

async function executeIngestSubcommand(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
  const sub = (args[0] || '').toLowerCase();
  let scopeId =
    typeof ctx?.flags?.scope === 'string' && ctx.flags.scope.trim()
      ? ctx.flags.scope.trim()
      : (ctx?.session?.profile?.profileId || 'developer');
  let domain: string | undefined =
    typeof ctx?.flags?.domain === 'string' && ctx.flags.domain.trim()
      ? ctx.flags.domain.trim()
      : undefined;
  const targets: string[] = [];

  for (let i = 0; i < args.length; i++) {
    const tok = args[i];
    if (tok.startsWith('--scope=')) {
      scopeId = tok.slice(8).trim() || scopeId;
    } else if (tok === '--scope' && args[i + 1]) {
      scopeId = args[++i].trim() || scopeId;
    } else if (tok.startsWith('--domain=')) {
      domain = tok.slice(9).trim();
    } else if (tok === '--domain' && args[i + 1]) {
      domain = args[++i].trim();
    } else {
      targets.push(tok);
    }
  }

  if (!sub || sub === 'status' || sub === 'help') {
    return {
      output:
        `${t('cmd.memory.ingestHeader')}\n` +
        `${t('cmd.memory.ingestDir', { dir: inboxIngestor.getInboxDir() })}\n\n` +
        `Usage:\n` +
        `  • Scan inbox now:  /memory ingest scan\n` +
        `  • Ingest file:     /memory ingest docs/ARCHITECTURE.md [--domain=devops] [--scope=developer]\n` +
        `  • Ingest webpage:  /memory ingest https://example.com/guide [--domain=web-scraping]\n` +
        `  (Alias: /ingest ...)`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  }

  if (sub === 'scan') {
    const summary = await inboxIngestor.scanInboxAsync({ scopeId, moveProcessed: true });
    const lines = summary.files.length > 0
      ? summary.files.map((f) => `  • ${f.file}: ${f.skipped ? 'skipped' : `${f.atomsAdded} atoms`}${f.error ? ` (error: ${f.error})` : ''}`).join('\n')
      : t('cmd.memory.ingestEmpty');
    return {
      output:
        `${t('cmd.memory.ingestScanHeader')}\n` +
        `• Directory: ${summary.inboxDir}\n` +
        `• Scanned: ${summary.scanned} | Ingested: ${summary.ingested} | Skipped: ${summary.skipped}\n${lines}`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  }

  const target = targets.join(' ').trim();
  const res = /^https?:\/\//i.test(target)
    ? await inboxIngestor.ingestUrlAsync(target, { scopeId, domain })
    : await inboxIngestor.ingestFileAsync(target, { scopeId, domain });

  if (!res.success) {
    return {
      output: t('cmd.memory.ingestFail', { target, error: res.error || t('common.unknown') }),
      stats: { apiCalls: 0, tokens: 0 },
    };
  }

  const preview = res.atoms.map((a, idx) => `  [${idx + 1}] (${a.kind}) ${a.content}`).join('\n');
  return {
    output:
      `${t('cmd.memory.ingested', { source: res.source })}\n` +
      `• Scope: ${res.scopeId} | Domain: ${res.domain} | Atoms Added: ${res.atoms.length} | Domain Lesson: ${res.lessonRecorded ? t('common.yes') : t('common.no')}\n${preview}`,
    stats: { apiCalls: 0, tokens: 0 },
  };
}

async function executeChronicleSubcommand(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
  const session = ctx.session;
  const profileId = session.profile?.profileId || 'developer';
  const sub = (args[0] || 'list').toLowerCase();

  if (sub === 'add' || sub === 'reflect') {
    const text = args.slice(1).join(' ').trim();
    const parts = text.split('|');
    const ev = parts[0].trim();
    const out = parts.length > 1 ? parts.slice(1).join('|').trim() : undefined;
    if (!ev) {
      return {
        output: t('cmd.memory.chronicleUsage'),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }
    agentChronicle.recordEntry({
      event: ev,
      outcome: out,
      roleUsed: profileId,
      significance: 'milestone',
    });
    return {
      output: `${t('cmd.memory.chronicleSaved')}\n• Event: ${ev}\n• Outcome: ${out || 'Done'} (Mode: ${profileId})`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  }

  const chronicle = agentChronicle.getChronicle();
  const recent = chronicle.episodes.slice(-5).reverse();
  const epRows = recent.length > 0
    ? recent.map((ep: any, idx: number) => {
        const roleTag = ep.roleUsed ? ` [${ep.roleUsed}]` : '';
        const sigTag = ep.significance === 'milestone' ? ' ⭐ [Milestone]' : '';
        return `[${idx + 1}]${sigTag}${roleTag} [${ep.timestamp.slice(0, 10)}] ${ep.event}\n   └ Outcome: ${ep.outcome || 'Done'}`;
      }).join('\n\n')
    : t('cmd.memory.chronicleEmpty');

  return {
    output: `${t('cmd.memory.chronicleHeader')}\n` +
      `• Agent: ${chronicle.agentId}\n` +
      `• Active Profile Mode: ${profileId}\n` +
      `• Total Episodes: ${chronicle.episodes.length}\n\n` +
      `[Recent Key Entries]\n${epRows}\n\n` +
      `👉 Record event manually: /memory chronicle add [event] | [outcome]`,
    stats: { apiCalls: 0, tokens: 0 },
  };
}

export const memoryHandler: SlashCommandHandler = {
  name: 'memory',
  descriptionKo: "장기 메모리·정책·기록 및 도메인 교훈 관리",
  menu: {"description": "Inspect memory atoms and rules", "args": {"description": "Memory subcommand", "required": false}},
  aliases: ['memories'],
  description: 'Unified memory command: LTM, MemoryAtoms (/memory atoms), policy, timeline, probe, snapshot, domains/guidance/reflect, ingest, and chronicle',
  category: 'memory',
  usage: '[atoms|policy|timeline|probe|snapshot|domains|guidance|reflect|ingest|chronicle]',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    const sub = (args[0] || '').toLowerCase();
    const activeProfileId = ctx?.session?.profile?.profileId || 'developer';

    if (sub === 'ingest' || sub === 'absorb' || sub === 'inbox') {
      return executeIngestSubcommand(args.slice(1), ctx);
    }

    if (sub === 'chronicle') {
      return executeChronicleSubcommand(args.slice(1), ctx);
    }

    if (sub === 'atoms' || sub === 'atom') {
      const action = (args[1] || '').toLowerCase();

      if (action === 'add' || action === 'upsert') {
        const rest = args.slice(2);
        if (rest.length === 0) {
          return {
            output: `Usage: /memory atoms add [fact|preference|commitment|episode|emotion|person] <content> [--slot=<key>] [--due=<ISO>]`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        }
        let kind: MemoryAtomKind = 'fact';
        let idxStart = 0;
        if (VALID_ATOM_KINDS.has(rest[0].toLowerCase() as MemoryAtomKind)) {
          kind = rest[0].toLowerCase() as MemoryAtomKind;
          idxStart = 1;
        }
        let slotKey: string | undefined =
          typeof ctx?.flags?.slot === 'string' && ctx.flags.slot.trim() ? ctx.flags.slot.trim() : undefined;
        let dueAt: string | undefined =
          typeof ctx?.flags?.due === 'string' && ctx.flags.due.trim() ? ctx.flags.due.trim() : undefined;
        let importance =
          ctx?.flags?.imp !== undefined && Number.isFinite(Number(ctx.flags.imp))
            ? Number(ctx.flags.imp)
            : 3;
        const contentParts: string[] = [];

        for (let i = idxStart; i < rest.length; i++) {
          const tok = rest[i];
          if (tok.startsWith('--slot=')) {
            slotKey = tok.slice(7).trim();
          } else if (tok === '--slot' && rest[i + 1]) {
            slotKey = rest[++i].trim();
          } else if (tok.startsWith('--due=')) {
            dueAt = tok.slice(6).trim();
          } else if (tok === '--due' && rest[i + 1]) {
            dueAt = rest[++i].trim();
          } else if (tok.startsWith('--imp=')) {
            const parsed = Number(tok.slice(6));
            if (Number.isFinite(parsed)) importance = parsed;
          } else {
            contentParts.push(tok);
          }
        }
        const content = contentParts.join(' ').trim();
        if (!content) {
          return {
            output: `❌ Content is required.\nUsage: /memory atoms add [kind] <content> [--slot=<key>] [--due=<ISO>]`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        }
        const atom = profileMemory.upsertAtom({
          scopeId: activeProfileId,
          kind,
          slotKey,
          dueAt,
          importance,
          content,
        });
        return {
          output: `${t('cmd.memory.atomSaved', { id: atom.id, kind: `${atom.kind}${atom.slotKey ? `:${atom.slotKey}` : ''}`, scope: atom.scopeId })}\n• ${atom.content}${atom.dueAt ? ` [due: ${atom.dueAt}]` : ''}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      if (action === 'resolve' || action === 'done' || action === 'supersede') {
        const atomId = (args[2] || '').trim();
        if (!atomId) {
          return { output: `Usage: /memory atoms ${action} <atomId>`, stats: { apiCalls: 0, tokens: 0 } };
        }
        const targetStatus = action === 'supersede' ? 'superseded' : 'resolved';
        const atom = profileMemory.resolveAtom(atomId, targetStatus);
        if (!atom) {
          return { output: t('cmd.memory.atomNotFound', { id: atomId }), stats: { apiCalls: 0, tokens: 0 } };
        }
        return {
          output: `✅ [MemoryAtom ${atom.status}] ${atom.id}: ${atom.content}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      if (action === 'delete' || action === 'rm' || action === 'remove') {
        const atomId = (args[2] || '').trim();
        if (!atomId) {
          return { output: `Usage: /memory atoms delete <atomId>`, stats: { apiCalls: 0, tokens: 0 } };
        }
        const removed = profileMemory.deleteAtom(atomId);
        return {
          output: removed
            ? t('cmd.memory.atomDeleted', { id: atomId })
            : t('cmd.memory.atomNotFound', { id: atomId }),
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      const q = args.slice(1).join(' ').trim();
      const atoms = profileMemory.queryAtoms(activeProfileId, q, { limit: 15, status: 'active', touchRecall: false });
      const rows = atoms.length > 0
        ? atoms.map((a, idx) => `[${idx + 1}] ${a.id} (${a.kind}${a.slotKey ? `:${a.slotKey}` : ''} ★${a.importance}) ${a.content}${a.dueAt ? ` [due: ${a.dueAt.slice(0, 10)}]` : ''}`).join('\n')
        : t('cmd.memory.atomsEmpty');
      const typoHint = atoms.length === 0 && /^(ad|upser|resolv|don|supersed|delet|remov|rmv)\b/i.test(action)
        ? `\n⚠️ Did you mean a subcommand? Valid actions: add | upsert | resolve | done | supersede | delete`
        : '';
      return {
        output: `${t('cmd.memory.atomsHeader', { scope: activeProfileId, q: q ? ` (q="${q}")` : '' })}\n\n${rows}${typoHint}\n\nCommands: /memory atoms add [kind] <text> [--slot=k] [--due=ISO] [--imp=1..5] | /memory atoms resolve|done|supersede <id> | /memory atoms delete <id>`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'policy') {
      const action = (args[1] || 'show').toLowerCase();
      const currentProf = orchestrator.getProfile(activeProfileId);
      if (action === 'show' || !args[1]) {
        const pol = currentProf?.memoryPolicy || {};
        const rec = profileMemory.load(activeProfileId);
        return {
          output:
            `${t('cmd.memory.policyHeader', { scope: activeProfileId })}\n` +
            `• enablePresence: ${Boolean(pol.enablePresence)}\n` +
            `• enableConsolidation: ${Boolean(pol.enableConsolidation)}\n` +
            `• enableProactive: ${Boolean(pol.enableProactive)}\n` +
            `• enableAutoRecall: ${pol.enableAutoRecall !== undefined ? Boolean(pol.enableAutoRecall) : 'auto'}\n` +
            `• enableCrossChannelContinuity: ${pol.enableCrossChannelContinuity !== undefined ? Boolean(pol.enableCrossChannelContinuity) : 'auto'}\n` +
            `• readScopes: [${(pol.readScopes || [activeProfileId]).join(', ')}]\n` +
            `• proactive.quietHours: ${pol.proactive?.quietHours ? `${pol.proactive.quietHours.start}:00 - ${pol.proactive.quietHours.end}:00` : '23:00 - 8:00 (default)'}\n` +
            `• proactive.minCooldownHours: ${pol.proactive?.minCooldownHours ?? 8} | maxDailyPings: ${pol.proactive?.maxDailyPings ?? 2} | maxUnansweredPings: ${pol.proactive?.maxUnansweredPings ?? 2} (unanswered: ${Number(rec.relational?.unansweredProactiveCount || 0)})\n` +
            `• proactive.enableVoiceSynthesis: ${pol.proactive?.enableVoiceSynthesis !== false} | deliverTarget: ${pol.proactive?.deliverTarget || 'auto'}\n\n` +
            `Usage: /memory policy [proactive <on|off> | consolidation <on|off> | presence <on|off> | auto-recall <on|off> | continuity <on|off> | voice-synthesis <on|off> | quiet <start>-<end> | scopes <a,b> | cooldown <hours> | max-pings <n> | max-unanswered <n> | target <channel>]`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      const val = args.slice(2).join(' ').trim();
      const patch: Record<string, any> = {};
      if (action === 'proactive') {
        const flag = parseBoolFlag(val);
        if (flag === null) return { output: 'Usage: /memory policy proactive <on|off>', stats: { apiCalls: 0, tokens: 0 } };
        patch.enableProactive = flag;
      } else if (action === 'consolidation') {
        const flag = parseBoolFlag(val);
        if (flag === null) return { output: 'Usage: /memory policy consolidation <on|off>', stats: { apiCalls: 0, tokens: 0 } };
        patch.enableConsolidation = flag;
      } else if (action === 'presence') {
        const flag = parseBoolFlag(val);
        if (flag === null) return { output: 'Usage: /memory policy presence <on|off>', stats: { apiCalls: 0, tokens: 0 } };
        patch.enablePresence = flag;
      } else if (action === 'auto-recall' || action === 'autorecall' || action === 'recall') {
        const flag = parseBoolFlag(val);
        if (flag === null) return { output: 'Usage: /memory policy auto-recall <on|off>', stats: { apiCalls: 0, tokens: 0 } };
        patch.enableAutoRecall = flag;
      } else if (action === 'continuity' || action === 'cross-channel') {
        const flag = parseBoolFlag(val);
        if (flag === null) return { output: 'Usage: /memory policy continuity <on|off>', stats: { apiCalls: 0, tokens: 0 } };
        patch.enableCrossChannelContinuity = flag;
      } else if (action === 'voice-synthesis' || action === 'voice') {
        const flag = parseBoolFlag(val);
        if (flag === null) return { output: 'Usage: /memory policy voice-synthesis <on|off>', stats: { apiCalls: 0, tokens: 0 } };
        patch.proactive = { enableVoiceSynthesis: flag };
      } else if (action === 'quiet' || action === 'quiethours') {
        const m = val.match(/^(\d{1,2})\s*[-:~]\s*(\d{1,2})$/);
        if (!m) return { output: 'Usage: /memory policy quiet <start>-<end> (e.g. 23-8)', stats: { apiCalls: 0, tokens: 0 } };
        patch.proactive = { quietHours: { start: Number(m[1]) % 24, end: Number(m[2]) % 24 } };
      } else if (action === 'scopes' || action === 'readscopes') {
        const scopes = val.split(',').map((s) => s.trim()).filter(Boolean);
        patch.readScopes = scopes;
      } else if (action === 'cooldown') {
        const h = Number(val);
        if (!Number.isFinite(h) || h < 1) return { output: 'Usage: /memory policy cooldown <hours>=1+', stats: { apiCalls: 0, tokens: 0 } };
        patch.proactive = { minCooldownHours: h };
      } else if (action === 'max-pings' || action === 'maxpings') {
        const n = Number(val);
        if (!Number.isFinite(n) || n < 0) return { output: 'Usage: /memory policy max-pings <count>', stats: { apiCalls: 0, tokens: 0 } };
        patch.proactive = { maxDailyPings: Math.floor(n) };
      } else if (action === 'max-unanswered' || action === 'backoff') {
        const n = Number(val);
        if (!Number.isFinite(n) || n < 1) return { output: 'Usage: /memory policy max-unanswered <count>=1+', stats: { apiCalls: 0, tokens: 0 } };
        patch.proactive = { maxUnansweredPings: Math.floor(n) };
      } else if (action === 'target' || action === 'deliver') {
        patch.proactive = { deliverTarget: val || 'local' };
      } else {
        return {
          output: `❌ Unknown policy option '${action}'. Use: proactive, consolidation, presence, auto-recall, continuity, voice-synthesis, quiet, scopes, cooldown, max-pings, max-unanswered, target.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      const updated = orchestrator.updateMemoryPolicy(activeProfileId, patch);
      if (ctx?.session?.profile && ctx.session.profile.profileId === updated.profileId) {
        ctx.session.profile.memoryPolicy = updated.memoryPolicy;
      }
      return {
        output: `${t('cmd.memory.policyUpdated', { scope: updated.profileId })}\n\`\`\`json\n${JSON.stringify(updated.memoryPolicy, null, 2)}\n\`\`\``,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'probe' || sub === 'impulses') {
      const targetId = (args[1] || activeProfileId).trim();
      const { default: proactiveSensor } = await import('../modules/tasks/proactive-sensor.js');
      const impulses = await proactiveSensor.probeCompanionImpulses({
        profileId: targetId,
        forceOptIn: true,
        ignoreQuietHours: true,
      });
      const summary = impulses.length > 0
        ? impulses.map((imp, idx) => `[${idx + 1}] (${imp.type}) ${imp.message}`).join('\n')
        : t('cmd.memory.probeEmpty');
      return {
        output: `${t('cmd.memory.probeHeader', { scope: targetId })}\n\n${summary}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'domains' || sub === 'domain') {
      domainLibrary.refreshFromDb();
      const domains = Array.from(domainLibrary.cache.keys());
      return {
        output: `${t('cmd.memory.domainsHeader')}\n` +
          (domains.length > 0
            ? domains.map((d) => `• [${d}]: ${domainLibrary.getDomainGuidance(d).length} lesson(s) accumulated`).join('\n')
            : t('cmd.memory.domainsEmpty')) +
          `\n\nInspect: /memory guidance <domain>`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'guidance') {
      const domain = (args[1] || 'general').trim();
      const guidance = domainLibrary.getDomainGuidance(domain, 10);
      return {
        output: `${t('cmd.memory.guidanceHeader', { domain })}\n` +
          (guidance.length > 0
            ? guidance.map((g: any, idx: number) => `${idx + 1}. ${g}`).join('\n')
            : t('cmd.memory.guidanceEmpty')),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'reflect') {
      const text = args.slice(1).join(' ');
      const parts = text.split('|');
      const domain = parts.length > 1 ? parts[0].trim() : 'general';
      const lesson = parts.length > 1 ? parts.slice(1).join('|').trim() : text.trim();
      if (!lesson) {
        return {
          output: t('cmd.memory.reflectUsage'),
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      domainLibrary.reflect({
        taskPrompt: lesson,
        resultOutput: 'Manual user reflection registered.',
        success: true,
        domain,
      });
      return {
        output: `${t('cmd.memory.reflectSaved', { domain })}\n• Content: ${lesson}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'timeline') {
      const targetId = (args[1] || activeProfileId).trim();
      const { default: unifiedTimeline } = await import('../core/memory/unified-timeline.js');
      const prof = orchestrator.getProfile(targetId);
      const scopes = prof?.memoryPolicy?.readScopes?.length ? prof.memoryPolicy.readScopes : [targetId];
      const events = unifiedTimeline.listRecent(scopes, { limit: 15, maxAgeHours: 168 });
      const rows =
        events.length > 0
          ? events
              .map(
                (ev) =>
                  `[${ev.createdAt.slice(0, 16).replace('T', ' ')}] (${ev.channel}/${ev.role}) ${ev.content}`
              )
              .join('\n')
          : t('cmd.memory.timelineEmpty');
      return {
        output: `${t('cmd.memory.timelineHeader', { scope: targetId })}\n\n${rows}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'snapshot' || sub === 'export') {
      const targetId = args[1]?.trim() || activeProfileId;
      const snapshot = profileMemory.exportSnapshot(targetId);
      const factCount = Object.keys(snapshot.memoryRecord.userFacts || {}).length;
      const rawJson = JSON.stringify(snapshot, null, 2);
      const preview = rawJson.length > 3500
        ? `${rawJson.slice(0, 3500)}\n... (truncated at 3500 of ${rawJson.length} chars; preview only)`
        : rawJson;
      return {
        output: `${t('cmd.memory.snapshotHeader', { scope: targetId })}\n` +
          `• Exported: ${snapshot.exportedAt}\n` +
          `• Episodes: ${snapshot.memoryRecord.episodes.length} | User Facts: ${factCount} | MemoryAtoms: ${snapshot.atoms.length}\n\n` +
          preview,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    const memoryContent = longTermMemory.loadMemory();
    return {
      output: `${t('cmd.memory.ltmHeader')}\n\n` +
        (memoryContent || t('cmd.memory.ltmEmpty')) +
        `\n\nSubcommands: /remember <rule> | /memory atoms [add|resolve|delete|q] | /memory policy [...] | /memory timeline [profileId] | /memory probe [profileId] | /memory snapshot [profileId] | /memory ingest [status|scan|<file|url>] | /memory chronicle [list|add <event> | <outcome>]`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export const rememberHandler: SlashCommandHandler = {
  name: 'remember',
  descriptionKo: "사용자 규칙 및 장기 지식 등록",
  description: 'Register persistent user rules and knowledge across sessions (/remember <content>)',
  category: 'memory',
  usage: '<content>',
  async execute(args: string[]): Promise<CommandExecutionResult> {
    const text = args.join(' ').trim();
    if (!text) {
      return {
        output: t('cmd.memory.rememberUsage'),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }
    longTermMemory.appendEntry('User Preferences & Guidelines', text);
    return {
      output: `${t('cmd.memory.rememberSaved')}\n• Saved: "${text}"`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export const forgetHandler: SlashCommandHandler = {
  name: 'forget',
  descriptionKo: "일치하는 기억 제거",
  description: 'Delete matching persistent memories (/forget <keyword>)',
  category: 'memory',
  usage: '<keyword>',
  async execute(args: string[]): Promise<CommandExecutionResult> {
    const keyword = args.join(' ').trim();
    if (!keyword) {
      return {
        output: t('cmd.memory.forgetUsage'),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }
    const res = longTermMemory.forget(keyword);
    if (res.removed > 0) {
      return {
        output: `${t('cmd.memory.forgetRemoved', { count: res.removed })}\n` +
          res.removedEntries.map((e: string) => `  • ${e}`).join('\n'),
        stats: { apiCalls: 0, tokens: 0 },
      };
    } else {
      return {
        output: t('cmd.memory.forgetNone', { keyword }),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }
  },
};

export const chronicleHandler: SlashCommandHandler = {
  name: 'chronicle',
  descriptionKo: "에이전트 기록 조회 및 작성",
  description: 'Alias for /memory chronicle (view or record autobiographical agent chronicle)',
  category: 'memory',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    return memoryHandler.execute(['chronicle', ...args], ctx);
  },
};
