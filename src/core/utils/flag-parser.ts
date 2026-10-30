// core/flag-parser.ts
// Brain Harness — 범용 CLI & 인라인 플래그 파서 엔진
// GNU/POSIX 표준 플래그(--flag, --key=val, -f), 인용구(" "), 대괄호 태그([plan], [model:xxx]) 체계적 파싱

export interface FlagSchema {
  booleanFlags?: string[];
  aliasMap?: Record<string, string>;
  defaults?: Record<string, any>;
  pIsPort?: boolean;
}

export interface ParsedFlags {
  raw: string;
  cleanInput: string;
  command?: string;
  args: string[];
  flags: Record<string, any>;
  hasFlag: (name: string) => boolean;
  getFlag: <T = any>(name: string, fallback?: T) => T;
}

export class FlagParser {
  /**
   * 문자열을 인용구(" ", ' ')를 보존하며 토큰 단위로 분리합니다.
   */
  static tokenize(input: string): string[] {
    if (!input || typeof input !== 'string') return [];
    const tokens: string[] = [];
    const regex = /[^\s"']+|"([^"]*)"|'([^']*)'/g;
    let match: RegExpExecArray | null;

    while ((match = regex.exec(input)) !== null) {
      if (match[1] !== undefined) {
        tokens.push(match[1]);
      } else if (match[2] !== undefined) {
        tokens.push(match[2]);
      } else {
        tokens.push(match[0]);
      }
    }
    return tokens;
  }

  /**
   * 입력 텍스트에서 브래킷 태그([plan], [image], [model:xxx] 등) 및 CLI 플래그를 정규화하여 파싱합니다.
   */
  static parse(input: string, schema: FlagSchema = {}): ParsedFlags {
    if (!input || typeof input !== 'string') {
      return {
        raw: '',
        cleanInput: '',
        args: [],
        flags: {},
        hasFlag: () => false,
        getFlag: (_name, fallback) => fallback as any,
      };
    }

    const flags: Record<string, any> = { ...(schema.defaults || {}) };
    let workingText = input.trim();

    // 1. 브래킷 및 키워드 플래그 추출
    // [plan], [플랜], plan:, 플랜:
    if (/\[(plan|플랜)\]/i.test(workingText) || /^(\[(plan|플랜)\]|(plan|플랜)\s*:)\s*/i.test(workingText)) {
      flags.plan = true;
      workingText = workingText
        .replace(/\[(plan|플랜)\]/gi, '')
        .replace(/^(\[(plan|플랜)\]|(plan|플랜)\s*:)\s*/i, '');
    }

    // [model:<id>] or [m:<id>]
    workingText = workingText.replace(/\[(?:model|m):([a-zA-Z0-9._-]+)\]/gi, (_, m) => {
      flags.model = m;
      return '';
    });

    // [profile:<id>] or [p:<id>]
    workingText = workingText.replace(/\[(?:profile|p):([a-zA-Z0-9._-]+)\]/gi, (_, p) => {
      flags.profile = p;
      return '';
    });

    // [skill:<id>] or [s:<id>]
    workingText = workingText.replace(/\[(?:skill|s):([a-zA-Z0-9._-]+)\]/gi, (_, s) => {
      flags.skill = s;
      return '';
    });

    // [tier:<0|1|2>] or [t:<0|1|2>]
    workingText = workingText.replace(/\[(?:tier|t):([0-9]+)\]/gi, (_, t) => {
      flags.tier = parseInt(t, 10);
      return '';
    });

    // [budget:<num>] or [softbudget:<num>] or [b:<num>]
    workingText = workingText.replace(/\[(?:budget|softbudget|b):([0-9]+)\]/gi, (_, b) => {
      flags.budget = parseInt(b, 10);
      return '';
    });

    // [role:<id>] or [r:<id>]
    workingText = workingText.replace(/\[(?:role|r):([a-zA-Z0-9._-]+)\]/gi, (_, r) => {
      flags.role = r;
      return '';
    });

    // [template:<id>]
    workingText = workingText.replace(/\[(?:template):([a-zA-Z0-9._-]+)\]/gi, (_, tmpl) => {
      flags.template = tmpl;
      return '';
    });

    // [image], [coding], [reasoning], [fast], [blender], [3d] 등 작업 특화 플래그
    workingText = workingText.replace(/\[(image|vision|coding|code|reasoning|math|fast|blender|3d)\]/gi, (_, t) => {
      flags.task = t.toLowerCase();
      return '';
    });

    // 2. 인용구 보존 토큰화
    const tokens = this.tokenize(workingText);
    const cleanTokens: string[] = [];

    const booleanFlags = new Set([
      'plan',
      'verbose',
      'v',
      'help',
      'h',
      'global',
      'g',
      'project',
      'local',
      'l',
      'recursive',
      'r',
      'dryRun',
      'dry-run',
      'force',
      'f',
      'overwrite',
      'no-decay',
      'noDecay',
      ...(schema.booleanFlags || []),
    ]);

    const aliasMap: Record<string, string> = {
      g: 'global',
      p: schema.pIsPort ? 'port' : 'project',
      l: 'local',
      m: 'model',
      v: 'verbose',
      h: 'help',
      r: 'recursive',
      s: 'skill',
      b: 'budget',
      t: 'tier',
      ...(schema.aliasMap || {}),
    };

    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i];

      // Long flag with value assignment: --key=value
      if (token.startsWith('--') && token.includes('=')) {
        const eqIdx = token.indexOf('=');
        const rawKey = token.slice(2, eqIdx);
        const rawVal = token.slice(eqIdx + 1);
        const resolvedKey = aliasMap[rawKey] || rawKey;
        flags[resolvedKey] = this._castValue(rawVal);
        continue;
      }

      // Long flag: --key [value]
      if (token.startsWith('--')) {
        const rawKey = token.slice(2);
        const resolvedKey = aliasMap[rawKey] || rawKey;
        const next = tokens[i + 1];

        if (booleanFlags.has(rawKey) || booleanFlags.has(resolvedKey)) {
          flags[resolvedKey] = true;
          continue;
        }

        if (next !== undefined && !next.startsWith('-')) {
          flags[resolvedKey] = this._castValue(next);
          i++;
        } else {
          flags[resolvedKey] = true;
        }
        continue;
      }

      // Short flag: -p, -m <val>, -g 등 (음수 숫자 제외: -1, -20)
      if (token.startsWith('-') && token.length > 1 && !/^-\d+$/.test(token)) {
        const flagChar = token.slice(1);

        // schema.pIsPort 특수 처리 (예: brain serve -p 3000)
        if (flagChar === 'p' && schema.pIsPort) {
          const next = tokens[i + 1];
          if (next && /^\d+$/.test(next)) {
            flags.port = parseInt(next, 10);
            i++;
            continue;
          }
        }

        const resolvedKey = aliasMap[flagChar] || flagChar;
        const next = tokens[i + 1];

        if (booleanFlags.has(flagChar) || booleanFlags.has(resolvedKey)) {
          flags[resolvedKey] = true;
          continue;
        }

        if (next !== undefined && !next.startsWith('-')) {
          flags[resolvedKey] = this._castValue(next);
          i++;
        } else {
          flags[resolvedKey] = true;
        }
        continue;
      }

      cleanTokens.push(token);
    }

    const command = cleanTokens.length > 0 && cleanTokens[0].startsWith('/') ? cleanTokens[0] : undefined;
    const cleanInput = cleanTokens.join(' ').trim();

    return {
      raw: input,
      cleanInput,
      command,
      args: cleanTokens,
      flags,
      hasFlag: (name: string) => flags[name] !== undefined,
      getFlag: <T = any>(name: string, fallback?: T): T => {
        return flags[name] !== undefined ? flags[name] : (fallback as T);
      },
    };
  }

  /**
   * 문자열 불리언/숫자 타입 자동 캐스팅 헬퍼
   */
  private static _castValue(val: string): any {
    if (val === 'true') return true;
    if (val === 'false') return false;
    if (/^\d+$/.test(val)) return parseInt(val, 10);
    if (/^\d+\.\d+$/.test(val)) return parseFloat(val);
    return val;
  }

  /**
   * extractTagsAndFlags 편의 별칭
   */
  static extractTagsAndFlags(input: string, schema: FlagSchema = {}): ParsedFlags {
    return this.parse(input, schema);
  }
}

export default FlagParser;

