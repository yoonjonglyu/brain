// src/kernel/events.ts
// Standard Event Types and Payloads for the Kernel EventBus

export interface TurnCompletedPayload {
  session?: any;
  sessionId?: string;
  profileId?: string;
  taskPrompt: string;
  output: string;
  toolCalls: any[];
  isSuccess: boolean;
  isConversational: boolean;
  isSafetyRefusal: boolean;
  interrupted?: boolean;
}

