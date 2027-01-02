import type { DocPage } from './docs';

export const LOCAL_DECISION_DOC_PAGE: DocPage = {
  slug: 'local-decision',
  group: 'ecosystem',
  eyebrow: { ko: '확장 · 로컬 LLM & 판단 모델', en: 'Ecosystem · Local LLM & Decision' },
  title: { ko: '로컬 Ollama 에이전트 & System 1 판단 모델', en: 'Local Ollama Agent Loop & System 1 Decision' },
  lead: {
    ko: '소형 로컬 모델(2B~4B)과 대형 로컬 모델이 에이전트 루프에서 타임아웃이나 빈 응답으로 멈추지 않도록 조정한 설정과, fast/decision 판단 모델 연동 구조를 정리합니다.',
    en: 'How Brain prevents timeouts and empty thinking-only replies on local Ollama models, and how fast/decision models power System 1 gates.',
  },
  sections: [
    {
      heading: { ko: '1. 로컬 Ollama 에이전트 루프 보정', en: '1. Local Ollama agent-loop fixes' },
      table: {
        headers: {
          ko: ['항목', '적용 방식', '이유'],
          en: ['Area', 'Behavior', 'Why it matters'],
        },
        rows: {
          ko: [
            ['파라미터 크기 기반 등급', '9B 이하 로컬 모델은 Tier 3(compact)로 분류, 20B 이상·64k+ 컨텍스트는 standard', '소형 thinking 모델이 플래그십으로 오분류되는 문제 방지'],
            ['실효 컨텍스트 예산', 'Modelfile num_ctx(ollamaNumCtx) 또는 OLLAMA_CONTEXT_LENGTH 기준 ×0.78 (compact 최대 16k, large 32k)', '이론상 128k 수치로 인한 프롬프트 초과 방지'],
            ['로컬 기본 타임아웃', 'defaults.localTimeoutMs = 120000 (120초)', 'HDD/저VRAM 환경의 초기 모델 로드 여유 확보'],
            ['Thinking 제어', 'Ollama OpenAI 호환 경로에서 minimal 요청을 reasoning_effort: "none"으로 변환', 'thinking만 하고 본문이 비는 현상 차단'],
          ],
          en: [
            ['Parameter-based tiering', 'Local models <= 9B resolve to Tier 3 (compact); >= 20B with 64k+ context resolve to standard', 'Stops small thinking models from being treated as flagship'],
            ['Effective context budget', 'Uses Modelfile num_ctx (ollamaNumCtx) or OLLAMA_CONTEXT_LENGTH ×0.78 (cap 16k compact / 32k large)', 'Avoids overflowing real KV cache using theoretical 128k limits'],
            ['Local default timeout', 'defaults.localTimeoutMs = 120000 (120s)', 'Gives HDD and low-VRAM hosts room for cold model loads'],
            ['Thinking control', 'Maps minimal effort to reasoning_effort: "none" on Ollama OpenAI-compat requests', 'Prevents reasoning-only empty assistant outputs'],
          ],
        },
      },
      code: {
        label: 'Recommended Ollama host env (low VRAM)',
        content: `OLLAMA_FLASH_ATTENTION=1
OLLAMA_KV_CACHE_TYPE=q8_0
OLLAMA_KEEP_ALIVE=30m
OLLAMA_MODELS=E:\\LLM`,
      },
    },
    {
      heading: { ko: '2. System 1 fast / decision 런타임', en: '2. System 1 fast / decision runtime' },
      bullets: {
        ko: [
          'CompositeDecisionEngine이 SmallLlmDecisionAdapter를 통해 features.decision → specialized.fast 순으로 자동 연결됩니다.',
          'decision 슬롯에 chat 비호환 모델(예: 전용 decision 가중치)이 들어 있으면 자동으로 specialized.fast로 폴백해 generate() 실패를 막습니다.',
          'Doll 하트비트의 proactive 알림 여부 판단(should_ping_user)과 에이전트 루프 적응 판단에 주입됩니다.',
          'semantic-matcher와 프로필 메모리 압축도 specialized.fast 슬롯을 재사용합니다.',
          'CLI(/model list)와 웹 콕핏 모델 라우팅 모달에서 decision 역할을 직접 지정하고 현재 바인딩을 확인할 수 있습니다.',
        ],
        en: [
          'CompositeDecisionEngine wires SmallLlmDecisionAdapter automatically in priority order: features.decision, then specialized.fast.',
          'If the decision slot points to a non-chat model, bootstrap safely falls back to specialized.fast before calling generate().',
          'Injected into Doll heartbeat proactive ping gating (should_ping_user) and adaptive agent-loop decisions.',
          'semantic-matcher and profile memory compaction also reuse the specialized.fast slot.',
          'Inspect and configure the decision role directly in /model list and the Web Cockpit model routing modal.',
        ],
      },
    },
  ],
};
