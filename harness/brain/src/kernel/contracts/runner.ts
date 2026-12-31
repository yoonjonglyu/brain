// src/kernel/contracts/runner.ts
// Pure Layer-0 contract breaking upward modules/* -> core/engine/runner.ts cycles.

export interface RunnerFacade {
  run(session: any, userInput: string, history?: any[], onProgress?: any, signal?: AbortSignal, checkOwnership?: () => boolean): Promise<any>;
}

let _runnerFacade: RunnerFacade | null = null;

export function registerRunnerFacade(runner: RunnerFacade | null): void {
  _runnerFacade = runner;
}

export function getRunnerFacade(): RunnerFacade | null {
  return _runnerFacade;
}
