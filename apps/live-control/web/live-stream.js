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
    micStream: null,
    videoStream: null,
    videoMode: null, // 'camera' | 'screen' | null
    audioCtx: null,
    micProcessor: null,
    playbackCtx: null,
    nextPlayTime: 0,
    frameTimer: null,
    open: false,
  };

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

  function playPcm24k(base64Data, sampleRate = 24000) {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      if (!state.playbackCtx) {
        state.playbackCtx = new AudioCtx({ sampleRate });
        state.nextPlayTime = state.playbackCtx.currentTime;
      }
      const ctx = state.playbackCtx;
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      const int16 = base64ToInt16(base64Data);
      const float32 = new Float32Array(int16.length);
      for (let i = 0; i < int16.length; i++) float32[i] = int16[i] / 0x8000;
      const buf = ctx.createBuffer(1, float32.length, sampleRate);
      buf.copyToChannel(float32, 0);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      const startAt = Math.max(ctx.currentTime + 0.02, state.nextPlayTime);
      src.start(startAt);
      state.nextPlayTime = startAt + buf.duration;
    } catch {}
  }

  function appendLog(role, text) {
    const logEl = document.getElementById('brain-live-log');
    if (!logEl || !text) return;
    const item = document.createElement('div');
    item.style.cssText = 'margin:6px 0;padding:6px 10px;border-radius:8px;font-size:13px;line-height:1.45;background:rgba(255,255,255,0.05);';
    const badge = role === 'model' ? '🤖 Brain' : role === 'user' ? '🧑 You' : 'ℹ️ System';
    item.textContent = `${badge}: ${text}`;
    logEl.appendChild(item);
    logEl.scrollTop = logEl.scrollHeight;
  }

  function setStatus(label, connected) {
    const stEl = document.getElementById('brain-live-status');
    const btnConn = document.getElementById('brain-live-btn-connect');
    if (stEl) stEl.textContent = label;
    if (btnConn) btnConn.textContent = connected ? '⏹ Disconnect' : '🔴 Start Live';
  }

  async function pushMedia(kind, data, mimeType) {
    if (!state.sessionId || !state.ready) return;
    await fetch(`/v1/live/sessions/${encodeURIComponent(state.sessionId)}/media`, {
      method: 'POST',
      headers: apiHeaders(),
      body: JSON.stringify({ kind, data, mimeType }),
    }).catch(() => {});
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
    if (btn) btn.textContent = '🎤 Mic Off';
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
    if (btnCam) btnCam.textContent = '📷 Camera';
    if (btnScr) btnScr.textContent = '🖥️ Screen';
  }

  async function toggleMic() {
    if (state.micStream) {
      stopMic();
      return;
    }
    if (!state.sessionId || !state.ready) {
      appendLog('system', 'Wait until Live session is ready.');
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
      if (btn) btn.textContent = '🎤 Mic On';
      appendLog('system', 'Microphone streaming (16kHz PCM) active.');
    } catch (err) {
      if (request === state.micRequest) { stopMic(); appendLog('system', `Mic error: ${err.message || err}`); }
    }
  }

  async function toggleVideo(mode) {
    if (state.videoMode === mode) {
      stopVideo();
      return;
    }
    stopVideo();
    if (!state.sessionId || !state.ready) {
      appendLog('system', 'Wait until Live session is ready.');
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
      if (btn) btn.textContent = mode === 'screen' ? '🖥️ Screen On' : '📷 Camera On';
      appendLog('system', `${mode === 'screen' ? 'Screen share' : 'Camera'} streaming (1fps JPEG) active.`);
    } catch (err) {
      if (request === state.videoRequest) { stopVideo(); appendLog('system', `Video error: ${err.message || err}`); }
    }
  }

  async function disconnectLive() {
    state.connectionEpoch++;
    state.connecting = false;
    state.ready = false;
    if (state.playbackCtx) {
      try { state.playbackCtx.close(); } catch {}
      state.playbackCtx = null;
      state.nextPlayTime = 0;
    }
    stopMic();
    stopVideo();
    if (state.eventSource) {
      try { state.eventSource.close(); } catch {}
      state.eventSource = null;
    }
    setStatus('Idle', false);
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
      appendLog('system', 'Live session closed.');
      return;
    }
    const epoch = ++state.connectionEpoch;
    state.connecting = true;
    setStatus('Connecting...', true);
    try {
      const modSelect = document.getElementById('brain-live-modality');
      const modalities = modSelect && modSelect.value === 'text' ? ['TEXT'] : ['AUDIO'];
      const res = await fetch('/v1/live/sessions', {
        method: 'POST',
        headers: apiHeaders(),
        body: JSON.stringify({ modalities }),
      });
      const data = await res.json();
      if (epoch !== state.connectionEpoch) {
        if (res.ok && data.sessionId) await fetch(`/v1/live/sessions/${encodeURIComponent(data.sessionId)}`, { method: 'DELETE', headers: apiHeaders() }).catch(() => {});
        return;
      }
      state.connecting = false;
      if (!res.ok) {
        setStatus('Error', false);
        appendLog('system', data.error || `HTTP ${res.status}`);
        return;
      }
      state.sessionId = data.sessionId;
      setStatus(`Live (${data.sessionId})`, true);
      appendLog('system', `Connected to ${data.model} [${modalities.join('+')}]`);

      const es = new EventSource(withTokenQuery(data.streamUrl));
      state.eventSource = es;
      const markReady = () => {
        if (state.eventSource !== es) return;
        state.ready = true;
        setStatus(`Ready (${data.sessionId})`, true);
      };
      es.addEventListener('ready', markReady);
      es.addEventListener('connected', (ev) => {
        try { if (JSON.parse(ev.data).state === 'ready') markReady(); } catch {}
      });
      es.addEventListener('text', (ev) => {
        try {
          const parsed = JSON.parse(ev.data);
          appendLog('model', parsed.text);
        } catch {}
      });
      es.addEventListener('transcript', (ev) => {
        try {
          const parsed = JSON.parse(ev.data);
          appendLog(parsed.role === 'user' ? 'user' : 'model', parsed.text);
        } catch {}
      });
      es.addEventListener('audio', (ev) => {
        if (state.eventSource !== es || !state.ready) return;
        try {
          const parsed = JSON.parse(ev.data);
          if (parsed.data) playPcm24k(parsed.data, 24000);
        } catch {}
      });
      es.addEventListener('interrupted', () => {
        if (state.eventSource !== es) return;
        if (state.playbackCtx) {
          try { state.playbackCtx.close(); } catch {}
          state.playbackCtx = null;
          state.nextPlayTime = 0;
        }
        appendLog('system', 'Model output interrupted (barge-in).');
      });
      es.addEventListener('error', (ev) => {
        try {
          const parsed = JSON.parse(ev.data);
          if (parsed?.message) appendLog('system', `Error: ${parsed.message}`);
        } catch {}
      });
      es.addEventListener('closed', () => {
        if (state.eventSource === es) void disconnectLive();
      });
    } catch (err) {
      if (epoch !== state.connectionEpoch) return;
      await disconnectLive();
      setStatus('Error', false);
      appendLog('system', `Connection failed: ${err.message || err}`);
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
          <strong style="font-size:14px;">🎙️ Brain Live Studio</strong>
          <span id="brain-live-status" style="margin-left:8px;font-size:12px;opacity:0.75;">Idle</span>
        </div>
        <button id="brain-live-close" type="button" style="background:none;border:none;color:#cbd5e1;font-size:18px;cursor:pointer;">&times;</button>
      </div>
      <video id="brain-live-video" muted playsinline style="display:none;width:100%;max-height:180px;border-radius:10px;background:#000;margin-bottom:10px;object-fit:contain;"></video>
      <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px;">
        <button id="brain-live-btn-connect" type="button" style="flex:1;padding:7px 10px;border-radius:8px;border:none;background:#3b82f6;color:#fff;cursor:pointer;font-size:12px;font-weight:600;">🔴 Start Live</button>
        <select id="brain-live-modality" style="padding:6px 8px;border-radius:8px;background:#1e2436;color:#e8edf5;border:1px solid rgba(255,255,255,0.15);font-size:12px;">
          <option value="audio">Audio Out</option>
          <option value="text">Text Out</option>
        </select>
        <button id="brain-live-btn-mic" type="button" style="padding:7px 10px;border-radius:8px;border:1px solid rgba(255,255,255,0.15);background:#1e2436;color:#e8edf5;cursor:pointer;font-size:12px;">🎤 Mic Off</button>
        <button id="brain-live-btn-cam" type="button" style="padding:7px 10px;border-radius:8px;border:1px solid rgba(255,255,255,0.15);background:#1e2436;color:#e8edf5;cursor:pointer;font-size:12px;">📷 Camera</button>
        <button id="brain-live-btn-screen" type="button" style="padding:7px 10px;border-radius:8px;border:1px solid rgba(255,255,255,0.15);background:#1e2436;color:#e8edf5;cursor:pointer;font-size:12px;">🖥️ Screen</button>
      </div>
      <div id="brain-live-log" style="height:170px;overflow-y:auto;padding:8px;border-radius:10px;background:rgba(0,0,0,0.28);margin-bottom:8px;"></div>
      <form id="brain-live-form" style="display:flex;gap:6px;">
        <input id="brain-live-input" type="text" placeholder="Type message or barge-in..." style="flex:1;padding:7px 10px;border-radius:8px;border:1px solid rgba(255,255,255,0.15);background:#1e2436;color:#fff;font-size:12px;">
        <button type="submit" style="padding:7px 12px;border-radius:8px;border:none;background:#10b981;color:#fff;cursor:pointer;font-size:12px;font-weight:600;">Send</button>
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
    btn.innerHTML = '<span class="nav-icon">🎙️</span><span class="nav-label">Live Studio</span>';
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

  window.addEventListener?.('pagehide', () => void disconnectLive());

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', injectSidebarButton);
  } else {
    injectSidebarButton();
  }
})();
