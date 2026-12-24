// src/modules/live-control/live-safety-gate.ts
// Phase 2 Prototype: Reuses ComputerUseGuard + enforces live-voice high-risk action gate

import { computerUseGuard } from '../desktop/computer-use-guard.js';
import type { GuardDecision } from '../desktop/types.js';
import type { LiveFunctionCallEvent } from '../../models/live-session-client.js';

const LIVE_HIGH_RISK_TOOL_RE = /(?:delete|remove|pay|purchase|transfer|send_?mail|submit_?order|shell|exec|format|shutdown)/i;
const LIVE_HIGH_RISK_TEXT_RE = /(?:결제|송금|이체|삭제|영구\s*삭제|발송|전송|password|비밀번호|otp|인증번호)/i;

export class LiveSafetyGate {
  /**
   * Evaluate whether a live-streamed function call is safe to execute automatically.
   */
  public evaluateToolCall(
    call: LiveFunctionCallEvent,
    activeWindow?: { processName?: string; title?: string } | null
  ): GuardDecision {
    // 1. Reuse existing ComputerUseGuard kill-switch & sensitive-window protections
    if (activeWindow) {
      const winDecision = computerUseGuard.checkWindowAllowed(activeWindow);
      if (!winDecision.allowed) {
        return winDecision;
      }
    }

    // 2. Block destructive / financial / shell tool names in unattended live voice mode
    if (LIVE_HIGH_RISK_TOOL_RE.test(call.name)) {
      return {
        allowed: false,
        code: 'LIVE_HIGH_RISK_TOOL_BLOCKED',
        reason: `Live tool [${call.name}] requires explicit manual confirmation outside realtime voice mode.`,
      };
    }

    // 3. Check hotkey safety if sending hotkeys
    if (call.name === 'desktop_hotkey' && typeof call.args?.keys === 'string') {
      const hkDecision = computerUseGuard.checkHotkeyAllowed(call.args.keys, false);
      if (!hkDecision.allowed) {
        return hkDecision;
      }
    }

    // 4. Block typing sensitive/financial text blindly from live audio transcripts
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
