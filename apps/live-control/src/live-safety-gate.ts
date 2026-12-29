// apps/live-control/src/live-safety-gate.ts
// Enforces sensitive-window, hotkey, and high-risk live-voice action gating

import { checkHotkeyAllowed, checkWindowAllowed, type GuardDecision } from './safety-rules.js';
import type { LiveFunctionCallEvent } from './live-session-client.js';

const LIVE_HIGH_RISK_TOOL_RE = /(?:delete|remove|pay|purchase|transfer|send_?mail|submit_?order|shell|exec|format|shutdown)/i;
const LIVE_HIGH_RISK_TEXT_RE = /(?:결제|송금|이체|삭제|영구\s*삭제|발송|전송|password|비밀번호|otp|인증번호)/i;

export class LiveSafetyGate {
  public evaluateToolCall(
    call: LiveFunctionCallEvent,
    activeWindow?: { processName?: string; title?: string } | null
  ): GuardDecision {
    if (activeWindow) {
      const winDecision = checkWindowAllowed(activeWindow);
      if (!winDecision.allowed) {
        return winDecision;
      }
    }

    if (LIVE_HIGH_RISK_TOOL_RE.test(call.name)) {
      return {
        allowed: false,
        code: 'LIVE_HIGH_RISK_TOOL_BLOCKED',
        reason: `Live tool [${call.name}] requires explicit manual confirmation outside realtime voice mode.`,
      };
    }

    if (call.name === 'desktop_hotkey' && typeof call.args?.keys === 'string') {
      const hkDecision = checkHotkeyAllowed(call.args.keys, false);
      if (!hkDecision.allowed) {
        return hkDecision;
      }
    }

    if (call.name === 'desktop_type' && typeof call.args?.text === 'string') {
      if (LIVE_HIGH_RISK_TEXT_RE.test(call.args.text)) {
        return {
          allowed: false,
          code: 'LIVE_SENSITIVE_TEXT_BLOCKED',
          reason: 'Typing sensitive/financial keywords requires explicit manual confirmation.',
        };
      }
    }

    return { allowed: true };
  }
}
