const fs = require('fs');
const path = require('path');
const config = require('../config');

class StateManager {
  constructor(stateDir = path.join(config.get('paths.data'), 'sessions')) {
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
      currentRole: config.get('default.role'),
      currentTemplate: config.get('default.template'),
      activeTask: false,
      activeModel: config.get('default.model'),
    };
    session.metadata = {
      createdAt: new Date().toISOString(),
      version: '1.0.0',
      platform: 'node-js',
    };
    session.settings = {
      autoSave: true,
      debugMode: false,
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
        currentRole: config.get('default.role'),
        currentTemplate: config.get('default.template'),
        activeTask: false,
        activeModel: config.get('default.model'),
      },
      metadata: {
        createdAt: new Date().toISOString(),
        version: '1.0.0',
        platform: 'node-js',
      },
      settings: {
        autoSave: true,
        debugMode: false,
      },
      lastUpdated: new Date().toISOString(),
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
  viewSessions() {
    const files = fs.readdirSync(this.stateDir);
    return files
      .filter((file) => file.endsWith('.json'))
      .map((file) => file.replace('.json', ''));
  }
  deleteSession(sessionId) {
    const filePath = path.join(this.stateDir, `${sessionId}.json`);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
      return true;
    }
    return false;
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
