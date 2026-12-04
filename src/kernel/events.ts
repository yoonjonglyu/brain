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

export interface DollActivityPayload {
  dollId: string;
  event:
    | 'initialized'
    | 'toggled'
    | 'drive_updated'
    | 'heartbeat_completed'
    | 'belief_recorded'
    | 'anchor_approved'
    | 'evolved'
    | 'rolled_back'
    | 'channel_updated';
  activity?: string;
  mood?: string;
  driveId?: string;
  version?: number;
  summary: string;
  timestamp: string;
}
