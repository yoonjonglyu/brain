# Doll embodiment: Web motion and local voice

Existing Aria PNG expression stickers and Telegram WebP sticker behavior are unchanged.
No paid speech API, server audio generation, external SDK, or new asset download is
required. The web companion strip has a **Motion** button (off by default; stored per
browser). Seven expression states animate the existing sticker positions and transforms
without replacing images on repeated identical events; voice playback has a subtle
speaking animation. The system reduced-motion setting overrides animation.

The existing **Voice** button remains explicit opt-in. Only direct foreground chat
replies and HITL-resume responses can trigger speech, and only if a matching Korean or
English voice with the Web Speech API localService flag is available. Remote-only,
unsupported, hidden-tab, wrong-session, other-view, and SSE/background events remain
silent. Disable Voice, switch chats, leave Chat, or hide the tab to stop playback.
Available local device voices vary by OS and browser; there is no remote speech
fallback. Voice rate/pitch reflect the current expression, and the avatar's speaking
animation follows utterance start/end/error callbacks. Existing microphone dictation
is independent and still starts only when clicked.

The current animation is lightweight CSS transform motion, not a new frame-by-frame
sprite pack. A future custom sprite runtime can build on the same seven-state contract.
The browser preferences do not modify Doll genome, permissions, or saved data.

Validation: tests/server/doll-embodiment.test.ts executes the actual companion UI script
with mocked DOM and Web Speech APIs, covering disabled defaults, state isolation,
repeated-event continuity, local voice selection, Korean detection, callback races,
foreground gating and silence when no local voice exists. The Web UI parity suite
checks DOM ids, localization and static server assets. Hardware voice output depends
on installed local voices, and automated tests do not play sound.
