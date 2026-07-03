const { GoogleGenAI } = require('@google/genai');
const config = require('../../config');

class GoogleProvider {
  constructor(_config) {
    this.isVertex = config.get('googleModels.useVertex');
    this.ai = new GoogleGenAI(
      this.isVertex
        ? {
          vertexai: true,
          project: config.get('googleModels.project'),
          location: config.get('googleModels.location'),
        }
        : {
          vertexai: false,
          apiKey: config.get('keys.google'),
        },
    );
    this.modelName = _config.modelName;
    this.temperature = _config.temperature
  }

  async generate(prompt, { system, config }) {
    // system 메시지를 Google의 systemInstruction에 매핑
    const response = await this.ai.models.generateContent({
      model: this.modelName,
      config: {
        systemInstruction: system,
        temperature: this.temperature,
        ...config
      },
      contents: [prompt],
    });
    return response.text;
  }
}

module.exports = GoogleProvider;
