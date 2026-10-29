// core/context.js
// 세션 컨텍스트의 단일 진실 소스 (Single Source of Truth)
// 세션 context의 모든 읽기/쓰기는 이 모듈을 통해서만 이루어집니다.
// 중복 경로 제거: context.layer + context.cache 로 통합

'use strict';
const { buildContextLayerXml } = require('../protocol/builder');

class ContextManager {
  /**
   * 세션의 context 구조를 정규화합니다.
   * 기존 레거시 경로(context_layer, activePlan 등)를 context.layer로 마이그레이션합니다.
   * @param {Object} session
   * @returns {Object} 정규화된 context
   */
  normalize(session) {
    if (!session.context) session.context = {};
    const ctx = session.context;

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

    // 역할/모델 관련 필드명 정규화 (role ← currentRole, model ← activeModel)
    if (!ctx.role) ctx.role = ctx.currentRole || 'coder';
    if (!ctx.model) ctx.model = ctx.activeModel || (require('../models').defaultModelId || 'gemma-4-26b');
    if (ctx.template === undefined) ctx.template = ctx.currentTemplate !== undefined ? ctx.currentTemplate : 'code-edit';
    if (ctx.activeTask === undefined) ctx.activeTask = false;

    // 프로파일 최신 런타임 제약조건 동기화 (구 세션 파일의 오래된 maxIterations 잔류 방지)
    if (session.profile?.profileId) {
      try {
        const orchestrator = require('./orchestrator');
        const p = orchestrator.getProfile(session.profile.profileId);
        if (p?.runtime) {
          if (!ctx.runtime) ctx.runtime = {};
          ctx.runtime.maxIterations = p.runtime.maxIterations || 20;
        }
      } catch (_) {}
    }

    return ctx;
  }

  /**
   * 현재 context.layer를 반환합니다.
   * @param {Object} session
   * @returns {Object}
   */
  getLayer(session) {
    this.normalize(session);
    return session.context.layer;
  }

  /**
   * 현재 context.cache를 반환합니다.
   * @param {Object} session
   * @returns {Object}
   */
  getCache(session) {
    this.normalize(session);
    return session.context.cache;
  }

  /**
   * 모델 응답의 context_layer 객체를 세션에 반영합니다.
   * 모델이 보낸 값은 항상 최신 상태이므로 덮어씁니다.
   * @param {Object} session
   * @param {Object|null} parsedContextLayer - 모델 응답에서 파싱된 context_layer
   */
  update(session, parsedContextLayer) {
    if (!parsedContextLayer) return;
    this.normalize(session);
    const layer = session.context.layer;
    // 모델 응답은 항상 최신이므로 덮어씁니다
    if (parsedContextLayer.chat_summary) layer.chat_summary = parsedContextLayer.chat_summary;
    if (parsedContextLayer.user_answer) layer.user_answer = parsedContextLayer.user_answer;
    if (parsedContextLayer.working_memory) layer.working_memory = parsedContextLayer.working_memory;
    if (parsedContextLayer.active_plan) layer.active_plan = parsedContextLayer.active_plan;
  }

  /**
   * 태스크 완료(final_response) 후 plan/memory를 초기화합니다.
   * chat_summary는 유지 (대화 맥락 보존).
   * @param {Object} session
   */
  clearTask(session) {
    this.normalize(session);
    const layer = session.context.layer;
    layer.active_plan = null;
    layer.working_memory = null;
    // cache도 초기화 (새 태스크 시작 준비)
    session.context.cache = {
      taskGoal: '',
      discoveredAssets: [],
      processedAssets: [],
      findings: {},
    };
  }

  /**
   * /clear 또는 /init 시 전체 컨텍스트를 초기화합니다.
   * 역할/모델/템플릿 설정은 유지합니다.
   * @param {Object} session
   */
  reset(session) {
    this.normalize(session);
    const ctx = session.context;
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
   * @param {Object} session
   * @param {string} currentUserInput - 현재 사용자 입력
   * @returns {string} XML 문자열
   */
  toPromptXml(session, currentUserInput = '') {
    this.normalize(session);
    const layer = session.context.layer;
    // chat_summary가 없고 plan도 없으면 빈 문자열 반환 (첫 턴)
    const hasContent =
      layer.chat_summary || layer.working_memory || layer.active_plan;
    if (!hasContent && !currentUserInput) return '';
    return buildContextLayerXml(layer, currentUserInput);
  }

  // --- 내부 헬퍼 ---

  _layerIsEmpty(layer) {
    if (!layer) return true;
    return (
      !layer.chat_summary &&
      !layer.user_answer &&
      !layer.working_memory &&
      !layer.active_plan
    );
  }

  _mergeLayer(target, source) {
    // 빈 값일 때만 채웁니다. 이미 설정된 값은 덮어쓰지 않습니다.
    if (source.chat_summary && !target.chat_summary) target.chat_summary = source.chat_summary;
    if (source.user_answer && !target.user_answer) target.user_answer = source.user_answer;
    if (source.working_memory && !target.working_memory) target.working_memory = source.working_memory;
    if (source.active_plan && !target.active_plan) target.active_plan = source.active_plan;
  }

  _mergeCacheFromLegacy(cache, taskContext) {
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

const defaultContextManager = new ContextManager();
defaultContextManager.contextManager = defaultContextManager;
defaultContextManager.ContextManager = ContextManager;
module.exports = defaultContextManager;
