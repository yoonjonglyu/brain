// src/web/app.js — Brain Harness Web Client
'use strict';

const currentSessionId = 'default-session';
let currentInterrupt = null;

// DOM Elements
const chatStream = document.getElementById('chat-stream');
const userInput = document.getElementById('user-input');
const btnSend = document.getElementById('btn-send');
const btnReset = document.getElementById('btn-reset');
const profileSelect = document.getElementById('profile-select');
const modelSelect = document.getElementById('model-select');
const profileDesc = document.getElementById('profile-description');
const typingIndicator = document.getElementById('typing-indicator');
const statusMessage = document.getElementById('status-message');
const hitlModal = document.getElementById('hitl-modal');
const hitlToolName = document.getElementById('hitl-tool-name');
const hitlTargetVal = document.getElementById('hitl-target-val');
const hitlRiskDesc = document.getElementById('hitl-risk-desc');
const hitlFeedback = document.getElementById('hitl-feedback');
const btnHitlApprove = document.getElementById('btn-hitl-approve');
const btnHitlReject = document.getElementById('btn-hitl-reject');

// Dynamic initialization
async function initDashboard() {
  try {
    const res = await fetch('/v1/health');
    const data = await res.json();

    if (Array.isArray(data.models) && modelSelect) {
      modelSelect.innerHTML = data.models.map(m =>
        `<option value="${m}" ${m === data.activeModel ? 'selected' : ''}>${m}</option>`
      ).join('');
    }

    if (Array.isArray(data.profiles) && profileSelect) {
      const activeProf = data.activeProfile || 'developer';
      profileSelect.innerHTML = data.profiles.map(p =>
        `<option value="${p}" ${p === activeProf ? 'selected' : ''}>${p}</option>`
      ).join('');
    }
  } catch (err) {
    console.warn('Dashboard init error:', err);
  }
}
initDashboard();

if (modelSelect) {
  modelSelect.addEventListener('change', async (e) => {
    const targetModel = e.target.value;
    try {
      showStatus(`모델을 '${targetModel}'(으)로 변경 중...`);
      const res = await fetch('/v1/models/active', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ modelId: targetModel }),
      });
      const data = await res.json();
      hideStatus();
      if (data.success) {
        appendSystemMessage(`⚙️ 활성 모델이 '${targetModel}'(으)로 변경되었습니다.`);
      }
    } catch (err) {
      hideStatus();
      appendSystemMessage(`❌ 모델 변경 실패: ${err.message}`);
    }
  });
}

// Auto resize textarea
userInput.addEventListener('input', () => {
  userInput.style.height = 'auto';
  userInput.style.height = Math.min(userInput.scrollHeight, 180) + 'px';
});

// Profile Switcher Event
profileSelect.addEventListener('change', async (e) => {
  const newProfile = e.target.value;
  try {
    showStatus(`프로파일을 '${newProfile}'(으)로 전환 중...`);
    const res = await fetch(`/v1/sessions/${currentSessionId}/switch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ profileId: newProfile }),
    });
    const data = await res.json();
    hideStatus();
    if (data.success) {
      appendSystemMessage(`🔄 프로파일이 '${newProfile}'(으)로 변경되었습니다. (Role: ${data.session?.context?.role || 'default'})`);
      updateHeroDescription(newProfile);
    }
  } catch (err) {
    hideStatus();
    appendSystemMessage(`❌ 프로파일 전환 실패: ${err.message}`);
  }
});

// Quick tags click handler
document.querySelectorAll('.tag-pill').forEach((pill) => {
  pill.addEventListener('click', () => {
    const prompt = pill.getAttribute('data-prompt');
    if (prompt) {
      userInput.value = prompt;
      sendMessage();
    }
  });
});

// Reset Chat
let totalSessionTokens = 0;

btnReset.addEventListener('click', async () => {
  if (!confirm('현재 세션의 대화 기록 및 컨텍스트를 초기화하시겠습니까?')) return;
  try {
    await fetch(`/v1/sessions/${currentSessionId}/reset`, { method: 'POST' });
    chatStream.innerHTML = '';
    totalSessionTokens = 0;
    const tokenLabel = document.getElementById('session-tokens-label');
    if (tokenLabel) tokenLabel.textContent = '0 tokens';
    appendSystemMessage('✨ 세션 히스토리와 컨텍스트 메모리가 초기화되었습니다.');
  } catch (err) {
    alert('초기화 실패: ' + err.message);
  }
});

// Send message on Enter (Shift+Enter for newline)
userInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    sendMessage();
  }
});

btnSend.addEventListener('click', sendMessage);

async function sendMessage() {
  const text = userInput.value.trim();
  if (!text) return;

  userInput.value = '';
  userInput.style.height = 'auto';

  // Append user bubble
  appendUserMessage(text);
  showStatus('에이전트가 추론 중입니다...');

  try {
    const response = await fetch(`/v1/sessions/${currentSessionId}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: text }),
    });

    const data = await response.json();
    hideStatus();

    if (data.stats && data.stats.tokens) {
      totalSessionTokens += data.stats.tokens;
      const tokenLabel = document.getElementById('session-tokens-label');
      if (tokenLabel) tokenLabel.textContent = `${totalSessionTokens.toLocaleString()} tokens`;
    }

    if (data.interrupted) {
      // Trigger HITL Modal
      triggerHitlModal(data.interruptPayload);
      appendAgentResponse(data.output, { isInterrupted: true, stats: data.stats });
    } else {
      appendAgentResponse(data.output, { stats: data.stats });
    }
  } catch (err) {
    hideStatus();
    appendSystemMessage(`❌ 통신 오류: ${err.message}`);
  }
}

// HITL Modal Handling
function triggerHitlModal(payload) {
  currentInterrupt = payload;
  hitlToolName.textContent = `${payload.toolCall?.skill}.${payload.toolCall?.skillName}`;
  const target = payload.securityAssessment?.targetPath || payload.securityAssessment?.command || 'N/A';
  hitlTargetVal.textContent = target;
  hitlRiskDesc.textContent = payload.securityAssessment?.potentialRisk || 'Critical Action requiring authorization';
  hitlFeedback.value = '';
  hitlModal.style.display = 'flex';
}

btnHitlApprove.addEventListener('click', () => handleHitlDecision(true));
btnHitlReject.addEventListener('click', () => handleHitlDecision(false));

async function handleHitlDecision(approved) {
  if (!currentInterrupt) return;
  hitlModal.style.display = 'none';

  const interruptId = currentInterrupt.interruptId;
  const feedback = hitlFeedback.value.trim();
  showStatus(approved ? '승인 후 작업을 재개합니다...' : '거절 피드백을 전달합니다...');

  try {
    const res = await fetch(`/v1/sessions/${currentSessionId}/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        interruptId,
        approved,
        feedback: feedback || (approved ? 'Web UI에서 승인됨' : 'Web UI에서 거절됨'),
      }),
    });

    const data = await res.json();
    hideStatus();

    if (data.stats && data.stats.tokens) {
      totalSessionTokens += data.stats.tokens;
      const tokenLabel = document.getElementById('session-tokens-label');
      if (tokenLabel) tokenLabel.textContent = `${totalSessionTokens.toLocaleString()} tokens`;
    }

    if (data.interrupted) {
      triggerHitlModal(data.interruptPayload);
      appendAgentResponse(data.output, { isInterrupted: true, stats: data.stats });
    } else {
      appendAgentResponse(data.output, { stats: data.stats });
    }
  } catch (err) {
    hideStatus();
    appendSystemMessage(`❌ 재개 통신 오류: ${err.message}`);
  } finally {
    currentInterrupt = null;
  }
}

// UI Append Helpers
function appendUserMessage(text) {
  const row = document.createElement('div');
  row.className = 'message-row';
  row.innerHTML = `
    <div class="avatar avatar-user">👤</div>
    <div class="message-content">
      <div class="message-bubble user-bubble">${escapeHtml(text)}</div>
    </div>
  `;
  chatStream.appendChild(row);
  scrollToBottom();
}

function appendAgentResponse(rawText, options = {}) {
  const row = document.createElement('div');
  row.className = 'message-row';

  const avatar = options.isInterrupted ? '⏸️' : '🧠';

  // 푸터 문자열 분리 (stats가 없어도 본문에서 파출)
  let stats = options.stats || {};
  let bodyText = rawText || '';

  const footerMatch = bodyText.match(/\n\n---\nAPI Calls: (\d+) \| Tokens: (\d+)(?: \(입력: (\d+), 출력: (\d+)\))?/);
  if (footerMatch) {
    bodyText = bodyText.replace(/\n\n---\nAPI Calls: \d+ \| Tokens: [^\n]+$/, '').trim();
    if (!stats.tokens && footerMatch[2]) {
      stats = {
        apiCalls: parseInt(footerMatch[1], 10),
        tokens: parseInt(footerMatch[2], 10),
        promptTokens: footerMatch[3] ? parseInt(footerMatch[3], 10) : 0,
        completionTokens: footerMatch[4] ? parseInt(footerMatch[4], 10) : 0,
      };
    }
  }

  const content = renderFormattedAgentXml(bodyText);

  let metaHtml = '';
  if (stats && (stats.tokens || stats.apiCalls)) {
    const tokensFormatted = (stats.tokens || 0).toLocaleString();
    const promptFormatted = (stats.promptTokens || 0).toLocaleString();
    const compFormatted = (stats.completionTokens || 0).toLocaleString();
    metaHtml = `
      <div class="message-meta">
        <span class="meta-tag">⚡ API Calls: ${stats.apiCalls || 1}</span>
        <span class="meta-tag">🪙 토큰: ${tokensFormatted} (입력: ${promptFormatted} / 출력: ${compFormatted})</span>
      </div>
    `;
  }

  row.innerHTML = `
    <div class="avatar avatar-agent">${avatar}</div>
    <div class="message-content">
      <div class="message-bubble agent-bubble">
        ${content}
        ${metaHtml}
      </div>
    </div>
  `;
  chatStream.appendChild(row);
  scrollToBottom();
}

function appendSystemMessage(text) {
  const row = document.createElement('div');
  row.className = 'message-row';
  row.innerHTML = `
    <div class="avatar avatar-user">⚙️</div>
    <div class="message-content">
      <div class="message-bubble user-bubble" style="color: #38bdf8; background: rgba(56, 189, 248, 0.08);">${escapeHtml(text)}</div>
    </div>
  `;
  chatStream.appendChild(row);
  scrollToBottom();
}

function renderFormattedAgentXml(text) {
  if (!text) return '';

  let html = text;

  // Render thinking blocks
  html = html.replace(/<thinking>([\s\S]*?)<\/thinking>/gi, (m, body) => {
    return `
      <div class="thinking-accordion">
        <div class="thinking-header" onclick="this.nextElementSibling.style.display = this.nextElementSibling.style.display === 'none' ? 'block' : 'none'">
          <span>💭 사고 과정 (Thinking) [접기/펼치기]</span>
        </div>
        <div class="thinking-body" style="display: none;">${escapeHtml(body.trim())}</div>
      </div>
    `;
  });

  // Render tool calls
  html = html.replace(/<tool_call\b([^>]*)>([\s\S]*?)<\/tool_call>/gi, (m, attrs, body) => {
    return `<div class="tool-card"><div class="tool-title">🔧 도구 호출 (Tool Call)</div><code>${escapeHtml(body.trim())}</code></div>`;
  });

  // Clean remaining tags and convert newlines
  html = html.replace(/<[^>]+>/g, '').trim();
  return html.replace(/\n/g, '<br>');
}

function showStatus(msg) {
  statusMessage.textContent = msg;
  typingIndicator.style.display = 'flex';
}

function hideStatus() {
  typingIndicator.style.display = 'none';
}

function scrollToBottom() {
  const workspace = document.getElementById('chat-workspace');
  workspace.scrollTop = workspace.scrollHeight;
}

function updateHeroDescription(profileId) {
  if (profileId === 'chat') {
    profileDesc.innerHTML = '현재 <strong>Chat 프로파일</strong>이 활성화되어 있습니다. 외부 시스템 변경 없이 순수한 대화 및 전문 조언에 집중합니다.';
  } else if (profileId === 'reviewer') {
    profileDesc.innerHTML = '현재 <strong>Reviewer 프로파일</strong>이 활성화되어 있습니다. 코드 결함 검증, 테스트 생성 및 보안 감사를 전담합니다.';
  } else {
    profileDesc.innerHTML = '현재 <strong>Developer 프로파일</strong>이 활성화되어 있습니다. 파일 시스템 및 터미널 샌드박스를 활용한 자율 코딩을 수행할 수 있습니다.';
  }
}

function escapeHtml(str) {
  if (!str) return '';
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
