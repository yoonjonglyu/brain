// src/kernel/bootstrap.ts
// Pure Layer-0 composition bootstrapper & runtime lifecycle bridge
// (breaks core/engine/runner.ts <-> composition/bootstrap.ts and server <-> composition cycles).

export interface RuntimeLifecycleBridge {
  healthSnapshot(): { services: any[] };
  shutdown(): Promise<void>;
}

let _bootstrapper: (() => void) | null = null;
let _runtimeLifecycle: RuntimeLifecycleBridge | null = null;

export function registerCompositionBootstrapper(fn: (() => void) | null): void {
  _bootstrapper = fn;
}

export function ensureCompositionBootstrapped(): void {
  if (_bootstrapper) {
    _bootstrapper();
  }
}

export function registerRuntimeLifecycle(rt: RuntimeLifecycleBridge | null): void {
  _runtimeLifecycle = rt;
}

export function getRuntimeLifecycle(): RuntimeLifecycleBridge | null {
  return _runtimeLifecycle;
}
