const fs = require('fs');
const path = require('path');

class ConfigManager {
  constructor() {
    this.config = {};
    this.load('harness-config');
  }

  load(configName) {
    const configPath = path.join(__dirname, `${configName}.js`);
    if (fs.existsSync(configPath)) {
      this.config = { ...this.config, ...(require(configPath)) };
    } else {
      console.warn(`Config file not found: ${configName}`);
    }
  }

  /**
   * 설정 값 조회
   * @param {string} key - 예: 'keys.openai'
   */
  get(key) {
    return key.split('.').reduce((obj, i) => obj[i], this.config);
  }
}

module.exports = new ConfigManager();
