// src/kernel/bootstrap.ts
// Pure Layer-0 composition bootstrapper hook (breaks core/engine/runner.ts <-> composition/bootstrap.ts cycle).

let _bootstrapper: (() => void) | null = null;

export function registerCompositionBootstrapper(fn: (() => void) | null): void {
  _bootstrapper = fn;
}

export function ensureCompositionBootstrapped(): void {
  if (_bootstrapper) {
    _bootstrapper();
  }
}
