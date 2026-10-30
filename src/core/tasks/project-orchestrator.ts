// core/project-orchestrator.ts
// Autonomous Project Decomposer & Lifecycle Orchestrator for Brain Agent
// 복합 장기 프로젝트(예: 3D Blender 게임 개발)를 자율 분석, 분해, 큐잉 및 단계별 실행 감독

import logger from '../../infra/log';
import assistant, { AssistantEngine, AssistantTask, TaskPriority } from './assistant';

export interface ProjectDecomposeOptions {
  profileId?: string;
  category?: string;
  autoEnqueue?: boolean;
}

export interface ProjectPhaseStep {
  title: string;
  prompt: string;
  priority: TaskPriority;
  profileId: string;
  step: number;
}

export interface DecomposeResult {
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
  public assistant: AssistantEngine;

  constructor(assistantInstance: AssistantEngine | null = null) {
    this.assistant = assistantInstance || assistant;
  }

  /**
   * 장기 프로젝트 목표를 자율 서브태스크 목록으로 지능형 분해합니다.
   */
  decomposeProject(projectGoal: string, options: ProjectDecomposeOptions = {}): DecomposeResult {
    const profileId = options.profileId || 'developer';
    const is3DGame = /3d|블렌더|blender|게임|game|서바이벌|survivor/i.test(projectGoal);

    let planSteps: ProjectPhaseStep[] = [];

    if (is3DGame) {
      planSteps = [
        {
          title: `[Phase 1] 3D 게임 아키텍처 및 기획 수립: ${projectGoal.slice(0, 30)}`,
          prompt: `프로젝트 목표 "${projectGoal}"을 달성하기 위한 상세 시스템 구조, 3D 렌더링 파이프라인(Three.js), 조작 체계, 무기 및 적 AI 스펙을 설계하고 docs/에 정리해라.`,
          priority: 'critical',
          profileId,
          step: 1,
        },
        {
          title: `[Phase 2] 3D Blender/프로시저럴 에셋 생성기 구축`,
          prompt: `Blender 헤드리스 스크립트 또는 프로시저럴 3D 메쉬 생성 도구(tools/)를 작성하여 플레이어, 적 몬스터, 보스, 지형 프랍 3D 모델(.obj/.json)을 생성해라.`,
          priority: 'high',
          profileId,
          step: 2,
        },
        {
          title: `[Phase 3] 코어 게임플레이 루프 및 엔진 구현`,
          prompt: `3D 씬 렌더러, 캐릭터 이동 및 카메라 추적, 자동 발사 무기 시스템, 적 무리 AI 및 레벨업 UI 시스템 코드를 구현해라.`,
          priority: 'high',
          profileId,
          step: 3,
        },
        {
          title: `[Phase 4] 자동화 테스트 스위트 작성 및 검증`,
          prompt: `3D 에셋 파일 유효성(버텍스, 페이스) 및 게임 엔진 모듈 검증 테스트 스크립트(scripts/test_*.js)를 작성하고 실행하여 모든 테스트를 100% 통과시켜라.`,
          priority: 'normal',
          profileId,
          step: 4,
        },
        {
          title: `[Phase 5] 프로젝트 문서화 및 Git 체크포인트 커밋`,
          prompt: `docs/의 최신 문서를 업데이트하고, git commit --no-gpg-sign 플래그를 사용하여 마일스톤 커밋을 완료해라.`,
          priority: 'normal',
          profileId: 'developer',
          step: 5,
        },
      ];
    } else {
      planSteps = [
        {
          title: `[Phase 1] 요구사항 분석 및 아키텍처 수립: ${projectGoal.slice(0, 30)}`,
          prompt: `목표 "${projectGoal}"을 위한 아키텍처 및 인터페이스 규약을 수립해라.`,
          priority: 'critical',
          profileId: 'developer',
          step: 1,
        },
        {
          title: `[Phase 2] 핵심 컴포넌트 개발`,
          prompt: `기획에 따라 비즈니스 로직과 필수 모듈 코드를 구현해라.`,
          priority: 'high',
          profileId: 'developer',
          step: 2,
        },
        {
          title: `[Phase 3] 단위 및 통합 테스트 검증`,
          prompt: `모든 신규 기능에 대한 자동화 테스트를 작성하고 검증해라.`,
          priority: 'high',
          profileId: 'developer',
          step: 3,
        },
        {
          title: `[Phase 4] 문서화 및 형상관리 커밋`,
          prompt: `docs 문서를 최신화하고 git commit을 완료해라.`,
          priority: 'normal',
          profileId: 'developer',
          step: 4,
        },
      ];
    }

    const enqueuedTasks: AssistantTask[] = [];
    if (options.autoEnqueue !== false) {
      for (const step of planSteps) {
        const task = this.assistant.enqueueTask({
          title: step.title,
          prompt: step.prompt,
          priority: step.priority,
          profileId: step.profileId,
          metadata: {
            projectGoal,
            stepIndex: step.step,
            totalSteps: planSteps.length,
            isProjectSubtask: true,
          },
        });
        enqueuedTasks.push(task);
      }
      logger.info(`[ProjectOrchestrator] Decomposed goal "${projectGoal}" into ${enqueuedTasks.length} autonomous tasks.`);
    }

    return {
      projectGoal,
      totalPhases: planSteps.length,
      tasks: enqueuedTasks.length > 0 ? enqueuedTasks : planSteps,
    };
  }

  /**
   * 프로젝트 현황 및 하위 태스크 진행률 집계
   */
  getProjectProgress(projectGoal: string): ProjectProgressResult | null {
    const allTasks = this.assistant.listTasks();
    const projectTasks = allTasks.filter(
      (t) => t.metadata && t.metadata.projectGoal === projectGoal
    );

    if (projectTasks.length === 0) return null;

    const completed = projectTasks.filter((t) => t.status === 'completed').length;
    const running = projectTasks.filter((t) => t.status === 'running').length;
    const pending = projectTasks.filter((t) => t.status === 'pending').length;
    const failed = projectTasks.filter((t) => t.status === 'failed').length;

    const progressPct = Math.round((completed / projectTasks.length) * 100);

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
module.exports = projectOrchestrator;

