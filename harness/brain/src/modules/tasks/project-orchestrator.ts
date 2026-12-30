// src/modules/tasks/project-orchestrator.ts
// Autonomous Project Decomposer & Lifecycle Orchestrator for Brain Agent
// Autonomously analyzes, decomposes, queues, and oversees phased execution for complex long-term projects (e.g., 3D Blender game development)

import crypto from 'crypto';
import logger from '../../infra/log/index.js';
import config from '../../infra/config/index.js';
import { runWithAbortTimeout } from '../../infra/async-utils.js';
import assistant, { AssistantEngine, AssistantTask, TaskPriority } from './assistant.js';

export interface ProjectDecomposeOptions {
  profileId?: string;
  category?: string;
  autoEnqueue?: boolean;
  projectId?: string;
}

export interface ProjectPhaseStep {
  title: string;
  prompt: string;
  priority: TaskPriority;
  profileId: string;
  step: number;
}

export interface DecomposeResult {
  projectId: string;
  projectGoal: string;
  totalPhases: number;
  tasks: Array<AssistantTask | ProjectPhaseStep>;
}

export interface ProjectProgressResult {
  projectGoal: string;
  progressPct: number;
  total: number;
  completed: number;
  running: number;
  pending: number;
  failed: number;
  tasks: Array<{
    id: string;
    title: string;
    status: string;
    stepIndex?: number;
  }>;
}

export class ProjectOrchestrator {
  private _assistantOverride: AssistantEngine | null;

  constructor(assistantInstance: AssistantEngine | null = null) {
    this._assistantOverride = assistantInstance;
  }

  get assistant(): AssistantEngine {
    return this._assistantOverride || assistant;
  }

  set assistant(value: AssistantEngine) {
    this._assistantOverride = value;
  }

  /**
   * Intelligently decomposes a long-term project goal into an autonomous list of subtasks.
   */
  
  /**
   * [LLM-driven Cognitive Decomposition]
   * Dynamically analyzes the project goal via an LLM (Planner/Architect)
   * and decomposes it into an execution phase list aligned with dependencies and domain.
   */
  async decomposeProjectAsync(projectGoal: string, options: ProjectDecomposeOptions = {}): Promise<DecomposeResult> {
    const profileId = options.profileId || 'developer';
    let modelMgr: any = null;
    try {
      const mod = await import('../../models/index.js');
      modelMgr = mod.default || mod;
    } catch (_) {}

    if (modelMgr && typeof modelMgr.generate === 'function') {
      try {
        const plannerModel = modelMgr.getStageModel ? modelMgr.getStageModel('planner') : null;
        const prompt =
          `You are the Brain Agent Project Architect and Decomposer.\n` +
          `Decompose the following complex project goal into 3 to 6 logical, sequential execution phases.\n\n` +
          `[Project Goal]: "${projectGoal}"\n\n` +
          `Respond ONLY with a valid JSON array of phases in the following schema:\n` +
          `[\n` +
          `  {\n` +
          `    "step": 1,\n` +
          `    "title": "Phase title with milestone label",\n` +
          `    "prompt": "Specific operational prompt for this phase",\n` +
          `    "priority": "critical" | "high" | "normal"\n` +
          `  }\n` +
          `]`;

        const decomposeTimeoutMs = config.get('tasks.decomposeTimeoutMs', 3000);
        const res: any = await runWithAbortTimeout<any>(
          (signal) => modelMgr.generate(prompt, {
            system: 'You are an Expert Project Architect and Systems Decomposer.',
            config: { temperature: 0.2 },
            modelOverride: plannerModel,
            sessionId: 'project-orchestrator',
            signal,
          }),
          decomposeTimeoutMs,
          'Project decomposition timeout (offline fallback)'
        );

        const rawText = String(res?.text || res || '').trim();
        let phases: any[] | null = null;
        try {
          phases = JSON.parse(rawText);
        } catch (_) {
          const firstArr = rawText.indexOf('[');
          const lastArr = rawText.lastIndexOf(']');
          if (firstArr !== -1 && lastArr > firstArr) {
            try { phases = JSON.parse(rawText.slice(firstArr, lastArr + 1)); } catch (_) {}
          }
        }

        if (Array.isArray(phases) && phases.length >= 2) {
          const planSteps: ProjectPhaseStep[] = phases.map((p: any, idx: number) => ({
            step: p.step || idx + 1,
            title: p.title || `[Phase ${idx + 1}] Step`,
            prompt: p.prompt || `Execute step ${idx + 1} for ${projectGoal}`,
            priority: (['critical', 'high', 'normal', 'low'].includes(p.priority) ? p.priority : 'high') as TaskPriority,
            profileId,
          }));

          const projectId = options.projectId || `proj_${crypto.randomUUID().slice(0, 12)}`;
          const shouldEnqueue = options.autoEnqueue !== false;
          const tasks: AssistantTask[] = [];
          if (shouldEnqueue) {
            let prevTaskId: string | null = null;
            for (const step of planSteps) {
              const task = this.assistant.enqueueTask({
                title: step.title,
                prompt: step.prompt,
                priority: step.priority,
                profileId: step.profileId,
                metadata: {
                  projectId,
                  projectGoal,
                  phaseStep: step.step,
                  stepIndex: step.step,
                  totalSteps: planSteps.length,
                  isProjectSubtask: true,
                  dependsOn: prevTaskId ? [prevTaskId] : [],
                },
              });
              tasks.push(task);
              prevTaskId = task.id;
            }
          }

          logger.info(`[ProjectOrchestrator] LLM dynamically decomposed project goal into ${planSteps.length} phases (projectId=${projectId}).`);
          return {
            projectId,
            projectGoal,
            totalPhases: planSteps.length,
            tasks: shouldEnqueue ? tasks : planSteps,
          };
        }
      } catch (err: any) {
        logger.debug(`[ProjectOrchestrator] LLM decomposition notice: ${err.message}. Falling back to deterministic plan.`);
      }
    }

    // Deterministic fallback for offline / test environments
    return this.decomposeProject(projectGoal, options);
  }

  decomposeProject(projectGoal: string, options: ProjectDecomposeOptions = {}): DecomposeResult {
    const profileId = options.profileId || 'developer';
    const is3DGame = /3d|blender|game|survivor/i.test(projectGoal);

    let planSteps: ProjectPhaseStep[] = [];

    if (is3DGame) {
      planSteps = [
        {
          title: `[Phase 1] 3D Game Architecture & Design: ${projectGoal.slice(0, 30)}`,
          prompt: `Design the detailed system architecture, 3D rendering pipeline (Three.js), control scheme, weapons, and enemy AI specs to achieve project goal "${projectGoal}", and document them in docs/.`,
          priority: 'critical',
          profileId,
          step: 1,
        },
        {
          title: `[Phase 2] Build 3D Blender / Procedural Asset Generator`,
          prompt: `Write headless Blender scripts or procedural 3D mesh generation tools (tools/) to generate 3D models (.obj/.json) for the player, enemy monsters, bosses, and terrain props.`,
          priority: 'high',
          profileId,
          step: 2,
        },
        {
          title: `[Phase 3] Implement Core Gameplay Loop & Engine`,
          prompt: `Implement the 3D scene renderer, character movement and camera tracking, auto-firing weapon system, enemy horde AI, and level-up UI system code.`,
          priority: 'high',
          profileId,
          step: 3,
        },
        {
          title: `[Phase 4] Write & Verify Automated Test Suite`,
          prompt: `Write and execute validation test scripts (scripts/test_*.js) for 3D asset files (vertices, faces) and game engine modules, ensuring 100% pass rate.`,
          priority: 'normal',
          profileId,
          step: 4,
        },
        {
          title: `[Phase 5] Project Documentation & Git Checkpoint Commit`,
          prompt: `Update the latest documentation in docs/ and complete a milestone commit using the git commit --no-gpg-sign flag.`,
          priority: 'normal',
          profileId,
          step: 5,
        },
      ];
    } else {
      planSteps = [
        {
          title: `[Phase 1] Requirements Analysis & Architecture Design: ${projectGoal.slice(0, 30)}`,
          prompt: `Establish the architecture and interface contracts for goal "${projectGoal}".`,
          priority: 'critical',
          profileId,
          step: 1,
        },
        {
          title: `[Phase 2] Core Component Development`,
          prompt: `Implement business logic and required module code according to the specification.`,
          priority: 'high',
          profileId,
          step: 2,
        },
        {
          title: `[Phase 3] Unit & Integration Test Verification`,
          prompt: `Write and verify automated tests for all new features.`,
          priority: 'high',
          profileId,
          step: 3,
        },
        {
          title: `[Phase 4] Documentation & Version Control Commit`,
          prompt: `Update docs documentation and complete git commit.`,
          priority: 'normal',
          profileId,
          step: 4,
        },
      ];
    }

    const projectId = options.projectId || `proj_${crypto.randomUUID().slice(0, 12)}`;
    const enqueuedTasks: AssistantTask[] = [];
    if (options.autoEnqueue !== false) {
      let prevTaskId: string | null = null;
      for (const step of planSteps) {
        const task = this.assistant.enqueueTask({
          title: step.title,
          prompt: step.prompt,
          priority: step.priority,
          profileId: step.profileId,
          metadata: {
            projectId,
            projectGoal,
            phaseStep: step.step,
            stepIndex: step.step,
            totalSteps: planSteps.length,
            isProjectSubtask: true,
            dependsOn: prevTaskId ? [prevTaskId] : [],
          },
        });
        enqueuedTasks.push(task);
        prevTaskId = task.id;
      }
      logger.info(`[ProjectOrchestrator] Decomposed goal "${projectGoal}" into ${enqueuedTasks.length} sequential tasks (projectId=${projectId}).`);
    }

    return {
      projectId,
      projectGoal,
      totalPhases: planSteps.length,
      tasks: enqueuedTasks.length > 0 ? enqueuedTasks : planSteps,
    };
  }

  /**
   * Aggregates project status and subtask progress percentage (scoped by projectId when matched, else projectGoal)
   */
  getProjectProgress(projectIdOrGoal: string): ProjectProgressResult | null {
    const allTasks = this.assistant.listTasks();
    const byId = allTasks.filter((t) => t.metadata && t.metadata.projectId === projectIdOrGoal);
    const projectTasks =
      byId.length > 0
        ? byId
        : allTasks.filter((t) => t.metadata && t.metadata.projectGoal === projectIdOrGoal);

    if (projectTasks.length === 0) return null;

    const completed = projectTasks.filter((t) => t.status === 'completed').length;
    const running = projectTasks.filter((t) => t.status === 'running').length;
    const pending = projectTasks.filter((t) => t.status === 'pending').length;
    const failed = projectTasks.filter((t) => t.status === 'failed').length;

    const progressPct = Math.round((completed / projectTasks.length) * 100);
    // An ID lookup must return the stored human-readable goal, not the ID.
    const storedGoal = projectTasks.find((t) => typeof t.metadata?.projectGoal === 'string' && t.metadata.projectGoal.trim())?.metadata?.projectGoal;
    const projectGoal = typeof storedGoal === 'string' ? storedGoal : projectIdOrGoal;

    return {
      projectGoal,
      progressPct,
      total: projectTasks.length,
      completed,
      running,
      pending,
      failed,
      tasks: projectTasks.map((t) => ({
        id: t.id,
        title: t.title,
        status: t.status,
        stepIndex: t.metadata?.stepIndex,
      })),
    };
  }
}

const projectOrchestrator = new ProjectOrchestrator();
export default projectOrchestrator;
