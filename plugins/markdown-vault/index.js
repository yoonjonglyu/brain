import fs from 'fs';
import path from 'path';
import { definePlugin } from '@ryuislabs/brain-plugin-sdk';

const DEFAULT_IGNORED_DIRS = new Set(['.git', '.obsidian', '.trash', 'node_modules', 'dist', '.next']);

function normalizeKey(name) {
  return String(name || '')
    .replace(/\.md$/i, '')
    .trim()
    .toLowerCase();
}

function parseFrontmatter(raw) {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) return { title: '', tags: [], body: raw };
  const block = match[1];
  const body = raw.slice(match[0].length);
  let title = '';
  const tags = new Set();

  const titleMatch = block.match(/^title:\s*(.+)$/m);
  if (titleMatch) {
    title = titleMatch[1].trim().replace(/^['"]|['"]$/g, '');
  }

  const inlineTagsMatch = block.match(/^tags:\s*\[([^\]]*)\]/m);
  if (inlineTagsMatch) {
    for (const part of inlineTagsMatch[1].split(',')) {
      const t = part.trim().replace(/^['"#]+|['"]+$/g, '');
      if (t) tags.add(t.toLowerCase());
    }
  } else {
    const listBlock = block.match(/^tags:\s*\r?\n((?:\s*-\s*.+\r?\n?)+)/m);
    if (listBlock) {
      for (const line of listBlock[1].split(/\r?\n/)) {
        const item = line.replace(/^\s*-\s*/, '').trim().replace(/^['"#]+|['"]+$/g, '');
        if (item) tags.add(item.toLowerCase());
      }
    }
  }

  return { title, tags: Array.from(tags), body };
}

function extractInlineTags(body) {
  const tags = new Set();
  const stripped = body.replace(/```[\s\S]*?```/g, ' ');
  const re = /(?:^|\s)#([a-zA-Z0-9가-힣/_-]{1,40})/g;
  let m;
  while ((m = re.exec(stripped)) !== null) {
    tags.add(m[1].toLowerCase());
  }
  return Array.from(tags);
}

function extractWikilinks(body) {
  const links = new Set();
  const stripped = body.replace(/```[\s\S]*?```/g, ' ');
  const re = /\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g;
  let m;
  while ((m = re.exec(stripped)) !== null) {
    const target = m[1].trim();
    if (target) links.add(target);
  }
  return Array.from(links);
}

const MAX_VAULT_FILE_BYTES = 5 * 1024 * 1024;
const SENSITIVE_VAULT_DIR_RE = /(?:^|[\\/])(?:\.ssh|\.aws|\.gnupg|\.azure|\.kube|\.docker|\.git|windows|system32|program files)(?:[\\/]|$)/i;

export function scanMarkdownVault(rootDir, { maxFiles = 2000 } = {}) {
  const absRoot = path.resolve(String(rootDir || process.cwd()));
  const normRoot = absRoot.replace(/\\/g, '/').toLowerCase();
  if (SENSITIVE_VAULT_DIR_RE.test(normRoot) || /^\/(?:etc|proc|sys|dev|boot|root)(?:\/|$)/.test(normRoot)) {
    throw new Error(`Security Violation: Refusing to scan sensitive/system directory '${absRoot}'.`);
  }
  if (!fs.existsSync(absRoot)) {
    throw new Error(`Vault directory does not exist: ${absRoot}`);
  }

  const notes = [];
  const queue = [absRoot];

  while (queue.length > 0 && notes.length < maxFiles) {
    const dir = queue.shift();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (notes.length >= maxFiles) break;
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!DEFAULT_IGNORED_DIRS.has(entry.name) && !entry.name.startsWith('.')) {
          queue.push(fullPath);
        }
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
        let raw = '';
        try {
          const st = fs.statSync(fullPath);
          if (st.size > MAX_VAULT_FILE_BYTES) continue;
          raw = fs.readFileSync(fullPath, 'utf8');
        } catch {
          continue;
        }
          if (entry.isSymbolicLink()) continue;
          const relPath = path.relative(absRoot, fullPath).replace(/\\/g, '/');
        const baseName = path.basename(entry.name, path.extname(entry.name));
        const fm = parseFrontmatter(raw);
        const tags = Array.from(new Set([...fm.tags, ...extractInlineTags(fm.body)]));
        const outgoing = extractWikilinks(fm.body);

        notes.push({
          name: baseName,
          key: normalizeKey(baseName),
          relPath,
          title: fm.title || baseName,
          tags,
          outgoing,
          excerpt: fm.body.replace(/\s+/g, ' ').trim().slice(0, 180),
          contentLower: raw.toLowerCase(),
        });
      }
    }
  }

  const byKey = new Map();
  for (const n of notes) {
    byKey.set(n.key, n);
    byKey.set(normalizeKey(n.relPath), n);
  }

  const backlinks = new Map();
  for (const n of notes) backlinks.set(n.relPath, []);

  const brokenLinks = [];
  for (const n of notes) {
    for (const rawTarget of n.outgoing) {
      const targetNote = byKey.get(normalizeKey(rawTarget));
      if (targetNote) {
        backlinks.get(targetNote.relPath).push({ from: n.relPath, title: n.title });
      } else {
        brokenLinks.push({ from: n.relPath, missingTarget: rawTarget });
      }
    }
  }

  const orphans = notes
    .filter((n) => n.outgoing.length === 0 && (backlinks.get(n.relPath)?.length || 0) === 0)
    .map((n) => n.relPath);

  return { rootDir: absRoot, notes, byKey, backlinks, brokenLinks, orphans };
}

export default definePlugin({
  name: 'markdown-vault',
  version: '0.1.0',
  description: 'Zero-dependency Markdown/Obsidian vault analyzer for wikilinks, backlinks, tags, orphans, and broken links.',
  tools: [
    {
      name: 'markdown_vault',
      description: 'Inspect local Markdown/Obsidian vaults without external dependencies.',
      version: '0.1.0',
      category: 'knowledge',
      invocationMode: 'object',
      functions: [
        {
          name: 'indexVaultAsync',
          description: 'Scan a Markdown vault directory and return note, tag, wikilink, orphan, and broken-link statistics.',
          riskTier: 1,
          idempotent: true,
          parameters: {
            type: 'object',
            properties: {
              rootDir: { type: 'string', description: 'Root directory of the Markdown vault.' },
              maxFiles: { type: 'number', description: 'Maximum Markdown files to scan (default 2000).' },
            },
            required: ['rootDir'],
          },
        },
        {
          name: 'searchNotesAsync',
          description: 'Search notes in a Markdown vault by substring query and/or tag.',
          riskTier: 1,
          idempotent: true,
          parameters: {
            type: 'object',
            properties: {
              rootDir: { type: 'string' },
              query: { type: 'string', description: 'Case-insensitive substring to match in title, path, or body.' },
              tag: { type: 'string', description: 'Optional frontmatter or inline #tag filter.' },
              limit: { type: 'number', description: 'Max results to return (default 20).' },
            },
            required: ['rootDir'],
          },
        },
        {
          name: 'getBacklinksAsync',
          description: 'List incoming backlinks and outgoing wikilinks for a specific note.',
          riskTier: 1,
          idempotent: true,
          parameters: {
            type: 'object',
            properties: {
              rootDir: { type: 'string' },
              noteName: { type: 'string', description: 'Note basename or relative path (with or without .md).' },
            },
            required: ['rootDir', 'noteName'],
          },
        },
        {
          name: 'findBrokenAndOrphanLinksAsync',
          description: 'Find unresolved [[wikilinks]] and orphan notes in the vault.',
          riskTier: 1,
          idempotent: true,
          parameters: {
            type: 'object',
            properties: {
              rootDir: { type: 'string' },
              limit: { type: 'number', description: 'Max items per list (default 50).' },
            },
            required: ['rootDir'],
          },
        },
      ],
      execute: {
        async indexVaultAsync({ rootDir, maxFiles } = {}) {
          const idx = scanMarkdownVault(rootDir, { maxFiles });
          const tagCounts = {};
          for (const n of idx.notes) {
            for (const t of n.tags) tagCounts[t] = (tagCounts[t] || 0) + 1;
          }
          const topTags = Object.entries(tagCounts)
            .sort((a, b) => b[1] - a[1])
            .slice(0, 15)
            .map(([tag, count]) => ({ tag, count }));

          return {
            rootDir: idx.rootDir,
            totalNotes: idx.notes.length,
            totalBrokenLinks: idx.brokenLinks.length,
            totalOrphans: idx.orphans.length,
            topTags,
          };
        },
        async searchNotesAsync({ rootDir, query = '', tag = '', limit = 20 } = {}) {
          const idx = scanMarkdownVault(rootDir);
          const q = String(query || '').trim().toLowerCase();
          const t = String(tag || '').replace(/^#/, '').trim().toLowerCase();
          const max = Math.max(1, Math.min(100, Number(limit) || 20));

          const matches = idx.notes
            .filter((n) => {
              if (t && !n.tags.includes(t)) return false;
              if (q && !n.contentLower.includes(q) && !n.relPath.toLowerCase().includes(q) && !n.title.toLowerCase().includes(q)) {
                return false;
              }
              return true;
            })
            .slice(0, max)
            .map((n) => ({
              relPath: n.relPath,
              title: n.title,
              tags: n.tags,
              outgoingCount: n.outgoing.length,
              backlinkCount: idx.backlinks.get(n.relPath)?.length || 0,
              excerpt: n.excerpt,
            }));

          return { rootDir: idx.rootDir, count: matches.length, matches };
        },
        async getBacklinksAsync({ rootDir, noteName } = {}) {
          const idx = scanMarkdownVault(rootDir);
          const note = idx.byKey.get(normalizeKey(noteName));
          if (!note) {
            return { found: false, noteName, error: `Note not found: ${noteName}` };
          }
          return {
            found: true,
            relPath: note.relPath,
            title: note.title,
            outgoing: note.outgoing,
            backlinks: idx.backlinks.get(note.relPath) || [],
          };
        },
        async findBrokenAndOrphanLinksAsync({ rootDir, limit = 50 } = {}) {
          const idx = scanMarkdownVault(rootDir);
          const max = Math.max(1, Math.min(200, Number(limit) || 50));
          return {
            rootDir: idx.rootDir,
            brokenLinks: idx.brokenLinks.slice(0, max),
            orphanNotes: idx.orphans.slice(0, max),
            totalBrokenLinks: idx.brokenLinks.length,
            totalOrphans: idx.orphans.length,
          };
        },
      },
    },
  ],
});
