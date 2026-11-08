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

    updateOnboardingBannerState(!!data.needsOnboarding);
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
      appendSystemMessage(`🔄 프로파일이 '${newProfile}'(으)로 변경되었습니다. (Profile: ${data.session?.profile?.name || newProfile})`);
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
  } else if (profileId === 'game-developer') {
    profileDesc.innerHTML = '현재 <strong>Game Developer 프로파일</strong>이 활성화되어 있습니다. 3D Blender Python 샌드박스와 게임 에셋 파이프라인을 자율 구동합니다.';
  } else if (profileId.startsWith('character-')) {
    profileDesc.innerHTML = `현재 <strong>캐릭터 페르소나 (${escapeHtml(profileId)})</strong>가 활성화되어 있습니다. 몰입형 캐릭터 롤플레잉 및 대화가 진행됩니다.`;
  } else {
    profileDesc.innerHTML = '현재 <strong>Developer 프로파일</strong>이 활성화되어 있습니다. 7대 통합 스킬북(web, git, editor, system, blender, file, shell)을 활용한 자율 코딩을 수행할 수 있습니다.';
  }
}

function escapeHtml(str) {
  if (!str) return '';
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// ── Modals & Feature Panels ──────────────────────────────────────────────────
// 1. Skills Modal
const skillsModal = document.getElementById('skills-modal');
const btnOpenSkills = document.getElementById('btn-open-skills');
const btnCloseSkills = document.getElementById('btn-close-skills');
const skillsCatalogList = document.getElementById('skills-catalog-list');

if (btnOpenSkills) {
  btnOpenSkills.addEventListener('click', async () => {
    skillsModal.style.display = 'flex';
    try {
      skillsCatalogList.innerHTML = '<div class="loading-spinner">스킬북 목록 조회 중...</div>';
      const res = await fetch('/v1/skills');
      const data = await res.json();
      if (data.skills && data.skills.length > 0) {
        skillsCatalogList.innerHTML = data.skills.map(s => `
          <div class="skill-card">
            <div class="skill-card-header">
              <span class="skill-title">${escapeHtml(s.name)}</span>
              <span class="skill-category">${escapeHtml(s.category)}</span>
            </div>
            <div class="skill-desc">${escapeHtml(s.description)}</div>
            <div class="skill-actions-wrap">
              ${(s.functions || []).map(f => `<span class="skill-func-chip" title="${escapeHtml(f.description)}">${escapeHtml(f.name)}</span>`).join('')}
            </div>
          </div>
        `).join('');
      } else {
        skillsCatalogList.innerHTML = '<div>등록된 스킬북이 없습니다.</div>';
      }
    } catch (err) {
      skillsCatalogList.innerHTML = `<div style="color: #f43f5e;">스킬북 로드 오류: ${err.message}</div>`;
    }
  });
}
if (btnCloseSkills) {
  btnCloseSkills.addEventListener('click', () => { skillsModal.style.display = 'none'; });
}

// 2. Assistant Tasks & Briefings Modal
const tasksModal = document.getElementById('tasks-modal');
const btnOpenTasks = document.getElementById('btn-open-tasks');
const btnCloseTasks = document.getElementById('btn-close-tasks');
const tasksList = document.getElementById('tasks-list');
const briefingsList = document.getElementById('briefings-list');
const assistantStatsBar = document.getElementById('assistant-stats-bar');
const btnEnqueueTask = document.getElementById('btn-enqueue-task');
const newTaskTitle = document.getElementById('new-task-title');
const newTaskPrompt = document.getElementById('new-task-prompt');

async function loadTasksData() {
  try {
    const [statusRes, tasksRes, briefingsRes] = await Promise.all([
      fetch('/v1/assistant/status').then(r => r.json()),
      fetch('/v1/assistant/tasks').then(r => r.json()),
      fetch('/v1/assistant/briefings?limit=5').then(r => r.json()),
    ]);

    if (statusRes.success && assistantStatsBar) {
      assistantStatsBar.innerHTML = `
        <span class="meta-tag">워커: ${statusRes.workerRunning ? '🟢 가동 중' : '⚪ 대기'}</span>
        <span class="meta-tag">대기: ${statusRes.pending}</span>
        <span class="meta-tag">실행 중: ${statusRes.running}</span>
        <span class="meta-tag">완료: ${statusRes.completed}</span>
        <span class="meta-tag">실패: ${statusRes.failed}</span>
      `;
    }

    if (tasksRes.tasks && tasksList) {
      if (tasksRes.tasks.length === 0) {
        tasksList.innerHTML = '<div style="padding: 12px; color: var(--text-muted);">현재 큐에 등록된 태스크가 없습니다.</div>';
      } else {
        tasksList.innerHTML = tasksRes.tasks.map(t => {
          const isStoppable = t.status === 'pending' || t.status === 'running';
          return `
            <div class="task-item-row">
              <div style="flex: 1; min-width: 0; padding-right: 10px;">
                <div style="font-weight: 600; text-overflow: ellipsis; overflow: hidden; white-space: nowrap;">${escapeHtml(t.title)}</div>
                <div style="font-size: 0.75rem; color: var(--text-muted);">${escapeHtml(t.profileId)} | ID: <code>${t.id}</code></div>
              </div>
              <div style="display: flex; align-items: center; gap: 8px;">
                <span class="task-badge-status task-status-${t.status}">${t.status}</span>
                ${isStoppable ? `<button class="btn-action-task btn-cancel-task" data-id="${t.id}" title="작업 중지/취소">🛑 중지</button>` : ''}
                <button class="btn-action-task btn-delete-task" data-id="${t.id}" title="큐에서 영구 삭제">🗑️ 삭제</button>
              </div>
            </div>
          `;
        }).join('');

        // Action button event listeners
        tasksList.querySelectorAll('.btn-cancel-task').forEach(btn => {
          btn.addEventListener('click', async (e) => {
            const taskId = e.currentTarget.getAttribute('data-id');
            if (!confirm(`태스크 [${taskId}] 실행을 중지/취소하시겠습니까?`)) return;
            try {
              const res = await fetch(`/v1/assistant/tasks/${taskId}/cancel`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ reason: '사용자 요청으로 웹에서 중지됨' }),
              });
              const data = await res.json();
              if (data.success) {
                appendSystemMessage(`🛑 태스크 중지 완료: [${taskId}]`);
                loadTasksData();
              }
            } catch (err) {
              alert('중지 실패: ' + err.message);
            }
          });
        });

        tasksList.querySelectorAll('.btn-delete-task').forEach(btn => {
          btn.addEventListener('click', async (e) => {
            const taskId = e.currentTarget.getAttribute('data-id');
            if (!confirm(`태스크 [${taskId}]를 완전히 삭제하시겠습니까?`)) return;
            try {
              const res = await fetch(`/v1/assistant/tasks/${taskId}`, { method: 'DELETE' });
              const data = await res.json();
              if (data.success) {
                appendSystemMessage(`🗑️ 태스크 삭제 완료: [${taskId}]`);
                loadTasksData();
              }
            } catch (err) {
              alert('삭제 실패: ' + err.message);
            }
          });
        });
      }
    }

    if (briefingsRes.briefings && briefingsList) {
      if (briefingsRes.briefings.length === 0) {
        briefingsList.innerHTML = '<div style="padding: 12px; color: var(--text-muted);">아직 완료된 브리핑 내역이 없습니다.</div>';
      } else {
        briefingsList.innerHTML = briefingsRes.briefings.map(b => `
          <div class="briefing-card">
            <div class="briefing-card-head">
              <span><strong>${escapeHtml(b.title)}</strong></span>
              <span>${b.timestamp ? b.timestamp.slice(11, 19) : ''}</span>
            </div>
            <div class="briefing-card-summary">${escapeHtml(b.summary || '')}</div>
          </div>
        `).join('');
      }
    }
  } catch (err) {
    console.error('Failed to load tasks data:', err);
  }
}

if (btnOpenTasks) {
  btnOpenTasks.addEventListener('click', () => {
    tasksModal.style.display = 'flex';
    loadTasksData();
  });
}
if (btnCloseTasks) {
  btnCloseTasks.addEventListener('click', () => { tasksModal.style.display = 'none'; });
}
if (btnEnqueueTask) {
  btnEnqueueTask.addEventListener('click', async () => {
    const title = newTaskTitle.value.trim();
    const prompt = newTaskPrompt.value.trim() || title;
    if (!title) return alert('태스크 제목을 입력하세요.');

    try {
      const res = await fetch('/v1/assistant/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, prompt, priority: 'high' }),
      });
      const data = await res.json();
      if (data.success) {
        newTaskTitle.value = '';
        newTaskPrompt.value = '';
        loadTasksData();
        appendSystemMessage(`📋 태스크 등록 완료: [${title}]`);
      }
    } catch (err) {
      alert('태스크 등록 실패: ' + err.message);
    }
  });
}

const btnClearTasks = document.getElementById('btn-clear-tasks');
if (btnClearTasks) {
  btnClearTasks.addEventListener('click', async () => {
    if (!confirm('완료, 취소, 실패된 태스크들을 목록에서 일괄 정리하시겠습니까?')) return;
    try {
      const res = await fetch('/v1/assistant/tasks/clear', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ statuses: ['completed', 'cancelled', 'failed'] }),
      });
      const data = await res.json();
      if (data.success) {
        appendSystemMessage(`🧹 완료된 태스크 ${data.clearedCount}개 정리 완료`);
        loadTasksData();
      }
    } catch (err) {
      alert('정리 실패: ' + err.message);
    }
  });
}

// 3. Harness² Modal
const harness2Modal = document.getElementById('harness2-modal');
const btnOpenHarness2 = document.getElementById('btn-open-harness2');
const btnCloseHarness2 = document.getElementById('btn-close-harness2');
const harness2DomainsList = document.getElementById('harness2-domains-list');

if (btnOpenHarness2) {
  btnOpenHarness2.addEventListener('click', async () => {
    harness2Modal.style.display = 'flex';
    try {
      harness2DomainsList.innerHTML = '<div class="loading-spinner">도메인 라이브러리 조회 중...</div>';
      const res = await fetch('/v1/harness2/domains');
      const data = await res.json();

      if (data.domains && data.domains.length > 0) {
        let html = '';
        for (const dom of data.domains) {
          const guideRes = await fetch(`/v1/harness2/guidance?domain=${encodeURIComponent(dom.name)}`);
          const guideData = await guideRes.json();
          const lessons = guideData.guidance || [];

          html += `
            <div class="domain-card">
              <div class="domain-card-head">
                <span class="domain-title">🌐 [${escapeHtml(dom.name)}]</span>
                <span class="skill-category">${dom.lessonsCount}개 실증 교훈</span>
              </div>
              <div class="lessons-wrap">
                ${lessons.length > 0 ? lessons.map((l, i) => `<div class="lesson-item">${i + 1}. ${escapeHtml(l)}</div>`).join('') : '<div class="lesson-item" style="color: var(--text-muted);">축적된 교훈이 없습니다.</div>'}
              </div>
            </div>
          `;
        }
        harness2DomainsList.innerHTML = html;
      } else {
        harness2DomainsList.innerHTML = '<div style="padding: 12px; color: var(--text-muted);">현재 축적된 도메인 라이브러리가 없습니다.</div>';
      }
    } catch (err) {
      harness2DomainsList.innerHTML = `<div style="color: #f43f5e;">도메인 라이브러리 로드 실패: ${err.message}</div>`;
    }
  });
}
if (btnCloseHarness2) {
  btnCloseHarness2.addEventListener('click', () => { harness2Modal.style.display = 'none'; });
}

// 4. .env Configuration & Onboarding Modal
const envModal = document.getElementById('env-modal');
const btnOpenEnv = document.getElementById('btn-open-env');
const btnCloseEnv = document.getElementById('btn-close-env');
const btnOnboardingStart = document.getElementById('btn-onboarding-start');
const onboardingBanner = document.getElementById('onboarding-banner');
const envFilePathEl = document.getElementById('env-file-path');
const envStatusBadgeEl = document.getElementById('env-status-badge');
const envVarsContainer = document.getElementById('env-vars-container');
const btnSaveEnv = document.getElementById('btn-save-env');
const btnInitEnvTemplate = document.getElementById('btn-init-env-template');
const envSaveFeedback = document.getElementById('env-save-feedback');
const customEnvKeyInput = document.getElementById('custom-env-key');
const customEnvValInput = document.getElementById('custom-env-val');
const btnAddCustomEnv = document.getElementById('btn-add-custom-env');

function updateOnboardingBannerState(needsOnboarding) {
  if (onboardingBanner) {
    onboardingBanner.style.display = needsOnboarding ? 'flex' : 'none';
  }
  if (btnOpenEnv) {
    if (needsOnboarding) {
      btnOpenEnv.classList.add('btn-pill-warn');
      btnOpenEnv.textContent = '⚠️ 환경설정 (.env 미설정)';
    } else {
      btnOpenEnv.classList.remove('btn-pill-warn');
      btnOpenEnv.textContent = '⚙️ 환경설정 (.env)';
    }
  }
}

async function openEnvModal() {
  if (!envModal) return;
  envModal.style.display = 'flex';
  if (envSaveFeedback) envSaveFeedback.textContent = '';
  await loadEnvData();
}

async function loadEnvData() {
  if (!envVarsContainer) return;
  try {
    envVarsContainer.innerHTML = '<div class="loading-spinner">.env 환경변수 상태를 불러오는 중...</div>';
    const res = await fetch('/v1/env');
    const data = await res.json();

    if (envFilePathEl && data.envPath) {
      envFilePathEl.textContent = data.envPath;
    }
    if (envStatusBadgeEl) {
      if (data.hasAnyApiKey) {
        envStatusBadgeEl.textContent = '🟢 API 키 정상 등록됨';
        envStatusBadgeEl.style.background = 'rgba(16, 185, 129, 0.2)';
        envStatusBadgeEl.style.color = '#34d399';
      } else {
        envStatusBadgeEl.textContent = '🟠 API 키 미설정 (온보딩 필요)';
        envStatusBadgeEl.style.background = 'rgba(245, 158, 11, 0.2)';
        envStatusBadgeEl.style.color = '#fbbf24';
      }
    }

    updateOnboardingBannerState(!!data.needsOnboarding);

    if (Array.isArray(data.models) && modelSelect) {
      modelSelect.innerHTML = data.models.map(m =>
        `<option value="${m}" ${m === data.activeModel ? 'selected' : ''}>${m}</option>`
      ).join('');
    }

    const vars = Array.isArray(data.variables) ? data.variables : [];
    const categories = [
      { id: 'providers', title: '🔑 1. AI 모델 프로바이더 API 키 (필수 1개 이상)' },
      { id: 'gateway', title: '🤖 2. 24/7 텔레그램 자율 비서 & 게이트웨이' },
      { id: 'server', title: '🌐 3. 웹 서버 & 프로덕션 에이전트 백엔드 설정' },
      { id: 'custom', title: '🧩 4. 사용자 정의 커스텀 환경변수' },
    ];

    let html = '';
    for (const cat of categories) {
      const items = vars.filter(v => v.category === cat.id);
      if (items.length === 0) continue;

      html += `
        <div class="env-group">
          <div class="env-group-title">${cat.title}</div>
          <div class="env-group-list">
            ${items.map(v => `
              <div class="env-row" data-env-key="${escapeHtml(v.key)}">
                <div class="env-row-meta">
                  <div class="env-key-line">
                    <code class="env-key-name">${escapeHtml(v.key)}</code>
                    <span class="env-key-label">${escapeHtml(v.label || '')}</span>
                    <span class="env-status-chip ${v.isSet ? 'chip-set' : 'chip-unset'}">
                      ${v.isSet ? `설정됨 (${escapeHtml(v.value)})` : '미설정'}
                    </span>
                  </div>
                  <div class="env-key-desc">${escapeHtml(v.description || '')}</div>
                </div>
                <div class="env-row-controls">
                  <input
                    type="${v.secret ? 'password' : 'text'}"
                    class="env-input-field"
                    data-key="${escapeHtml(v.key)}"
                    placeholder="${v.isSet ? '변경할 새 값 입력 (유지하려면 비워두세요)' : escapeHtml(v.placeholder || '값 입력...')}"
                    autocomplete="off"
                  />
                  ${v.isSet ? `<button type="button" class="btn-action-task btn-delete-task btn-unset-env" data-unset-key="${escapeHtml(v.key)}" title=".env에서 제거">삭제</button>` : ''}
                </div>
              </div>
            `).join('')}
          </div>
        </div>
      `;
    }

    envVarsContainer.innerHTML = html || '<div style="padding:12px;">표시할 환경변수가 없습니다.</div>';

    envVarsContainer.querySelectorAll('.btn-unset-env').forEach(btn => {
      btn.addEventListener('click', async () => {
        const targetKey = btn.getAttribute('data-unset-key');
        if (!targetKey) return;
        if (!confirm(`환경변수 '${targetKey}'를 .env에서 제거하시겠습니까?`)) return;
        try {
          const delRes = await fetch(`/v1/env/${encodeURIComponent(targetKey)}`, { method: 'DELETE' });
          const delData = await delRes.json();
          if (delData.success) {
            if (envSaveFeedback) envSaveFeedback.textContent = `🗑️ '${targetKey}' 제거 완료`;
            await loadEnvData();
          }
        } catch (err) {
          alert('삭제 실패: ' + err.message);
        }
      });
    });
  } catch (err) {
    envVarsContainer.innerHTML = `<div style="color: #f43f5e;">.env 설정 로드 실패: ${escapeHtml(err.message)}</div>`;
  }
}

async function saveEnvChanges() {
  if (!envVarsContainer) return;
  const inputs = envVarsContainer.querySelectorAll('.env-input-field');
  const updates = {};

  inputs.forEach(input => {
    const k = input.getAttribute('data-key');
    const val = input.value.trim();
    if (k && val !== '') {
      updates[k] = val;
    }
  });

  if (customEnvKeyInput && customEnvValInput) {
    const customK = customEnvKeyInput.value.trim();
    const customV = customEnvValInput.value.trim();
    if (customK && customV) {
      updates[customK] = customV;
      customEnvKeyInput.value = '';
      customEnvValInput.value = '';
    }
  }

  if (Object.keys(updates).length === 0) {
    if (envSaveFeedback) envSaveFeedback.textContent = 'ℹ️ 변경하거나 새로 입력한 항목이 없습니다.';
    return;
  }

  try {
    if (envSaveFeedback) envSaveFeedback.textContent = '⏳ .env 저장 및 모델 핫리로드 중...';
    const res = await fetch('/v1/env', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ variables: updates }),
    });
    const data = await res.json();
    if (data.success) {
      if (envSaveFeedback) {
        envSaveFeedback.textContent = `✅ ${Object.keys(updates).length}개 항목이 .env에 저장되고 즉시 반영되었습니다!`;
      }
      appendSystemMessage(`⚙️ .env 환경변수 업데이트 완료 (${Object.keys(updates).join(', ')})`);
      await loadEnvData();
    } else {
      if (envSaveFeedback) envSaveFeedback.textContent = `❌ 저장 실패: ${data.error || '알 수 없는 오류'}`;
    }
  } catch (err) {
    if (envSaveFeedback) envSaveFeedback.textContent = `❌ 통신 오류: ${err.message}`;
  }
}

if (btnOpenEnv) btnOpenEnv.addEventListener('click', openEnvModal);
if (btnOnboardingStart) btnOnboardingStart.addEventListener('click', openEnvModal);
if (btnCloseEnv) btnCloseEnv.addEventListener('click', () => { envModal.style.display = 'none'; });
if (btnSaveEnv) btnSaveEnv.addEventListener('click', saveEnvChanges);

if (btnAddCustomEnv) {
  btnAddCustomEnv.addEventListener('click', async () => {
    const k = customEnvKeyInput ? customEnvKeyInput.value.trim() : '';
    const v = customEnvValInput ? customEnvValInput.value.trim() : '';
    if (!k || !v) {
      alert('추가할 변수명(KEY)과 값(VALUE)을 모두 입력하세요.');
      return;
    }
    await saveEnvChanges();
  });
}

if (btnInitEnvTemplate) {
  btnInitEnvTemplate.addEventListener('click', async () => {
    try {
      const res = await fetch('/v1/env', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ init: true }),
      });
      const data = await res.json();
      if (data.success) {
        if (envSaveFeedback) envSaveFeedback.textContent = `📄 기본 .env 템플릿 확인 완료 (${data.envPath})`;
        await loadEnvData();
      }
    } catch (err) {
      alert('템플릿 초기화 오류: ' + err.message);
    }
  });
}


