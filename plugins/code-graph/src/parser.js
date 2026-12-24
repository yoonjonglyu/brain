// Zero-dependency static source analyzer for CodeGraph indexing.
// Extracts imports, declared/exported symbols, inheritance, and call-site references.

const LANG_BY_EXT = new Map([
  ['.js', 'javascript'],
  ['.mjs', 'javascript'],
  ['.cjs', 'javascript'],
  ['.jsx', 'javascript'],
  ['.ts', 'typescript'],
  ['.mts', 'typescript'],
  ['.cts', 'typescript'],
  ['.tsx', 'typescript'],
  ['.py', 'python'],
  ['.go', 'go'],
  ['.rs', 'rust'],
]);

const JS_CALL_KEYWORDS = new Set([
  'if', 'for', 'while', 'switch', 'catch', 'return', 'typeof', 'void',
  'new', 'await', 'async', 'function', 'class', 'import', 'export',
  'super', 'this', 'constructor', 'throw', 'delete', 'instanceof', 'in', 'of',
  'from', 'default', 'case', 'try', 'finally', 'else', 'yield',
]);

const PY_CALL_KEYWORDS = new Set([
  'if', 'elif', 'for', 'while', 'with', 'return', 'def', 'class', 'import',
  'from', 'as', 'pass', 'raise', 'except', 'finally', 'lambda', 'yield',
  'assert', 'del', 'global', 'nonlocal', 'print', 'not', 'and', 'or', 'in',
]);

export function detectLanguage(ext) {
  return LANG_BY_EXT.get(ext.toLowerCase()) || null;
}

export function isSupportedExtension(ext) {
  return LANG_BY_EXT.has(ext.toLowerCase());
}

/**
 * Replace comments with spaces while preserving newlines so line numbers stay exact.
 */
function stripComments(source, language) {
  if (language === 'python') {
    return source.replace(/#[^\r\n]*/g, (m) => ' '.repeat(m.length));
  }
  // C-like: block comments and line comments (avoid stripping :// in strings lightly)
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\r\n]/g, ' '))
    .replace(/(^|[^:\\'"`])\/\/[^\r\n]*/g, (m, prefix) => prefix + ' '.repeat(m.length - prefix.length));
}

function lineNumberAt(text, index) {
  let line = 1;
  for (let i = 0; i < index; i++) {
    if (text.charCodeAt(i) === 10) line++;
  }
  return line;
}

function parseJsTs(clean) {
  const imports = [];
  const symbols = [];
  const heritage = [];
  const calls = [];
  const seenSymbols = new Set();

  const addSymbol = (name, kind, line, exported = false) => {
    if (!name || JS_CALL_KEYWORDS.has(name)) return;
    const key = `${kind}:${name}:${line}`;
    if (seenSymbols.has(key)) return;
    seenSymbols.add(key);
    symbols.push({ name, kind, line, exported });
  };

  // Static ES imports & re-exports: import ... from 'x' / export ... from 'x'
  const esImportRe = /\b(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g;
  let m;
  while ((m = esImportRe.exec(clean)) !== null) {
    const specifier = m[1];
    if (specifier) imports.push({ specifier, line: lineNumberAt(clean, m.index), kind: 'es' });
  }

  // CommonJS require('x') & dynamic import('x')
  const dynImportRe = /\b(?:require|import)\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  while ((m = dynImportRe.exec(clean)) !== null) {
    const specifier = m[1];
    if (specifier) imports.push({ specifier, line: lineNumberAt(clean, m.index), kind: 'dynamic' });
  }

  // Function declarations
  const fnRe = /^(\s*)(export\s+(?:default\s+)?)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)\s*\(/gm;
  while ((m = fnRe.exec(clean)) !== null) {
    addSymbol(m[3], 'function', lineNumberAt(clean, m.index), Boolean(m[2]));
  }

  // Class declarations (+ extends / implements)
  const clsRe = /^(\s*)(export\s+(?:default\s+)?)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)(?:\s+extends\s+([A-Za-z_$][\w$.]*))?(?:\s+implements\s+([^{]+))?/gm;
  while ((m = clsRe.exec(clean)) !== null) {
    const clsName = m[3];
    const line = lineNumberAt(clean, m.index);
    addSymbol(clsName, 'class', line, Boolean(m[2]));
    if (m[4]) heritage.push({ fromName: clsName, toName: m[4].trim(), kind: 'extends', line });
    if (m[5]) {
      for (const iface of m[5].split(',')) {
        const cleanIface = iface.replace(/<.*>/g, '').trim();
        if (cleanIface) heritage.push({ fromName: clsName, toName: cleanIface, kind: 'implements', line });
      }
    }
  }

  // Interfaces & type aliases
  const ifaceRe = /^(\s*)(export\s+)?interface\s+([A-Za-z_$][\w$]*)(?:\s+extends\s+([^{]+))?/gm;
  while ((m = ifaceRe.exec(clean)) !== null) {
    const name = m[3];
    const line = lineNumberAt(clean, m.index);
    addSymbol(name, 'interface', line, Boolean(m[2]));
    if (m[4]) {
      for (const parent of m[4].split(',')) {
        const cleanParent = parent.replace(/<.*>/g, '').trim();
        if (cleanParent) heritage.push({ fromName: name, toName: cleanParent, kind: 'extends', line });
      }
    }
  }

  const typeRe = /^(\s*)(export\s+)?type\s+([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\s*=/gm;
  while ((m = typeRe.exec(clean)) !== null) {
    addSymbol(m[3], 'type', lineNumberAt(clean, m.index), Boolean(m[2]));
  }

  // Exported/top-level const/let/var arrow functions or values
  const varRe = /^(export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(async\s*)?(?:function\b|\([^)]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>)?/gm;
  while ((m = varRe.exec(clean)) !== null) {
    const rest = clean.slice(m.index + m[0].length - 2, m.index + m[0].length + 40);
    const isFn = m[0].includes('=>') || m[0].includes('function') || rest.includes('=>');
    if (m[1] || isFn) {
      addSymbol(m[2], isFn ? 'function' : 'const', lineNumberAt(clean, m.index), Boolean(m[1]));
    }
  }

  // Call sites (identifier followed by '('), avoiding declarations
  const callRe = /(?:^|[^\w$.])([A-Za-z_$][\w$]*)\s*\(/g;
  const seenCalls = new Set();
  while ((m = callRe.exec(clean)) !== null) {
    const callee = m[1];
    if (JS_CALL_KEYWORDS.has(callee) || callee.length < 2) continue;
    const line = lineNumberAt(clean, m.index);
    const prefix = clean.slice(Math.max(0, m.index - 24), m.index + m[0].length);
    if (/\b(?:function|class|new\s+Error)\b/.test(prefix) && /\bfunction\s+$/.test(clean.slice(Math.max(0, m.index - 12), m.index + 1))) {
      continue;
    }
    const key = `${callee}:${line}`;
    if (!seenCalls.has(key)) {
      seenCalls.add(key);
      calls.push({ callee, line });
    }
  }

  return { imports, symbols, heritage, calls };
}

function parsePython(clean) {
  const imports = [];
  const symbols = [];
  const heritage = [];
  const calls = [];
  let m;

  const fromRe = /^\s*from\s+([.\w]+)\s+import\s+([^\r\n]+)/gm;
  while ((m = fromRe.exec(clean)) !== null) {
    imports.push({ specifier: m[1], line: lineNumberAt(clean, m.index), kind: 'py-from' });
  }
  const impRe = /^\s*import\s+([\w.]+)/gm;
  while ((m = impRe.exec(clean)) !== null) {
    imports.push({ specifier: m[1], line: lineNumberAt(clean, m.index), kind: 'py-import' });
  }

  const defRe = /^(\s*)(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/gm;
  while ((m = defRe.exec(clean)) !== null) {
    const isMethod = m[1].length > 0;
    symbols.push({
      name: m[2],
      kind: isMethod ? 'method' : 'function',
      line: lineNumberAt(clean, m.index),
      exported: !m[2].startsWith('_'),
    });
  }

  const clsRe = /^class\s+([A-Za-z_]\w*)(?:\s*\(([^)]*)\))?\s*:/gm;
  while ((m = clsRe.exec(clean)) !== null) {
    const line = lineNumberAt(clean, m.index);
    symbols.push({ name: m[1], kind: 'class', line, exported: !m[1].startsWith('_') });
    if (m[2]) {
      for (const base of m[2].split(',')) {
        const cleanBase = base.trim();
        if (cleanBase && cleanBase !== 'object') {
          heritage.push({ fromName: m[1], toName: cleanBase, kind: 'extends', line });
        }
      }
    }
  }

  const callRe = /(?:^|[^\w.])([A-Za-z_]\w*)\s*\(/g;
  const seenCalls = new Set();
  while ((m = callRe.exec(clean)) !== null) {
    const callee = m[1];
    if (PY_CALL_KEYWORDS.has(callee) || callee.length < 2) continue;
    const line = lineNumberAt(clean, m.index);
    const key = `${callee}:${line}`;
    if (!seenCalls.has(key)) {
      seenCalls.add(key);
      calls.push({ callee, line });
    }
  }

  return { imports, symbols, heritage, calls };
}

function parseGo(clean) {
  const imports = [];
  const symbols = [];
  const calls = [];
  let m;

  const impRe = /"([^"\n]+)"/g;
  const blockRe = /import\s+(?:\(([\s\S]*?)\)|"([^"\n]+)")/g;
  while ((m = blockRe.exec(clean)) !== null) {
    const line = lineNumberAt(clean, m.index);
    if (m[2]) {
      imports.push({ specifier: m[2], line, kind: 'go' });
    } else if (m[1]) {
      let inner;
      impRe.lastIndex = 0;
      while ((inner = impRe.exec(m[1])) !== null) {
        imports.push({ specifier: inner[1], line, kind: 'go' });
      }
    }
  }

  const fnRe = /^func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)\s*\(/gm;
  while ((m = fnRe.exec(clean)) !== null) {
    symbols.push({
      name: m[1],
      kind: 'function',
      line: lineNumberAt(clean, m.index),
      exported: m[1][0] === m[1][0].toUpperCase(),
    });
  }

  const typeRe = /^type\s+([A-Za-z_]\w*)\s+(struct|interface)\b/gm;
  while ((m = typeRe.exec(clean)) !== null) {
    symbols.push({
      name: m[1],
      kind: m[2] === 'interface' ? 'interface' : 'class',
      line: lineNumberAt(clean, m.index),
      exported: m[1][0] === m[1][0].toUpperCase(),
    });
  }

  return { imports, symbols, heritage: [], calls };
}

function parseRust(clean) {
  const imports = [];
  const symbols = [];
  let m;

  const useRe = /^\s*(?:pub\s+)?(?:use|mod)\s+([^;\r\n]+);/gm;
  while ((m = useRe.exec(clean)) !== null) {
    imports.push({ specifier: m[1].trim(), line: lineNumberAt(clean, m.index), kind: 'rust' });
  }

  const fnRe = /^\s*(pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+([A-Za-z_]\w*)/gm;
  while ((m = fnRe.exec(clean)) !== null) {
    symbols.push({ name: m[2], kind: 'function', line: lineNumberAt(clean, m.index), exported: Boolean(m[1]) });
  }

  const structRe = /^\s*(pub(?:\([^)]*\))?\s+)?(struct|enum|trait)\s+([A-Za-z_]\w*)/gm;
  while ((m = structRe.exec(clean)) !== null) {
    symbols.push({
      name: m[3],
      kind: m[2] === 'trait' ? 'interface' : 'class',
      line: lineNumberAt(clean, m.index),
      exported: Boolean(m[1]),
    });
  }

  return { imports, symbols, heritage: [], calls: [] };
}

export function parseSourceFile(source, language) {
  const clean = stripComments(String(source || ''), language);
  if (language === 'javascript' || language === 'typescript') return parseJsTs(clean);
  if (language === 'python') return parsePython(clean);
  if (language === 'go') return parseGo(clean);
  if (language === 'rust') return parseRust(clean);
  return { imports: [], symbols: [], heritage: [], calls: [] };
}
