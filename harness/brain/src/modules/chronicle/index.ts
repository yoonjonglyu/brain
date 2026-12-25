// src/modules/chronicle/index.ts
// Unified export facade for the Agent Autobiographical Chronicle & Reflection Journal

import { globalEventBus } from '../../kernel/event-bus.js';
import type { TurnCompletedPayload } from '../../kernel/events.js';
import { registerSelfAwarenessProvider } from '../../prompts/contributors.js';
import { agentChronicle } from './agent-chronicle.js';

export * from './agent-chronicle.js';

let isSubscribed = false;

export function registerChronicleListeners(): void {
  registerSelfAwarenessProvider(() => agentChronicle.getSelfAwarenessAnchor());
  if (isSubscribed) return;
  isSubscribed = true;

  globalEventBus.on<TurnCompletedPayload>('turn:completed', (payload) => {
    if (!payload || payload.interrupted) return;
    const { taskPrompt, output, profileId, toolCalls, isSuccess } = payload;
    agentChronicle.autoReflect({
      taskPrompt,
      output: output || '',
      roleUsed: profileId,
      toolCalls: toolCalls || [],
      success: isSuccess,
    });
  });
}

// Auto-register on load
registerChronicleListeners();

export default agentChronicle;
