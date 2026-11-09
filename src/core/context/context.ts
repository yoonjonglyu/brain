// core/context.ts
// 세션 컨텍스트의 단일 진실 소스 (Single Source of Truth)
// 세션 context의 모든 읽기/쓰기는 이 모듈을 통해서만 이루어집니다.
// 중복 경로 제거: context.layer + context.cache 로 통합

import { buildContextLayerXml } from '../../protocol/builder';
import type { Session, SessionContext, ContextLayer } from 'types';

export interface ContextCache {
  taskGoal: string;
  discoveredAssets: string[];
  processedAssets: string[];
  findings: Record<string, any>;
  [key: string]: any;
}

export class ContextManager {
  /**
   * 세션의 context 구조를 정규화합니다.
   * 기존 레거시 경로(context_layer, activePlan 등)를 context.layer로 마이그레이션합니다.
   */
  normalize(session: Session): SessionContext {
    if (!session.context) session.context = {};
    const ctx = session.context as any;

    // 새 구조 보장: context.layer
    if (!ctx.layer) {
      ctx.layer = {
        chat_summary: null,
        working_memory: null,
        active_plan: null,
      };
    }

    // 새 구조 보장: context.cache
    if (!ctx.cache) {
      ctx.cache = {
        taskGoal: '',
        discoveredAssets: [],
        processedAssets: [],
        findings: {},
      };
    }

    // 레거시 경로 마이그레이션 (구버전 세션 파일 호환)
    if (ctx.context_layer && !this._layerIsEmpty(ctx.context_layer)) {
      this._mergeLayer(ctx.layer, ctx.context_layer);
    }
    if (ctx.chatSummary && !ctx.layer.chat_summary) {
      ctx.layer.chat_summary = ctx.chatSummary;
    }
    if (ctx.workingMemory && !ctx.layer.working_memory) {
      ctx.layer.working_memory = ctx.workingMemory;
    }
    if (ctx.activePlan && !ctx.layer.active_plan) {
      ctx.layer.active_plan = ctx.activePlan;
    }
    if (ctx.taskContext) {
      this._mergeCacheFromLegacy(ctx.cache, ctx.taskContext);
    }

    // 역할/프로파일/모델 관련 필드명 정규화 (role ← currentRole, model ← activeModel)
    if (!ctx.role) ctx.role = ctx.currentRole || 'developer';
    if (!ctx.model) ctx.model = ctx.activeModel || (require('../../models').defaultModelId || 'gemma-4-26b');
    // 레거시 모델 ID 정규화 (gemma4-26b -> gemma-4-26b)
    if (ctx.model === 'gemma4-26b') ctx.model = 'gemma-4-26b';
    if (ctx.model === 'gemma4-31b') ctx.model = 'gemma-4-31b';
    if (ctx.activeModel === 'gemma4-26b') ctx.activeModel = 'gemma-4-26b';
    if (ctx.activeModel === 'gemma4-31b') ctx.activeModel = 'gemma-4-31b';

    if (ctx.template === undefined) ctx.template = ctx.currentTemplate !== undefined ? ctx.currentTemplate : 'code-edit';
    if (ctx.activeTask === undefined) ctx.activeTask = false;

    // 프로파일 최신 정의 및 런타임 제약조건 동기화 (구 세션 파일의 오래된 tools/skills/standardSkills 잔류 방지)
    if (session.profile?.profileId) {
      try {
        const orchestrator = require('../skills/orchestrator');
        const p = orchestrator.getProfile(session.profile.profileId);
        if (p) {
          ctx.tools = p.tools || p.skills || ctx.tools || [];
          ctx.skills = p.skills || p.tools || ctx.skills || [];
          ctx.standardSkills = p.standardSkills || ctx.standardSkills || [];
          if (session.profile) {
            session.profile.tools = p.tools || p.skills || session.profile.tools;
            session.profile.skills = p.skills || p.tools || session.profile.skills;
            session.profile.standardSkills = p.standardSkills || session.profile.standardSkills;
          }
          if (p.runtime) {
            if (!ctx.runtime) ctx.runtime = {};
            ctx.runtime.maxIterations = p.runtime.maxIterations || 20;
          }
        }
      } catch (_) {}
    }

    return ctx;
  }

  /**
   * 현재 context.layer를 반환합니다.
   */
  getLayer(session: Session): ContextLayer {
    this.normalize(session);
    return session.context.layer!;
  }

  /**
   * 현재 context.cache를 반환합니다.
   */
  getCache(session: Session): ContextCache {
    this.normalize(session);
    return (session.context as any).cache;
  }

  /**
   * 모델 응답의 context_layer 객체를 세션에 반영합니다.
   * 모델이 보낸 값은 항상 최신 상태이므로 덮어씁니다.
   */
  /**
   * 모델 응답의 context_layer 객체를 세션에 반영합니다.
   * [결정론적 상태 머신 보호]: 모델이 active_plan을 환각으로 누락하거나 임의로 스텝을 삭제하지 못하도록
   * 기존 플랜의 완료 상태(done: true)와 미완료 스텝을 안전하게 병합합니다.
   */
  update(session: Session, parsedContextLayer: any): void {
    if (!parsedContextLayer) return;
    this.normalize(session);
    const layer = session.context.layer as any;
    if (parsedContextLayer.chat_summary) layer.chat_summary = parsedContextLayer.chat_summary;
    if (parsedContextLayer.user_answer) layer.user_answer = parsedContextLayer.user_answer;
    if (parsedContextLayer.working_memory) layer.working_memory = parsedContextLayer.working_memory;

    // 플랜 병합: 모델이 보낸 새 플랜이 유효할 때만 기존 완료 상태를 보존하며 병합
    if (parsedContextLayer.active_plan && parsedContextLayer.active_plan.step) {
      const incomingSteps = Array.isArray(parsedContextLayer.active_plan.step)
        ? parsedContextLayer.active_plan.step
        : [parsedContextLayer.active_plan.step];

      if (!layer.active_plan || !Array.isArray(layer.active_plan.step)) {
        layer.active_plan = { step: incomingSteps };
      } else {
        const existingSteps = layer.active_plan.step;
        const merged = incomingSteps.map((newStep: any) => {
          const match = existingSteps.find((e: any) => String(e.id) === String(newStep.id));
          if (match && match.done === true) {
            return { ...newStep, done: true }; // 이미 결정론적으로 완료된 스텝은 번복 불가
          }
          return newStep;
        });
        layer.active_plan = { step: merged };
      }
    }
  }

  /**
   * 결정론적 엔진 레벨에서 플랜 스텝 완료 처리 (State Machine 전이)
   */
  markStepDone(session: Session, stepId: string | number, _resultSummary?: string): boolean {
    this.normalize(session);
    const layer = session.context.layer as any;
    if (!layer.active_plan || !Array.isArray(layer.active_plan.step)) return false;

    const step = layer.active_plan.step.find((s: any) => String(s.id) === String(stepId));
    if (step) {
      step.done = true;
      return true;
    }
    return false;
  }

  /**
   * 태스크 완료(final_response) 후 plan/memory를 초기화합니다.
   * chat_summary는 유지 (대화 맥락 보존).
   */
  clearTask(session: Session): void {
    this.normalize(session);
    const layer = session.context.layer as any;
    layer.active_plan = null;
    layer.working_memory = null;
    // cache도 초기화 (새 태스크 시작 준비)
    (session.context as any).cache = {
      taskGoal: '',
      discoveredAssets: [],
      processedAssets: [],
      findings: {},
    };
  }

  /**
   * /clear 또는 /init 시 전체 컨텍스트를 초기화합니다.
   * 역할/모델/템플릿 설정은 유지합니다.
   */
  reset(session: Session): void {
    this.normalize(session);
    const ctx = session.context as any;
    ctx.layer = {
      chat_summary: null,
      working_memory: null,
      active_plan: null,
    };
    ctx.cache = {
      taskGoal: '',
      discoveredAssets: [],
      processedAssets: [],
      findings: {},
    };
  }

  /**
   * 프롬프트 주입용 context_layer XML을 생성합니다.
   */
  toPromptXml(session: Session, currentUserInput: string = ''): string {
    this.normalize(session);
    const layer = session.context.layer as any;
    const hasContent =
      layer.chat_summary || layer.working_memory || layer.active_plan;
    if (!hasContent && !currentUserInput) return '';
    return buildContextLayerXml(layer, currentUserInput);
  }

  // --- 내부 헬퍼 ---

  _layerIsEmpty(layer: any): boolean {
    if (!layer) return true;
    return (
      !layer.chat_summary &&
      !layer.user_answer &&
      !layer.working_memory &&
      !layer.active_plan
    );
  }

  _mergeLayer(target: any, source: any): void {
    if (source.chat_summary && !target.chat_summary) target.chat_summary = source.chat_summary;
    if (source.user_answer && !target.user_answer) target.user_answer = source.user_answer;
    if (source.working_memory && !target.working_memory) target.working_memory = source.working_memory;
    if (source.active_plan && !target.active_plan) target.active_plan = source.active_plan;
  }

  _mergeCacheFromLegacy(cache: any, taskContext: any): void {
    if (!taskContext) return;
    if (taskContext.taskGoal) cache.taskGoal = taskContext.taskGoal;
    if (Array.isArray(taskContext.discoveredAssets)) {
      cache.discoveredAssets = [...new Set([...cache.discoveredAssets, ...taskContext.discoveredAssets])];
    }
    if (Array.isArray(taskContext.processedAssets)) {
      cache.processedAssets = [...new Set([...cache.processedAssets, ...taskContext.processedAssets])];
    }
    if (taskContext.findings && typeof taskContext.findings === 'object') {
      cache.findings = { ...taskContext.findings, ...cache.findings };
    }
  }
}

const contextManager = new ContextManager();
export default contextManager;
module.exports = contextManager;

