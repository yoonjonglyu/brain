// src/agent-tools/clarify/index.ts
// Interactive User Clarification Tool (inspired by Hermes Agent ask_question / clarify architecture)

import readline from 'readline';
import logger from '../../infra/log/index.js';

export interface ClarificationQuestion {
  question: string;
  options: string[];
  is_multi_select?: boolean;
}

export interface ClarificationAnswer {
  question: string;
  selected: string[];
  source: 'user' | 'auto_default' | 'timeout_default';
}

export interface ClarificationResult {
  success: boolean;
  totalQuestions: number;
  answers: ClarificationAnswer[];
  summary: string;
}

/**
 * Ensures the first option has the '(Recommended)' tag
 */
function normalizeOptions(rawOptions: any[]): string[] {
  if (!Array.isArray(rawOptions) || rawOptions.length === 0) {
    return ['(Recommended) Proceed with standard defaults', 'Cancel or specify alternative'];
  }
  const opts = rawOptions.map((o) => String(o).trim());
  if (!opts[0].startsWith('(Recommended)')) {
    opts[0] = `(Recommended) ${opts[0]}`;
  }
  return opts;
}

/**
 * Ask a single question interactively or fallback to default
 */
async function promptQuestion(
  q: ClarificationQuestion,
  index: number,
  total: number,
  timeoutMs: number
): Promise<ClarificationAnswer> {
  const raw = q as any;
  const options = normalizeOptions(raw.options ?? raw.choices ?? []);
  const isMulti = Boolean(raw.is_multi_select ?? raw.isMultiSelect ?? raw.multi ?? raw.allowMultiple);

  // Auto-select the recommended option in automated/test/server/gateway/non-interactive environments
  const isNonInteractive =
    process.env.BRAIN_NON_INTERACTIVE === 'true' ||
    process.env.BRAIN_SERVER_MODE === 'true' ||
    process.env.BRAIN_GATEWAY_MODE === 'true' ||
    process.env.NODE_ENV === 'test' ||
    !process.stdin.isTTY;

  if (isNonInteractive) {
    logger.info(`[ClarifyTool] Non-interactive environment detected; auto-selecting recommended option for Q${index + 1}`);
    return {
      question: q.question,
      selected: [options[0]],
      source: 'auto_default',
    };
  }

  // Print question and options to console
  console.log(`\n❓ [Question ${index + 1}/${total}] ${q.question}`);
  options.forEach((opt, idx) => {
    console.log(`   [${idx + 1}] ${opt}`);
  });
  if (isMulti) {
    console.log(`   (Multiple selections allowed, e.g. 1, 2 / Press Enter to select recommended option 1)`);
  } else {
    console.log(`   (Enter a number and press Enter / Press Enter directly to select recommended option 1)`);
  }

  return new Promise<ClarificationAnswer>((resolve) => {
    let timer: NodeJS.Timeout | null = null;
    let settled = false;

    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });

    const cleanup = () => {
      if (timer) clearTimeout(timer);
      rl.close();
    };

    if (timeoutMs > 0 && Number.isFinite(timeoutMs)) {
      timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          cleanup();
          console.log(`\n⏱️ [ClarifyTool] Timeout (${Math.round(timeoutMs / 1000)}s) exceeded; default recommended option selected.`);
          resolve({
            question: q.question,
            selected: [options[0]],
            source: 'timeout_default',
          });
        }
      }, timeoutMs);
    }

    rl.question('👉 Choice: ', (answer) => {
      if (settled) return;
      settled = true;
      cleanup();

      const input = (answer || '').trim();
      if (!input) {
        // Select default (option 1) when only Enter is pressed
        return resolve({
          question: q.question,
          selected: [options[0]],
          source: 'user',
        });
      }

      // Parse numbers (e.g. "1" or "1, 2")
      const parts = input.split(/[,+\s]+/).map((p) => p.trim()).filter(Boolean);
      const chosen: string[] = [];

      for (const p of parts) {
        const num = parseInt(p, 10);
        if (!isNaN(num) && num >= 1 && num <= options.length) {
          chosen.push(options[num - 1]);
        }
      }

      if (chosen.length > 0) {
        return resolve({
          question: q.question,
          selected: isMulti ? chosen : [chosen[0]],
          source: 'user',
        });
      }

      // If no number matches, treat as free-text input typed by the user
      resolve({
        question: q.question,
        selected: [input],
        source: 'user',
      });
    });
  });
}

/**
 * Ask one or more multiple-choice clarification questions to the user
 */
export async function askClarificationAsync(
  questions: ClarificationQuestion[] | { questions: ClarificationQuestion[] },
  timeoutMs: number = 60000
): Promise<ClarificationResult> {
  let list: ClarificationQuestion[] = [];

  if (Array.isArray(questions)) {
    list = questions;
  } else if (questions && typeof questions === 'object' && Array.isArray((questions as any).questions)) {
    list = (questions as any).questions;
  } else if (questions && typeof questions === 'object') {
    list = [questions as any];
  }

  if (list.length === 0) {
    return {
      success: false,
      totalQuestions: 0,
      answers: [],
      summary: 'No questions provided to clarify.',
    };
  }

  const answers: ClarificationAnswer[] = [];
  for (let i = 0; i < list.length; i++) {
    const ans = await promptQuestion(list[i], i, list.length, timeoutMs);
    answers.push(ans);
  }

  const summary = answers
    .map((a, idx) => `Q${idx + 1}: ${a.question} -> [${a.selected.join(', ')}] (${a.source})`)
    .join('\n');

  return {
    success: true,
    totalQuestions: list.length,
    answers,
    summary,
  };
}

/**
 * Convenient single-question wrapper
 */
export async function askQuestionAsync(
  question: string,
  options: string[],
  isMultiSelect: boolean = false,
  timeoutMs: number = 60000
): Promise<ClarificationResult> {
  return askClarificationAsync(
    [
      {
        question,
        options,
        is_multi_select: isMultiSelect,
      },
    ],
    timeoutMs
  );
}
