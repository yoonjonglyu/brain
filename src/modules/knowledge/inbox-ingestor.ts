// src/modules/knowledge/inbox-ingestor.ts
// Local Inbox Watcher & One-Click File/URL Knowledge Ingestion Pipeline (/ingest)

import fs from 'fs';
import path from 'path';
import PATHS, { isTestEnvironment } from '../../infra/paths.js';
import logger from '../../infra/log/index.js';
import { ensureDir, readJson, writeJsonAtomic } from '../../infra/fs-utils.js';
import { cleanHtml, fetchUrlContentAsync } from '../../agent-tools/web/index.js';
import pathGuard from '../../guards/path-guard.js';
import profileMemory, { type MemoryAtom, type MemoryAtomKind } from '../../core/memory/profile-memory.js';
import domainLibrary from '../../core/memory/domain-library.js';
import { runWithAbortTimeout, extractJsonArray } from '../../infra/async-utils.js';

const SUPPORTED_INBOX_EXTS = new Set([
  '.md', '.txt', '.json', '.ts', '.js', '.py', '.log', '.csv', '.yaml', '.yml',
]);
const MAX_INGEST_BYTES = 512 * 1024;

export interface IngestOptions {
  scopeId?: string;
  domain?: string;
  maxAtoms?: number;
  useLlm?: boolean;
  recordDomainLesson?: boolean;
}

export interface IngestResult {
  success: boolean;
  source: string;
  scopeId: string;
  domain: string;
  atoms: MemoryAtom[];
  lessonRecorded: boolean;
  error?: string;
}

export interface InboxScanSummary {
  inboxDir: string;
  scanned: number;
  ingested: number;
  skipped: number;
  files: Array<{ file: string; atomsAdded: number; skipped?: boolean; error?: string }>;
}

interface ExtractedItem {
  kind?: MemoryAtomKind;
  slotKey?: string;
  content: string;
  importance?: number;
}

function stripHtmlIfNeeded(raw: string): string {
  if (!raw) return '';
  if (/<html|<body|<p>|<div|<h[1-6]/i.test(raw)) {
    return cleanHtml(raw);
  }
  return raw;
}

function extractDeterministicInsights(cleanText: string, sourceLabel: string, maxItems: number): ExtractedItem[] {
  const lines = cleanText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length >= 12 && !l.startsWith('```') && !/^[-=_*]{3,}$/.test(l));

  const picked: string[] = [];
  const seen = new Set<string>();

  // Prioritize markdown headings & bullet rules first
  for (const line of lines) {
    if (picked.length >= maxItems) break;
    const isStructured = /^#{1,4}\s+|^[-*+•]\s+|^\d+\.\s+/.test(line);
    if (!isStructured) continue;
    const normalized = line.replace(/^[#*\-+•\d.\s]+/, '').trim().slice(0, 280);
    if (normalized.length < 12) continue;
    const key = normalized.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      picked.push(normalized);
    }
  }

  // Fill remaining capacity with informative sentences/paragraphs
  if (picked.length < Math.min(3, maxItems)) {
    const sentences = cleanText
      .replace(/\r?\n+/g, ' ')
      .split(/(?<=[.!?다요])\s+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 18 && s.length <= 280);

    for (const s of sentences) {
      if (picked.length >= maxItems) break;
      const key = s.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        picked.push(s);
      }
    }
  }

  // Guarantee at least one summary atom for short inputs
  if (picked.length === 0 && cleanText.trim().length >= 8) {
    picked.push(cleanText.replace(/\s+/g, ' ').trim().slice(0, 260));
  }

  const label = path.basename(sourceLabel).slice(0, 48);
  return picked.map((content) => ({
    kind: /\b(prefer|always|never|rule|must|guideline|원칙|규칙|선호)\b/i.test(content) ? 'preference' : 'fact',
    content: `[${label}] ${content}`.slice(0, 320),
    importance: 3,
  }));
}

export class InboxIngestor {
  private _scanning = false;

  getInboxDir(): string {
    return path.join(PATHS.brain, 'inbox');
  }

  async ingestTextContent(
    sourceLabel: string,
    rawText: string,
    options: IngestOptions = {}
  ): Promise<IngestResult> {
    const scopeId = (options.scopeId || 'developer').trim() || 'developer';
    const cleanText = stripHtmlIfNeeded(String(rawText || '')).trim();
    const resolvedDomain = (options.domain || domainLibrary.detectDomain(cleanText || sourceLabel) || 'general').trim();

    if (!cleanText || cleanText.length < 8) {
      return {
        success: false,
        source: sourceLabel,
        scopeId,
        domain: resolvedDomain,
        atoms: [],
        lessonRecorded: false,
        error: 'Source content is empty or too short to ingest.',
      };
    }

    const maxAtoms = Math.max(1, Math.min(10, options.maxAtoms ?? 6));
    let items: ExtractedItem[] = [];

    // Optional fast LLM refinement outside test environments for larger documents
    if (!isTestEnvironment() && options.useLlm !== false && cleanText.length > 400) {
      try {
        const { default: modelManager } = await import('../../models/index.js');
        if (modelManager && typeof modelManager.generate === 'function') {
          const fastModel = modelManager.getSpecializedModel ? modelManager.getSpecializedModel('fast') : undefined;
          const prompt =
            `Extract up to ${maxAtoms} crisp, high-signal facts, guidelines, or architectural notes from the following document (${path.basename(sourceLabel)}).\n` +
            `Return ONLY a JSON array: [{"kind":"fact|preference|commitment","content":"concise note","importance":3}]\n\n` +
            cleanText.slice(0, 4500);
          const res = await runWithAbortTimeout(
            (signal) =>
              modelManager.generate(prompt, {
                modelOverride: fastModel,
                system: 'Extract durable factual notes cleanly as a strict JSON array.',
                sessionId: 'inbox-ingestor',
                signal,
              }),
            6000,
            'Inbox LLM distillation timed out'
          );
          const parsed = extractJsonArray<ExtractedItem>((res as any)?.text || (typeof res === 'string' ? res : ''));
          if (Array.isArray(parsed) && parsed.length > 0) {
            items = parsed
              .filter((x) => x && typeof x.content === 'string' && x.content.trim().length >= 8)
              .slice(0, maxAtoms);
          }
        }
      } catch (llmErr: any) {
        logger.debug(`[InboxIngestor] LLM extraction skipped, using deterministic extractor: ${llmErr?.message || llmErr}`);
      }
    }

    if (items.length === 0) {
      items = extractDeterministicInsights(cleanText, sourceLabel, maxAtoms);
    }

    const storedAtoms: MemoryAtom[] = [];
    const validKinds = new Set<MemoryAtomKind>(['fact', 'preference', 'commitment', 'episode', 'emotion', 'person']);

    for (const item of items.slice(0, maxAtoms)) {
      const kind: MemoryAtomKind = item.kind && validKinds.has(item.kind) ? item.kind : 'fact';
      try {
        const atom = profileMemory.upsertAtom({
          scopeId,
          kind,
          slotKey: typeof item.slotKey === 'string' && item.slotKey.trim() ? item.slotKey.trim() : undefined,
          content: item.content.trim(),
          importance: typeof item.importance === 'number' ? item.importance : 3,
        });
        storedAtoms.push(atom);
      } catch (_) {}
    }

    let lessonRecorded = false;
    if (storedAtoms.length > 0 && options.recordDomainLesson !== false) {
      try {
        domainLibrary.reflect({
          taskPrompt: `Knowledge ingestion from ${sourceLabel}`,
          resultOutput: storedAtoms.map((a) => a.content).join(' | '),
          success: true,
          domain: resolvedDomain,
        });
        lessonRecorded = true;
      } catch (_) {}
    }

    return {
      success: storedAtoms.length > 0,
      source: sourceLabel,
      scopeId,
      domain: resolvedDomain,
      atoms: storedAtoms,
      lessonRecorded,
    };
  }

  async ingestFileAsync(filePath: string, options: IngestOptions = {}): Promise<IngestResult> {
    const absPath = path.resolve(filePath);
    const inboxRoot = path.resolve(this.getInboxDir());
    const inInbox = absPath === inboxRoot || absPath.startsWith(inboxRoot + path.sep);

    if (!inInbox) {
      pathGuard.assertSafePath(absPath);
    }
    if (!fs.existsSync(absPath)) {
      return {
        success: false,
        source: filePath,
        scopeId: options.scopeId || 'developer',
        domain: options.domain || 'general',
        atoms: [],
        lessonRecorded: false,
        error: `File not found: ${filePath}`,
      };
    }

    const stat = fs.statSync(absPath);
    if (!stat.isFile()) {
      return {
        success: false,
        source: filePath,
        scopeId: options.scopeId || 'developer',
        domain: options.domain || 'general',
        atoms: [],
        lessonRecorded: false,
        error: `Not a file: ${filePath}`,
      };
    }

    if (stat.size > MAX_INGEST_BYTES) {
      return {
        success: false,
        source: filePath,
        scopeId: options.scopeId || 'developer',
        domain: options.domain || 'general',
        atoms: [],
        lessonRecorded: false,
        error: `File exceeds ${MAX_INGEST_BYTES} byte ingestion cap.`,
      };
    }

    const ext = path.extname(absPath).toLowerCase();
    if (ext && !SUPPORTED_INBOX_EXTS.has(ext)) {
      return {
        success: false,
        source: filePath,
        scopeId: options.scopeId || 'developer',
        domain: options.domain || 'general',
        atoms: [],
        lessonRecorded: false,
        error: `Unsupported file extension '${ext}'.`,
      };
    }

    const rawText = fs.readFileSync(absPath, 'utf8');
    return this.ingestTextContent(absPath, rawText, options);
  }

  async ingestUrlAsync(targetUrl: string, options: IngestOptions = {}): Promise<IngestResult> {
    const fetched = await fetchUrlContentAsync(targetUrl, 8000);
    if (!fetched || fetched.error || !fetched.content) {
      return {
        success: false,
        source: targetUrl,
        scopeId: options.scopeId || 'developer',
        domain: options.domain || 'general',
        atoms: [],
        lessonRecorded: false,
        error: fetched?.error || 'Failed to fetch URL content.',
      };
    }
    return this.ingestTextContent(targetUrl, String(fetched.content), options);
  }

  async scanInboxAsync(options: {
    inboxDir?: string;
    scopeId?: string;
    moveProcessed?: boolean;
  } = {}): Promise<InboxScanSummary> {
    const inboxDir = path.resolve(options.inboxDir || this.getInboxDir());
    const summary: InboxScanSummary = {
      inboxDir,
      scanned: 0,
      ingested: 0,
      skipped: 0,
      files: [],
    };

    if (this._scanning || !fs.existsSync(inboxDir)) {
      return summary;
    }

    this._scanning = true;
    try {
      const processedDir = path.join(inboxDir, '.processed');
      const manifestPath = path.join(processedDir, 'manifest.json');
      const manifest = readJson<Record<string, string>>(manifestPath) || {};
      const entries = fs.readdirSync(inboxDir, { withFileTypes: true });
      const moveProcessed = options.moveProcessed !== false;
      let manifestDirty = false;

      for (const entry of entries) {
        if (!entry.isFile() || entry.name.startsWith('.')) continue;
        const ext = path.extname(entry.name).toLowerCase();
        if (ext && !SUPPORTED_INBOX_EXTS.has(ext)) {
          summary.skipped++;
          summary.files.push({ file: entry.name, atomsAdded: 0, skipped: true });
          continue;
        }

        const fullPath = path.join(inboxDir, entry.name);
        const stat = fs.statSync(fullPath);
        const sig = `${Math.round(stat.mtimeMs)}:${stat.size}`;
        summary.scanned++;

        if (manifest[entry.name] === sig) {
          summary.skipped++;
          summary.files.push({ file: entry.name, atomsAdded: 0, skipped: true });
          continue;
        }

        try {
          const res = await this.ingestFileAsync(fullPath, { scopeId: options.scopeId || 'developer' });
          manifest[entry.name] = sig;
          manifestDirty = true;

          if (res.success && moveProcessed) {
            ensureDir(processedDir);
            const destPath = path.join(processedDir, `${Date.now()}_${entry.name}`);
            try {
              fs.renameSync(fullPath, destPath);
            } catch (_) {}
          }

          summary.ingested += res.success ? 1 : 0;
          summary.files.push({ file: entry.name, atomsAdded: res.atoms.length, error: res.error });
        } catch (err: any) {
          summary.files.push({ file: entry.name, atomsAdded: 0, error: err?.message || String(err) });
        }
      }

      if (manifestDirty) {
        ensureDir(processedDir);
        writeJsonAtomic(manifestPath, manifest);
      }
    } finally {
      this._scanning = false;
    }

    return summary;
  }
}

export const inboxIngestor = new InboxIngestor();
export default inboxIngestor;
