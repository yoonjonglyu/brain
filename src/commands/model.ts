// src/commands/model.ts
// Model & API Key Slash Commands: /key, /model, /preset

import config from '../infra/config';
import modelManager from '../models';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types';

export const keyHandler: SlashCommandHandler = {
  name: 'key',
  description: 'API 키 현황 조회 및 간편 등록 (/key [provider|no] [apiKey])',
  category: 'model',
  async execute(args: string[]): Promise<CommandExecutionResult> {
    const provider = args[0];
    const keyVal = args[1];

    const providers = [
      { no: 1, id: 'gemini', name: 'Google Gemini', env: 'GEMINI_API_KEY' },
      { no: 2, id: 'openai', name: 'OpenAI', env: 'OPENAI_API_KEY' },
      { no: 3, id: 'openrouter', name: 'OpenRouter', env: 'OPENROUTER_API_KEY' },
      { no: 4, id: 'anthropic', name: 'Anthropic', env: 'ANTHROPIC_API_KEY' },
      { no: 5, id: 'nvidia', name: 'NVIDIA NIM', env: 'NVIDIA_API_KEY' },
      { no: 6, id: 'telegram', name: 'Telegram Bot', env: 'TELEGRAM_BOT_TOKEN' },
    ];

    if (!provider) {
      const rows = providers.map((p) => {
        const val = process.env[p.env];
        const status = val ? `✅ 등록됨 (${val.slice(0, 4)}...${val.slice(-3)})` : '❌ 미등록';
        return `[${p.no}] ${p.name.padEnd(14)} (${p.env.padEnd(20)}): ${status}`;
      }).join('\n');

      return {
        output: `=== 🔑 API 키 현황 및 간편 등록 ===\n${rows}\n\n` +
          `👉 간편 등록 방법: /key <번호 또는 이름> <내API키>\n` +
          `예시: /key 1 AIzaSy... (Gemini 키 등록)\n` +
          `예시: /key 3 sk-or-... (OpenRouter 키 등록)`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (!keyVal) {
      return {
        output: `사용법: /key <번호 또는 제공업체> <API키>\n예시: /key 1 AIzaSy...\n현황 확인: /key`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    try {
      const res = config.setApiKey(provider, keyVal);
      return {
        output: `✅ [API Key 저장 완료] 프로바이더 '${res.provider}' 키가 .env(${res.envKey})에 안전하게 저장되었습니다!`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    } catch (err: any) {
      return { output: `❌ API 키 설정 실패: ${err.message}`, stats: { apiCalls: 0, tokens: 0 } };
    }
  },
};

export const modelHandler: SlashCommandHandler = {
  name: 'model',
  aliases: ['preset'],
  description: 'AI 모델 목록 조회, 즉시 변경 및 3단계 파이프라인 관리',
  category: 'model',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    const rawCmd = (ctx.rawInput.trim().split(/\s+/)[0] || '').toLowerCase();
    const session = ctx.session;
    const runner = ctx.runner;

    if (rawCmd === '/preset') {
      return runner.handleSlashCommand(session, `/setup 1 ${args.join(' ')}`);
    }

    const sub = (args[0] || '').toLowerCase();
    const allModelIds = Array.from(modelManager.models.keys());
    const active = modelManager.activeModelId;
    const defaultId = modelManager.defaultModelId;

    if (sub === 'preset') {
      return runner.handleSlashCommand(session, `/setup 1 ${args.slice(1).join(' ')}`);
    }

    if (!sub || sub === 'list') {
      const listText = allModelIds.map((m, idx) => {
        const isAct = m === active ? ' ⭐ [현재 활성]' : '';
        const isDef = m === defaultId ? ' [기본]' : '';
        const meta = (modelManager.modelSettings as any)[m];
        const ep = meta?.endpoint ? `[${meta.endpoint}]` : '[custom]';
        return `[${idx + 1}] ${m.padEnd(28)} ${ep.padEnd(12)} (Ctx: ${meta?.contextWindow || 32768})${isDef}${isAct}`;
      }).join('\n');
      return {
        output: `=== 🤖 AI 모델 목록 (번호로 즉시 변경 가능) ===\n${listText}\n\n` +
          `👉 번호로 간편 변경: /model <번호> (예: /model 2)\n` +
          `👉 추천 모델 프리셋 추가: /model preset (또는 /setup 1)\n` +
          `👉 고급 커스텀 수동 등록: /model add <id> <endpoint> <modelName>`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    // 번호로 모델 변경 (예: /model 1, /model 2)
    if (/^\d+$/.test(sub)) {
      const idx = parseInt(sub, 10) - 1;
      if (idx >= 0 && idx < allModelIds.length) {
        const target = allModelIds[idx];
        modelManager.setActiveModel(target);
        if (!session.context) session.context = {};
        session.context.model = target;
        session.context.activeModel = target;
        return { output: `✅ 활성 모델이 [${idx + 1}] '${target}'(으)로 변경되었습니다.`, stats: { apiCalls: 0, tokens: 0 } };
      } else {
        return { output: `❌ 유효하지 않은 모델 번호입니다: ${sub} (1..${allModelIds.length} 중 선택)`, stats: { apiCalls: 0, tokens: 0 } };
      }
    }

    if (sub === 'pipeline' || sub === 'stages') {
      const pipelineArg = args[1];
      const stages = modelManager.getStageModels ? modelManager.getStageModels() : { planner: defaultId, worker: active, verifier: defaultId };

      if (!pipelineArg) {
        const presets = modelManager.getPipelinePresets ? modelManager.getPipelinePresets() : [];
        const presetRows = presets.map((p, idx) => `  [${idx + 1}] ${p.name.padEnd(16)}: ${p.desc}`).join('\n');

        return {
          output: `=== 🏗️ 3단계 작업 모델 파이프라인 (Plan ➡️ Work ➡️ Verify) ===\n` +
            `현재 구성:\n` +
            `• 📋 [1단계] 작업설계 (Planner):  ${stages.planner} (요구분석, 스텝기획, 검증기준)\n` +
            `• 🔨 [2단계] 작업수행 (Worker):   ${stages.worker}  (도구호출, 파일수정, 코드구현)\n` +
            `• 🔍 [3단계] 결과검증 (Verifier): ${stages.verifier}(품질테스트, 결함/회귀검증)\n\n` +
            `👉 파이프라인 프리셋 간편 선택: /model pipeline <1..${presets.length}>\n${presetRows}\n\n` +
            `👉 개별 역할 모델 변경:\n` +
            `• /model role plan <modelId>\n` +
            `• /model role work <modelId>\n` +
            `• /model role verify <modelId>`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      try {
        const applied = modelManager.applyPipelinePreset(pipelineArg);
        const newStages = modelManager.getStageModels();
        if (!session.context) session.context = {};
        session.context.model = newStages.worker;
        session.context.activeModel = newStages.worker;

        return {
          output: `✅ [3단계 파이프라인 적용 완료] '${applied.name}' 프리셋이 활성화되었습니다!\n` +
            `• 📋 설계 (Planner) : ${newStages.planner}\n` +
            `• 🔨 수행 (Worker)  : ${newStages.worker}\n` +
            `• 🔍 검증 (Verifier): ${newStages.verifier}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } catch (err: any) {
        return { output: `❌ 파이프라인 적용 실패: ${err.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
    }

    if (sub === 'role') {
      const roleTarget = args[1];
      const targetModel = args[2];
      if (!roleTarget || !targetModel) {
        return {
          output: `사용법: /model role <plan|work|verify> <modelId>\n예시: /model role plan gemini-2.5-pro\n현재 파이프라인 확인: /model pipeline`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      try {
        const res = modelManager.setStageModel(roleTarget, targetModel);
        return {
          output: `✅ [역할 모델 변경 완료] '${res.stage}' 역할에 모델 '${res.modelId}'가 할당되었습니다.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } catch (err: any) {
        return { output: `❌ 역할 모델 변경 실패: ${err.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
    }

    if (sub === 'specialize' || sub === 'specialized' || sub === 'task') {
      const category = args[1];
      const targetModel = args[2];
      const spec: any = modelManager.getSpecializedModels ? modelManager.getSpecializedModels() : {};

      if (!category) {
        return {
          output: `=== 🎯 작업 특화 모델 설정 (Specialized Task Models) ===\n` +
            `• 🖼️ 이미지/비전 (image)    : ${spec.image || '(기본 모델)'} (멀티모달 이미지 분석, 스크린샷 판독)\n` +
            `• 💻 정밀 코딩   (coding)   : ${spec.coding || '(기본 모델)'} (대규모 리팩토링 및 아키텍처 코딩)\n` +
            `• 🧠 심층 추론   (reasoning): ${spec.reasoning || '(기본 모델)'} (알고리즘, 복잡한 논리/수학 추론)\n` +
            `• ⚡ 초고속 요약 (fast)     : ${spec.fast || '(기본 모델)'} (경량 응답, 요약, 초고속 처리)\n` +
            `• 🎨 3D/블렌더   (blender)  : ${spec.blender || '(기본 모델)'} (3D 에셋 생성 및 파이썬 스크립팅)\n\n` +
            `👉 변경 방법: /model specialize <작업명> <모델ID>\n` +
            `예시: /model specialize image gemini-2.5-flash\n` +
            `예시: /model specialize coding claude-3-7-sonnet\n\n` +
            `💡 평소에는 기본 모델로 가볍게 실행되며, 이미지 질문이나 [image], [coding], [reasoning] 태그 사용 시 해당 특화 모델로 자동 라우팅됩니다.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      if (!targetModel) {
        return {
          output: `사용법: /model specialize <image|coding|reasoning|fast|blender> <modelId>\n현재 특화 모델 확인: /model specialize`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      try {
        const res = modelManager.setSpecializedModel(category, targetModel);
        return {
          output: `✅ [특화 모델 설정 완료] '${res.category}' 작업에 모델 '${res.modelId}'가 할당되었습니다!`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } catch (err: any) {
        return { output: `❌ 특화 모델 설정 실패: ${err.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
    }

    if (sub === 'use') {
      const target = args[1];
      if (!target) return { output: '사용법: /model use <modelId>', stats: { apiCalls: 0, tokens: 0 } };
      if (!allModelIds.includes(target)) {
        return { output: `❌ 등록되지 않은 모델입니다: ${target}\n사용 가능한 모델: [${allModelIds.join(', ')}]`, stats: { apiCalls: 0, tokens: 0 } };
      }
      modelManager.setActiveModel(target);
      if (!session.context) session.context = {};
      session.context.model = target;
      session.context.activeModel = target;
      return { output: `✅ 활성 모델이 '${target}'(으)로 변경되었습니다.`, stats: { apiCalls: 0, tokens: 0 } };
    }

    if (sub === 'default') {
      const target = args[1];
      if (!target) return { output: `현재 기본 모델: [${defaultId}]\n사용법: /model default <modelId>`, stats: { apiCalls: 0, tokens: 0 } };
      try {
        modelManager.setDefaultModel(target);
        return { output: `✅ 시스템 기본 모델이 '${target}'(으)로 영구 변경되었습니다.`, stats: { apiCalls: 0, tokens: 0 } };
      } catch (err: any) {
        return { output: `❌ 기본 모델 변경 실패: ${err.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
    }

    if (sub === 'add') {
      const [_, id, endpoint, modelName, ctxWin, fallback] = args;
      if (!id || !endpoint || !modelName) {
        return {
          output: `사용법: /model add <id> <endpoint> <modelName> [contextWindow] [fallback]\n사용 가능한 엔드포인트: [${Object.keys(modelManager.endpoints || {}).join(', ')}]`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      try {
        const added = modelManager.addModel(id, {
          endpoint,
          modelName,
          contextWindow: ctxWin ? parseInt(ctxWin, 10) : 128000,
          fallback: fallback || undefined,
        });
        return {
          output: `✅ 모델 [${id}] 등록 완료 및 영구 저장되었습니다.\n• Endpoint: ${added.endpoint}\n• ModelName: ${added.modelName}\n• ContextWindow: ${added.contextWindow}\n• Fallback: ${added.fallback}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } catch (err: any) {
        return { output: `❌ 모델 등록 실패: ${err.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
    }

    if (sub === 'remove' || sub === 'rm' || sub === 'delete' || sub === 'del') {
      const target = args[1];
      if (!target) return { output: '사용법: /model remove <modelId>', stats: { apiCalls: 0, tokens: 0 } };
      try {
        modelManager.removeModel(target);
        return { output: `🗑️ 모델 [${target}]가 레지스트리에서 완전히 삭제되었습니다.`, stats: { apiCalls: 0, tokens: 0 } };
      } catch (err: any) {
        return { output: `❌ 모델 삭제 실패: ${err.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
    }

    if (sub === 'info') {
      const target = args[1] || active;
      const info = modelManager.getModelInfo(target);
      if (!info) return { output: `❌ 모델 [${target}] 정보를 찾을 수 없습니다.`, stats: { apiCalls: 0, tokens: 0 } };
      return {
        output: `=== Model Info: [${target}] ===\n` +
          `• Endpoint: ${info.endpoint || 'N/A'}\n` +
          `• ModelName: ${info.modelName || target}\n` +
          `• Tier: ${info.tier || 2}\n` +
          `• Temperature: ${info.temperature ?? 0.7}\n` +
          `• ContextWindow: ${info.contextWindow || 32768}\n` +
          `• Fallback: ${info.fallback || 'none'}\n` +
          (info.pricing ? `• Pricing: Input $${info.pricing.inputPer1M}/1M, Output $${info.pricing.outputPer1M}/1M` : ''),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    // 단축 변경: /model <id>
    const target = args[0];
    if (allModelIds.includes(target)) {
      modelManager.setActiveModel(target);
      if (!session.context) session.context = {};
      session.context.model = target;
      session.context.activeModel = target;
      return {
        output: `✅ 활성 모델이 '${target}'(으)로 변경되었습니다.`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    } else {
      return {
        output: `❌ 등록되지 않은 모델입니다: ${target}\n사용 가능한 모델: [${allModelIds.join(', ')}]`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }
  },
};

