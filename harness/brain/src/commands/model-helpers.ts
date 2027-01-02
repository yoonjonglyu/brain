// src/commands/model-helpers.ts
// Zone B (Atomic Functional): Argument parsers, /key handler, and /model help formatter.

import { cliLabel, cliMessage } from './locale-messages.js';
import config from '../infra/config/index.js';
import { isTestEnvironment } from '../infra/paths.js';
import modelManager from '../models/index.js';
import type { SlashCommandHandler, CommandExecutionResult } from './types.js';

export function parseSettingValue(raw: string): any {
  const trimmed = raw.trim();
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (trimmed === 'null' || trimmed === 'unset') return undefined;
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
  return trimmed;
}

export function parseAddArgs(restArgs: string[], flags: Record<string, any> = {}) {
  const positionals: string[] = [];
  const capabilities: Record<string, any> = {};
  const pricing: Record<string, any> = {};
  const spec: Record<string, any> = {};

  if (flags['no-sys'] || flags.noSys) capabilities.supportsSystemInstruction = false;
  if (flags.sys) capabilities.supportsSystemInstruction = true;
  if (flags.local) spec.isLocal = true;
  if (flags.compact) capabilities.capacityClass = 'compact';
  if (flags.tier !== undefined && Number.isFinite(Number(flags.tier))) spec.tier = Number(flags.tier);
  if (flags.tpm !== undefined && Number.isFinite(Number(flags.tpm))) capabilities.tpmLimit = Number(flags.tpm);
  if (flags.timeout !== undefined && Number.isFinite(Number(flags.timeout))) capabilities.timeoutMs = Number(flags.timeout);
  if (flags.retries !== undefined && Number.isFinite(Number(flags.retries))) capabilities.maxRetries = Number(flags.retries);
  if (typeof flags.class === 'string' && flags.class.trim()) capabilities.capacityClass = flags.class.trim();
  if (flags['input-cost'] !== undefined && Number.isFinite(Number(flags['input-cost']))) pricing.inputPer1M = Number(flags['input-cost']);
  if (flags['output-cost'] !== undefined && Number.isFinite(Number(flags['output-cost']))) pricing.outputPer1M = Number(flags['output-cost']);

  for (let i = 0; i < restArgs.length; i++) {
    const token = restArgs[i];
    if (token === '--no-sys') {
      capabilities.supportsSystemInstruction = false;
    } else if (token === '--sys') {
      capabilities.supportsSystemInstruction = true;
    } else if (token === '--local') {
      spec.isLocal = true;
    } else if (token === '--compact') {
      capabilities.capacityClass = 'compact';
    } else if (token.startsWith('--') && i + 1 < restArgs.length) {
      const next = restArgs[++i];
      if (token === '--tier') spec.tier = Number(next);
      else if (token === '--tpm') capabilities.tpmLimit = Number(next);
      else if (token === '--timeout') capabilities.timeoutMs = Number(next);
      else if (token === '--retries') capabilities.maxRetries = Number(next);
      else if (token === '--class') capabilities.capacityClass = next;
      else if (token === '--input-cost') pricing.inputPer1M = Number(next);
      else if (token === '--output-cost') pricing.outputPer1M = Number(next);
    } else {
      positionals.push(token);
    }
  }

  return { positionals, spec, capabilities, pricing };
}

export function formatModelHelpText(): string {
  return cliMessage("=== 🤖 /model 명령 및 공급자 동기화 안내 ===\n\n")`=== 🤖 /model Command & Vendor Sync Guide ===\n\n` +
    cliMessage("1) 목록 및 전환:\n")`1) List & Switch:\n` +
    cliMessage("• /model [list]                        - 등록 모델 및 출처·공급자 상태 확인\n")`• /model [list]                        - List registered models with origin & vendor status\n` +
    cliMessage("• /model <no|id> | /model use <id>     - 활성 모델 즉시 전환\n")`• /model <no|id> | /model use <id>     - Switch active model immediately\n` +
    cliMessage("• /model default <id>                  - 영구 기본 모델 지정\n")`• /model default <id>                  - Set permanent default model\n` +
    cliMessage("• /model info [id]                     - 모델 사양, vendorStatus 및 userOverrides 확인\n\n")`• /model info [id]                     - Inspect model specs, vendorStatus & userOverrides\n\n` +
    cliMessage("2) 동적 라우팅 및 자동 배정 (고정 프리셋 없음):\n")`2) Dynamic Routing & Auto-Assignment (Zero Hardcoded Presets):\n` +
    cliMessage("• /model routing                       - 활성 전략, 3단계 파이프라인, 특화 슬롯 및 트리거 확인\n")`• /model routing                       - Inspect active strategy, 3-stage pipeline, specialized slots & triggers\n` +
    cliMessage("• /model routing auto <on|off>         - 특화 작업 자동 라우팅 전환\n")`• /model routing auto <on|off>         - Toggle heuristic auto-routing for specialized tasks\n` +
    cliMessage("• /model routing preview <auto|on|off> - 프리뷰 모델 자동 라우팅 정책 전환\n")`• /model routing preview <auto|on|off> - Configure preview/experimental model routing policy\n` +
    cliMessage("• /model thinking [auto|minimal|low|medium|high] [MODEL_ID] - 전 프로바이더 통합 Thinking/Reasoning 레벨 설정\n")`• /model thinking [auto|minimal|low|medium|high] [MODEL_ID] - Unified cross-provider Thinking/Reasoning effort\n` +
    cliMessage("• /model auto [balanced|economy|flagship|local] [--dry-run] - 현재 사용 가능한 모델에서 역할 자동 배정\n")`• /model auto [balanced|economy|flagship|local] [--dry-run] - Auto-assign roles from live available models\n` +
    cliMessage("• /model advise [--scope multi|hybrid|single] [--goal balanced|coding|economy|flagship|privacy] [--web] [--judge ID] [--apply] - 연결된 모든 프로바이더·로컬을 분석하는 AI 라우팅 어드바이저\n\n")`• /model advise [--scope multi|hybrid|single] [--goal balanced|coding|economy|flagship|privacy] [--web] [--judge ID] [--apply] - Multi-vendor + local AI Routing Advisor (also /model auto --ai)\n\n` +
    cliMessage("3) 런타임 상태 및 공급자 카탈로그 동기화 (사용자 모델·설정 유지):\n")`3) Runtime Health & Live Vendor Catalog Sync (Preserves Custom Models & Overrides):\n` +
    cliMessage("• /model health [reset [id]]           - 모델 런타임 상태 및 회로 차단기 확인·초기화\n")`• /model health [reset [id]]           - Inspect or reset runtime model health & circuit breaker state\n` +
    cliMessage("• /model sync [vendor] [flags]         - 공급자 API에서 실제 사양과 사용 가능 상태 가져오기\n")`• /model sync [vendor] [flags]         - Fetch live specs & availability from vendor APIs\n` +
    cliMessage("    --dry-run                          - 저장 없이 변경 사항 미리 보기\n")`    --dry-run                          - Preview changes without saving\n` +
    cliMessage("    --probe                            - 새 모델 또는 미검증 모델을 활성화하기 전에 검사\n")`    --probe                            - Probe newly discovered/unverified models before promoting\n` +
    cliMessage("    --no-probe                         - 자동 검사 생략\n")`    --no-probe                         - Skip automatic probe checks\n` +
    cliMessage("    --probe-limit <N>                  - 자동 검사할 최대 모델 수 (기본값: 3)\n")`    --probe-limit <N>                  - Max models to auto-probe (default: 3)\n` +
    cliMessage("    --no-add-new                       - 기존 모델만 갱신 (신규 추가 생략)\n")`    --no-add-new                       - Update existing models only (skip adding new ones)\n` +
    cliMessage("    --prune                            - 사용자 모델이 아니고 참조되지 않는 폐기 모델 제거\n")`    --prune                            - Remove deprecated non-custom/unreferenced models\n` +
    cliMessage("    --limit <N>                        - 공급자별 최대 신규 모델 수 (기본값: 25, 0 = 무제한)\n")`    --limit <N>                        - Max new models per vendor (default: 25, 0 = unlimited)\n` +
    cliMessage("    --filter <text>                    - 문자열로 신규 공급자 모델 필터링\n")`    --filter <text>                    - Filter new vendor models by substring\n` +
    cliMessage("    --all                              - API 키가 등록되지 않은 엔드포인트도 검사\n\n")`    --all                              - Also probe endpoints without configured API keys\n\n` +
    cliMessage("4) 공급자 엔드포인트:\n")`4) Vendor Endpoints:\n` +
    cliMessage("• /model endpoint list                 - 등록된 엔드포인트 및 키·동기화 상태 조회\n")`• /model endpoint list                 - Show configured endpoints & key/sync status\n` +
    `• /model endpoint add <name> <type> [baseURL] [--api-key-config <k>] [--discovery-url <u>] [--limit N] [--filter q] [--local] [--no-sync]\n` +
    `• /model endpoint remove <name> [--force]\n\n` +
    cliMessage("5) 사용자 지정 모델 및 수동 파이프라인 설정:\n")`5) Custom Models & Manual Pipeline Overrides:\n` +
    `• /model add <id> <ep> <modelName> [ctx] [fb] [--tier N --tpm N --no-sys --local]\n` +
    cliMessage("• /model set <id> <key> <value>        - 사양 및 기능 재정의 (동기화 시 유지)\n")`• /model set <id> <key> <value>        - Override specs/capabilities (protected from sync)\n` +
    cliMessage("    주요 키: capabilities.tpmLimit, capabilities.supportsSystemInstruction, capabilities.timeoutMs, capabilities.capacityClass, pricing.inputPer1M, tier, temperature, contextWindow\n")`    Common keys: capabilities.tpmLimit, capabilities.supportsSystemInstruction, capabilities.timeoutMs, capabilities.capacityClass, pricing.inputPer1M, tier, temperature, contextWindow\n` +
    cliMessage("• /model remove <id>                   - 등록된 모델 제거\n")`• /model remove <id>                   - Delete registered model\n` +
    cliMessage("• /model pipeline [<n>]                - 3단계 계획→실행→검증 파이프라인만 변경\n")`• /model pipeline [<n>]                - 3-stage Plan→Work→Verify pipeline only\n` +
    `• /model role <plan|work|verify> <id> | /model specialize <task> <id>\n` +
    cliMessage("• /model preset [<n>]                  - /setup 1과 동일한 프리셋 메뉴\n\n")`• /model preset [<n>]                  - Same quick preset menu as /setup 1\n\n` +
    cliMessage("💡 차이점: /model auto는 현재 모델로 기본·단계·특화 역할을 배정합니다. /model pipeline은 3단계 파이프라인만 변경하며 /model preset과 /setup 1은 같은 메뉴를 엽니다.\n")`💡 Distinction: /model auto assigns default+stages+specialized from live models; /model pipeline updates only the 3-stage pipeline; /model preset & /setup 1 open the same preset menu.\n` +
    cliMessage("💡 팁: 동일한 CLI 사용법 → brain model routing | brain model auto balanced | brain model sync --dry-run")`💡 Tip: Equivalent CLI usage -> brain model routing | brain model auto balanced | brain model sync --dry-run`;
}

export const keyHandler: SlashCommandHandler = {
  name: 'key',
  descriptionKo: "공급자 API 키 상태 확인 및 등록",
  description: 'View API key status and register keys (/key [provider|no] [apiKey])',
  category: 'model',
  usage: '[provider|number] [apiKey]',
  async execute(args: string[]): Promise<CommandExecutionResult> {
    const provider = args[0];
    const keyVal = args[1];

    const providers = config.getKeyRegistryEntries();

    if (!provider) {
      const rows = providers.map((p) => {
        const raw = process.env[p.env] || config.get(p.configPath);
        const val = typeof raw === 'string' ? raw.trim() : '';
        const status = val ? cliMessage("✅ 등록됨 ({0}...{1})")`✅ Configured (${val.slice(0, 4)}...${val.slice(-3)})` : cliLabel('❌ Not set', "❌ 미등록");
        return `[${String(p.no).padStart(2, ' ')}] ${p.id.padEnd(11)} ${p.name.padEnd(26)} (${p.env.padEnd(20)}): ${status}`;
      }).join('\n');

      return {
        output: cliMessage("=== 🔑 API 키 상태 및 설정 ===\n{0}\n\n")`=== 🔑 API Key Status & Setup ===\n${rows}\n\n` +
          cliMessage("👉 등록: /key <number|provider> <API_KEY>\n")`👉 Registration: /key <number|provider> <API_KEY>\n` +
          cliMessage("예시: /key gemini AIzaSy... 또는 /key groq gsk_...\n")`Example: /key gemini AIzaSy... or /key groq gsk_...\n` +
          cliMessage("예시: /key 1 AIzaSy... (번호 또는 프로바이더명 모두 지원)")`Example: /key 1 AIzaSy... (number or provider id supported)`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (!keyVal) {
      return {
        output: cliMessage("사용법: /key <number|provider> <API_KEY>\n예시: /key 1 AIzaSy...\n상태 조회: /key")`Usage: /key <number|provider> <API_KEY>\nExample: /key 1 AIzaSy...\nStatus: /key`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    try {
      const res = config.setApiKey(provider, keyVal);
      modelManager.reloadProviders();
      let syncNote = '';
      if (!isTestEnvironment()) {
        const matched = config.getKeyRegistryEntries('ai').find((e) => e.id === res.provider || e.aliases.includes(res.provider));
        const ep = matched?.endpoint || matched?.id;
        if (ep && modelManager.endpoints?.[ep]) {
          try {
            const report = await modelManager.syncVendorCatalog({
              endpoints: [ep],
              probe: true,
              probeLimit: 3,
              autoEnrich: true,
              autoHealSlots: true,
              timeoutMs: 5000,
            });
            const verifiedCount = (report.probed || []).filter((p) => p.status === 'verified').length;
            if (report.added.length > 0 || verifiedCount > 0) {
              syncNote = `\n` + cliMessage("🔄 [{0}] 자동 동기화 완료: +{1} 신규, {2} 검증됨")`🔄 [${ep}] Auto-synced: +${report.added.length} added, ${verifiedCount} verified`;
            }
          } catch {}
        }
      }
      return {
        output: cliMessage("✅ [API 키 저장됨] Key for provider '{0}' saved to .env ({1})!")`✅ [API Key Saved] Key for provider '${res.provider}' saved to .env (${res.envKey})!` + syncNote,
        stats: { apiCalls: 0, tokens: 0 },
      };
    } catch (err: any) {
      return { output: cliMessage("❌ API 키 등록 실패: {0}")`❌ Failed to set API key: ${err.message}`, stats: { apiCalls: 0, tokens: 0 } };
    }
  },
};
