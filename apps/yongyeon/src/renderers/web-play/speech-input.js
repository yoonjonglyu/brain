// One recognition owner per page. Cancel invalidates the capture BEFORE calling browser APIs.
// Web Speech may deliver results after abort, end, navigation or a new start.
let activeCapture = null;

export function cancelActiveSpeechInput() {
  activeCapture?.cancel();
}

export function createSpeechInputController({
  getContext, onTranscript, onStateChange = () => {}, onUnsupported = () => {},
  onError = () => {}, win = globalThis.window, doc = globalThis.document,
}) {
  let capture = null;
  const context = () => {
    if (doc?.hidden) return null;
    try { return getContext(); } catch { return null; }
  };
  function release(entry, abort = false) {
    if (capture !== entry) return false;
    capture = null;
    if (activeCapture === entry) activeCapture = null;
    entry.rec.onresult = entry.rec.onend = entry.rec.onerror = null;
    if (abort) {
      try {
        if (typeof entry.rec.abort === 'function') entry.rec.abort();
        else entry.rec.stop?.();
      } catch {}
    }
    onStateChange(false);
    return true;
  }
  function cancel() {
    if (capture) release(capture, true);
  }
  function toggle(lang) {
    if (capture) { cancel(); return false; }
    const SR = win?.SpeechRecognition || win?.webkitSpeechRecognition;
    if (!SR) { onUnsupported(); return false; }
    const startContext = context();
    if (startContext == null) return false;
    cancelActiveSpeechInput();
    let rec;
    try { rec = new SR(); } catch (err) { onError(err); return false; }
    const entry = { rec, cancel };
    capture = activeCapture = entry;
    const isCurrent = () => capture === entry && activeCapture === entry && context() === startContext;
    rec.lang = lang;
    rec.continuous = false;
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (ev) => {
      if (!isCurrent()) { release(entry, true); return; }
      const final = Array.from(ev?.results || []).slice(ev?.resultIndex ?? 0)
        .filter(result => result.isFinal !== false)
        .map(result => String(result?.[0]?.transcript || '').trim()).filter(Boolean).join(' ');
      if (!final) return;
      // Consume the token before application callbacks can change context or start another capture.
      release(entry, true);
      onTranscript(final);
    };
    rec.onend = () => release(entry);
    rec.onerror = (err) => { if (release(entry)) onError(err); };
    onStateChange(true);
    try { rec.start(); return true; }
    catch (err) { if (release(entry, true)) onError(err); return false; }
  }
  const onVisibility = () => { if (doc?.hidden) cancel(); };
  doc?.addEventListener?.('visibilitychange', onVisibility);
  win?.addEventListener?.('pagehide', cancel);
  win?.addEventListener?.('beforeunload', cancel);
  return {
    toggle, cancel, isRecording: () => Boolean(capture),
    dispose() {
      cancel();
      doc?.removeEventListener?.('visibilitychange', onVisibility);
      win?.removeEventListener?.('pagehide', cancel);
      win?.removeEventListener?.('beforeunload', cancel);
    },
  };
}
