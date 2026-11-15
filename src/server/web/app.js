// src/web/app.js — Brain Harness Web Client
'use strict';

// ── Server Remote Access & Auth Token Manager ────────────────────────────────
let serverToken = localStorage.getItem('brain_server_token') || '';
try {
  const urlParams = new URLSearchParams(window.location.search);
  if (urlParams.has('token')) {
    serverToken = urlParams.get('token');
    localStorage.setItem('brain_server_token', serverToken);
    urlParams.delete('token');
    const cleanSearch = urlParams.toString();
    const cleanUrl = window.location.pathname + (cleanSearch ? `?${cleanSearch}` : '') + window.location.hash;
    window.history.replaceState({}, document.title, cleanUrl);
  }
} catch (_) {}

const originalFetch = window.fetch;
window.fetch = async function (input, init = {}) {
  const url = typeof input === 'string' ? input : (input && input.url ? input.url : '');
  const headers = new Headers(init.headers || (typeof input !== 'string' && input && input.headers ? input.headers : {}));

  // Attach Bearer token for /v1/ API calls if available
  if (url.includes('/v1/') && serverToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${serverToken}`);
  }

  const response = await originalFetch(input, { ...init, headers });

  // Handle 401 Unauthorized by prompting user for server token
  if (response.status === 401 && url.includes('/v1/')) {
    const inputToken = prompt('🔑 [Brain Server Authentication]\nEnter the server auth token displayed in your Brain server console for remote access:');
    if (inputToken && inputToken.trim()) {
      serverToken = inputToken.trim();
      localStorage.setItem('brain_server_token', serverToken);
      headers.set('Authorization', `Bearer ${serverToken}`);
      return originalFetch(input, { ...init, headers });
    }
  }

  return response;
};

const currentSessionId = 'default-session';
let currentInterrupt = null;
let currentProfileId = 'developer';

// ── i18n Localization Dictionary (English First + Korean Support) ────────────
const I18N = {
  en: {
    langToggle: '🌐 EN',
    lblProfile: 'Profile:',
    lblModel: 'Model:',
    btnEnv: '⚙️ Settings (.env)',
    btnEnvWarn: '⚠️ Settings (.env missing)',
    btnSkills: '🛠️ Skillbook',
    btnTasks: '📋 Assistant Tasks',
    btnHarness2: '🧠 Harness²',
    sessionBadge: 'Active Session',
    tokenBadge: 'Accumulated Tokens Used',
    btnResetTitle: 'Reset Conversation History',
    welcomeTitle: 'Welcome to Enterprise Brain Harness',
    profileDescDeveloper: 'Currently, <strong>Developer profile</strong> is active. You can perform autonomous software engineering tasks leveraging 7 integrated agent tools (web, git, editor, system, blender, file, shell) and Harness² recursive execution.',
    profileDescChat: 'Currently, <strong>Chat profile</strong> is active. Focuses on pure dialogue, reasoning, and domain consultation without making external environment changes.',
    profileDescReviewer: 'Currently, <strong>Reviewer profile</strong> is active. Dedicated to defect auditing, security vulnerability assessment, and unit test generation.',
    profileDescGameDev: 'Currently, <strong>Game Developer profile</strong> is active. Autonomously operates 3D Blender Python sandboxes and game asset generation pipelines.',
    profileDescCharacter: 'Currently, <strong>Character Persona ({name})</strong> is active. Engaged in immersive persona dialogue.',
    onboardingWarnTitle: '⚠️ No AI Provider API Keys Configured!',
    onboardingWarnDesc: 'To enable autonomous agent reasoning, please register your Gemini, OpenAI, or OpenRouter API key in .env settings.',
    btnOnboardingStart: '🔑 Configure .env Now',
    inputPlaceholder: 'Type a message or slash command (/profile, /help)...',
    statusReasoning: 'Agent is reasoning...',
    statusSwitchingModel: "Switching model to '{model}'...",
    statusModelUpdated: "⚙️ Active model updated to '{model}'.",
    statusModelFailed: "❌ Failed to switch model: {err}",
    statusSwitchingProfile: "Switching profile to '{profile}'...",
    statusProfileUpdated: "🔄 Profile changed to '{profile}'. (Profile: {name})",
    statusProfileFailed: "❌ Failed to switch profile: {err}",
    resetConfirm: 'Are you sure you want to reset current session history and memory?',
    resetDone: '✨ Session history and context memory have been reset.',
    resetFailed: 'Reset failed: ',
    hitlTitle: 'Tier 4 High-Risk Operation Awaiting Approval',
    hitlSub: 'Human-In-The-Loop (HITL) security guardrails have suspended execution.',
    hitlLblTool: 'Requested Tool:',
    hitlLblRisk: 'Risk Level:',
    hitlLblTarget: 'Target Path / Command:',
    hitlLblDesc: 'Security Assessment:',
    hitlLblFeedback: 'Approval / Rejection Feedback (Optional):',
    hitlFeedbackPlaceholder: 'Enter reason for rejection or approval note...',
    hitlBtnReject: 'Reject Execution',
    hitlBtnApprove: 'Approve & Resume',
    hitlResumeApproved: 'Resuming task execution following approval...',
    hitlResumeRejected: 'Submitting rejection feedback...',
    hitlApprovedNote: 'Approved via Web Dashboard',
    hitlRejectedNote: 'Rejected via Web Dashboard',
    thinkingHeader: '💭 Thinking Process [Toggle]',
    toolCallTitle: '🔧 Tool Call',
    apiCallsTag: '⚡ API Calls: {count}',
    tokensTag: '🪙 Tokens: {total} (Input: {prompt} / Output: {completion})',
    skillsModalTitle: 'Brain Integrated Agent Tools',
    skillsModalSub: 'Unified agent tooling ecosystem powered by Google Research Harness² & Nous Hermes',
    skillsLoading: 'Loading skills catalog...',
    skillsEmpty: 'No registered skills found.',
    tasksModalTitle: '24/7 Autonomous Assistant Ledger & Task Queue',
    tasksModalSub: 'Milestones and briefings executed sequentially in background',
    tasksWorkerActive: 'Worker: 🟢 Active',
    tasksWorkerIdle: 'Worker: ⚪ Idle',
    tasksPending: 'Pending: {count}',
    tasksRunning: 'Running: {count}',
    tasksCompleted: 'Completed: {count}',
    tasksFailed: 'Failed: {count}',
    tasksPlaceholderTitle: 'Task Title (e.g. Generate 3D Boss Monster FBX Asset)',
    tasksPlaceholderPrompt: 'Detailed instructions and constraints',
    tasksBtnEnqueue: 'Enqueue Task',
    tasksTitleQueue: '📌 Active Task Queue',
    tasksBtnClear: '🧹 Clear Completed',
    tasksTitleBriefings: '📰 Recent Briefings',
    tasksEmptyQueue: 'No tasks currently in queue.',
    tasksEmptyBriefings: 'No briefings completed yet.',
    tasksStopBtn: '🛑 Stop',
    tasksDeleteBtn: '🗑️ Delete',
    tasksConfirmCancel: 'Are you sure you want to stop/cancel task [{id}]?',
    tasksConfirmDelete: 'Are you sure you want to permanently delete task [{id}]?',
    tasksConfirmClear: 'Are you sure you want to clear completed, cancelled, and failed tasks?',
    tasksClearedMsg: '🧹 Cleared {count} completed/cancelled/failed tasks.',
    tasksPromptRequired: 'Please enter a task title.',
    tasksEnqueuedMsg: '📋 Task enrolled: [{title}]',
    tasksCancelledMsg: '🛑 Task stopped: [{id}]',
    tasksDeletedMsg: '🗑️ Task deleted: [{id}]',
    harness2ModalTitle: 'Google Research Harness² 2-Stage Recursive Architecture',
    harness2ModalSub: '8 Core Components (c1..c8), PPC (Propose-Probe-Compose), and Empirical Domain Library',
    harness2TitleDomains: '📚 Empirical Domain Knowledge Library',
    harness2LessonsBadge: '{count} Empirical Lessons',
    harness2NoLessons: 'No accumulated lessons yet.',
    harness2EmptyDomains: 'No domain libraries accumulated yet.',
    envModalTitle: '.env Environment & API Key Configuration',
    envModalSub: 'Changes are permanently saved to <code>.env</code> and immediately hot-reloaded without server restart.',
    envLblPath: '📂 Active .env Path:',
    envBadgeReady: '🟢 API Keys Configured',
    envBadgeMissing: '🟠 API Keys Missing (Onboarding Needed)',
    envCatProviders: '🔑 1. AI Model Provider API Keys (At least 1 required)',
    envCatGateway: '🤖 2. 24/7 Telegram Autonomous Assistant & Gateway',
    envCatServer: '🌐 3. Web Server & Production Agent Backend Settings',
    envCatCustom: '🧩 4. User-Defined Custom Variables',
    envPlaceholderKeep: 'Enter new value (leave blank to keep current)',
    envPlaceholderInput: 'Enter value...',
    envStatusSet: 'Configured ({val})',
    envStatusUnset: 'Not Configured',
    envBtnDelete: 'Delete',
    envConfirmDelete: "Are you sure you want to remove environment variable '{key}' from .env?",
    envDeletedMsg: "🗑️ '{key}' removed from .env",
    envCustomTitle: '➕ Add Custom Environment Variable',
    envCustomKeyPlaceholder: 'Variable key (e.g. CUSTOM_WEBHOOK_URL)',
    envCustomValPlaceholder: 'Variable value',
    envCustomBtnAdd: 'Add Variable',
    envCustomAlertMissing: 'Please enter both variable key and value.',
    envNoChanges: 'ℹ️ No new or modified values to save.',
    envSaving: '⏳ Saving .env and hot-reloading models...',
    envSaved: '✅ {count} variables saved to .env and hot-reloaded immediately!',
    envSavedSystem: '⚙️ .env variables updated ({keys})',
    envSaveFailed: '❌ Save failed: {err}',
    envBtnResetTemplate: '📄 Reset Template',
    envBtnSave: '💾 Save .env & Hot-Reload',
    envTemplateChecked: '📄 Default .env template verified ({path})',
  },
  ko: {
    langToggle: '🌐 한국어',
    lblProfile: '프로파일:',
    lblModel: '모델:',
    btnEnv: '⚙️ 환경설정 (.env)',
    btnEnvWarn: '⚠️ 환경설정 (.env 미설정)',
    btnSkills: '🛠️ 스킬북',
    btnTasks: '📋 비서 업무',
    btnHarness2: '🧠 Harness²',
    sessionBadge: '현재 세션',
    tokenBadge: '누적 사용 토큰',
    btnResetTitle: '대화 기록 초기화',
    welcomeTitle: 'Enterprise Brain Harness에 오신 것을 환영합니다',
    profileDescDeveloper: '현재 <strong>Developer 프로파일</strong>이 활성화되어 있습니다. 7대 통합 스킬북(web, git, editor, system, blender, file, shell)과 Harness² 재귀 하네싱을 활용한 자율 작업이 가능합니다.',
    profileDescChat: '현재 <strong>Chat 프로파일</strong>이 활성화되어 있습니다. 외부 시스템 변경 없이 순수한 대화 및 전문 조언에 집중합니다.',
    profileDescReviewer: '현재 <strong>Reviewer 프로파일</strong>이 활성화되어 있습니다. 코드 결함 검증, 테스트 생성 및 보안 감사를 전담합니다.',
    profileDescGameDev: '현재 <strong>Game Developer 프로파일</strong>이 활성화되어 있습니다. 3D Blender Python 샌드박스와 게임 에셋 파이프라인을 자율 구동합니다.',
    profileDescCharacter: '현재 <strong>캐릭터 페르소나 ({name})</strong>가 활성화되어 있습니다. 몰입형 캐릭터 롤플레잉 및 대화가 진행됩니다.',
    onboardingWarnTitle: '⚠️ 등록된 AI 프로바이더 API 키가 없습니다!',
    onboardingWarnDesc: '원활한 에이전트 추론을 위해 .env 환경설정에서 Gemini, OpenAI, 또는 OpenRouter API 키를 등록해 주세요.',
    btnOnboardingStart: '🔑 지금 .env 설정하기',
    inputPlaceholder: '메시지 또는 명령어를 입력하세요 (/profile, /help)...',
    statusReasoning: '에이전트가 추론 중입니다...',
    statusSwitchingModel: "모델을 '{model}'(으)로 변경 중...",
    statusModelUpdated: "⚙️ 활성 모델이 '{model}'(으)로 변경되었습니다.",
    statusModelFailed: "❌ 모델 변경 실패: {err}",
    statusSwitchingProfile: "프로파일을 '{profile}'(으)로 전환 중...",
    statusProfileUpdated: "🔄 프로파일이 '{profile}'(으)로 변경되었습니다. (Profile: {name})",
    statusProfileFailed: "❌ 프로파일 전환 실패: {err}",
    resetConfirm: '현재 세션의 대화 기록 및 컨텍스트를 초기화하시겠습니까?',
    resetDone: '✨ 세션 히스토리와 컨텍스트 메모리가 초기화되었습니다.',
    resetFailed: '초기화 실패: ',
    hitlTitle: 'Tier 4 고위험 작업 승인 대기',
    hitlSub: 'Human-In-The-Loop (HITL) 보안 가드레일이 세션을 동결했습니다.',
    hitlLblTool: '요청 도구:',
    hitlLblRisk: '위험 등급:',
    hitlLblTarget: '대상 경로/명령:',
    hitlLblDesc: '보안 평가:',
    hitlLblFeedback: '승인/거절 피드백 메모 (옵션):',
    hitlFeedbackPlaceholder: '거절 사유 또는 승인 코멘트를 입력하세요...',
    hitlBtnReject: '실행 거절 (Reject)',
    hitlBtnApprove: '작업 승인 및 재개 (Approve)',
    hitlResumeApproved: '승인 후 작업을 재개합니다...',
    hitlResumeRejected: '거절 피드백을 전달합니다...',
    hitlApprovedNote: 'Web UI에서 승인됨',
    hitlRejectedNote: 'Web UI에서 거절됨',
    thinkingHeader: '💭 사고 과정 (Thinking) [접기/펼치기]',
    toolCallTitle: '🔧 도구 호출 (Tool Call)',
    apiCallsTag: '⚡ API 호출: {count}회',
    tokensTag: '🪙 토큰: {total} (입력: {prompt} / 출력: {completion})',
    skillsModalTitle: 'Brain 통합 에이전트 툴 (Agent Tools)',
    skillsModalSub: 'Google Research Harness² 및 Nous Hermes 기반 통합 도구 생태계',
    skillsLoading: '스킬북 목록을 불러오는 중...',
    skillsEmpty: '등록된 스킬북이 없습니다.',
    tasksModalTitle: '24/7 자율 비서 업무 원장 및 태스크 큐',
    tasksModalSub: '백그라운드에서 순차적으로 자율 실행되는 마일스톤 및 브리핑 현황',
    tasksWorkerActive: '워커: 🟢 가동 중',
    tasksWorkerIdle: '워커: ⚪ 대기',
    tasksPending: '대기: {count}',
    tasksRunning: '실행 중: {count}',
    tasksCompleted: '완료: {count}',
    tasksFailed: '실패: {count}',
    tasksPlaceholderTitle: '태스크 제목 (예: 3D 보스 몬스터 FBX 에셋 생성)',
    tasksPlaceholderPrompt: '상세 프롬프트 및 지시사항',
    tasksBtnEnqueue: '태스크 접수',
    tasksTitleQueue: '📌 활성 태스크 큐',
    tasksBtnClear: '🧹 완료 항목 정리',
    tasksTitleBriefings: '📰 최근 완료 브리핑',
    tasksEmptyQueue: '현재 큐에 등록된 태스크가 없습니다.',
    tasksEmptyBriefings: '아직 완료된 브리핑 내역이 없습니다.',
    tasksStopBtn: '🛑 중지',
    tasksDeleteBtn: '🗑️ 삭제',
    tasksConfirmCancel: '태스크 [{id}] 실행을 중지/취소하시겠습니까?',
    tasksConfirmDelete: '태스크 [{id}]를 완전히 삭제하시겠습니까?',
    tasksConfirmClear: '완료, 취소, 실패된 태스크들을 목록에서 일괄 정리하시겠습니까?',
    tasksClearedMsg: '🧹 완료된 태스크 {count}개 정리 완료',
    tasksPromptRequired: '태스크 제목을 입력하세요.',
    tasksEnqueuedMsg: '📋 태스크 등록 완료: [{title}]',
    tasksCancelledMsg: '🛑 태스크 중지 완료: [{id}]',
    tasksDeletedMsg: '🗑️ 태스크 삭제 완료: [{id}]',
    harness2ModalTitle: 'Google Research Harness² 2단계 재귀 아키텍처',
    harness2ModalSub: '8대 컴포넌트(c1..c8), PPC(Propose-Probe-Compose), 실증 도메인 라이브러리',
    harness2TitleDomains: '📚 축적된 실증 도메인 지식 라이브러리',
    harness2LessonsBadge: '{count}개 실증 교훈',
    harness2NoLessons: '축적된 교훈이 없습니다.',
    harness2EmptyDomains: '현재 축적된 도메인 라이브러리가 없습니다.',
    envModalTitle: '.env 환경변수 및 API 키 통합 설정',
    envModalSub: '저장 즉시 <code>.env</code> 파일에 영구 기록되며 서버 재시작 없이 모델과 런타임에 반영됩니다.',
    envLblPath: '📂 활성 .env 경로:',
    envBadgeReady: '🟢 API 키 정상 등록됨',
    envBadgeMissing: '🟠 API 키 미설정 (온보딩 필요)',
    envCatProviders: '🔑 1. AI 모델 프로바이더 API 키 (필수 1개 이상)',
    envCatGateway: '🤖 2. 24/7 텔레그램 자율 비서 & 게이트웨이',
    envCatServer: '🌐 3. 웹 서버 & 프로덕션 에이전트 백엔드 설정',
    envCatCustom: '🧩 4. 사용자 정의 커스텀 환경변수',
    envPlaceholderKeep: '변경할 새 값 입력 (유지하려면 비워두세요)',
    envPlaceholderInput: '값 입력...',
    envStatusSet: '설정됨 ({val})',
    envStatusUnset: '미설정',
    envBtnDelete: '삭제',
    envConfirmDelete: "환경변수 '{key}'를 .env에서 제거하시겠습니까?",
    envDeletedMsg: "🗑️ '{key}' 제거 완료",
    envCustomTitle: '➕ 커스텀 환경변수 직접 추가',
    envCustomKeyPlaceholder: '변수명 (예: CUSTOM_WEBHOOK_URL)',
    envCustomValPlaceholder: '변수 값 입력',
    envCustomBtnAdd: '변수 추가',
    envCustomAlertMissing: '추가할 변수명(KEY)과 값(VALUE)을 모두 입력하세요.',
    envNoChanges: 'ℹ️ 변경하거나 새로 입력한 항목이 없습니다.',
    envSaving: '⏳ .env 저장 및 모델 핫리로드 중...',
    envSaved: '✅ {count}개 항목이 .env에 저장되고 즉시 반영되었습니다!',
    envSavedSystem: '⚙️ .env 환경변수 업데이트 완료 ({keys})',
    envSaveFailed: '❌ 저장 실패: {err}',
    envBtnResetTemplate: '📄 템플릿 초기화',
    envBtnSave: '💾 변경사항 .env 저장 및 즉시 반영',
    envTemplateChecked: '📄 기본 .env 템플릿 확인 완료 ({path})',
  }
};

let currentLocale = localStorage.getItem('brain_locale') || 'en';
function t(key, params = {}) {
  const dict = I18N[currentLocale] || I18N.en;
  let text = dict[key] || I18N.en[key] || key;
  for (const [k, v] of Object.entries(params)) {
    text = text.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v));
  }
  return text;
}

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
const btnLangToggle = document.getElementById('btn-lang-toggle');

// Language toggle handler
function applyStaticTranslations() {
  if (btnLangToggle) btnLangToggle.textContent = t('langToggle');
  const lblProf = document.getElementById('lbl-profile');
  if (lblProf) lblProf.textContent = t('lblProfile');
  const lblMod = document.getElementById('lbl-model');
  if (lblMod) lblMod.textContent = t('lblModel');

  const btnEnv = document.getElementById('btn-open-env');
  if (btnEnv && !btnEnv.classList.contains('btn-pill-warn')) btnEnv.textContent = t('btnEnv');
  const btnSkills = document.getElementById('btn-open-skills');
  if (btnSkills) btnSkills.textContent = t('btnSkills');
  const btnTasks = document.getElementById('btn-open-tasks');
  if (btnTasks) btnTasks.textContent = t('btnTasks');
  const btnHarness = document.getElementById('btn-open-harness2');
  if (btnHarness) btnHarness.textContent = t('btnHarness2');

  const welcomeTitle = document.getElementById('welcome-title');
  if (welcomeTitle) welcomeTitle.textContent = t('welcomeTitle');

  const warnTitle = document.getElementById('onboarding-warn-title');
  if (warnTitle) warnTitle.textContent = t('onboardingWarnTitle');
  const warnDesc = document.getElementById('onboarding-warn-desc');
  if (warnDesc) warnDesc.textContent = t('onboardingWarnDesc');
  const btnOnb = document.getElementById('btn-onboarding-start');
  if (btnOnb) btnOnb.textContent = t('btnOnboardingStart');

  if (userInput) userInput.placeholder = t('inputPlaceholder');

  // HITL Modal
  const hitlTitle = document.getElementById('hitl-modal-title');
  if (hitlTitle) hitlTitle.textContent = t('hitlTitle');
  const hitlSub = document.getElementById('hitl-modal-sub');
  if (hitlSub) hitlSub.textContent = t('hitlSub');
  const hitlRejectTxt = document.getElementById('btn-hitl-reject-text');
  if (hitlRejectTxt) hitlRejectTxt.textContent = t('hitlBtnReject');
  const hitlApproveTxt = document.getElementById('btn-hitl-approve-text');
  if (hitlApproveTxt) hitlApproveTxt.textContent = t('hitlBtnApprove');

  // Tasks modal
  const tasksTitle = document.getElementById('tasks-modal-title');
  if (tasksTitle) tasksTitle.textContent = t('tasksModalTitle');
  const tasksSub = document.getElementById('tasks-modal-sub');
  if (tasksSub) tasksSub.textContent = t('tasksModalSub');
  const tasksQTitle = document.getElementById('tasks-queue-title');
  if (tasksQTitle) tasksQTitle.textContent = t('tasksTitleQueue');
  const btnClearT = document.getElementById('btn-clear-tasks');
  if (btnClearT) btnClearT.textContent = t('tasksBtnClear');
  const tasksBTitle = document.getElementById('tasks-briefings-title');
  if (tasksBTitle) tasksBTitle.textContent = t('tasksTitleBriefings');
  const btnEnq = document.getElementById('btn-enqueue-task');
  if (btnEnq) btnEnq.textContent = t('tasksBtnEnqueue');

  // Harness² modal
  const h2Title = document.getElementById('harness2-modal-title');
  if (h2Title) h2Title.textContent = t('harness2ModalTitle');
  const h2Sub = document.getElementById('harness2-modal-sub');
  if (h2Sub) h2Sub.textContent = t('harness2ModalSub');
  const h2DomTitle = document.getElementById('harness2-domains-title');
  if (h2DomTitle) h2DomTitle.textContent = t('harness2TitleDomains');

  // Env modal
  const envTitle = document.getElementById('env-modal-title');
  if (envTitle) envTitle.textContent = t('envModalTitle');
  const envSub = document.getElementById('env-modal-sub');
  if (envSub) envSub.innerHTML = t('envModalSub');
  const envLblPath = document.getElementById('env-lbl-path');
  if (envLblPath) envLblPath.textContent = t('envLblPath');
  const envCustomTitle = document.getElementById('env-custom-title');
  if (envCustomTitle) envCustomTitle.textContent = t('envCustomTitle');
  const btnAddCustom = document.getElementById('btn-add-custom-env');
  if (btnAddCustom) btnAddCustom.textContent = t('envCustomBtnAdd');
  const btnInitEnv = document.getElementById('btn-init-env-template');
  if (btnInitEnv) btnInitEnv.textContent = t('envBtnResetTemplate');
  const btnSaveEnvEl = document.getElementById('btn-save-env');
  if (btnSaveEnvEl) btnSaveEnvEl.textContent = t('envBtnSave');

  updateHeroDescription(currentProfileId);
}

if (btnLangToggle) {
  btnLangToggle.addEventListener('click', () => {
    currentLocale = currentLocale === 'en' ? 'ko' : 'en';
    localStorage.setItem('brain_locale', currentLocale);
    document.documentElement.lang = currentLocale;
    applyStaticTranslations();
    // Refresh modals if visible
    if (tasksModal && tasksModal.style.display === 'flex') loadTasksData();
    if (envModal && envModal.style.display === 'flex') loadEnvData();
  });
}

// Dynamic initialization
async function initDashboard() {
  applyStaticTranslations();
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
      currentProfileId = activeProf;
      profileSelect.innerHTML = data.profiles.map(p =>
        `<option value="${p}" ${p === activeProf ? 'selected' : ''}>${p}</option>`
      ).join('');
      updateHeroDescription(activeProf);
    }

    updateOnboardingBannerState(!!data.needsOnboarding);

    // Restore session conversation history on page load
    try {
      const sessRes = await fetch(`/v1/sessions/${currentSessionId}`);
      if (sessRes.ok) {
        const sessData = await sessRes.json();
        if (Array.isArray(sessData.history) && sessData.history.length > 0 && chatStream) {
          for (const turn of sessData.history) {
            if (turn.input) appendUserMessage(turn.input);
            if (turn.output) appendAgentResponse(turn.output);
          }
        }
        if (sessData.interrupted && sessData.interrupted.interruptId) {
          triggerHitlModal(sessData.interrupted);
        }
      }
    } catch (_) {}
  } catch (err) {
    console.warn('Dashboard init error:', err);
  }
}
initDashboard();

if (modelSelect) {
  modelSelect.addEventListener('change', async (e) => {
    const targetModel = e.target.value;
    try {
      showStatus(t('statusSwitchingModel', { model: targetModel }));
      const res = await fetch('/v1/models/active', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ modelId: targetModel }),
      });
      const data = await res.json();
      hideStatus();
      if (data.success) {
        appendSystemMessage(t('statusModelUpdated', { model: targetModel }));
      }
    } catch (err) {
      hideStatus();
      appendSystemMessage(t('statusModelFailed', { err: err.message }));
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
  currentProfileId = newProfile;
  try {
    showStatus(t('statusSwitchingProfile', { profile: newProfile }));
    const res = await fetch(`/v1/sessions/${currentSessionId}/switch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ profileId: newProfile }),
    });
    const data = await res.json();
    hideStatus();
    if (data.success) {
      appendSystemMessage(t('statusProfileUpdated', { profile: newProfile, name: data.session?.profile?.name || newProfile }));
      updateHeroDescription(newProfile);
    }
  } catch (err) {
    hideStatus();
    appendSystemMessage(t('statusProfileFailed', { err: err.message }));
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
  if (!confirm(t('resetConfirm'))) return;
  try {
    await fetch(`/v1/sessions/${currentSessionId}/reset`, { method: 'POST' });
    chatStream.innerHTML = '';
    totalSessionTokens = 0;
    const tokenLabel = document.getElementById('session-tokens-label');
    if (tokenLabel) tokenLabel.textContent = '0 tokens';
    appendSystemMessage(t('resetDone'));
  } catch (err) {
    alert(t('resetFailed') + err.message);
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
  showStatus(t('statusReasoning'));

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
      triggerHitlModal(data.interruptPayload);
      appendAgentResponse(data.output, { isInterrupted: true, stats: data.stats });
    } else {
      appendAgentResponse(data.output, { stats: data.stats });
    }
  } catch (err) {
    hideStatus();
    appendSystemMessage(`❌ Error: ${err.message}`);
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
  showStatus(approved ? t('hitlResumeApproved') : t('hitlResumeRejected'));

  try {
    const res = await fetch(`/v1/sessions/${currentSessionId}/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        interruptId,
        approved,
        feedback: feedback || (approved ? t('hitlApprovedNote') : t('hitlRejectedNote')),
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
    appendSystemMessage(`❌ Resume error: ${err.message}`);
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

  let stats = options.stats || {};
  let bodyText = rawText || '';

  const footerMatch = bodyText.match(/\n\n---\nAPI Calls: (\d+) \| Tokens: (\d+)(?: \([^)]+\))?/);
  if (footerMatch) {
    bodyText = bodyText.replace(/\n\n---\nAPI Calls: \d+ \| Tokens: [^\n]+$/, '').trim();
    if (!stats.tokens && footerMatch[2]) {
      stats = {
        apiCalls: parseInt(footerMatch[1], 10),
        tokens: parseInt(footerMatch[2], 10),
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
        <span class="meta-tag">${t('apiCallsTag', { count: stats.apiCalls || 1 })}</span>
        <span class="meta-tag">${t('tokensTag', { total: tokensFormatted, prompt: promptFormatted, completion: compFormatted })}</span>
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

  const preservedBlocks = [];
  const stashBlock = (renderedHtml) => {
    const token = `__BRAIN_XML_BLOCK_${preservedBlocks.length}__`;
    preservedBlocks.push(renderedHtml);
    return token;
  };

  let sanitized = String(text);

  // Extract & safely render thinking blocks
  sanitized = sanitized.replace(/<thinking>([\s\S]*?)<\/thinking>/gi, (m, body) => {
    return stashBlock(`
      <div class="thinking-accordion">
        <div class="thinking-header" onclick="this.nextElementSibling.style.display = this.nextElementSibling.style.display === 'none' ? 'block' : 'none'">
          <span>${escapeHtml(t('thinkingHeader'))}</span>
        </div>
        <div class="thinking-body" style="display: none;">${escapeHtml(body.trim())}</div>
      </div>
    `);
  });

  // Extract & safely render tool calls
  sanitized = sanitized.replace(/<tool_call\b([^>]*)>([\s\S]*?)<\/tool_call>/gi, (m, attrs, body) => {
    return stashBlock(`<div class="tool-card"><div class="tool-title">${escapeHtml(t('toolCallTitle'))}</div><code>${escapeHtml(body.trim())}</code></div>`);
  });

  // Strip known internal XML wrapper tags while escaping all remaining user/model text against DOM XSS
  sanitized = sanitized.replace(/<\/?(?:final_response|response|message|tool_result|observation)\b[^>]*>/gi, '');
  let html = escapeHtml(sanitized.trim()).replace(/\n/g, '<br>');

  preservedBlocks.forEach((blockHtml, idx) => {
    html = html.replace(`__BRAIN_XML_BLOCK_${idx}__`, () => blockHtml);
  });

  return html;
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
  if (!profileDesc) return;
  if (profileId === 'chat') {
    profileDesc.innerHTML = t('profileDescChat');
  } else if (profileId === 'reviewer') {
    profileDesc.innerHTML = t('profileDescReviewer');
  } else if (profileId === 'game-developer') {
    profileDesc.innerHTML = t('profileDescGameDev');
  } else if (profileId.startsWith('character-')) {
    profileDesc.innerHTML = t('profileDescCharacter', { name: escapeHtml(profileId) });
  } else {
    profileDesc.innerHTML = t('profileDescDeveloper');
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
      skillsCatalogList.innerHTML = `<div class="loading-spinner">${t('skillsLoading')}</div>`;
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
        skillsCatalogList.innerHTML = `<div>${t('skillsEmpty')}</div>`;
      }
    } catch (err) {
      skillsCatalogList.innerHTML = `<div style="color: #f43f5e;">Error loading skills: ${err.message}</div>`;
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
        <span class="meta-tag">${statusRes.workerRunning ? t('tasksWorkerActive') : t('tasksWorkerIdle')}</span>
        <span class="meta-tag">${t('tasksPending', { count: statusRes.pending })}</span>
        <span class="meta-tag">${t('tasksRunning', { count: statusRes.running })}</span>
        <span class="meta-tag">${t('tasksCompleted', { count: statusRes.completed })}</span>
        <span class="meta-tag">${t('tasksFailed', { count: statusRes.failed })}</span>
      `;
    }

    if (tasksRes.tasks && tasksList) {
      if (tasksRes.tasks.length === 0) {
        tasksList.innerHTML = `<div style="padding: 12px; color: var(--text-muted);">${t('tasksEmptyQueue')}</div>`;
      } else {
        tasksList.innerHTML = tasksRes.tasks.map(tItem => {
          const isStoppable = tItem.status === 'pending' || tItem.status === 'running';
          return `
            <div class="task-item-row">
              <div style="flex: 1; min-width: 0; padding-right: 10px;">
                <div style="font-weight: 600; text-overflow: ellipsis; overflow: hidden; white-space: nowrap;">${escapeHtml(tItem.title)}</div>
                <div style="font-size: 0.75rem; color: var(--text-muted);">${escapeHtml(tItem.profileId)} | ID: <code>${tItem.id}</code></div>
              </div>
              <div style="display: flex; align-items: center; gap: 8px;">
                <span class="task-badge-status task-status-${tItem.status}">${tItem.status}</span>
                ${isStoppable ? `<button class="btn-action-task btn-cancel-task" data-id="${tItem.id}" title="Stop task">${t('tasksStopBtn')}</button>` : ''}
                <button class="btn-action-task btn-delete-task" data-id="${tItem.id}" title="Delete task">${t('tasksDeleteBtn')}</button>
              </div>
            </div>
          `;
        }).join('');

        // Action button event listeners
        tasksList.querySelectorAll('.btn-cancel-task').forEach(btn => {
          btn.addEventListener('click', async (e) => {
            const taskId = e.currentTarget.getAttribute('data-id');
            if (!confirm(t('tasksConfirmCancel', { id: taskId }))) return;
            try {
              const res = await fetch(`/v1/assistant/tasks/${taskId}/cancel`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ reason: 'Cancelled by user via dashboard' }),
              });
              const data = await res.json();
              if (data.success) {
                appendSystemMessage(t('tasksCancelledMsg', { id: taskId }));
                loadTasksData();
              }
            } catch (err) {
              alert('Error stopping task: ' + err.message);
            }
          });
        });

        tasksList.querySelectorAll('.btn-delete-task').forEach(btn => {
          btn.addEventListener('click', async (e) => {
            const taskId = e.currentTarget.getAttribute('data-id');
            if (!confirm(t('tasksConfirmDelete', { id: taskId }))) return;
            try {
              const res = await fetch(`/v1/assistant/tasks/${taskId}`, { method: 'DELETE' });
              const data = await res.json();
              if (data.success) {
                appendSystemMessage(t('tasksDeletedMsg', { id: taskId }));
                loadTasksData();
              }
            } catch (err) {
              alert('Error deleting task: ' + err.message);
            }
          });
        });
      }
    }

    if (briefingsRes.briefings && briefingsList) {
      if (briefingsRes.briefings.length === 0) {
        briefingsList.innerHTML = `<div style="padding: 12px; color: var(--text-muted);">${t('tasksEmptyBriefings')}</div>`;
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
    if (!title) return alert(t('tasksPromptRequired'));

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
        appendSystemMessage(t('tasksEnqueuedMsg', { title }));
      }
    } catch (err) {
      alert('Failed to enqueue task: ' + err.message);
    }
  });
}

const btnClearTasks = document.getElementById('btn-clear-tasks');
if (btnClearTasks) {
  btnClearTasks.addEventListener('click', async () => {
    if (!confirm(t('tasksConfirmClear'))) return;
    try {
      const res = await fetch('/v1/assistant/tasks/clear', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ statuses: ['completed', 'cancelled', 'failed'] }),
      });
      const data = await res.json();
      if (data.success) {
        appendSystemMessage(t('tasksClearedMsg', { count: data.clearedCount }));
        loadTasksData();
      }
    } catch (err) {
      alert('Failed to clear tasks: ' + err.message);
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
      harness2DomainsList.innerHTML = '<div class="loading-spinner">Loading domain library...</div>';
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
                <span class="skill-category">${t('harness2LessonsBadge', { count: dom.lessonsCount })}</span>
              </div>
              <div class="lessons-wrap">
                ${lessons.length > 0 ? lessons.map((l, i) => `<div class="lesson-item">${i + 1}. ${escapeHtml(l)}</div>`).join('') : `<div class="lesson-item" style="color: var(--text-muted);">${t('harness2NoLessons')}</div>`}
              </div>
            </div>
          `;
        }
        harness2DomainsList.innerHTML = html;
      } else {
        harness2DomainsList.innerHTML = `<div style="padding: 12px; color: var(--text-muted);">${t('harness2EmptyDomains')}</div>`;
      }
    } catch (err) {
      harness2DomainsList.innerHTML = `<div style="color: #f43f5e;">Failed to load domain library: ${err.message}</div>`;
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
      btnOpenEnv.textContent = t('btnEnvWarn');
    } else {
      btnOpenEnv.classList.remove('btn-pill-warn');
      btnOpenEnv.textContent = t('btnEnv');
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
    envVarsContainer.innerHTML = '<div class="loading-spinner">Loading .env variables...</div>';
    const res = await fetch('/v1/env');
    const data = await res.json();

    if (envFilePathEl && data.envPath) {
      envFilePathEl.textContent = data.envPath;
    }
    if (envStatusBadgeEl) {
      if (data.hasAnyApiKey) {
        envStatusBadgeEl.textContent = t('envBadgeReady');
        envStatusBadgeEl.style.background = 'rgba(16, 185, 129, 0.2)';
        envStatusBadgeEl.style.color = '#34d399';
      } else {
        envStatusBadgeEl.textContent = t('envBadgeMissing');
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
      { id: 'providers', title: t('envCatProviders') },
      { id: 'gateway', title: t('envCatGateway') },
      { id: 'server', title: t('envCatServer') },
      { id: 'custom', title: t('envCatCustom') },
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
                      ${v.isSet ? t('envStatusSet', { val: escapeHtml(v.value) }) : t('envStatusUnset')}
                    </span>
                  </div>
                  <div class="env-key-desc">${escapeHtml(v.description || '')}</div>
                </div>
                <div class="env-row-controls">
                  <input
                    type="${v.secret ? 'password' : 'text'}"
                    class="env-input-field"
                    data-key="${escapeHtml(v.key)}"
                    placeholder="${v.isSet ? t('envPlaceholderKeep') : escapeHtml(v.placeholder || t('envPlaceholderInput'))}"
                    autocomplete="off"
                  />
                  ${v.isSet ? `<button type="button" class="btn-action-task btn-delete-task btn-unset-env" data-unset-key="${escapeHtml(v.key)}" title="Remove variable">${t('envBtnDelete')}</button>` : ''}
                </div>
              </div>
            `).join('')}
          </div>
        </div>
      `;
    }

    envVarsContainer.innerHTML = html || '<div style="padding:12px;">No environment variables to display.</div>';

    envVarsContainer.querySelectorAll('.btn-unset-env').forEach(btn => {
      btn.addEventListener('click', async () => {
        const targetKey = btn.getAttribute('data-unset-key');
        if (!targetKey) return;
        if (!confirm(t('envConfirmDelete', { key: targetKey }))) return;
        try {
          const delRes = await fetch(`/v1/env/${encodeURIComponent(targetKey)}`, { method: 'DELETE' });
          const delData = await delRes.json();
          if (delData.success) {
            if (envSaveFeedback) envSaveFeedback.textContent = t('envDeletedMsg', { key: targetKey });
            await loadEnvData();
          }
        } catch (err) {
          alert('Failed to delete: ' + err.message);
        }
      });
    });
  } catch (err) {
    envVarsContainer.innerHTML = `<div style="color: #f43f5e;">Failed to load .env configuration: ${escapeHtml(err.message)}</div>`;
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
    if (envSaveFeedback) envSaveFeedback.textContent = t('envNoChanges');
    return;
  }

  try {
    if (envSaveFeedback) envSaveFeedback.textContent = t('envSaving');
    const res = await fetch('/v1/env', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ variables: updates }),
    });
    const data = await res.json();
    if (data.success) {
      if (envSaveFeedback) {
        envSaveFeedback.textContent = t('envSaved', { count: Object.keys(updates).length });
      }
      appendSystemMessage(t('envSavedSystem', { keys: Object.keys(updates).join(', ') }));
      await loadEnvData();
    } else {
      if (envSaveFeedback) envSaveFeedback.textContent = t('envSaveFailed', { err: data.error || 'Unknown error' });
    }
  } catch (err) {
    if (envSaveFeedback) envSaveFeedback.textContent = `❌ Network error: ${err.message}`;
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
      alert(t('envCustomAlertMissing'));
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
        if (envSaveFeedback) envSaveFeedback.textContent = t('envTemplateChecked', { path: data.envPath });
        await loadEnvData();
      }
    } catch (err) {
      alert('Template init error: ' + err.message);
    }
  });
}
