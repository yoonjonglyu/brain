---
name: voice-control
version: 2.1.0
description: Hands-free local voice control workflow combining local STT/TTS, desktop execution verification, Barge-in interruption, and emergency kill-switch safety.
tools: [voice, system]
tags: [voice, speech, tts, stt, microphone, hands-free, killswitch, barge-in, skydive, desktop, 음성, 음성제어, 음성 제어, 마이크, 읽어줘, 받아쓰기]
---

# Voice Control & Hands-Free Desktop Skill

## Operational Workflow
0. **[Explicit user request only]**: Do not activate the microphone, start a voice session, or speak aloud unless the user explicitly requests that action or has deliberately enabled the relevant voice mode. Normal conversations remain text-only. Desktop actions require existing profile permissions; do not expand them.
1. **[Check Voice Readiness]**: When starting a voice session or diagnosing audio issues, call `voice.getVoiceStatusAsync` to confirm local TTS/STT provider availability.
2. **[Short Spoken Feedback]**: When the user is working hands-free, keep spoken confirmations under 2 short sentences via `voice.speakAsync` (strip code blocks and technical stack traces before speaking).
3. **[Safe Desktop Execution]**: Before clicking, typing, or navigating apps from a spoken command, verify the active window and follow `system` desktop verification rules. Never execute destructive, financial, payment, or message-sending actions solely from an ambiguous voice transcript without explicit confirmation.
4. **[Barge-In & Emergency Stop]**: If the user says "stop", "cancel", "멈춰", or triggers the kill-switch, immediately call `voice.triggerKillSwitchAsync` to abort active desktop loops and notify registered live/external hooks.
5. **[Fallback to Text]**: If `voice.listenOnceAsync` times out or fails due to microphone/STT unavailability, report the exact reason briefly and continue smoothly in text mode.
