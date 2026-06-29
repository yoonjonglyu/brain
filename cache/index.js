const logger = require('../log'); // 기존 로거 활용 가정

class CacheManager {
    /**
     * 세션 객체를 받아 워킹 메모리(캐시) 영역을 초기화합니다.
     * @param {Object} session - 하네스 세션 객체
     */
    initCache(session) {
        if (!session.context) {
            session.context = {};
        }

        // 기존 캐시가 없으면 기본 스키마 구조로 할당
        if (!session.context.taskContext) {
            session.context.taskContext = {
                taskGoal: '',
                discoveredAssets: [], // 발견된 전체 파일/자산 리스트
                processedAssets: [],  // 세부 분석/처리가 완료된 자산 리스트
                findings: {}          // 자산별 핵심 분석 결과 요약본 (Key-Value)
            };
            logger.debug(`[CacheManager] Initialized working memory register for session: ${session.sessionId}`);
        }
        return session.context.taskContext;
    }

    /**
     * 현재 캐시 상태를 LLM 프롬프트 상단에 주입할 구조화된 문자열로 빌드합니다.
     * @param {Object} session - 하네스 세션 객체
     * @returns {string} 프롬프트 인젝션용 텍스트
     */
    buildPromptContext(session) {
        const ctx = this.initCache(session);
        if (!ctx.taskGoal && ctx.discoveredAssets.length === 0 && Object.keys(ctx.findings).length === 0) {
            return ''; // 캐시가 완전히 비어있다면 가이드 생략
        }

        return `[HARNESS WORKING MEMORY REGISTER]
- TASK GOAL: ${ctx.taskGoal || 'Not Specified'}
- DISCOVERED ASSETS: [${ctx.discoveredAssets.join(', ')}]
- PROCESSED ASSETS: [${ctx.processedAssets.join(', ')}]
- CURRENT FINDINGS CACHE:
${Object.entries(ctx.findings).length === 0
                ? '  (No findings cached yet)'
                : Object.entries(ctx.findings).map(([key, val]) => `  * ${key}: ${val}`).join('\n')}
--------------------------------------------------
위 Register 상태는 하네스 시스템이 유실 없이 추적 중인 동적 지식 캐시입니다. 
기나긴 과거 툴 로그 원본 대신 이 팩트 요약본을 기준 삼아 작업을 진행하고, 누락된 자산이 있다면 우선순위로 처리하세요.`;
    }

    /**
     * 모델의 출력물(<discovered_assets>, <cache_update>)을 파싱하여 세션 캐시를 동기화합니다.
     * @param {Object} session - 하네스 세션 객체
     * @param {string} modelOutput - LLM이 뱉은 raw 텍스트
     */
    updateCacheFromOutput(session, modelOutput) {
        const ctx = this.initCache(session);

        try {
            // 1. 목표 과제 세팅 (최초 1회 혹은 업데이트용)
            const goalRegex = /<task_goal>([\s\S]*?)<\/task_goal>/i;
            const matchGoal = modelOutput.match(goalRegex);
            if (matchGoal && matchGoal[1].trim()) {
                ctx.taskGoal = matchGoal[1].trim();
            }

            // 2. 발견된 자산 레이어 동기화
            const discoveredRegex = /<discovered_assets>([\s\S]*?)<\/discovered_assets>/i;
            const matchDiscovered = modelOutput.match(discoveredRegex);
            if (matchDiscovered) {
                const assets = matchDiscovered[1].split(',').map(a => a.trim()).filter(Boolean);
                assets.forEach(asset => {
                    if (!ctx.discoveredAssets.includes(asset)) {
                        ctx.discoveredAssets.push(asset);
                        logger.debug(`[CacheManager] New asset discovered and cached: ${asset}`);
                    }
                });
            }

            // 3. 자산별 처리 상태 및 분석 Findings 요약 캐싱
            const summaryRegex = /<cache_update asset="([^"]+)">([\s\S]*?)<\/cache_update>/gi;
            let match;
            while ((match = summaryRegex.exec(modelOutput)) !== null) {
                const [_, assetName, assetFinding] = match;
                const name = assetName.trim();

                ctx.findings[name] = assetFinding.trim();
                if (!ctx.processedAssets.includes(name)) {
                    ctx.processedAssets.push(name);
                    logger.info(`[CacheManager] Asset processed state synchronized: ${name}`);
                }
            }
        } catch (error) {
            logger.error(`[CacheManager Failure] Error parsing model output for cache sync: ${error.message}`);
        }
    }

    /**
     * 최종 목적 달성 여부를 결정론적(Deterministic)으로 검증합니다.
     * @param {Object} session - 하네스 세션 객체
     * @returns {Object} { success: boolean, missing: Array }
     */
    verifyCompleteness(session) {
        const ctx = this.initCache(session);
        const missing = ctx.discoveredAssets.filter(asset => !ctx.processedAssets.includes(asset));
        return {
            success: missing.length === 0,
            missing: missing
        };
    }
}

// 싱글톤 인스턴스로 수출
module.exports = new CacheManager();

const logger = require('../log');

class CacheManager {
    initCache(session) {
        if (!session.context) session.context = {};
        if (!session.context.taskContext) {
            session.context.taskContext = {
                taskGoal: '',
                discoveredAssets: new Set(), // Set으로 변경하여 중복 방지
                processedAssets: new Set(),
                findings: new Map()          // Map으로 변경하여 키-값 관리 최적화
            };
            logger.debug(`[CacheManager] Initialized session: ${session.sessionId}`);
        }
        return session.context.taskContext;
    }

    buildPromptContext(session) {
        const ctx = this.initCache(session);
        if (!ctx.taskGoal && ctx.discoveredAssets.size === 0 && ctx.findings.size === 0) return '';

        const findingsStr = ctx.findings.size === 0
            ? '  (No findings cached yet)'
            : Array.from(ctx.findings.entries()).map(([k, v]) => `  * ${k}: ${v}`).join('\n');

        return `[HARNESS WORKING MEMORY REGISTER]
- TASK GOAL: ${ctx.taskGoal || 'Not Specified'}
- DISCOVERED ASSETS: [${Array.from(ctx.discoveredAssets).join(', ')}]
- PROCESSED ASSETS: [${Array.from(ctx.processedAssets).join(', ')}]
- CURRENT FINDINGS CACHE:
${findingsStr}
--------------------------------------------------
위 Register 상태는 하네스 시스템이 추적 중인 동적 지식 캐시입니다. 팩트 요약본을 기준으로 작업을 진행하세요.`;
    }

    updateCacheFromOutput(session, modelOutput) {
        const ctx = this.initCache(session);

        // 1. 목표 과제
        const goalMatch = modelOutput.match(/<task_goal>([\s\S]*?)<\/task_goal>/i);
        if (goalMatch?.[1]?.trim()) ctx.taskGoal = goalMatch[1].trim();

        // 2. 자산 발견
        const assetMatch = modelOutput.match(/<discovered_assets>([\s\S]*?)<\/discovered_assets>/i);
        if (assetMatch?.[1]) {
            assetMatch[1].split(',').forEach(a => {
                const asset = a.trim();
                if (asset) ctx.discoveredAssets.add(asset);
            });
        }

        // 3. Findings 및 처리 상태
        const summaryRegex = /<cache_update asset="([^"]+)">([\s\S]*?)<\/cache_update>/gi;
        let match;
        while ((match = summaryRegex.exec(modelOutput)) !== null) {
            const [_, name, finding] = match;
            ctx.findings.set(name.trim(), finding.trim());
            ctx.processedAssets.add(name.trim());
        }
    }

    verifyCompleteness(session) {
        const ctx = this.initCache(session);
        const missing = [...ctx.discoveredAssets].filter(asset => !ctx.processedAssets.has(asset));
        return { success: missing.length === 0, missing };
    }
}

module.exports = new CacheManager();