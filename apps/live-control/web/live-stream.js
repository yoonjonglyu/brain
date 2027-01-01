// src/server/web/live-stream.js
// Modular Web Cockpit Real-Time Audio + Camera/Screen Live Streaming Studio (Gemini Live Bridge)
// Self-contained: injects a sidebar toggle button + floating studio modal without coupling to app.js.

(function initBrainLiveStudio() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  const state = {
    sessionId: null,
    ready: false,
    connecting: false,
    connectionEpoch: 0,
    micRequest: 0,
    videoRequest: 0,
    eventSource: null,
    mediaAbort: null,
    readyTimer: null,
    playbackSources: new Set(),
    micStream: null,
    videoStream: null,
    videoMode: null, // 'camera' | 'screen' | null
    audioCtx: null,
    micProcessor: null,
    playbackCtx: null,
    nextPlayTime: 0,
    frameTimer: null,
    open: false,
    statusKey: 'statusIdle',
    statusParams: null,
    connected: false,
  };

  function tr(key, params) {
    if (typeof window !== 'undefined' && window.BrainLiveI18n && typeof window.BrainLiveI18n.t === 'function') {
      return window.BrainLiveI18n.t(key, params);
    }
    return key;
  }

  function getAuthToken() {
    try {
      const qs = new URLSearchParams(window.location.search);
      return qs.get('token') || localStorage.getItem('brain_server_token') || '';
    } catch {
      return '';
    }
  }

  function apiHeaders() {
    const token = getAuthToken();
    return {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    };
  }

  function withTokenQuery(urlStr) {
    const token = getAuthToken();
    if (!token) return urlStr;
    return `${urlStr}${urlStr.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}`;
  }

  function arrayBufferToBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    let bin = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
    }
    return btoa(bin);
  }

  function base64ToInt16(base64) {
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Int16Array(bytes.buffer);
  }

  function downsampleFloat32ToPcm16(input, inSampleRate, outSampleRate) {
    const ratio = inSampleRate / outSampleRate;
    const outLen = Math.max(1, Math.round(input.length / ratio));
    const pcm = new Int16Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const idx = Math.min(input.length - 1, Math.floor(i * ratio));
      const s = Math.max(-1, Math.min(1, input[idx]));
      pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return pcm.buffer;
  }

  function stopPlayback(close = false) {
    for (const source of state.playbackSources) {
      try { source.stop(); } catch {}
      try { source.disconnect(); } catch {}
    }
    state.playbackSources.clear();
    state.nextPlayTime = 0;
    if (close && state.playbackCtx) {
      try { state.playbackCtx.close()?.catch(() => {}); } catch {}
      state.playbackCtx = null;
    }
  }

  function failConnection(epoch) {
    if (epoch !== state.connectionEpoch) return;
    void disconnectLive();
    setStatus('statusError', false);
    appendLog('system', tr('statusError'));
  }

  function playPcm24k(base64Data, mimeType) {
    const epoch = state.connectionEpoch;
    if (!/^audio\/(?:pcm|L16)(?:;|$)/i.test(mimeType)) return failConnection(epoch);
    const rate = /(?:^|;)\s*rate\s*=\s*([^;]+)/i.exec(mimeType);
    const sampleRate = rate ? Number(rate[1]) : 24000;
    if (!Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 96000) return failConnection(epoch);
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return failConnection(epoch);
      if (!state.playbackCtx) {
        state.playbackCtx = new AudioCtx({ sampleRate });
        state.nextPlayTime = state.playbackCtx.currentTime;
      }
      const ctx = state.playbackCtx;
      if (ctx.state === 'suspended') ctx.resume().catch(() => failConnection(epoch));
      const int16 = base64ToInt16(base64Data);
      // A stalled consumer must not accumulate minutes of stale speech.
      if (!int16.length || state.nextPlayTime - ctx.currentTime > 15) return failConnection(epoch);
      const float32 = new Float32Array(int16.length);
      for (let i = 0; i < int16.length; i++) float32[i] = int16[i] / 0x8000;
      const buf = ctx.createBuffer(1, float32.length, sampleRate);
      buf.copyToChannel(float32, 0);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      const startAt = Math.max(ctx.currentTime + 0.02, state.nextPlayTime);
      state.playbackSources.add(src);
      src.onended = () => {
        state.playbackSources.delete(src);
        try { src.disconnect(); } catch {}
      };
      src.start(startAt);
      state.nextPlayTime = startAt + buf.duration;
    } catch { failConnection(epoch); }
  }

  function appendLog(role, text) {
    const logEl = document.getElementById('brain-live-log');
    if (!logEl || !text) return;
    const item = document.createElement('div');
    item.style.cssText = 'margin:6px 0;padding:6px 10px;border-radius:8px;font-size:13px;line-height:1.45;background:rgba(255,255,255,0.05);';
    const badge = role === 'model' ? tr('roleBrain') : role === 'user' ? tr('roleUser') : tr('roleSystem');
    item.textContent = `${badge}: ${text}`;
    logEl.appendChild(item);
    logEl.scrollTop = logEl.scrollHeight;
  }

  function setStatus(statusKey, connected, params) {
    state.statusKey = statusKey;
    state.statusParams = params || null;
    state.connected = Boolean(connected);
    const stEl = document.getElementById('brain-live-status');
    const btnConn = document.getElementById('brain-live-btn-connect');
    if (stEl) stEl.textContent = tr(statusKey, params);
    if (btnConn) btnConn.textContent = state.connected ? tr('btnDisconnect') : tr('btnConnect');
  }

  function refreshLabels() {
    const navLbl = document.getElementById('nav-live-studio-label');
    if (navLbl) navLbl.textContent = tr('navLiveStudio');
    const modalTitle = document.getElementById('brain-live-modal-title');
    if (modalTitle) modalTitle.textContent = tr('modalTitle');
    setStatus(state.statusKey, state.connected, state.statusParams);
    const btnMic = document.getElementById('brain-live-btn-mic');
    if (btnMic) btnMic.textContent = state.micStream ? tr('btnMicOn') : tr('btnMicOff');
    const btnCam = document.getElementById('brain-live-btn-cam');
    if (btnCam) btnCam.textContent = state.videoMode === 'camera' ? tr('btnCamOn') : tr('btnCam');
    const btnScr = document.getElementById('brain-live-btn-screen');
    if (btnScr) btnScr.textContent = state.videoMode === 'screen' ? tr('btnScreenOn') : tr('btnScreen');
    const optAudio = document.getElementById('brain-live-opt-audio');
    if (optAudio) optAudio.textContent = tr('optAudioOut');
    const optText = document.getElementById('brain-live-opt-text');
    if (optText) optText.textContent = tr('optTextOut');
    const inp = document.getElementById('brain-live-input');
    if (inp) inp.placeholder = tr('inputPlaceholder');
    const sendBtn = document.getElementById('brain-live-btn-send');
    if (sendBtn) sendBtn.textContent = tr('btnSend');
  }

  async function pushMedia(kind, data, mimeType) {
    if (!state.sessionId || !state.ready) return;
    const epoch = state.connectionEpoch;
    try {
      const res = await fetch(`/v1/live/sessions/${encodeURIComponent(state.sessionId)}/media`, {
        method: 'POST', headers: apiHeaders(), redirect: 'error',
        signal: state.mediaAbort.signal,
        body: JSON.stringify({ kind, data, mimeType }),
      });
      if (!res.ok) failConnection(epoch);
    } catch { failConnection(epoch); }
  }

  function stopMic() {
    state.micRequest++;
    if (state.micProcessor) {
      try { state.micProcessor.disconnect(); } catch {}
      state.micProcessor = null;
    }
    if (state.audioCtx) {
      try { state.audioCtx.close(); } catch {}
      state.audioCtx = null;
    }
    if (state.micStream) {
      state.micStream.getTracks().forEach((t) => t.stop());
      state.micStream = null;
    }
    const btn = document.getElementById('brain-live-btn-mic');
    if (btn) btn.textContent = tr('btnMicOff');
  }

  function stopVideo() {
    state.videoRequest++;
    if (state.frameTimer) {
      clearInterval(state.frameTimer);
      state.frameTimer = null;
    }
    if (state.videoStream) {
      state.videoStream.getTracks().forEach((t) => t.stop());
      state.videoStream = null;
    }
    state.videoMode = null;
    const vid = document.getElementById('brain-live-video');
    if (vid) {
      vid.srcObject = null;
      vid.style.display = 'none';
    }
    const btnCam = document.getElementById('brain-live-btn-cam');
    const btnScr = document.getElementById('brain-live-btn-screen');
    if (btnCam) btnCam.textContent = tr('btnCam');
    if (btnScr) btnScr.textContent = tr('btnScreen');
  }

  async function toggleMic() {
    if (state.micStream) {
      stopMic();
      return;
    }
    if (!state.sessionId || !state.ready) {
      appendLog('system', tr('waitReady'));
      return;
    }
    const request = ++state.micRequest;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (request !== state.micRequest || !state.ready) { stream.getTracks().forEach((t) => t.stop()); return; }
      state.micStream = stream;
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      const ctx = new AudioCtx();
      state.audioCtx = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const processor = ctx.createScriptProcessor(4096, 1, 1);
      state.micProcessor = processor;
      processor.onaudioprocess = (ev) => {
        if (request !== state.micRequest || !state.sessionId || !state.ready) return;
        const input = ev.inputBuffer.getChannelData(0);
        const pcmBuf = downsampleFloat32ToPcm16(input, ctx.sampleRate, 16000);
        void pushMedia('audio', arrayBufferToBase64(pcmBuf), 'audio/pcm;rate=16000');
      };
      source.connect(processor);
      processor.connect(ctx.destination);
      const btn = document.getElementById('brain-live-btn-mic');
      if (btn) btn.textContent = tr('btnMicOn');
      appendLog('system', tr('micStreaming'));
    } catch (err) {
      if (request === state.micRequest) { stopMic(); appendLog('system', tr('micError', { error: err.message || err })); }
    }
  }

  async function toggleVideo(mode) {
    if (state.videoMode === mode) {
      stopVideo();
      return;
    }
    stopVideo();
    if (!state.sessionId || !state.ready) {
      appendLog('system', tr('waitReady'));
      return;
    }
    const request = ++state.videoRequest;
    try {
      const stream =
        mode === 'screen'
          ? await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 2 }, audio: false })
          : await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 360 }, audio: false });
      if (request !== state.videoRequest || !state.ready) { stream.getTracks().forEach((t) => t.stop()); return; }
      state.videoStream = stream;
      state.videoMode = mode;

      const vid = document.getElementById('brain-live-video');
      if (vid) {
        vid.srcObject = stream;
        vid.style.display = 'block';
        await vid.play().catch(() => {});
      }

      if (request !== state.videoRequest || !state.ready) return;
      const canvas = document.createElement('canvas');
      const ctx2d = canvas.getContext('2d');
      state.frameTimer = setInterval(() => {
        if (request !== state.videoRequest || !state.ready || !state.sessionId || !vid || vid.videoWidth === 0 || !ctx2d) return;
        const targetW = Math.min(640, vid.videoWidth);
        const targetH = Math.round((vid.videoHeight / vid.videoWidth) * targetW);
        canvas.width = targetW;
        canvas.height = targetH;
        ctx2d.drawImage(vid, 0, 0, targetW, targetH);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.65);
        const base64 = dataUrl.split(',')[1];
        if (base64) {
          void pushMedia('video', base64, 'image/jpeg');
        }
      }, 1000);

      stream.getVideoTracks()[0]?.addEventListener('ended', () => { if (request === state.videoRequest) stopVideo(); });
      const btn = document.getElementById(mode === 'screen' ? 'brain-live-btn-screen' : 'brain-live-btn-cam');
      if (btn) btn.textContent = mode === 'screen' ? tr('btnScreenOn') : tr('btnCamOn');
      appendLog('system', tr('videoStreaming', { label: mode === 'screen' ? tr('screenShareLabel') : tr('cameraLabel') }));
    } catch (err) {
      if (request === state.videoRequest) { stopVideo(); appendLog('system', tr('videoError', { error: err.message || err })); }
    }
  }

  async function disconnectLive() {
    state.connectionEpoch++;
    state.connecting = false;
    state.ready = false;
    clearTimeout(state.readyTimer);
    state.readyTimer = null;
    state.mediaAbort?.abort();
    state.mediaAbort = null;
    stopPlayback(true);
    stopMic();
    stopVideo();
    if (state.eventSource) {
      const previous = state.eventSource;
      state.eventSource = null;
      try { previous.close(); } catch {}
    }
    setStatus('statusIdle', false);
    if (state.sessionId) {
      const sid = state.sessionId;
      state.sessionId = null;
      await fetch(`/v1/live/sessions/${encodeURIComponent(sid)}`, {
        method: 'DELETE',
        headers: apiHeaders(),
        keepalive: true,
      }).catch(() => {});
    }
  }

  async function connectLive() {
    if (state.sessionId || state.connecting) {
      await disconnectLive();
      appendLog('system', tr('sessionClosed'));
      return;
    }
    const epoch = ++state.connectionEpoch;
    state.connecting = true;
    state.mediaAbort = new AbortController();
    state.readyTimer = setTimeout(() => failConnection(epoch), 20000);
    setStatus('statusConnecting', true);
    try {
      const modSelect = document.getElementById('brain-live-modality');
      const modalities = modSelect && modSelect.value === 'text' ? ['TEXT'] : ['AUDIO'];
      // Establish the output context during the click, not from a later SSE callback.
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (modalities[0] === 'AUDIO' && AudioCtx) {
        const ctx = state.playbackCtx = new AudioCtx();
        if (ctx.state === 'suspended') ctx.resume().catch(() => failConnection(epoch));
      }
      const res = await fetch('/v1/live/sessions', {
        signal: state.mediaAbort.signal,
        redirect: 'error',
        method: 'POST',
        headers: apiHeaders(),
        body: JSON.stringify({ modalities }),
      });
      const data = await res.json();
      if (epoch !== state.connectionEpoch) {
        if (res.ok && /^live-[a-z0-9-]+$/i.test(data.sessionId)) await fetch(`/v1/live/sessions/${encodeURIComponent(data.sessionId)}`, { method: 'DELETE', headers: apiHeaders() }).catch(() => {});
        return;
      }
      state.connecting = false;
      if (!res.ok) {
        void disconnectLive();
        setStatus('statusError', false);
        appendLog('system', data.error || tr('httpError', { status: res.status }));
        return;
      }
      if (typeof data.sessionId !== 'string' || !/^live-[a-z0-9-]+$/i.test(data.sessionId)) throw Error('Invalid Live session');
      state.sessionId = data.sessionId;
      setStatus('statusLive', true, { sessionId: data.sessionId });
      appendLog('system', tr('connectedModel', { model: data.model, modalities: modalities.join('+') }));

      // Never attach credentials to a stream URL supplied by the response.
      const es = new EventSource(withTokenQuery(`/v1/live/sessions/${encodeURIComponent(data.sessionId)}/stream`));
      state.eventSource = es;
      const markReady = () => {
        if (state.eventSource !== es) return;
        clearTimeout(state.readyTimer);
        state.readyTimer = null;
        state.ready = true;
        setStatus('statusReady', true, { sessionId: data.sessionId });
      };
      const readyForSession = (ev, connected) => {
        if (state.eventSource !== es) return;
        try {
          const info = JSON.parse(ev.data);
          if (info.sessionId !== state.sessionId) return failConnection(epoch);
          if (!connected || info.state === 'ready') markReady();
        } catch { failConnection(epoch); }
      };
      es.addEventListener('ready', ev => readyForSession(ev, false));
      es.addEventListener('connected', ev => readyForSession(ev, true));
      es.addEventListener('text', (ev) => {
        if (state.eventSource !== es || !state.ready) return;
        try {
          const parsed = JSON.parse(ev.data);
          appendLog('model', parsed.text);
        } catch {}
      });
      es.addEventListener('transcript', (ev) => {
        if (state.eventSource !== es || !state.ready) return;
        try {
          const parsed = JSON.parse(ev.data);
          appendLog(parsed.role === 'user' ? 'user' : 'model', parsed.text);
        } catch {}
      });
      es.addEventListener('audio', (ev) => {
        if (state.eventSource !== es || !state.ready) return;
        try {
          const parsed = JSON.parse(ev.data);
          if (parsed.data) playPcm24k(parsed.data, parsed.mimeType);
        } catch { failConnection(epoch); }
      });
      es.addEventListener('interrupted', () => {
        if (state.eventSource !== es) return;
        stopPlayback();
        appendLog('system', tr('interrupted'));
      });
      // Close EventSource to disable implicit replay. Reconnection is a
      // new user action and never silently resumes microphone/screen capture.
      es.addEventListener('error', () => {
        if (state.eventSource === es) failConnection(epoch);
      });
      es.addEventListener('closed', () => {
        if (state.eventSource === es) void disconnectLive();
      });
    } catch (err) {
      if (epoch !== state.connectionEpoch) return;
      void disconnectLive();
      setStatus('statusError', false);
      appendLog('system', tr('connFailed', { error: err.message || err }));
    }
  }

  function buildStudioModal() {
    if (document.getElementById('brain-live-modal')) return;
    const modal = document.createElement('div');
    modal.id = 'brain-live-modal';
    modal.style.cssText =
      'display:none;position:fixed;right:20px;bottom:20px;width:400px;max-width:calc(100vw - 32px);z-index:9999;' +
      'background:#141824;color:#e8edf5;border:1px solid rgba(255,255,255,0.14);border-radius:14px;' +
      'box-shadow:0 18px 48px rgba(0,0,0,0.45);padding:14px;font-family:inherit;';
    modal.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;">
        <div>
          <strong id="brain-live-modal-title" style="font-size:14px;">${tr('modalTitle')}</strong>
          <span id="brain-live-status" style="margin-left:8px;font-size:12px;opacity:0.75;">${tr('statusIdle')}</span>
        </div>
        <button id="brain-live-close" type="button" style="background:none;border:none;color:#cbd5e1;font-size:18px;cursor:pointer;">&times;</button>
      </div>
      <video id="brain-live-video" muted playsinline style="display:none;width:100%;max-height:180px;border-radius:10px;background:#000;margin-bottom:10px;object-fit:contain;"></video>
      <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px;">
        <button id="brain-live-btn-connect" type="button" style="flex:1;padding:7px 10px;border-radius:8px;border:none;background:#3b82f6;color:#fff;cursor:pointer;font-size:12px;font-weight:600;">${tr('btnConnect')}</button>
        <select id="brain-live-modality" style="padding:6px 8px;border-radius:8px;background:#1e2436;color:#e8edf5;border:1px solid rgba(255,255,255,0.15);font-size:12px;">
          <option id="brain-live-opt-audio" value="audio">${tr('optAudioOut')}</option>
          <option id="brain-live-opt-text" value="text">${tr('optTextOut')}</option>
        </select>
        <button id="brain-live-btn-mic" type="button" style="padding:7px 10px;border-radius:8px;border:1px solid rgba(255,255,255,0.15);background:#1e2436;color:#e8edf5;cursor:pointer;font-size:12px;">${tr('btnMicOff')}</button>
        <button id="brain-live-btn-cam" type="button" style="padding:7px 10px;border-radius:8px;border:1px solid rgba(255,255,255,0.15);background:#1e2436;color:#e8edf5;cursor:pointer;font-size:12px;">${tr('btnCam')}</button>
        <button id="brain-live-btn-screen" type="button" style="padding:7px 10px;border-radius:8px;border:1px solid rgba(255,255,255,0.15);background:#1e2436;color:#e8edf5;cursor:pointer;font-size:12px;">${tr('btnScreen')}</button>
      </div>
      <div id="brain-live-log" style="height:170px;overflow-y:auto;padding:8px;border-radius:10px;background:rgba(0,0,0,0.28);margin-bottom:8px;"></div>
      <form id="brain-live-form" style="display:flex;gap:6px;">
        <input id="brain-live-input" type="text" placeholder="${tr('inputPlaceholder')}" style="flex:1;padding:7px 10px;border-radius:8px;border:1px solid rgba(255,255,255,0.15);background:#1e2436;color:#fff;font-size:12px;">
        <button id="brain-live-btn-send" type="submit" style="padding:7px 12px;border-radius:8px;border:none;background:#10b981;color:#fff;cursor:pointer;font-size:12px;font-weight:600;">${tr('btnSend')}</button>
      </form>
    `;
    document.body.appendChild(modal);

    document.getElementById('brain-live-close')?.addEventListener('click', () => {
      modal.style.display = 'none';
      state.open = false;
      void disconnectLive();
    });
    document.getElementById('brain-live-btn-connect')?.addEventListener('click', () => void connectLive());
    document.getElementById('brain-live-btn-mic')?.addEventListener('click', () => void toggleMic());
    document.getElementById('brain-live-btn-cam')?.addEventListener('click', () => void toggleVideo('camera'));
    document.getElementById('brain-live-btn-screen')?.addEventListener('click', () => void toggleVideo('screen'));
    document.getElementById('brain-live-form')?.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const inputEl = document.getElementById('brain-live-input');
      const text = inputEl ? inputEl.value.trim() : '';
      if (!text || !state.sessionId || !state.ready) return;
      inputEl.value = '';
      appendLog('user', text);
      stopPlayback();
      void pushMedia('text', text);
    });
  }

  function injectSidebarButton() {
    if (document.getElementById('nav-live-studio')) return;
    const navDolls = document.getElementById('nav-view-dolls');
    const navContainer = navDolls?.parentElement;
    if (!navContainer) return;
    const btn = document.createElement('button');
    btn.id = 'nav-live-studio';
    btn.className = 'nav-item';
    btn.type = 'button';
    btn.innerHTML = `<span class="nav-icon">🎙️</span><span id="nav-live-studio-label" class="nav-label">${tr('navLiveStudio')}</span>`;
    btn.addEventListener('click', () => {
      buildStudioModal();
      const modal = document.getElementById('brain-live-modal');
      if (!modal) return;
      state.open = !state.open;
      modal.style.display = state.open ? 'block' : 'none';
      if (!state.open) void disconnectLive();
    });
    navContainer.appendChild(btn);
  }

  window.BrainLiveI18n?.onLocaleChange?.(refreshLabels);
  window.addEventListener?.('pagehide', () => void disconnectLive());

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', injectSidebarButton);
  } else {
    injectSidebarButton();
  }
})();
