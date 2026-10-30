// roles/index.ts
import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import PATHS from '../infra/paths';
import { ensureDir, readJson, writeJsonAtomic } from '../infra/fs-utils';

export const RoleSchema = z.object({
  name: z.string().min(1, 'Role name is required'),
  instruction: z.string().min(1, 'Instruction is required'),
  context: z.string().default(''),
  skills: z.array(z.string()).default([]),
  constraints: z.array(z.string()).default([]),
  traits: z.object({
    tone: z.string().default('professional'),
    language: z.string().default('ko'),
    thinkingStyle: z.string().default('chain-of-thought'),
  }).default({} as any),
});

export type RoleConfig = z.infer<typeof RoleSchema>;

export class RoleManager {
  public baseDir: string;
  public cache: Map<string, RoleConfig>;

  constructor(baseDir?: string) {
    this.baseDir = baseDir || PATHS.roles;
    this.cache = new Map();
  }

  validateSchema(config: any): RoleConfig {
    return RoleSchema.parse(config);
  }

  async createRole(data: any): Promise<RoleConfig> {
    const validated = this.validateSchema(data);
    ensureDir(this.baseDir);
    const filePath = path.join(this.baseDir, `${validated.name}.json`);
    writeJsonAtomic(filePath, validated);
    this.cache.set(validated.name, validated);
    return validated;
  }

  getRole(name: string): RoleConfig {
    if (this.cache.has(name)) return this.cache.get(name)!;
    let filePath = path.join(this.baseDir, `${name}.json`);
    if (!fs.existsSync(filePath)) {
      filePath = path.join(this.baseDir, name, 'config.json');
    }
    const config = readJson(filePath);
    if (!config) throw new Error(`Role '${name}' not found at ${filePath}`);
    const validated = this.validateSchema(config);
    this.cache.set(name, validated);
    return validated;
  }

  listRoles(): string[] {
    if (!fs.existsSync(this.baseDir)) return [];
    const entries = fs.readdirSync(this.baseDir, { withFileTypes: true });
    const roles = new Set<string>();
    for (const e of entries) {
      if (e.isDirectory()) {
        roles.add(e.name);
      } else if (e.isFile() && e.name.endsWith('.json')) {
        roles.add(e.name.replace(/\.json$/, ''));
      }
    }
    return Array.from(roles);
  }
}

const defaultRoleManager = new RoleManager();
(defaultRoleManager as any).default = defaultRoleManager;
(defaultRoleManager as any).RoleManager = RoleManager;
export default defaultRoleManager;
module.exports = defaultRoleManager;

