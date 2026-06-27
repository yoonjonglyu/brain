const fs = require('fs');
const path = require('path');

class StateManager {
  constructor() {
    this.stateDir = path.join(__dirname, '../data/sessions');
    if (!fs.existsSync(this.stateDir)) {
      fs.mkdirSync(this.stateDir, { recursive: true });
    }
  }

  /**
   * 세션 상태를 불러옵니다 (없으면 새 객체 생성)
   */
  loadSession(sessionId) {
    const filePath = path.join(this.stateDir, `${sessionId}.json`);
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    }
    return {
      sessionId,
      history: [],
      currentRole: 'coder',
      currentTemplate: 'code-generation',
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
}

module.exports = new StateManager();