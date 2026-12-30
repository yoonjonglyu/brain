// core/domain-library.ts
// Google Research Harness² Architecture: Harnessing-Level Recursion
// Domain Library & Experience Reflector for Cumulative Open-World Adaptation (arXiv:2610.14224)

import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import { createSqliteDatabase, safeCloseDatabase } from '../../infra/sqlite.js';
import logger from '../../infra/log/index.js';
import config from '../../infra/config/index.js';
import PATHS from '../../infra/paths.js';
import { ensureDir, readJson, writeJsonAtomic } from '../../infra/fs-utils.js';
import { runWithAbortTimeout, extractJsonObject } from '../../infra/async-utils.js';
import { SEED_DOMAIN_LESSONS } from '../seeds/index.js';
import intentDict from '../intent/intent-dictionary.js';
import type { DomainGuidanceSnapshot } from '../../protocol/renderers.js';
import type { DomainLesson, DomainRecord } from 'types';

export interface ReflectOptions {
  taskPrompt: string;
  resultOutput: string;
  toolCalls?: Array<{ tool?: string; output?: string; error?: any; result?: any; input?: any }>;
  success?: boolean;
  domain?: string | null;
  ownerScope?: string;
}

export interface DomainGuidanceQueryOptions {
  ownerScope?: string;
}

function cleanToolObservationText(raw: unknown, maxLen: number = 140): string {
  const str = typeof raw === 'string' ? raw : JSON.stringify(raw ?? '');
  return str
    .replace(/<\/?tool_observation\b[^>]*>/gi, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/^Tool failed:\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export class DomainLibrary {
  private _customStorageDir?: string;
  private _db: Database.Database | null = null;
  private _cachedUpdatedAt = new Map<string, string>();

  get storageDir(): string { return this._customStorageDir || PATHS.domainLibrary; }
  set storageDir(dir: string) {
    if (this._db) {
      safeCloseDatabase(this._db, 'DomainLibrary');
      this._db = null;
    }
    this._customStorageDir = dir;
    this._cachedUpdatedAt.clear();
  }
  public cache: Map<string, DomainRecord>;

  constructor(options: { storageDir?: string } = {}) {
    if (options.storageDir) this._customStorageDir = options.storageDir;
    ensureDir(this.storageDir);
    this.cache = new Map<string, DomainRecord>(); // domainName -> DomainRecord
    this.loadAll();
  }

  private get db(): Database.Database {
    if (!this._db) {
      this._initDb();
    }
    return this._db!;
  }

  private _initDb(): void {
    const dbPath = path.join(this.storageDir, 'domain_library.db');
    this._db = createSqliteDatabase(dbPath);

    this._db.exec(`
      CREATE TABLE IF NOT EXISTS domains (
        domain TEXT PRIMARY KEY,
        data TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
  }

  close(): void {
    safeCloseDatabase(this._db, 'DomainLibrary');
    this._db = null;
  }

  ensureDirExists(): void {
    ensureDir(this.storageDir);
  }

  /**
   * Loads all domain knowledge libraries from storage into memory.
   */
  loadAll(): void {
    this.cache.clear();

    // 1. Prioritize SQLite load
    try {
      const rows = this.db.prepare('SELECT domain, data, updated_at FROM domains').all() as { domain: string; data: string; updated_at: string }[];
      for (const row of rows) {
        try {
          const record = JSON.parse(row.data);
          this.cache.set(row.domain, record);
          if (row.updated_at) this._cachedUpdatedAt.set(row.domain, row.updated_at);
        } catch (parseErr: any) {
          logger.debug(`[DomainLibrary] Failed to parse domain data for ${row.domain}:`, parseErr);
        }
      }
    } catch (dbErr: any) {
      logger.debug(`[DomainLibrary] SQLite loadAll fallback to files:`, dbErr);
    }

    // 2. Filesystem fallback and migration of new JSON files
    if (fs.existsSync(this.storageDir)) {
      const files = fs.readdirSync(this.storageDir);
      for (const file of files) {
        if (file.endsWith('.json')) {
          const domainName = file.replace('.json', '');
          if (!this.cache.has(domainName)) {
            const record = readJson<DomainRecord>(path.join(this.storageDir, file));
            if (record) {
              if (Array.isArray(record.lessons)) {
                const seen = new Set<string>();
                record.lessons = record.lessons.filter((l) => {
                  const sig = JSON.stringify({ kl: l.keyLearnings || [], tg: l.toolGuidance || [] });
                  if (seen.has(sig)) return false;
                  seen.add(sig);
                  return true;
                });
              }
              this.cache.set(domainName, record);
              this.saveDomain(domainName);
            }
          }
        }
      }
    }
    this.ensureSeedDomains();
    logger.info(`[DomainLibrary] Loaded ${this.cache.size} domain libraries: [${Array.from(this.cache.keys()).join(', ')}]`);
  }

  /**
   * Ensures initial seed guidance exists for essential default domains (cron, security, software-engineering, etc.).
   */
  ensureSeedDomains(): void {
    for (const [dom, seedLessons] of Object.entries(SEED_DOMAIN_LESSONS)) {
      if (!this.cache.has(dom)) {
        this.cache.set(dom, {
          domain: dom,
          updatedAt: new Date().toISOString(),
          lessons: [...seedLessons],
        });
        this.saveDomain(dom);
      } else {
        const rec = this.cache.get(dom)!;
        if (!rec.lessons) rec.lessons = [];
        for (const seed of seedLessons) {
          const alreadyHas = rec.lessons.some(
            (l) => l.id === seed.id || (l.keyLearnings && seed.keyLearnings && l.keyLearnings[0] === seed.keyLearnings[0])
          );
          if (!alreadyHas) {
            rec.lessons.unshift(seed);
            this.saveDomain(dom);
          }
        }
      }
    }
  }

  /**
   * Persists the domain library to the SQLite WAL engine.
   */
  saveDomain(domainName: string): void {
    const data = this.cache.get(domainName);
    if (!data) return;

    const prevTs = this._cachedUpdatedAt.get(domainName);
    let now = new Date().toISOString();
    if (prevTs && now <= prevTs) {
      now = new Date(Date.parse(prevTs) + 1).toISOString();
    }
    try {
      this.db.prepare(`
        INSERT INTO domains (domain, data, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(domain) DO UPDATE SET
          data = excluded.data,
          updated_at = excluded.updated_at
      `).run(domainName, JSON.stringify(data), now);
      this._cachedUpdatedAt.set(domainName, now);
    } catch (err: any) {
      logger.warn(`[DomainLibrary] SQLite save failed for [${domainName}]: ${err.message}`);
    }
  }

  /**
   * Refresh any domain rows modified by another process (CLI / Web / Gateway Daemon) from SQLite WAL.
   */
  refreshFromDb(domain?: string): void {
    try {
      if (domain) {
        const meta = this.db.prepare('SELECT updated_at FROM domains WHERE domain = ?').get(domain) as { updated_at: string } | undefined;
        if (!meta) return;
        if (this._cachedUpdatedAt.get(domain) === meta.updated_at && this.cache.has(domain)) return;
        const row = this.db.prepare('SELECT data, updated_at FROM domains WHERE domain = ?').get(domain) as { data: string; updated_at: string } | undefined;
        if (row?.data) {
          this.cache.set(domain, JSON.parse(row.data));
          this._cachedUpdatedAt.set(domain, row.updated_at);
        }
        return;
      }

      const rows = this.db.prepare('SELECT domain, data, updated_at FROM domains').all() as Array<{ domain: string; data: string; updated_at: string }>;
      for (const row of rows) {
        if (this._cachedUpdatedAt.get(row.domain) === row.updated_at && this.cache.has(row.domain)) continue;
        try {
          this.cache.set(row.domain, JSON.parse(row.data));
          this._cachedUpdatedAt.set(row.domain, row.updated_at);
        } catch (_) {}
      }
    } catch (err: any) {
      logger.debug(`[DomainLibrary] refreshFromDb skipped: ${err?.message || err}`);
    }
  }

  /**
   * Quickly identifies the most relevant domain from a prompt or task description.
   * (IntentDictionary 0ms fast dictionary lookup -> regex heuristic fallback)
   */
  detectDomain(text: string = ''): string {
    const lower = text.toLowerCase().trim();
    if (this.cache && this.cache.has(lower)) {
      return lower;
    }

    // 1. Tier 1: Semantic IntentDictionary 0ms fast dictionary lookup (seeds & learned variant keywords)
    try {
      const dictMatch = intentDict.lookup('domain', lower);
      if (dictMatch && dictMatch.matched && dictMatch.targetKey) {
        return dictMatch.targetKey;
      }
    } catch (dictErr: any) {
      logger.debug(`[DomainLibrary] IntentDictionary lookup skipped: ${dictErr?.message || dictErr}`);
    }

    // 2. Deterministic regex fallback
    if (/software-engineering|software|engineer/i.test(lower)) {
      return 'software-engineering';
    }
    if (/3d-graphics|3d|blender|mesh|\uAC8C\uC784|game|graphics|three\.js|survivor/i.test(lower)) {
      return '3d-graphics';
    }
    if (/qa-testing|test|verify|\uAC80\uC99D|\uD14C\uC2A4\uD2B8|assert|spec|jest|mocha|vitest/i.test(lower)) {
      return 'qa-testing';
    }
    if (/devops|git|docker|server|daemon|deploy|\uBC30\uD3EC|\uC11C\uBC84|\uAC8C\uC774\uD2B8\uC6E8\uC774|k8s|kubernetes|ci\/cd/i.test(lower)) {
      return 'devops';
    }
    if (/web-scraping|crawl|scrape|html|dom|selector|\uD06C\uB864\uB9C1|\uC2A4\uD06C\uB798\uD551|puppeteer/i.test(lower)) {
      return 'web-scraping';
    }
    if (/cron|schedule|recurring|\uD06C\uB860|\uC2A4\uCF00\uC904|\uC608\uC57D|\uC815\uAE30|\uBAA8\uB2DD|\uBE0C\uB9AC\uD551|morning|briefing/i.test(lower)) {
      return 'cron';
    }
    if (/security|auth|jwt|token|vulnerability|\uCDE8\uC57D\uC810|\uBCF4\uC548|\uC778\uC99D|\uAD8C\uD55C|crypto/i.test(lower)) {
      return 'security';
    }
    if (/data-analytics|data|csv|pandas|sql|query|\uBD84\uC11D|\uB370\uC774\uD130|\uD1B5\uACC4|chart|\uBE44\uC8FC\uC5BC/i.test(lower)) {
      return 'data-analytics';
    }
    if (/desktop|screen|window|mouse|keyboard|hotkey|click|\uD654\uBA74|\uCC3D|\uB2E8\uCD95\uD0A4|\uD074\uB9AD|\uC6D0\uACA9/i.test(lower)) {
      return 'desktop-automation';
    }
    if (/code|bug|refactor|function|class|js|ts|python|\uCF54\uB4DC|\uBC84\uADF8|\uB9AC\uD329\uD1A0\uB9C1|\uD568\uC218|\uD074\uB798\uC2A4|\uAC1C\uBC1C|\uB85C\uC9C1/i.test(lower)) {
      return 'software-engineering';
    }
    return 'general';
  }

  /**
   * Google Research Harness² Open-World Dynamic Domain Classification:
   * 1. IntentDictionary 0ms fast dictionary match
   * 2. On miss, semantic classification via LLM and persistent self-learning of new domains/variant keywords
   */
  async detectDomainAsync(text: string = ''): Promise<string> {
    try {
      const { default: semanticMatcher } = await import('../intent/semantic-matcher.js');
      return await semanticMatcher.matchDomainAsync(text, () => this.detectDomain(text));
    } catch (_) {
      return this.detectDomain(text);
    }
  }

  /**
   * Experience Reflector (offline / deterministic unit-test compatible fallback):
   * Analyzes task execution results and trajectories to accumulate empirical lessons.
   */
  reflect({ taskPrompt, resultOutput: _resultOutput, toolCalls = [], success = true, domain = null, ownerScope }: ReflectOptions): DomainLesson {
    const normalizedOwnerScope = typeof ownerScope === 'string' && ownerScope.trim() ? ownerScope.trim() : undefined;
    const targetDomain = domain || this.detectDomain(taskPrompt);
    if (!this.cache.has(targetDomain)) {
      this.cache.set(targetDomain, {
        domain: targetDomain,
        updatedAt: new Date().toISOString(),
        lessons: [],
      });
    }

    const domainRecord = this.cache.get(targetDomain)!;

    // Derive empirical lesson
    const lessonId = `lsn-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const newLesson: DomainLesson = {
      id: lessonId,
      timestamp: new Date().toISOString(),
      taskSummary: taskPrompt.slice(0, 150),
      success,
      keyLearnings: [],
      toolGuidance: [],
      ...(normalizedOwnerScope ? { ownerScope: normalizedOwnerScope } : {}),
    };

    // 1. Analyze tool error recovery experience (exclude toxic refusal/permission/security errors and deduplicate repeated failures)
    const failedTools = toolCalls.filter((t) => t.error || (t.result && t.result.error));
    if (failedTools.length > 0) {
      const errorCounts = new Map<string, { tool: string; cleanErr: string; count: number }>();
      for (const ft of failedTools) {
        const rawErr = typeof ft.error === 'string' ? ft.error : (ft.error?.message || JSON.stringify(ft.error || ''));
        const cleanErr = cleanToolObservationText(rawErr, 120);
        if (/authorization error|not permitted|not enabled|not found|security violation|user rejected|\uAC70\uBD80\uD588\uC2B5\uB2C8\uB2E4|permission denied/i.test(cleanErr)) {
          continue;
        }
        const toolLabel = String(ft.tool || 'tool').trim();
        const dedupeKey = `${toolLabel}::${cleanErr.replace(/\d+/g, '#')}`;
        const prev = errorCounts.get(dedupeKey);
        if (prev) {
          prev.count += 1;
        } else {
          errorCounts.set(dedupeKey, { tool: toolLabel, cleanErr: cleanErr || 'error occurred', count: 1 });
        }
      }
      for (const item of errorCounts.values()) {
        const countSuffix = item.count > 1 ? ` (x${item.count})` : '';
        newLesson.toolGuidance.push(
          `Tool [${item.tool}] failed${countSuffix}: ${item.cleanErr} — verify pre-conditions and prepare a fallback before retrying.`
        );
      }
    }

    // 2. 3D / Blender empirical pattern (backward compatible with existing tests and practice)
    if (targetDomain === '3d-graphics') {
      newLesson.keyLearnings.push(
        'When generating 3D meshes, support a Python 3D bridge and direct Wavefront .obj writing to account for environments without the Blender CLI.'
      );
    }

    // 3. Software engineering empirical pattern (backward compatible with existing tests and practice)
    if (targetDomain === 'software-engineering') {
      newLesson.keyLearnings.push(
        'After modifying code, always run automated unit tests to verify there are no regression bugs.'
      );
    }

    // 4. Cron and notification delivery empirical pattern
    if (targetDomain === 'cron') {
      newLesson.keyLearnings.push(
        'When registering a Telegram delivery cron job, do not inspect the .env file directly; specify deliver: "telegram" instead (the system automatically injects the bot token and recipient internally).'
      );
      newLesson.toolGuidance.push(
        'When calling cron.scheduleCronAsync, simply specifying deliver: "telegram" registers immediately without guardrail violations.'
      );
    }

    // 5. Security and secrets empirical pattern
    if (targetDomain === 'security') {
      newLesson.keyLearnings.push(
        'Sensitive secret files such as .env, .git, and key files are strictly blocked from direct reading by security guardrails, so do not attempt to inspect environment variables directly.'
      );
    }

    // 6. Desktop & UI automation empirical pattern
    if (targetDomain === 'desktop-automation' || toolCalls.some((t) => t.tool === 'system')) {
      newLesson.keyLearnings.push(
        'Before desktop keyboard or pointer automation, verify target window focus and UI state first, and confirm visible changes after each action.'
      );
    }

    // 7. Synthesize trajectory-backed learning instead of generic boilerplate when possible
    if (newLesson.keyLearnings.length === 0) {
      const usedTools = Array.from(
        new Set(
          toolCalls
            .filter((t) => t && (t as any).success !== false && !t.error && !(t.result && t.result.error))
            .map((t) => String(t.tool || '').trim())
            .filter(Boolean)
        )
      );
      if (success && usedTools.length > 0) {
        newLesson.keyLearnings.push(
          `Verified workflow in [${targetDomain}] completed using tools [${usedTools.join(', ')}]${failedTools.length > 0 ? ' with fallback recovery after transient failures' : ''}.`
        );
      } else if (success) {
        newLesson.keyLearnings.push(
          `Completed [${targetDomain}] request directly within policy constraints.`
        );
      } else {
        newLesson.keyLearnings.push(
          `Failure prevention pattern: [${targetDomain}] verify pre-constraints and validate intermediate results step-by-step before proceeding.`
        );
      }
    }

    // Duplicate lesson check scoped by ownerScope so distinct tenants never merge lessons
    const newLearningsSig = JSON.stringify({ owner: normalizedOwnerScope || '', kl: newLesson.keyLearnings, tg: newLesson.toolGuidance });
    const existingIndex = domainRecord.lessons.findIndex((l) =>
      JSON.stringify({ owner: l.ownerScope || '', kl: l.keyLearnings || [], tg: l.toolGuidance || [] }) === newLearningsSig
    );

    if (existingIndex !== -1) {
      domainRecord.lessons[existingIndex].timestamp = new Date().toISOString();
      domainRecord.lessons[existingIndex].taskSummary = taskPrompt.slice(0, 150);
      domainRecord.updatedAt = new Date().toISOString();
      this.saveDomain(targetDomain);
      return domainRecord.lessons[existingIndex];
    }

    domainRecord.lessons.unshift(newLesson);
    // Keep only the 30 most recent valid lessons
    if (domainRecord.lessons.length > 30) {
      domainRecord.lessons = domainRecord.lessons.slice(0, 30);
    }
    domainRecord.updatedAt = new Date().toISOString();

    this.saveDomain(targetDomain);
    logger.info(`[DomainLibrary] Experience reflected and added to [${targetDomain}] library (ID: ${lessonId})`);
    return newLesson;
  }

  /**
   * Google Research Harness² Generative Inductive Experience Reflector (arXiv:2610.14224):
   * Deeply analyzes the task execution trajectory (Task, Tool Execution Sequence, Outcome, Errors) using an LLM
   * and inductively extracts generalized operational lessons reusable in future harnesses.
   */
  async reflectGenerativeAsync({
    taskPrompt,
    resultOutput,
    toolCalls = [],
    success = true,
    domain = null,
    ownerScope,
  }: ReflectOptions): Promise<DomainLesson> {
    const normalizedOwnerScope = typeof ownerScope === 'string' && ownerScope.trim() ? ownerScope.trim() : undefined;
    let targetDomain = domain || this.detectDomain(taskPrompt);

    let modelMgr: any = null;
    try {
      const mod = await import('../../models/index.js');
      modelMgr = mod.default || mod;
    } catch (err: any) {
      logger.debug(`[DomainLibrary] ModelManager not available: ${err.message}`);
    }

    // Run inductive reflection when LLM infrastructure is active and TPM headroom is healthy
    if (modelMgr && typeof modelMgr.generate === 'function') {
      const bgModelId = modelMgr.getSpecializedModel
        ? modelMgr.getSpecializedModel('fast')
        : modelMgr.getActiveModelId?.();
      const tpmLimit = bgModelId ? modelMgr.getModelCapabilities?.(bgModelId)?.tpmLimit || 0 : 0;
      const availTpm = tpmLimit > 0 ? modelMgr.tpmPacer?.getAvailableTpm?.(bgModelId, tpmLimit) ?? tpmLimit : Number.POSITIVE_INFINITY;
      const minHeadroom = Math.max(2500, Math.floor(tpmLimit * 0.35));
      if (bgModelId && (modelMgr.isCircuitOpen?.(bgModelId) || availTpm < minHeadroom)) {
        logger.debug(`[DomainLibrary] Skipping generative reflection on [${bgModelId}] due to tight TPM/circuit headroom.`);
        return this.reflect({ taskPrompt, resultOutput, toolCalls, success, domain: targetDomain, ownerScope: normalizedOwnerScope });
      }
      try {
        const formattedToolCalls = toolCalls
          .map((tc, idx) => {
            const toolName = tc.tool || 'unknown_tool';
            const errStr = tc.error ? ` [ERROR: ${typeof tc.error === 'string' ? tc.error : JSON.stringify(tc.error)}]` : '';
            const outStr = tc.output ? ` Output: ${String(tc.output).slice(0, 250)}` : '';
            return `Step ${idx + 1}: ${toolName}${errStr}${outStr}`;
          })
          .join('\n');

        const reflectionPrompt =
          `You are the Google Research Harness² Inductive Experience Reflector (arXiv:2610.14224).\n` +
          `Analyze the following executed task trajectory and extract durable, empirical lessons into the Domain Library so future agent scaffolds avoid observed pitfalls and replicate success:\n\n` +
          `[Task Prompt]: ${taskPrompt.slice(0, 800)}\n` +
          `[Execution Status]: ${success ? 'SUCCESS' : 'FAILURE'}\n` +
          `[Output Deliverable Snippet]:\n${(resultOutput || '').slice(0, 600)}\n` +
          `[Tool Trajectory & Observations]:\n${formattedToolCalls || 'No tool calls executed'}\n` +
          (domain ? `[Initial Domain Hint]: ${domain}\n` : '') +
          `\nProvide an inductive empirical analysis in valid JSON format:\n` +
          `{\n` +
          `  "domain": "canonical domain slug (lowercase hyphenated, e.g. software-engineering, 3d-graphics, devops, web-scraping, etc.)",\n` +
          `  "taskSummary": "concise 1-sentence summary of what was attempted",\n` +
          `  "keyLearnings": [\n` +
          `    "1-3 actionable, high-level operational principles discovered from this run"\n` +
          `  ],\n` +
          `  "toolGuidance": [\n` +
          `    "1-3 concrete tool usage rules, parameter validations, or error-recovery patterns discovered"\n` +
          `  ]\n` +
          `}\n` +
          `Respond ONLY with the JSON object:`;

        const reflectTimeoutMs = config.get('harness.reflectTimeoutMs', 10000);
        let response: any = null;
        try {
          response = await runWithAbortTimeout(
            (signal) => modelMgr.generate(reflectionPrompt, {
              modelOverride: bgModelId,
              system: 'You are the Google Research Harness² Inductive Experience Reflector.',
              config: { temperature: 0.2 },
              sessionId: 'domain-reflection',
              signal,
            }),
            reflectTimeoutMs,
            `Generative reflection timed out after ${reflectTimeoutMs}ms`
          );
        } catch (timeoutOrGenErr: any) {
          logger.debug(`[DomainLibrary] Generative reflection aborted/failed: ${timeoutOrGenErr.message}`);
        }

        const parsed = extractJsonObject((response as any)?.text || response);
        if (parsed && (Array.isArray(parsed.keyLearnings) || Array.isArray(parsed.toolGuidance))) {
          if (parsed.domain && typeof parsed.domain === 'string') {
            targetDomain = parsed.domain.toLowerCase().trim().replace(/[^a-z0-9_-]/g, '-');
          }

          const lessonId = `lsn-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
          const generativeLesson: DomainLesson = {
            id: lessonId,
            timestamp: new Date().toISOString(),
            taskSummary: parsed.taskSummary || taskPrompt.slice(0, 150),
            success,
            keyLearnings: Array.isArray(parsed.keyLearnings) ? parsed.keyLearnings.map(String) : [],
            toolGuidance: Array.isArray(parsed.toolGuidance) ? parsed.toolGuidance.map(String) : [],
            ...(normalizedOwnerScope ? { ownerScope: normalizedOwnerScope } : {}),
          };

          if (generativeLesson.keyLearnings.length > 0 || generativeLesson.toolGuidance.length > 0) {
            if (!this.cache.has(targetDomain)) {
              this.cache.set(targetDomain, {
                domain: targetDomain,
                updatedAt: new Date().toISOString(),
                lessons: [],
              });
            }
            const domainRecord = this.cache.get(targetDomain)!;

            // Deduplication check scoped by ownerScope
            const sig = JSON.stringify({ owner: normalizedOwnerScope || '', kl: generativeLesson.keyLearnings, tg: generativeLesson.toolGuidance });
            const existingIdx = domainRecord.lessons.findIndex(
              (l) => JSON.stringify({ owner: l.ownerScope || '', kl: l.keyLearnings || [], tg: l.toolGuidance || [] }) === sig
            );

            if (existingIdx !== -1) {
              domainRecord.lessons[existingIdx].timestamp = new Date().toISOString();
              domainRecord.lessons[existingIdx].taskSummary = generativeLesson.taskSummary;
              domainRecord.updatedAt = new Date().toISOString();
              this.saveDomain(targetDomain);
              return domainRecord.lessons[existingIdx];
            }

            domainRecord.lessons.unshift(generativeLesson);
            if (domainRecord.lessons.length > 30) {
              domainRecord.lessons = domainRecord.lessons.slice(0, 30);
            }
            domainRecord.updatedAt = new Date().toISOString();
            this.saveDomain(targetDomain);

            logger.info(`[DomainLibrary] Generative experience reflected into [${targetDomain}] library (ID: ${lessonId})`);
            return generativeLesson;
          }
        }
      } catch (llmErr: any) {
        logger.debug(`[DomainLibrary] Generative reflection LLM call skipped/failed: ${llmErr.message}. Using heuristic fallback.`);
      }
    }

    // Safely fall back to deterministic heuristic reflection if LLM is absent or fails
    return this.reflect({ taskPrompt, resultOutput, toolCalls, success, domain: targetDomain, ownerScope: normalizedOwnerScope });
  }

  /**
   * Retrieve accumulated evidence-based lessons for the given domain (syncing cross-process SQLite updates).
   * Enforces ownerScope isolation so tenant-scoped tool observations never leak across tenants or into local sessions.
   */
  getDomainGuidance(domain: string, limit: number = 5, options?: DomainGuidanceQueryOptions): string[] {
    this.refreshFromDb(domain);
    const record = this.cache.get(domain);
    if (!record || !record.lessons || record.lessons.length === 0) {
      return [];
    }

    const requestedScope = typeof options?.ownerScope === 'string' && options.ownerScope.trim()
      ? options.ownerScope.trim()
      : undefined;

    const eligibleLessons = record.lessons.filter((l) => {
      const isSharedSeed = l.shared === true || (typeof l.id === 'string' && l.id.startsWith('seed-'));
      if (isSharedSeed) return true;
      if (requestedScope) {
        return l.ownerScope === requestedScope;
      }
      return !l.ownerScope || !l.ownerScope.startsWith('tenant:');
    });

    const tips: string[] = [];
    for (const l of eligibleLessons.slice(0, limit)) {
      tips.push(...(l.keyLearnings || []));
      tips.push(...(l.toolGuidance || []));
    }
    return Array.from(new Set(tips)).slice(0, limit);
  }

  /**
   * Returns pure structured domain empirical lessons DTO (zero XML formatting).
   */
  getGuidanceSnapshot(domain: string, limit: number = 3, options?: DomainGuidanceQueryOptions): DomainGuidanceSnapshot | null {
    if (!domain) return null;
    const tips = this.getDomainGuidance(domain, limit, options);
    if (!tips || tips.length === 0) return null;
    return { domain, tips };
  }

  /**
   * Generate domain guidance string for strengthening Harness Spec
   */
  exportToolGuidanceForHarness(domain: string): string {
    const guidanceList = this.getDomainGuidance(domain, 6);
    if (guidanceList.length === 0) return '';

    return `\n[Harness² Domain Lessons - ${domain}]\n` +
      guidanceList.map((g) => `• ${g}`).join('\n');
  }
}

const domainLibrary = new DomainLibrary();
export default domainLibrary;
