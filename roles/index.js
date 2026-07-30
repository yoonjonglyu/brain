const fs = require('fs');
const path = require('path');
const { z } = require('zod');

const RoleSchema = z.object({
  name: z.string().min(1, 'Role name is required'),
  instruction: z.string().min(1, 'Instruction is required'),
  context: z.string().default(''),
  skills: z.array(z.string()).nonempty('Skills list cannot be empty')
});

class RoleManager {
  constructor() {
    this.baseDir = __dirname;
    this.cache = new Map();
  }

  validateSchema(config) {
    return RoleSchema.parse(config);
  }

  async createRole(data) {
    const validated = this.validateSchema(data);
    const roleDir = path.join(this.baseDir, validated.name);
    if (!fs.existsSync(roleDir)) {
      fs.mkdirSync(roleDir, { recursive: true });
    }
    const filePath = path.join(roleDir, 'config.json');
    fs.writeFileSync(filePath, JSON.stringify(validated, null, 2));
    this.cache.set(validated.name, validated);
    return validated;
  }

  getRole(name) {
    if (this.cache.has(name)) return this.cache.get(name);
    const filePath = path.join(this.baseDir, name, 'config.json');
    if (!fs.existsSync(filePath)) throw new Error(`Role '${name}' not found`);
    const config = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const validated = this.validateSchema(config);
    this.cache.set(name, validated);
    return validated;
  }
}

module.exports = new RoleManager();