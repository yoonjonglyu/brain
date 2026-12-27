import fs from 'fs';
import path from 'path';
import { definePlugin } from '@ryuislabs/brain-plugin-sdk';

function parseDelimitedLine(line, delimiter = ',') {
  const fields = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      fields.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  fields.push(cur.trim());
  return fields;
}

export function parseTableText(raw, format = 'csv') {
  const text = String(raw || '').trim();
  if (!text) return { headers: [], rows: [] };
  const fmt = String(format || 'csv').toLowerCase();

  if (fmt === 'jsonl' || fmt === 'ndjson') {
    const rows = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => JSON.parse(l));
    const headerSet = new Set();
    for (const r of rows) {
      if (r && typeof r === 'object') Object.keys(r).forEach((k) => headerSet.add(k));
    }
    return { headers: Array.from(headerSet), rows };
  }

  const delimiter = fmt === 'tsv' ? '\t' : ',';
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0) return { headers: [], rows: [] };
  const headers = parseDelimitedLine(lines[0], delimiter);
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const vals = parseDelimitedLine(lines[i], delimiter);
    const obj = {};
    headers.forEach((h, idx) => {
      obj[h] = vals[idx] ?? '';
    });
    rows.push(obj);
  }
  return { headers, rows };
}

const MAX_TABLE_FILE_BYTES = 5 * 1024 * 1024;
const SENSITIVE_PATH_RE = /(?:^|[\\/])(?:\.ssh|\.aws|\.gnupg|\.azure|\.kube|\.docker|\.git|\.env(?:\.[^\\/]+)?|server\.token|mcp\.json|approval_grants\.json|yongyeon\.db|login data|cookies|web data|history|windows|system32|program files)(?:[\\/]|$)/i;

function assertSafeTablePath(absPath) {
  const norm = absPath.replace(/\\/g, '/').toLowerCase();
  if (SENSITIVE_PATH_RE.test(norm) || /^\/(?:etc|proc|sys|dev|boot|root)(?:\/|$)/.test(norm)) {
    throw new Error(`Security Violation: Refusing to read sensitive/system file '${absPath}'.`);
  }
  const st = fs.statSync(absPath);
  if (!st.isFile()) throw new Error(`Path is not a file: ${absPath}`);
  if (st.size > MAX_TABLE_FILE_BYTES) {
    throw new Error(`File exceeds 5MB limit (${st.size} bytes): ${absPath}`);
  }
}

function loadRows({ filePath, text, format }) {
  let raw = text;
  let fmt = format;
  if (filePath) {
    const abs = path.resolve(String(filePath));
    assertSafeTablePath(abs);
    raw = fs.readFileSync(abs, 'utf8');
    if (!fmt) {
      const ext = path.extname(abs).toLowerCase();
      fmt = ext === '.tsv' ? 'tsv' : ext === '.jsonl' || ext === '.ndjson' ? 'jsonl' : 'csv';
    }
  }
  return parseTableText(raw, fmt || 'csv');
}

export default definePlugin({
  name: 'data-table',
  version: '0.1.0',
  description: 'Zero-dependency CSV/TSV/JSONL table parser, filter, group-by aggregator, and format converter.',
  tools: [
    {
      name: 'data_table',
      description: 'Inspect, filter, aggregate, and summarize CSV, TSV, and JSONL datasets.',
      version: '0.1.0',
      category: 'data',
      invocationMode: 'object',
      functions: [
        {
          name: 'summarizeTableAsync',
          description: 'Parse a CSV/TSV/JSONL file or text and return headers, row count, and sample rows.',
          riskTier: 1,
          idempotent: true,
          parameters: {
            type: 'object',
            properties: {
              filePath: { type: 'string', description: 'Optional path to a .csv/.tsv/.jsonl file.' },
              text: { type: 'string', description: 'Optional inline table text.' },
              format: { type: 'string', enum: ['csv', 'tsv', 'jsonl', 'ndjson'] },
              sampleRows: { type: 'number', description: 'Sample rows to preview (default 5).' },
            },
          },
        },
        {
          name: 'groupByAggregateAsync',
          description: 'Group rows by a column and compute count plus optional numeric sum/avg/min/max on a metric column.',
          riskTier: 1,
          idempotent: true,
          parameters: {
            type: 'object',
            properties: {
              filePath: { type: 'string' },
              text: { type: 'string' },
              format: { type: 'string', enum: ['csv', 'tsv', 'jsonl', 'ndjson'] },
              groupBy: { type: 'string', description: 'Column name to group by.' },
              metricColumn: { type: 'string', description: 'Optional numeric column to aggregate.' },
            },
            required: ['groupBy'],
          },
        },
      ],
      execute: {
        async summarizeTableAsync({ filePath, text, format, sampleRows = 5 } = {}) {
          const { headers, rows } = loadRows({ filePath, text, format });
          const sampleCount = Math.max(1, Math.min(50, Number(sampleRows) || 5));
          return {
            headers,
            columnCount: headers.length,
            rowCount: rows.length,
            sample: rows.slice(0, sampleCount),
          };
        },
        async groupByAggregateAsync({ filePath, text, format, groupBy, metricColumn } = {}) {
          const { rows } = loadRows({ filePath, text, format });
          const buckets = new Map();
          for (const row of rows) {
            const key = String(row?.[groupBy] ?? '(empty)');
            let bucket = buckets.get(key);
            if (!bucket) {
              bucket = { group: key, count: 0, numericCount: 0, sum: 0, min: Infinity, max: -Infinity };
              buckets.set(key, bucket);
            }
            bucket.count++;
            if (metricColumn) {
              const num = Number(row?.[metricColumn]);
              if (Number.isFinite(num)) {
                bucket.numericCount++;
                bucket.sum += num;
                if (num < bucket.min) bucket.min = num;
                if (num > bucket.max) bucket.max = num;
              }
            }
          }

          const groups = Array.from(buckets.values())
            .sort((a, b) => b.count - a.count)
            .map((b) => ({
              group: b.group,
              count: b.count,
              ...(metricColumn && b.numericCount > 0
                ? {
                    sum: Math.round(b.sum * 10000) / 10000,
                    avg: Math.round((b.sum / b.numericCount) * 10000) / 10000,
                    min: b.min,
                    max: b.max,
                  }
                : {}),
            }));

          return { groupBy, metricColumn: metricColumn || null, totalRows: rows.length, groups };
        },
      },
    },
  ],
});
