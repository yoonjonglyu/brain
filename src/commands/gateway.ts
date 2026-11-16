// src/commands/gateway.ts
// Gateway, Logs, Data & Harness² Slash Commands: /logs, /data, /harness2, /gate

import PATHS from '../infra/paths';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types';

export const logsHandler: SlashCommandHandler = {
  name: 'logs',
  aliases: ['data'],
  description: '로그 및 데이터 디렉토리 현황 조회 및 센서 진단 (/logs [stats|tail|errors|clean|sensor])',
  category: 'tools',
  async execute(args: string[]): Promise<CommandExecutionResult> {
    const dataManager = require('../infra/data-manager').default || require('../infra/data-manager');
    const sub = (args[0] || 'stats').toLowerCase();

    if (sub === 'audit') {
      const count = parseInt(args[1], 10) || 20;
      const auditLogger = require('../infra/audit-logger').default;
      const records = auditLogger.queryRecent(count);
      if (records.length === 0) {
        return {
          output: `🛡️ 기록된 감사 로그(Audit Trail)가 없습니다.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const rows = records
        .map(
          (r: any) =>
            `[${r.timestamp.slice(11, 19)}] [${r.platform}/${r.role}] ${r.userName || r.userId || '-'} -> ${r.actionType}:${r.actionName} (${r.decision})`
        )
        .join('\n');
      return {
        output: `=== 🛡️ 게이트웨이/RBAC 감사 로그 (최근 ${records.length}건) ===\n\n${rows}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'tail') {
      const count = parseInt(args[1], 10) || 15;
      const logs = dataManager.queryLogs({ limit: count });
      if (logs.length === 0) {
        return {
          output: `📋 기록된 로그가 없습니다.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const rows = logs.map((l: any) => `[${l.timestamp.slice(11, 19)}] [${l.level.toUpperCase()}] [${l.category}] ${l.message}`).join('\n');
      return {
        output: `=== 📜 최신 시스템 로그 (최근 ${logs.length}건) ===\n\n${rows}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'errors' || sub === 'error') {
      const sinceMin = parseInt(args[1], 10) || 60;
      const result = dataManager.getRecentErrorRate(sinceMin);
      if (result.errorCount === 0) {
        return {
          output: `✅ 최근 ${sinceMin}분 동안 발생한 에러가 없습니다. (시스템 정상)`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const rows = result.errors.map((e: any, idx: number) => `[${idx + 1}] [${e.timestamp.slice(11, 19)}] [${e.category}] ${e.message}`).join('\n');
      return {
        output: `=== 🚨 최근 ${sinceMin}분간 에러 로그 (${result.errorCount}건) ===\n\n${rows}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'clean' || sub === 'purge') {
      const days = parseInt(args[1], 10) || 7;
      const logClean = dataManager.cleanOldLogs(days);
      const sessionClean = dataManager.cleanOldSessions(days * 2);
      return {
        output: `🧹 [데이터 및 로그 정리 완료]\n` +
          `• ${days}일 이상 경과한 로그 삭제: ${logClean.deletedFiles}개 파일 (${logClean.freedFormatted})\n` +
          `• ${days * 2}일 이상 경과한 세션 삭제: ${sessionClean.deletedFiles}개 파일 (${sessionClean.freedFormatted})\n` +
          `• 확보된 로그 디스크 공간: ${logClean.freedFormatted}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'sensor' || sub === 'probe') {
      const proactiveSensor = require('../modules/tasks').proactiveSensor || require('../modules/tasks');
      const anomalies = await proactiveSensor.probeAnomalies();
      if (anomalies.length === 0) {
        return {
          output: `✅ [선제적 상황 센서 진단] 이상 징후 없음. 모든 시스템이 정상 가동 중입니다.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const rows = anomalies.map((a: any) => `• [${a.severity.toUpperCase()}] ${a.title}\n   └ ${a.summary}\n   👉 조치: ${a.suggestedActions.join(', ')}`).join('\n\n');
      return {
        output: `=== ⚠️ 선제적 상황 센서 감지 결과 (총 ${anomalies.length}건) ===\n\n${rows}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    const stats = dataManager.getStorageStats();
    return {
      output: `=== 📊 Brain 데이터 디렉토리 및 로그 현황 ===\n\n` +
        `• 📁 data 디렉토리 전체 용량: ${stats.totalFormatted}\n` +
        `  ├ 📜 로그 (data/logs):         ${stats.categories.logs.formatted} (${stats.categories.logs.fileCount}개 파일)\n` +
        `  ├ 💾 세션 (data/sessions):     ${stats.categories.sessions.formatted} (${stats.categories.sessions.fileCount}개 파일)\n` +
        `  ├ ⚡ 태스크 (data/tasks):       ${stats.categories.tasks.formatted} (${stats.categories.tasks.fileCount}개 파일)\n` +
        `  ├ 🧠 프로파일 (data/profiles):   ${stats.categories.profiles.formatted} (${stats.categories.profiles.fileCount}개 파일)\n` +
        `  ├ 📖 연대기 (data/agent):       ${stats.categories.agent?.formatted || '0 B'} (${stats.categories.agent?.fileCount || 0}개 파일)\n` +
        `  ├ 🛡️ 게이트웨이 (data/gateway):  ${stats.categories.gateway?.formatted || '0 B'} (${stats.categories.gateway?.fileCount || 0}개 파일)\n` +
        `  └ 📚 지식 (domain_library):     ${stats.categories.domainLibrary.formatted} (${stats.categories.domainLibrary.fileCount}개 파일)\n\n` +
        `👉 최신 로그 확인: /logs tail [개수]\n` +
        `👉 최근 에러 확인: /logs errors [분]\n` +
        `👉 오래된 데이터 정리: /logs clean [일수 (기본 7일)]\n` +
        `👉 선제적 상황 진단: /logs sensor`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export const harness2Handler: SlashCommandHandler = {
  name: 'harness2',
  description: 'Google Research Harness² 2단계 재귀 하네싱 상태 및 도메인 지식 라이브러리 (/harness2 [status|domains|guidance|reflect])',
  category: 'system',
  async execute(args: string[]): Promise<CommandExecutionResult> {
    const sub = (args[0] || 'status').toLowerCase();
    const domainLib = require('../core/memory/domain-library');

    if (sub === 'domains' || sub === 'list') {
      const domains = Array.from(domainLib.cache.keys());
      return {
        output: `=== Harness² Domain Library ===\n` +
          (domains.length > 0 ? domains.map(d => `• [${d}]: ${domainLib.getDomainGuidance(d).length}개 교훈 축적`).join('\n') : '축적된 도메인이 없습니다.\n') +
          `\n조회: /harness2 guidance <도메인명>`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'guidance') {
      const domain = args[1] || 'general';
      const guidance = domainLib.getDomainGuidance(domain, 10);
      return {
        output: `=== Harness² Guidance for [${domain}] ===\n` +
          (guidance.length > 0 ? guidance.map((g: any, idx: number) => `${idx + 1}. ${g}`).join('\n') : '해당 도메인에 등록된 교훈이 없습니다.'),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'reflect') {
      const text = args.slice(1).join(' ');
      const parts = text.split('|');
      const domain = parts.length > 1 ? parts[0].trim() : 'general';
      const lesson = parts.length > 1 ? parts.slice(1).join('|').trim() : text.trim();

      if (!lesson) {
        return {
          output: `사용법: /harness2 reflect <도메인> | <기록할 성공 패턴 및 교훈>`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      domainLib.reflect({
        taskPrompt: lesson,
        resultOutput: 'Manual user reflection registered.',
        success: true,
        domain,
      });

      return {
        output: `✅ [Harness² Reflection] 도메인 [${domain}] 라이브러리에 교훈이 영속 저장되었습니다.\n• 내용: ${lesson}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    const domainCount = domainLib.cache.size;
    return {
      output: `=== Google Research Harness² Architecture Status ===\n` +
        `• 8대 컴포넌트(c1..c8): 지원 활성화 (Omitted-is-Inherited 차분 상속)\n` +
        `• Task-Level Recursion: Propose-Probe-Compose (PPC) 대조 기반 정제 엔진 가동\n` +
        `• Harnessing-Level: Experience Reflector & Domain Library (${domainCount}개 도메인 로드됨)\n\n` +
        `사용 가능한 하위 명령어:\n` +
        `• /harness2 domains       - 축적된 도메인 목록\n` +
        `• /harness2 guidance <명> - 특정 도메인의 실증 교훈 조회\n` +
        `• /harness2 reflect <명>|<내용> - 도메인 교훈 수동 등록`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export const gateHandler: SlashCommandHandler = {
  name: 'gate',
  description: '배포 게이트 및 게이트웨이 파이프라인 제어 (/gate [list|status <id>|delete <id>])',
  category: 'system',
  async execute(args: string[]): Promise<CommandExecutionResult> {
    const GateStoreMod = require('../gateway/gateStore');
    const GateStore = GateStoreMod.GateStore || GateStoreMod.default || GateStoreMod;
    const store = new GateStore({ dataDir: PATHS.gateway });
    try {
      const sub = (args[0] || 'list').toLowerCase();
      if (sub === 'list' || sub === 'ls') {
        const statusFilter = args[1] ? args[1].toLowerCase() : undefined;
        const gates = store.list(statusFilter);
        if (gates.length === 0) {
          return { output: 'No gates found.', stats: { apiCalls: 0, tokens: 0 } };
        }
        const rows = gates
          .map((g: any) => `• ${g.gateId} [${g.status}] - ${g.pipelineName || '-'}/${g.stageName || '-'}`)
          .join('\n');
        return {
          output: `=== 🚦 Harness Deployment Gates (${gates.length}) ===\n${rows}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      if (sub === 'status' || sub === 'info') {
        const gateId = args[1];
        if (!gateId) {
          return { output: 'Usage: /gate status <gateId>', stats: { apiCalls: 0, tokens: 0 } };
        }
        try {
          const gate = store.read(gateId);
          return {
            output: `Gate [${gateId}] Status: ${gate.status}\n• Pipeline: ${gate.pipelineName || '-'} / Stage: ${gate.stageName || '-'}\n• Updated: ${gate.updatedAt || '-'}`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        } catch {
          return { output: `Gate ${gateId} not found.`, stats: { apiCalls: 0, tokens: 0 } };
        }
      }

      if (sub === 'delete' || sub === 'del') {
        const gateId = args[1];
        if (!gateId) {
          return { output: 'Usage: /gate delete <gateId>', stats: { apiCalls: 0, tokens: 0 } };
        }
        const deleted = store.delete(gateId);
        return {
          output: deleted ? `🗑️ Gate [${gateId}] deleted.` : `Gate ${gateId} not found.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      return {
        output: 'Usage: /gate [list|status <id>|delete <id>]',
        stats: { apiCalls: 0, tokens: 0 },
      };
    } finally {
      store.close();
    }
  },
};

