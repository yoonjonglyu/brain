// core/sandbox/index.ts
// Public exports for Brain Sandbox Isolation Framework

export * from './env-sanitizer';
export * from './drivers/base-driver';
export * from './drivers/host-jail-driver';
export * from './drivers/docker-driver';
export * from './drivers/cloud-driver';
export * from './sandbox-manager';
export * from './worktree';

import sandboxManager from './sandbox-manager';
import worktreeManager from './worktree';
export { sandboxManager, worktreeManager };
export default sandboxManager;

