const fs = require('fs');
const path = require('path');

class ModelManager {
  constructor() {
    this.models = new Map();
    this.config = JSON.parse(fs.readFileSync(path.join(__dirname, 'registry.json'), 'utf8'));
    this.init();
  }

  async init() {
    Object.entries(this.config.models).forEach(([id, settings]) => {
      // 실제 구현체(provider)를 로드하거나 팩토리 패턴 사용
      const provider = require(`./providers/${settings.provider}`);
      this.models.set(id, new provider(settings));
    });
    this.activeModelId = this.config.default;
  }

  setActiveModel(id) {
    if (!this.models.has(id)) throw new Error(`Model ${id} not found.`);
    this.activeModelId = id;
  }

  async generate(prompt, options = { system: '', config: {} }) {
    return await this.models.get(this.activeModelId).generate(prompt, options);
  }
}

module.exports = new ModelManager();