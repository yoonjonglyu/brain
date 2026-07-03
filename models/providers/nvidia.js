const OpenAI = require('openai');
const config = require('../../config');

class NvidiaProvider {
  constructor(_config) {
    this.ai = new OpenAI({
      apiKey: config.get('nvidiaModel.apiKey'),
      baseURL: config.get('nvidiaModel.baseURL'),
    })

    this.modelName = _config.modelName;
    this.temperature = _config.temperature
  }

  async generate(prompt, { system, config }) {
    const response = await this.ai.chat.completions.create({
      model: this.modelName,
      messages: [{ role: 'system', content: system }, { "role": "user", "content": prompt }],
      temperature: this.temperature,
      ...config
    })
    return response.choices[0].message.content || '';
  }
}

module.exports = NvidiaProvider;