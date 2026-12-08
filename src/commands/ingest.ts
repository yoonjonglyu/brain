// src/commands/ingest.ts
// Local Knowledge Inbox Watcher & URL/File Ingestion Slash Command: /ingest

import inboxIngestor from '../modules/knowledge/inbox-ingestor.js';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types.js';

export const ingestHandler: SlashCommandHandler = {
  name: 'ingest',
  aliases: ['absorb', 'inbox'],
  description: 'Ingest a file, URL, or .brain/inbox documents into MemoryAtoms & DomainLibrary (/ingest [status|scan|<file|url>])',
  category: 'memory',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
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
          `=== 📥 Knowledge Inbox & Ingestion Pipeline ===\n` +
          `• Auto-Watch Inbox Directory: ${inboxIngestor.getInboxDir()}\n\n` +
          `Usage:\n` +
          `  • Scan inbox now:  /ingest scan\n` +
          `  • Ingest file:     /ingest docs/ARCHITECTURE.md [--domain=devops] [--scope=developer]\n` +
          `  • Ingest webpage:  /ingest https://example.com/guide [--domain=web-scraping]`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'scan') {
      const summary = await inboxIngestor.scanInboxAsync({ scopeId, moveProcessed: true });
      const lines = summary.files.length > 0
        ? summary.files.map((f) => `  • ${f.file}: ${f.skipped ? 'skipped' : `${f.atomsAdded} atoms`}${f.error ? ` (error: ${f.error})` : ''}`).join('\n')
        : '  (No pending documents in inbox.)';
      return {
        output:
          `=== 📂 Inbox Scan Complete ===\n` +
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
        output: `❌ Ingestion failed (${target}): ${res.error || 'Unknown error'}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    const preview = res.atoms.map((a, idx) => `  [${idx + 1}] (${a.kind}) ${a.content}`).join('\n');
    return {
      output:
        `✅ [Knowledge Ingested] ${res.source}\n` +
        `• Scope: ${res.scopeId} | Domain: ${res.domain} | Atoms Added: ${res.atoms.length} | Domain Lesson: ${res.lessonRecorded ? 'Yes' : 'No'}\n${preview}`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export default ingestHandler;
