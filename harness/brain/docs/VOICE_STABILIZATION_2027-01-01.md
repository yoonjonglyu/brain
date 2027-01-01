# Voice stabilization checkpoint (2027-01-01)

Scope: reliable **speech output** first across Gateway, Yongyeon, Web Cockpit and API. Existing STT is not a priority for redesign. Live Control is still a prototype, not a completed native realtime product.

## Verified in this checkpoint: Yongyeon

- `lipsync-engine.js`: long text is queued in bounded chunks; one playback owner and stale callback fencing; browser speech selection requires a local service. Web and mobile use the shared playback path.
- `live-voice.js`: abort HTTP synthesis on disconnected/aborted requests, suppress late output, report explicit local-browser or silent fallback instead of suggesting external fallback.
- `tts-engine.js`: honor configured Gemini model and voice; find audio inline data, include resolved settings in the cache identity, avoid custom backend caching, propagate cancellation to custom URL and Gemini HTTP calls.
- Independent local check: `node --test --test-concurrency=1 apps/yongyeon/tests/voice-playback.test.mjs apps/yongyeon/tests/avatars-voice-live.test.mjs` passed **18/18**. These use synthetic browser/HTTP/provider fixtures. The normal Yongyeon test script now includes the playback suite.
- No production provider call, real microphone, real speaker/device, OS process interruption, or installed Gateway was exercised.

## Next work (not implemented or validated here)

1. **Gateway/API:** map every outbound TTS entry point and explicitly selected provider/model/voice. Audit terminal event and cancellation semantics across API, Gateway transport and physical media; prevent duplicate remote effects, stale session responses, unexpected fallbacks, and hidden-tab auto-play. Verify local fixtures plus transport errors/reconnects.
2. **Cockpit / Yongyeon:** align playback state, streaming/chunk sequencing and stop semantics across surfaces. Test slow synthesis, interruption during generation or playback, disconnect, repeated messages, device permission denial and independent sessions. Measure first-audio latency and queue depth. Verify lipsync against actual rendered audio with user consent, not just synthetic event timing.
3. **Live Control:** document the current session/capture/audio/permission/kill-switch state machine, make interruption and cleanup explicit end-to-end, and preserve the existing guard/approval boundaries. Verify simulated WebSocket transport and reconnect first; native hotkeys, device capture, desktop overlay and real realtime provider integration remain separate verification.
4. **Doll/Bot integration:** keep voice identity and profile association with Doll/Bot, while provider adapters own transport and synthesis. PersonaBook only exports reviewed character resources; it does not own Brain voice execution.

Known boundary: cancelling the browser or HTTP call does not guarantee upstream provider processing or billing has stopped. Local command/Edge/SAPI child-process cancellation and cross-app behavior need independent testing. Do not claim complete end-to-end voice or Live Control readiness from this slice.

The Yongyeon implementation was signed locally in `622cef7`. The follow-up registers its regression suite and preserves this checkpoint. No push, release or operational restart was performed.
