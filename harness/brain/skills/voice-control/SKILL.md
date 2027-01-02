---
name: voice-control
version: 2.2.0
description: Hands-free local voice control workflow combining local STT/TTS, live capability readiness checks, channel outbound delivery truthfulness, desktop execution verification, Barge-in interruption, and emergency kill-switch safety.
tools: [voice, self, system]
tags: [voice, speech, tts, stt, microphone, hands-free, killswitch, barge-in, skydive, desktop, 음성, 음성제어, 음성 제어, 마이크, 읽어줘, 받아쓰기]
---

# Voice Control & Hands-Free Desktop Skill

## Operational Workflow
0. **[Explicit user request only]**: Do not activate the microphone, start a voice session, or speak aloud unless the user explicitly requests that action or has deliberately enabled the relevant voice mode. Normal conversations remain text-only. Desktop actions require existing profile permissions; do not expand them.
1. **[Check Voice Readiness]**: When starting a voice session, diagnosing audio issues, or answering a voice-reply request on Telegram/Slack/Discord, call `voice.getVoiceStatusAsync` (or `self.getSelfCapabilitiesAsync`) to confirm actual TTS/STT provider readiness and `voice.channels.<platform>.outboundVoiceReply`. Never claim a voice message was sent if `outboundVoiceReply` is `disabled` or synthesis failed/unconfirmed.
2. **[Do Not Enable Silently]**: Never turn on `voice.enabled`, `voice.channels.<platform>.outboundVoiceReply`, or `voice.safety.allowSilentCloudFallback` unless the user explicitly asks to change that setting.
3. **[Short Spoken Feedback]**: When the user is working hands-free, keep spoken confirmations under 2 short sentences via `voice.speakAsync` (strip code blocks and technical stack traces before speaking).
4. **[Safe Desktop Execution]**: Before clicking, typing, or navigating apps from a spoken command, verify the active window and follow `system` desktop verification rules. Never execute destructive, financial, payment, or message-sending actions solely from an ambiguous voice transcript without explicit confirmation.
5. **[Barge-In & Emergency Stop]**: If the user says "stop", "cancel", "멈춰", or triggers the kill-switch, immediately call `voice.triggerKillSwitchAsync` to abort active desktop loops and notify registered live/external hooks.
6. **[Fallback to Text]**: If `voice.listenOnceAsync` times out or fails due to microphone/STT unavailability, report the exact reason briefly and continue smoothly in text mode.
