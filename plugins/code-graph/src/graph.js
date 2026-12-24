import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { detectLanguage, isSupportedExtension, parseSourceFile } from './parser.js';

const DEFAULT_EXCLUDE_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'coverage',
  '.next',
  '.turbo',
  '.cache',
  '__pycache__',
  '.venv',
  'venv',
  'target',
]);

const RESOLVE_EXTS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.py', '.go', '.rs'];

function toPosixRel(rootDir, absPath) {
  return path.relative(rootDir, absPath).split(path.sep).join('/');
}

function walkFiles(rootDir, excludeDirs, maxFiles) {
  const files = [];
  const stack = [rootDir];

  while (stack.length > 0 && files.length < maxFiles) {
    const current = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }

    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (files.length >= maxFiles) break;
      const fullPath = path.join(current, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (!excludeDirs.has(entry.name)) {
          stack.push(fullPath);
        }
        continue;
      }
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name);
      if (isSupportedExtension(ext)) {
        files.push(fullPath);
      }
    }
  }
  return files;
}

function resolveRelativeImport(fromRel, specifier, fileSet, language) {
  if (!specifier) return null;

  // Python relative imports: from .foo import bar
  if (language === 'python' && specifier.startsWith('.')) {
    const dots = specifier.match(/^\.+/)[0].length;
    const rest = specifier.slice(dots).replace(/\./g, '/');
    let baseDir = path.posix.dirname(fromRel);
    for (let i = 1; i < dots; i++) baseDir = path.posix.dirname(baseDir);
    const candidateBase = rest ? path.posix.normalize(path.posix.join(baseDir, rest)) : baseDir;
    for (const suffix of ['.py', '/__init__.py']) {
      if (fileSet.has(candidateBase + suffix)) return candidateBase + suffix;
    }
    return null;
  }

  // JS/TS relative imports
  if (!specifier.startsWith('./') && !specifier.startsWith('../')) return null;

  const fromDir = path.posix.dirname(fromRel);
  const rawTarget = path.posix.normalize(path.posix.join(fromDir, specifier));

  if (fileSet.has(rawTarget)) return rawTarget;

  // TypeScript ESM convention: import './foo.js' -> './foo.ts'
  const stripped = rawTarget.replace(/\.(?:js|mjs|cjs|jsx)$/i, '');
  if (stripped !== rawTarget) {
    for (const ext of ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']) {
      if (fileSet.has(stripped + ext)) return stripped + ext;
    }
  }

  for (const ext of RESOLVE_EXTS) {
    if (fileSet.has(rawTarget + ext)) return rawTarget + ext;
  }

  for (const ext of RESOLVE_EXTS) {
    const indexCandidate = path.posix.join(rawTarget, `index${ext}`);
    if (fileSet.has(indexCandidate)) return indexCandidate;
  }

  return null;
}

function findEnclosingSymbol(symbolsInFile, line) {
  let best = null;
  for (const sym of symbolsInFile) {
    if (sym.line <= line && (!best || sym.line >= best.line)) {
      best = sym;
    }
  }
  return best;
}

export class CodeGraph {
  constructor(rootDir) {
    this.rootDir = path.resolve(rootDir);
    this.nodes = new Map(); // id -> node
    this.edges = []; // { from, to, kind, line? }
    this.outgoing = new Map(); // id -> edge[]
    this.incoming = new Map(); // id -> edge[]
    this.fileHashes = new Map(); // relPath -> sha1
    this.stats = {
      files: 0,
      nodes: 0,
      edges: 0,
      symbols: 0,
      languages: {},
      elapsedMs: 0,
      rootDir: this.rootDir,
    };
  }

  _addNode(node) {
    if (!this.nodes.has(node.id)) {
      this.nodes.set(node.id, node);
    }
    return node;
  }

  _addEdge(edge) {
    this.edges.push(edge);
    if (!this.outgoing.has(edge.from)) this.outgoing.set(edge.from, []);
    this.outgoing.get(edge.from).push(edge);
    if (!this.incoming.has(edge.to)) this.incoming.set(edge.to, []);
    this.incoming.get(edge.to).push(edge);
  }

  build({ maxFiles = 2000, excludeDirs = [] } = {}) {
    const t0 = Date.now();
    this.nodes.clear();
    this.edges = [];
    this.outgoing.clear();
    this.incoming.clear();
    this.fileHashes.clear();

    const mergedExcludes = new Set([...DEFAULT_EXCLUDE_DIRS, ...excludeDirs]);
    const absFiles = walkFiles(this.rootDir, mergedExcludes, Math.max(1, Number(maxFiles) || 2000));
    const relFiles = absFiles.map((f) => toPosixRel(this.rootDir, f));
    const fileSet = new Set(relFiles);

    const parsedByFile = new Map();
    const symbolIdsByName = new Map(); // name -> symbolId[]
    const languages = {};

    // Pass 1: parse files, register file & symbol nodes
    for (let i = 0; i < absFiles.length; i++) {
      const absPath = absFiles[i];
      const relPath = relFiles[i];
      const language = detectLanguage(path.extname(relPath));
      if (!language) continue;

      let source;
      try {
        source = fs.readFileSync(absPath, 'utf8');
      } catch {
        continue;
      }

      const hash = crypto.createHash('sha1').update(source).digest('hex').slice(0, 12);
      this.fileHashes.set(relPath, hash);
      languages[language] = (languages[language] || 0) + 1;

      const fileNodeId = `file:${relPath}`;
      this._addNode({
        id: fileNodeId,
        kind: 'file',
        name: path.posix.basename(relPath),
        file: relPath,
        line: 1,
        language,
        exported: true,
      });

      const parsed = parseSourceFile(source, language);
      const symNodes = [];

      for (const sym of parsed.symbols) {
        const symId = `sym:${relPath}#${sym.name}:${sym.line}`;
        const node = {
          id: symId,
          kind: sym.kind,
          name: sym.name,
          file: relPath,
          line: sym.line,
          exported: Boolean(sym.exported),
          language,
        };
        this._addNode(node);
        this._addEdge({ from: fileNodeId, to: symId, kind: 'defines', line: sym.line });
        symNodes.push(node);

        if (!symbolIdsByName.has(sym.name)) symbolIdsByName.set(sym.name, []);
        symbolIdsByName.get(sym.name).push(symId);
      }

      parsedByFile.set(relPath, { language, parsed, symNodes });
    }

    // Pass 2: link imports, heritage, and call-site references
    const seenEdges = new Set();
    const addUniqueEdge = (edge) => {
      const key = `${edge.from}|${edge.kind}|${edge.to}`;
      if (seenEdges.has(key)) return;
      seenEdges.add(key);
      this._addEdge(edge);
    };

    for (const [relPath, { language, parsed, symNodes }] of parsedByFile.entries()) {
      const fileNodeId = `file:${relPath}`;
      const importedFiles = new Set();

      for (const imp of parsed.imports) {
        const targetRel = resolveRelativeImport(relPath, imp.specifier, fileSet, language);
        if (targetRel && targetRel !== relPath) {
          importedFiles.add(targetRel);
          addUniqueEdge({
            from: fileNodeId,
            to: `file:${targetRel}`,
            kind: 'imports',
            line: imp.line,
          });
        }
      }

      for (const h of parsed.heritage) {
        const fromMatch = symNodes.find((s) => s.name === h.fromName);
        const candidates = symbolIdsByName.get(h.toName) || [];
        const preferred = candidates.find((id) => {
          const n = this.nodes.get(id);
          return n && (n.file === relPath || importedFiles.has(n.file));
        });
        if (fromMatch && preferred && preferred !== fromMatch.id) {
          addUniqueEdge({ from: fromMatch.id, to: preferred, kind: h.kind, line: h.line });
        }
      }

      for (const call of parsed.calls) {
        const candidates = symbolIdsByName.get(call.callee);
        if (!candidates || candidates.length === 0) continue;

        // Prefer exact file or imported file matches; avoid noisy global cross-repo collisions
        const targetId =
          candidates.find((id) => this.nodes.get(id)?.file === relPath) ||
          candidates.find((id) => importedFiles.has(this.nodes.get(id)?.file));
        if (!targetId) continue;

        const caller = findEnclosingSymbol(symNodes, call.line);
        const fromId = caller ? caller.id : fileNodeId;
        if (fromId === targetId) continue;

        addUniqueEdge({ from: fromId, to: targetId, kind: 'calls', line: call.line });
      }
    }

    let symbolCount = 0;
    for (const node of this.nodes.values()) {
      if (node.kind !== 'file') symbolCount++;
    }

    this.stats = {
      files: parsedByFile.size,
      nodes: this.nodes.size,
      edges: this.edges.length,
      symbols: symbolCount,
      languages,
      elapsedMs: Date.now() - t0,
      rootDir: this.rootDir,
    };

    return this.stats;
  }

  saveCache(cachePath) {
    const absCache = path.resolve(cachePath);
    fs.mkdirSync(path.dirname(absCache), { recursive: true });
    const payload = {
      version: 1,
      stats: this.stats,
      nodes: Array.from(this.nodes.values()),
      edges: this.edges,
      fileHashes: Object.fromEntries(this.fileHashes.entries()),
    };
    fs.writeFileSync(absCache, JSON.stringify(payload, null, 2), 'utf8');
    return absCache;
  }

  _resolveTargetNodes(target) {
    if (!target) return [];
    const q = String(target).trim();
    const norm = q.split(path.sep).join('/');

    if (this.nodes.has(norm)) return [this.nodes.get(norm)];
    if (this.nodes.has(`file:${norm}`)) return [this.nodes.get(`file:${norm}`)];

    const exact = [];
    const partial = [];
    const lower = norm.toLowerCase();

    for (const node of this.nodes.values()) {
      if (node.name === q || node.file === norm) {
        exact.push(node);
      } else if (
        node.name.toLowerCase().includes(lower) ||
        node.file.toLowerCase().includes(lower)
      ) {
        partial.push(node);
      }
    }
    return exact.length > 0 ? exact : partial.slice(0, 10);
  }

  searchSymbols({ query = '', kind, limit = 30 } = {}) {
    const q = String(query || '').trim().toLowerCase();
    const maxResults = Math.max(1, Math.min(200, Number(limit) || 30));
    const matches = [];

    for (const node of this.nodes.values()) {
      if (kind && node.kind !== kind) continue;
      if (
        !q ||
        node.name.toLowerCase().includes(q) ||
        node.file.toLowerCase().includes(q)
      ) {
        matches.push({
          ...node,
          inDegree: (this.incoming.get(node.id) || []).length,
          outDegree: (this.outgoing.get(node.id) || []).length,
        });
      }
    }

    matches.sort((a, b) => {
      const aExact = q && a.name.toLowerCase() === q ? 1 : 0;
      const bExact = q && b.name.toLowerCase() === q ? 1 : 0;
      if (aExact !== bExact) return bExact - aExact;
      return b.inDegree - a.inDegree || a.file.localeCompare(b.file) || a.line - b.line;
    });

    return matches.slice(0, maxResults);
  }

  getDependencies({ target, direction = 'both', depth = 2 } = {}) {
    const seeds = this._resolveTargetNodes(target);
    const maxDepth = Math.max(1, Math.min(6, Number(depth) || 2));
    const dir = direction === 'incoming' || direction === 'outgoing' ? direction : 'both';

    const visit = (edgeMap, edgeField) => {
      const visited = new Set(seeds.map((s) => s.id));
      const queue = seeds.map((s) => ({ id: s.id, d: 0 }));
      const collected = [];

      while (queue.length > 0) {
        const { id, d } = queue.shift();
        if (d >= maxDepth) continue;
        for (const edge of edgeMap.get(id) || []) {
          const nextId = edge[edgeField];
          collected.push({
            from: edge.from,
            to: edge.to,
            kind: edge.kind,
            line: edge.line,
            depth: d + 1,
          });
          if (!visited.has(nextId)) {
            visited.add(nextId);
            queue.push({ id: nextId, d: d + 1 });
          }
        }
      }
      return collected;
    };

    const incoming = dir === 'outgoing' ? [] : visit(this.incoming, 'from');
    const outgoing = dir === 'incoming' ? [] : visit(this.outgoing, 'to');

    return {
      target,
      matchedNodes: seeds,
      incoming,
      outgoing,
    };
  }

  analyzeImpact({ target, maxDepth = 4 } = {}) {
    const seeds = this._resolveTargetNodes(target);
    const depthLimit = Math.max(1, Math.min(8, Number(maxDepth) || 4));
    const visited = new Map(); // id -> minDepth
    const queue = seeds.map((s) => ({ id: s.id, d: 0 }));

    for (const s of seeds) visited.set(s.id, 0);

    while (queue.length > 0) {
      const { id, d } = queue.shift();
      if (d >= depthLimit) continue;

      for (const edge of this.incoming.get(id) || []) {
        if (edge.kind === 'defines') continue;
        const nextId = edge.from;
        if (!visited.has(nextId)) {
          visited.set(nextId, d + 1);
          queue.push({ id: nextId, d: d + 1 });
        }
      }

      // If a symbol is targeted, propagate impact to callers/importers of its enclosing file
      const node = this.nodes.get(id);
      if (node && node.kind !== 'file') {
        const fileId = `file:${node.file}`;
        if (!visited.has(fileId)) {
          visited.set(fileId, d);
          queue.push({ id: fileId, d });
        }
      }
    }

    const directDependents = [];
    const transitiveDependents = [];
    const affectedFiles = new Set();

    for (const [id, d] of visited.entries()) {
      if (d === 0) continue;
      const node = this.nodes.get(id);
      if (!node) continue;
      affectedFiles.add(node.file);
      const entry = { id: node.id, kind: node.kind, name: node.name, file: node.file, line: node.line, depth: d };
      if (d === 1) directDependents.push(entry);
      else transitiveDependents.push(entry);
    }

    return {
      target,
      matchedNodes: seeds,
      blastRadiusFiles: affectedFiles.size,
      affectedFiles: Array.from(affectedFiles).sort(),
      directDependents,
      transitiveDependents,
    };
  }

  getCallGraph({ symbol, depth = 2 } = {}) {
    const seeds = this._resolveTargetNodes(symbol).filter((n) => n.kind !== 'file');
    const maxDepth = Math.max(1, Math.min(5, Number(depth) || 2));

    const traverse = (edgeMap, nextKey) => {
      const visited = new Set(seeds.map((s) => s.id));
      const queue = seeds.map((s) => ({ id: s.id, d: 0 }));
      const edges = [];

      while (queue.length > 0) {
        const { id, d } = queue.shift();
        if (d >= maxDepth) continue;
        for (const edge of edgeMap.get(id) || []) {
          if (edge.kind !== 'calls') continue;
          const nextId = edge[nextKey];
          const fromNode = this.nodes.get(edge.from);
          const toNode = this.nodes.get(edge.to);
          edges.push({
            from: fromNode ? `${fromNode.name} (${fromNode.file}:${fromNode.line})` : edge.from,
            to: toNode ? `${toNode.name} (${toNode.file}:${toNode.line})` : edge.to,
            line: edge.line,
            depth: d + 1,
          });
          if (!visited.has(nextId)) {
            visited.add(nextId);
            queue.push({ id: nextId, d: d + 1 });
          }
        }
      }
      return edges;
    };

    return {
      symbol,
      matchedSymbols: seeds,
      callers: traverse(this.incoming, 'from'),
      callees: traverse(this.outgoing, 'to'),
    };
  }

  findImportCycles(maxCycles = 20) {
    const adj = new Map();
    for (const node of this.nodes.values()) {
      if (node.kind === 'file') adj.set(node.file, []);
    }
    for (const edge of this.edges) {
      if (edge.kind !== 'imports') continue;
      const fromFile = this.nodes.get(edge.from)?.file;
      const toFile = this.nodes.get(edge.to)?.file;
      if (fromFile && toFile && adj.has(fromFile)) {
        adj.get(fromFile).push(toFile);
      }
    }

    const cycles = [];
    const seenKeys = new Set();
    const state = new Map(); // 0=unvisited, 1=visiting, 2=done
    const stack = [];

    const dfs = (file) => {
      if (cycles.length >= maxCycles) return;
      state.set(file, 1);
      stack.push(file);

      for (const next of adj.get(file) || []) {
        const s = state.get(next) || 0;
        if (s === 0) {
          dfs(next);
        } else if (s === 1) {
          const idx = stack.indexOf(next);
          if (idx !== -1) {
            const cycle = stack.slice(idx).concat(next);
            const canonical = cycle.slice(0, -1).slice().sort().join('->');
            if (!seenKeys.has(canonical)) {
              seenKeys.add(canonical);
              cycles.push(cycle);
            }
          }
        }
      }

      stack.pop();
      state.set(file, 2);
    };

    for (const file of adj.keys()) {
      if ((state.get(file) || 0) === 0) dfs(file);
    }
    return cycles;
  }

  getArchitectureSummary({ topN = 10 } = {}) {
    const limit = Math.max(1, Math.min(50, Number(topN) || 10));
    const fileStats = [];
    const clusters = new Map();
    const orphans = [];

    for (const node of this.nodes.values()) {
      if (node.kind !== 'file') continue;
      const inImports = (this.incoming.get(node.id) || []).filter((e) => e.kind === 'imports').length;
      const outImports = (this.outgoing.get(node.id) || []).filter((e) => e.kind === 'imports').length;
      const dir = path.posix.dirname(node.file);
      clusters.set(dir, (clusters.get(dir) || 0) + 1);

      fileStats.push({ file: node.file, fanIn: inImports, fanOut: outImports, language: node.language });
      if (inImports === 0 && outImports === 0) orphans.push(node.file);
    }

    const topFanIn = [...fileStats].sort((a, b) => b.fanIn - a.fanIn || a.file.localeCompare(b.file)).slice(0, limit);
    const topFanOut = [...fileStats].sort((a, b) => b.fanOut - a.fanOut || a.file.localeCompare(b.file)).slice(0, limit);
    const directoryClusters = Array.from(clusters.entries())
      .map(([directory, fileCount]) => ({ directory, fileCount }))
      .sort((a, b) => b.fileCount - a.fileCount || a.directory.localeCompare(b.directory))
      .slice(0, limit);

    return {
      stats: this.stats,
      directoryClusters,
      topFanIn,
      topFanOut,
      cycles: this.findImportCycles(),
      orphanCount: orphans.length,
      orphans: orphans.slice(0, limit),
    };
  }

  exportDot({ focus, depth = 2 } = {}) {
    const lines = ['digraph CodeGraph {', '  rankdir=LR;', '  node [shape=box, fontsize=10];'];
    let allowedEdges = this.edges.filter((e) => e.kind === 'imports' || e.kind === 'calls' || e.kind === 'extends' || e.kind === 'implements');

    if (focus) {
      const deps = this.getDependencies({ target: focus, direction: 'both', depth });
      const keepKeys = new Set([...deps.incoming, ...deps.outgoing].map((e) => `${e.from}|${e.kind}|${e.to}`));
      allowedEdges = allowedEdges.filter((e) => keepKeys.has(`${e.from}|${e.kind}|${e.to}`));
    }

    const labelFor = (id) => {
      const n = this.nodes.get(id);
      if (!n) return id;
      return n.kind === 'file' ? n.file : `${n.name}\\n(${n.file}:${n.line})`;
    };

    const emittedNodes = new Set();
    for (const edge of allowedEdges.slice(0, 300)) {
      if (!emittedNodes.has(edge.from)) {
        emittedNodes.add(edge.from);
        lines.push(`  ${JSON.stringify(edge.from)} [label=${JSON.stringify(labelFor(edge.from))}];`);
      }
      if (!emittedNodes.has(edge.to)) {
        emittedNodes.add(edge.to);
        lines.push(`  ${JSON.stringify(edge.to)} [label=${JSON.stringify(labelFor(edge.to))}];`);
      }
      lines.push(`  ${JSON.stringify(edge.from)} -> ${JSON.stringify(edge.to)} [label=${JSON.stringify(edge.kind)}];`);
    }

    lines.push('}');
    return lines.join('\n');
  }
}
