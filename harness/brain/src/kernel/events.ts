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
  isAborted?: boolean;
  interrupted?: boolean;
}

export interface DollActivityPayload {
  dollId: string;
  event:
    | 'initialized'
    | 'toggled'
    | 'drive_updated'
    | 'heartbeat_completed'
    | 'heartbeat_failed'
    | 'belief_recorded'
    | 'anchor_approved'
    | 'evolved'
    | 'rolled_back'
    | 'channel_updated'
    | 'sanctuary_interacted';
  activity?: string;
  mood?: string;
  driveId?: string;
  version?: number;
  summary: string;
  timestamp: string;
}

export interface AgentActivityPayload {
  sessionId: string;
  dollId?: string;
  state: 'idle' | 'working' | 'observing' | 'awaiting' | 'sweating' | 'success' | 'resting';
  moodLabel: string;
  badgeEmoji: string;
  statusText: string;
  avatarUrl?: string;
  isMilestone: boolean;
  isCritical: boolean;
  timestamp: string;
}

export type { EffectClaimMismatchPayload } from './contracts/self-awareness.js';
