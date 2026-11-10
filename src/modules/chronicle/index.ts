// src/modules/chronicle/index.ts
// Unified export facade for the Agent Autobiographical Chronicle & Reflection Journal

import { globalEventBus, TurnCompletedPayload } from '../../kernel';
import { agentChronicle } from './agent-chronicle';

export * from './agent-chronicle';

let isSubscribed = false;

export function registerChronicleListeners(): void {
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
