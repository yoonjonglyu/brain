// src/commands/task.ts
// Task & Automation Slash Commands: /approve, /reject, /tasks, /task, /briefing, /cron, /goal, /project

import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types';

export const approveHandler: SlashCommandHandler = {
  name: 'approve',
  aliases: ['reject'],
  description: 'HITL 고위험(Tier 4) 작업 승인 또는 거절 (/approve [사유] | /reject [사유])',
  category: 'task',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    const rawCmd = (ctx.rawInput.trim().split(/\s+/)[0] || '').toLowerCase();
    const session = ctx.session;
    const runner = ctx.runner;

    if (!session.interrupted || !session.interrupted.interruptId) {
      return { output: '대기 중인 Tier 4 승인 요청이 없습니다.', stats: { apiCalls: 0, tokens: 0 } };
    }
    const isApproved = rawCmd === '/approve';
    return runner.resume(session, session.interrupted.interruptId, isApproved, args.join(' '));
  },
};

export const tasksHandler: SlashCommandHandler = {
  name: 'tasks',
  description: '24/7 비서 백그라운드 태스크 큐 현황 조회 (/tasks [all|pending|running|completed|failed])',
  category: 'task',
  async execute(args: string[]): Promise<CommandExecutionResult> {
    const assistant = require('../modules/tasks').default || require('../modules/tasks');
    const status = assistant.getStatus();
    const filterStatus = args[0] ? args[0].toLowerCase() : null;
    const allTasks = assistant.listTasks(filterStatus && filterStatus !== 'all' ? { status: filterStatus } : {});
    const list = allTasks.slice(0, 15);
    const rows = list.map((t: any) => `• [${t.status.toUpperCase()}] (${t.priority}) ${t.title}\n   └ ID: ${t.id}`).join('\n');
    return {
      output: `=== 24/7 비서 태스크 현황 (Assistant Task Queue)${filterStatus ? ` (${filterStatus})` : ''} ===\n` +
        `• Worker Status: ${status.workerRunning ? '🟢 Running' : '⚪ Idle'}\n` +
        `• Pending: ${status.pending} | Running: ${status.running} | Completed: ${status.completed} | Failed: ${status.failed}\n\n` +
        `[Task List (${list.length} of ${allTasks.length} shown)]\n${rows || 'No tasks in this status.'}\n\n` +
        `Commands: /task <title> | <prompt> (enqueue) | /task cancel <id> | /task delete <id> | /task clear`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export const taskHandler: SlashCommandHandler = {
  name: 'task',
  description: '24/7 비서 백그라운드 업무 등록, 상태 확인, 중지 및 관리 (/task [add|status|run|cancel|delete|clear])',
  category: 'task',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    const assistant = require('../modules/tasks').default || require('../modules/tasks');
    const session = ctx.session;
    const runner = ctx.runner;
    const sub = (args[0] || '').toLowerCase();

    if (sub === 'list' || sub === 'ls') {
      const filterArg = args[1] ? ` ${args[1]}` : '';
      return runner.handleSlashCommand(session, `/tasks${filterArg}`);
    }

    if (sub === 'status' || sub === 'info' || sub === 'get') {
      const targetId = args[1];
      if (!targetId) {
        return {
          output: `사용법: /task status <taskId>\n전체 태스크 현황 조회: /tasks`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const task = assistant.getTask(targetId);
      if (!task) {
        return {
          output: `❌ 태스크 [${targetId}]를 찾을 수 없습니다. (/tasks 로 목록 확인)`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const lines = [
        `=== 📋 태스크 상세 정보 [${task.id}] ===`,
        `• 제목: ${task.title}`,
        `• 상태: ${task.status.toUpperCase()}${task.metadata?.interrupted ? ' (⚠️ HITL 승인 대기 중)' : ''}`,
        `• 우선순위: ${task.priority} | 프로파일: ${task.profileId}`,
        `• 크론 표현식: ${task.cron || '(단발성 태스크)'}`,
        `• 예정 시각: ${task.scheduledAt || '-'}`,
        `• 시작 시각: ${task.startedAt || '-'} | 종료 시각: ${task.finishedAt || '-'}`,
        `• 프롬프트: ${task.prompt}`,
      ];
      if (task.error) lines.push(`• 오류: ${task.error}`);
      if (task.result) lines.push(`\n[최근 실행 결과]\n${String(task.result).slice(0, 600)}`);
      return {
        output: lines.join('\n'),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'run' || sub === 'trigger' || sub === 'retry') {
      const targetId = args[1];
      if (!targetId) {
        return {
          output: `사용법: /task run <taskId>\n등록된 태스크 확인: /tasks`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const task = assistant.getTask(targetId);
      if (!task) {
        return {
          output: `❌ 태스크 [${targetId}]를 찾을 수 없습니다. (/tasks 로 목록 확인)`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      if (task.status === 'running') {
        return {
          output: `⚠️ 태스크 [${task.id}] ("${task.title}")는 이미 실행 중입니다.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      task.status = 'pending';
      task.error = null;
      task.scheduledAt = new Date().toISOString();
      if (task.metadata?.interrupted) {
        delete task.metadata.interrupted;
        delete task.metadata.interruptId;
      }
      assistant.store.saveTask(task);
      const execRes = await assistant.executeTask(task);
      return {
        output: `🚀 [태스크 즉시 실행 완료] [${task.id}] "${task.title}" (상태: ${task.status.toUpperCase()})\n\n${execRes?.output || task.error || '(출력 없음)'}`,
        stats: execRes?.stats || { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'cancel' || sub === 'stop') {
      const targetId = args[1];
      if (!targetId) {
        return {
          output: `사용법: /task cancel <taskId> 또는 /task stop <taskId>\n등록된 태스크 확인: /tasks`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const task = assistant.cancelTask(targetId, args.slice(2).join(' ') || '사용자 요청으로 취소됨');
      if (task) {
        return {
          output: `🛑 [태스크 중지/취소 완료] 태스크 [${task.id}] ("${task.title}")의 실행이 중지되고 취소(cancelled)되었습니다.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } else {
        return {
          output: `❌ 태스크 [${targetId}]를 찾을 수 없습니다. (/tasks 로 목록 확인)`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
    }

    if (sub === 'delete' || sub === 'del' || sub === 'remove' || sub === 'rm') {
      const targetId = args[1];
      if (!targetId) {
        return {
          output: `사용법: /task delete <taskId>\n등록된 태스크 확인: /tasks`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const deleted = assistant.deleteTask(targetId);
      if (deleted) {
        return {
          output: `🗑️ [태스크 영구 삭제 완료] 태스크 [${deleted.id}] ("${deleted.title}")가 큐에서 완전히 삭제되었습니다.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } else {
        return {
          output: `❌ 태스크 [${targetId}]를 찾을 수 없습니다. (/tasks 로 목록 확인)`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
    }

    if (sub === 'clear' || sub === 'clean' || sub === 'purge') {
      const count = assistant.clearTasks(['completed', 'cancelled', 'failed']);
      return {
        output: `🧹 [태스크 정리 완료] 완료/취소/실패된 태스크 ${count}개가 큐에서 정리되었습니다.`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'worktrees' || sub === 'worktree' || sub === 'wt') {
      const { default: worktreeManager } = await import('../core/sandbox/worktree');
      const wts = await worktreeManager.listSubagentWorktrees(process.cwd());
      if (wts.length === 0) {
        return {
          output: `ℹ️ 현재 활성화된 서브에이전트 격리 워크트리가 없습니다.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const listStr = wts.map((w, idx) => `[${idx + 1}] ${w.branch}\n   └ Path: ${w.path}\n   └ HEAD: ${w.head.substring(0, 7)}`).join('\n');
      return {
        output: `=== 🌿 격리 서브에이전트 워크트리 목록 ===\n${listStr}\n\n👉 워크트리 브랜치 병합: /task merge <branch>`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'merge') {
      const targetBranch = args[1];
      if (!targetBranch) {
        return {
          output: `사용법: /task merge <branch> (예: /task merge brain-subagent/subagent-123)`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const { default: worktreeManager } = await import('../core/sandbox/worktree');
      const res = await worktreeManager.mergeSubagentWorktree(process.cwd(), targetBranch);
      return {
        output: res.success ? `✅ ${res.message}` : `❌ 병합 실패: ${res.message}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    const rawArgs = sub === 'add' ? args.slice(1) : args;
    const rest = rawArgs.join(' ').trim();
    if (!rest) {
      return {
        output: `=== 24/7 비서 태스크 명령어 안내 ===\n` +
          `• 등록: /task <태스크 제목> | <실행할 프롬프트> (또는 /task add ...)\n` +
          `• 상세 조회: /task status <taskId>\n` +
          `• 즉시 실행: /task run <taskId>\n` +
          `• 중지/취소: /task cancel <taskId> 또는 /task stop <taskId>\n` +
          `• 삭제: /task delete <taskId>\n` +
          `• 일괄 정리: /task clear (완료/취소 항목 일괄 삭제)\n` +
          `• 서브에이전트 워크트리: /task worktrees | /task merge <branch>\n` +
          `• 현황 조회: /tasks`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    const parts = rest.split('|');
    const title = parts[0].trim();
    const prompt = parts.length > 1 ? parts.slice(1).join('|').trim() : title;
    const currentProfile = session.profile?.profileId || 'developer';

    const task = assistant.enqueueTask({
      title,
      prompt,
      profileId: currentProfile,
      priority: 'high',
    });

    return {
      output: `📋 [비서 업무 접수 완료] 태스크가 큐에 등록되었습니다.\n• ID: ${task.id}\n• 제목: ${task.title}\n• 프로파일: ${task.profileId}\n• 우선순위: ${task.priority}\n\n백그라운드에서 순차적으로 자율 실행됩니다. 현황: /tasks | 상세: /task status ${task.id} | 중지: /task cancel ${task.id}`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export const briefingHandler: SlashCommandHandler = {
  name: 'briefing',
  description: '최근 24/7 비서 업무 완료 브리핑 요약 조회',
  category: 'task',
  async execute(): Promise<CommandExecutionResult> {
    const assistant = require('../modules/tasks').default || require('../modules/tasks');
    const briefings = assistant.getBriefings(5);
    if (briefings.length === 0) {
      return {
        output: `📋 등록된 비서 업무 브리핑 내역이 없습니다.`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }
    const list = briefings.map((b: any) => `• [${b.timestamp.slice(11, 19)}] ${b.title} (${b.status}): ${b.summary.slice(0, 120)}... (🪙 ${b.tokens} tokens)`).join('\n');
    return {
      output: `=== 24/7 비서 업무 완료 브리핑 ===\n${list}`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export const cronHandler: SlashCommandHandler = {
  name: 'cron',
  description: '24/7 정기 크론잡 스케줄링 관리 (/cron [list|add|remove|pause|resume|run])',
  category: 'task',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    const assistant = require('../modules/tasks').default || require('../modules/tasks');
    const { isValidCron, getNextCronOccurrence, formatNextRun } = require('../infra/cron-utils');
    const sub = (args[0] || '').toLowerCase();
    const session = ctx.session;
    const flags = ctx.flags || {};

    if (sub === 'remove' || sub === 'del' || sub === 'cancel') {
      const targetId = args.slice(1).join(' ').trim();
      if (!targetId) {
        return {
          output: `사용법: /cron remove <cronId 또는 이름>\n등록된 크론잡 확인: /cron list`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const removed = assistant.removeCronJob(targetId);
      if (removed) {
        return {
          output: `🛑 [크론잡 해제 완료] 크론잡 [${removed.id}] ("${removed.title}")이 해제되었습니다.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } else {
        return {
          output: `❌ 크론잡 '${targetId}'를 찾을 수 없습니다. (/cron list 로 확인)`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
    }

    if (sub === 'pause') {
      const targetId = args.slice(1).join(' ').trim();
      if (!targetId) {
        return {
          output: `사용법: /cron pause <cronId 또는 이름>`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const paused = assistant.pauseCronJob(targetId);
      if (paused) {
        return {
          output: `⏸️ [크론잡 일시중지 완료] 크론잡 [${paused.id}] ("${paused.title}")이 일시중지되었습니다.\n재개하려면: /cron resume ${paused.id}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } else {
        return {
          output: `❌ 크론잡 '${targetId}'를 찾을 수 없습니다.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
    }

    if (sub === 'resume' || sub === 'unpause') {
      const targetId = args.slice(1).join(' ').trim();
      if (!targetId) {
        return {
          output: `사용법: /cron resume <cronId 또는 이름>`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const resumed = assistant.resumeCronJob(targetId);
      if (resumed) {
        return {
          output: `▶️ [크론잡 재개 완료] 크론잡 [${resumed.id}] ("${resumed.title}")이 재개되었습니다.\n다음 예정 실행: ${resumed.scheduledAt}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } else {
        return {
          output: `❌ 크론잡 '${targetId}'를 찾을 수 없습니다.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
    }

    if (sub === 'run' || sub === 'trigger') {
      const targetId = args.slice(1).join(' ').trim();
      if (!targetId) {
        return {
          output: `사용법: /cron run <cronId 또는 이름>`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      try {
        const res = await assistant.triggerCronJob(targetId);
        return {
          output: `⚡ [크론잡 수동 실행 완료] '${targetId}' 결과:\n${typeof res?.output === 'string' ? res.output : JSON.stringify(res, null, 2)}`,
          stats: { apiCalls: 1, tokens: res?.stats?.tokens || 0 },
        };
      } catch (err: any) {
        return {
          output: `❌ 크론잡 수동 실행 실패: ${err.message}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
    }

    if (sub === 'add') {
      const bodyArgs = args.slice(1);
      let schedule = '';
      let restTokens: string[] = [];

      // 1. FlagParser.tokenize()로 따옴표가 이미 풀린 단일 토큰 스케줄(@daily, "0 8 * * *" 등) 우선 인식
      if (bodyArgs.length >= 1 && isValidCron(bodyArgs[0])) {
        schedule = bodyArgs[0].trim();
        restTokens = bodyArgs.slice(1);
      } else if (bodyArgs.length >= 5) {
        // 2. 따옴표 없이 5개 필드를 공백으로 분리해 입력한 경우 폴백
        const fiveFieldCandidate = bodyArgs.slice(0, 5).join(' ');
        if (isValidCron(fiveFieldCandidate)) {
          schedule = fiveFieldCandidate;
          restTokens = bodyArgs.slice(5);
        }
      }

      if (!schedule) {
        return {
          output: `사용법: /cron add "<5필드 또는 @alias>" <이름> [| <프롬프트>] [--deliver telegram|slack|discord|local] [--tz Asia/Seoul] [--catch-up skip|run_once] [--no-agent] [--script cmd]\n예시: /cron add "@daily" "모닝 브리핑" | "오늘 작업 계획 요약" --deliver slack`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      const restAfterSchedule = restTokens.join(' ').trim();
      const pipeParts = restAfterSchedule.split('|');
      const name = pipeParts[0].trim() || `Cron-${schedule}`;
      const prompt = pipeParts.length > 1 ? pipeParts.slice(1).join('|').trim() : name;

      // 동적 배달 대상 추론: 명시적 --deliver(단, 'local'이면 로컬 유지) > 현재 원격 게이트웨이 세션 > null
      const gwCtx = session.context?.gateway as { platform?: string; targetId?: string } | undefined;
      let deliver: string | null = typeof flags.deliver === 'string' ? flags.deliver.trim() : null;
      if (!deliver || deliver.toLowerCase() === 'auto') {
        if (flags.telegram) {
          deliver = 'telegram';
        } else if (gwCtx?.platform && gwCtx?.targetId) {
          deliver = `${gwCtx.platform}:${gwCtx.targetId}`;
        } else {
          deliver = null;
        }
      } else if (deliver.toLowerCase() === 'local') {
        deliver = null;
      }

      const noAgent = flags['no-agent'] === true || flags.noAgent === true;
      const script = (flags.script as string) || null;
      const profileId = (flags.profile as string) || session.profile?.profileId || 'developer';
      const timezone = typeof flags.tz === 'string' ? flags.tz.trim() : typeof flags.timezone === 'string' ? flags.timezone.trim() : undefined;
      const rawCatchUp = String(flags['catch-up'] || flags.catchUpPolicy || 'skip').toLowerCase();
      const catchUpPolicy = rawCatchUp === 'run_once' ? 'run_once' : 'skip';

      // 모든 원격 메신저 게이트웨이 세션(Telegram, Slack, Discord)에서 임의 쉘 --script 등록 일관 차단
      const isRemoteGatewaySession =
        Boolean(gwCtx?.platform) || /^(telegram|slack|discord)-/i.test(session.sessionId || '');
      if (isRemoteGatewaySession && script) {
        return {
          output: `⛔ 보안 정책: 원격 메신저 채널(${gwCtx?.platform || 'gateway'})을 통한 임의 쉘 스크립트(--script) 등록이 제한됩니다.\n로컬 CLI 콘솔에서 직접 등록하거나 LLM 에이전트 모드를 사용해 주세요.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      const task = assistant.scheduleCron({
        name,
        schedule,
        prompt,
        script,
        noAgent,
        deliver,
        profileId,
        catchUpPolicy,
        timezone,
        metadata: { workspaceRoot: session.context?.workspaceRoot || process.cwd() },
      });

      const nextRun = getNextCronOccurrence(schedule, new Date(), timezone);

      return {
        output: `⏰ [크론잡 등록 완료 / Cronjob Scheduled] New recurring task registered.\n` +
          `• ID: ${task.id}\n` +
          `• Name: ${name}\n` +
          `• Schedule: ${schedule}\n` +
          `• Next Occurrence: ${formatNextRun(nextRun, { timeZone: timezone })}\n` +
          `• Delivery: ${task.deliver || 'local (dashboard/log)'}\n` +
          `• Catch-up Policy: ${catchUpPolicy}\n` +
          `• Execution Mode: ${noAgent ? '⚡ deterministic script' : script ? '🤖 hybrid (script + LLM synthesis)' : '🤖 LLM autonomous agent'}\n\n` +
          `👉 Test Run: /cron run ${task.id}\n` +
          `👉 Remove: /cron remove ${task.id}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    const jobs = assistant.listCronJobs();
    if (jobs.length === 0) {
      return {
        output: `=== ⏰ 24/7 정기 크론잡 (Scheduled Cronjobs) ===\n` +
          `No recurring cronjobs scheduled.\n\n` +
          `👉 Example: /cron add "0 8 * * *" "Daily Morning Briefing" --deliver telegram\n` +
          `👉 Commands: /cron add | /cron remove <id> | /cron run <id>`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    const rows = jobs.map((j: any) => {
      let nextFormatted = 'N/A';
      try {
        if (j.cron) nextFormatted = formatNextRun(new Date(j.scheduledAt));
      } catch {}
      const deliverTag = j.deliver ? ` [📬 ${j.deliver}]` : '';
      const noAgentTag = j.noAgent ? ' [⚡ no-agent]' : '';
      const statusTag = j.status === 'paused' ? ' [⏸️ PAUSED]' : '';
      const reasonTag = j.pausedReason ? ` (사유: ${j.pausedReason})` : '';
      return `• [${j.id}] "${j.metadata?.cronName || j.title}"${statusTag}\n   └ Schedule: ${j.cron} | Next Run: ${nextFormatted}${deliverTag}${noAgentTag}${reasonTag}`;
    }).join('\n\n');

    return {
      output: `=== ⏰ 24/7 정기 크론잡 (Scheduled Cronjobs: ${jobs.length} registered) ===\n\n${rows}\n\n` +
        `👉 Schedule: /cron add "<schedule>" <name> [| <prompt>] [--deliver <channel>]\n` +
        `👉 Pause / Resume: /cron pause <id> | /cron resume <id>\n` +
        `👉 Remove / Run: /cron remove <id> | /cron run <id>`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export const goalHandler: SlashCommandHandler = {
  name: 'goal',
  aliases: ['project'],
  description: '장기 프로젝트 목표를 5단계 자율 마일스톤으로 자동 분해 착수 (/goal <목표설명>)',
  category: 'task',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    const projectOrchestrator = require('../modules/tasks').projectOrchestrator || require('../modules/tasks');
    const session = ctx.session;
    const goalText = args.join(' ').trim();
    if (!goalText) {
      return {
        output: `사용법: /goal <장기 목표 설명> 또는 /project <장기 목표 설명>\n예시: /goal 고성능 캐싱 레이어 구축 및 단위 테스트 작성`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    const currentProfile = session.profile?.profileId || 'developer';
    const plan = await projectOrchestrator.decomposeProjectAsync(goalText, {
      profileId: currentProfile,
      autoEnqueue: true,
    });

    const taskRows = plan.tasks.map((t: any, idx: number) => `  ${idx + 1}. [${t.priority.toUpperCase()}] ${t.title}`).join('\n');
    return {
      output: `🚀 [자율 프로젝트 착수 완료] [Autonomous Project Kickoff] Brain decomposed objective into ${plan.totalPhases} milestones and enrolled into 24/7 assistant queue.\n\n` +
        `🎯 Goal: "${goalText}"\n` +
        `🛠️ Assigned Profile: ${currentProfile}\n\n` +
        `[Decomposed Milestone Tasks]\n${taskRows}\n\n` +
        `The 24/7 background worker will autonomously execute each milestone, verifying tests and commits.\n` +
        `Status: /tasks | Briefings: /briefing`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

