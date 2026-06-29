const fs = require('fs');
const path = require('path');

class StateManager {
  constructor(stateDir = path.join(__dirname, '../data/sessions')) {
    this.stateDir = stateDir;
    this.ensureDirExists();
  }

  ensureDirExists() {
    if (!fs.existsSync(this.stateDir)) {
      fs.mkdirSync(this.stateDir, { recursive: true });
    }
  }

  initSession(sessionId) {
    const session = this.loadSession(sessionId);
    session.status = 'initialized';
    session.history = [];
    session.context = {
      currentRole: 'coder',
      currentTemplate: 'code-generation',
      activeTask: null,
    };
    session.metadata = {
      createdAt: new Date().toISOString(),
      version: '1.0.0',
      platform: 'node-js'
    };
    session.settings = {
      autoSave: true,
      debugMode: false
    };
    session.lastUpdated = new Date().toISOString();
    this.saveSession(session);
    return session;
  }
  /**
   * 세션 상태를 불러옵니다 (없으면 상세한 초기 객체 생성)
   */
  loadSession(sessionId) {
    const filePath = path.join(this.stateDir, `${sessionId}.json`);
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    }

    return {
      sessionId,
      status: 'initialized',
      history: [],
      context: {
        currentRole: 'coder',
        currentTemplate: 'code-generation',
        activeTask: null,
      },
      metadata: {
        createdAt: new Date().toISOString(),
        version: '1.0.0',
        platform: 'node-js'
      },
      settings: {
        autoSave: true,
        debugMode: false
      },
      lastUpdated: new Date().toISOString()
    };
  }

  /**
   * 세션 상태를 저장합니다.
   */
  saveSession(session) {
    session.lastUpdated = new Date().toISOString();
    const filePath = path.join(this.stateDir, `${session.sessionId}.json`);
    fs.writeFileSync(filePath, JSON.stringify(session, null, 2));
  }

  /**
   * 세션 저장 경로를 동적으로 변경합니다.
   */
  setStateDir(newDir) {
    this.stateDir = newDir;
    this.ensureDirExists();
  }
}

module.exports = new StateManager();