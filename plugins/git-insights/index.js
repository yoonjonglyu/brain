import { execFile } from 'child_process';
import { promisify } from 'util';
import path from 'path';
import { definePlugin } from '@ryuislabs/brain-plugin-sdk';

const execFileAsync = promisify(execFile);

async function runGit(repoDir, args) {
  const { stdout } = await execFileAsync('git', args, {
    cwd: path.resolve(String(repoDir || process.cwd())),
    windowsHide: true,
    maxBuffer: 8 * 1024 * 1024,
  });
  return String(stdout || '');
}

export function analyzeCommitStreams(logText, { limit = 15 } = {}) {
  const commits = String(logText || '')
    .split('---COMMIT---')
    .map((b) => b.trim())
    .filter(Boolean);

  const fileChurn = new Map();
  const pairCounts = new Map();

  for (const block of commits) {
    const files = Array.from(
      new Set(
        block
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter((l) => l && !l.startsWith('commit '))
      )
    );
    for (const f of files) {
      fileChurn.set(f, (fileChurn.get(f) || 0) + 1);
    }
    if (files.length <= 25) {
      for (let i = 0; i < files.length; i++) {
        for (let j = i + 1; j < files.length; j++) {
          const pair = files[i] < files[j] ? `${files[i]} <-> ${files[j]}` : `${files[j]} <-> ${files[i]}`;
          pairCounts.set(pair, (pairCounts.get(pair) || 0) + 1);
        }
      }
    }
  }

  const max = Math.max(1, Math.min(50, Number(limit) || 15));
  const hotspots = Array.from(fileChurn.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, max)
    .map(([file, touches]) => ({ file, touches }));

  const coupledPairs = Array.from(pairCounts.entries())
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, max)
    .map(([pair, coChanges]) => ({ pair, coChanges }));

  return { commitsAnalyzed: commits.length, hotspots, coupledPairs };
}

export default definePlugin({
  name: 'git-insights',
  version: '0.1.0',
  description: 'Zero-dependency Git history analytics (churn hotspots, co-change coupling, and release note drafts).',
  tools: [
    {
      name: 'git_insights',
      description: 'Analyze Git commit history for hotspots, coupled files, and release notes.',
      version: '0.1.0',
      category: 'coding',
      invocationMode: 'object',
      functions: [
        {
          name: 'analyzeHotspotsAsync',
          description: 'Find the most frequently changed files and co-changed file pairs over recent commits.',
          riskTier: 1,
          idempotent: true,
          parameters: {
            type: 'object',
            properties: {
              repoDir: { type: 'string', description: 'Git repository directory.' },
              maxCommits: { type: 'number', description: 'Number of recent commits to scan (default 100, max 500).' },
              limit: { type: 'number', description: 'Max hotspots/pairs to return (default 15).' },
            },
            required: ['repoDir'],
          },
        },
        {
          name: 'draftReleaseNotesAsync',
          description: 'Group recent commit subjects by conventional prefix (feat/fix/docs/chore) into release notes.',
          riskTier: 1,
          idempotent: true,
          parameters: {
            type: 'object',
            properties: {
              repoDir: { type: 'string', description: 'Git repository directory.' },
              maxCommits: { type: 'number', description: 'Recent commits to include (default 30).' },
            },
            required: ['repoDir'],
          },
        },
      ],
      execute: {
        async analyzeHotspotsAsync({ repoDir, maxCommits = 100, limit = 15 } = {}) {
          const n = Math.max(5, Math.min(500, Number(maxCommits) || 100));
          const raw = await runGit(repoDir, ['log', `-n`, String(n), '--pretty=format:---COMMIT---', '--name-only']);
          return analyzeCommitStreams(raw, { limit });
        },
        async draftReleaseNotesAsync({ repoDir, maxCommits = 30 } = {}) {
          const n = Math.max(1, Math.min(200, Number(maxCommits) || 30));
          const raw = await runGit(repoDir, ['log', `-n`, String(n), '--pretty=format:%h|%s']);
          const groups = { features: [], fixes: [], docs: [], other: [] };
          for (const line of raw.split(/\r?\n/).filter(Boolean)) {
            const [hash, ...rest] = line.split('|');
            const subject = rest.join('|').trim();
            const entry = `${subject} (${hash})`;
            if (/^feat(?:\(|:)/i.test(subject)) groups.features.push(entry);
            else if (/^fix(?:\(|:)/i.test(subject)) groups.fixes.push(entry);
            else if (/^docs(?:\(|:)/i.test(subject)) groups.docs.push(entry);
            else groups.other.push(entry);
          }
          return { totalCommits: n, groups };
        },
      },
    },
  ],
});
