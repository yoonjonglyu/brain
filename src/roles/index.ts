// roles/index.ts
// Unified Profile/Role Architecture: RoleManager acts as a backward-compatibility facade over ProfileOrchestrator
import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import PATHS from '../infra/paths';
import { ensureDir, readJson, writeJsonAtomic } from '../infra/fs-utils';
import orchestrator, { ProfileOrchestrator } from '../core/skills/orchestrator';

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
  character: z.any().optional(),
});

export type RoleConfig = z.infer<typeof RoleSchema>;

export class RoleManager {
  public baseDir: string;
  public cache: Map<string, RoleConfig>;
  private orchestrator: ProfileOrchestrator;

  constructor(baseDir?: string) {
    this.baseDir = baseDir || PATHS.roles;
    this.cache = new Map();
    this.orchestrator = orchestrator;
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

    // 1. 단일 원천 ProfileOrchestrator에서 프로파일 로드
    const profile = this.orchestrator.getProfile(name);
    if (profile) {
      const roleConfig: RoleConfig = {
        name: profile.profileId,
        instruction: profile.instruction || profile.description || `너는 ${profile.name}이다.`,
        context: profile.context || '',
        skills: profile.skills || profile.tools || [],
        constraints: profile.constraints || [],
        traits: {
          tone: profile.traits?.tone || 'professional',
          language: profile.traits?.language || 'ko',
          thinkingStyle: profile.traits?.thinkingStyle || 'chain-of-thought',
        },
        character: profile.character,
      };
      this.cache.set(name, roleConfig);
      return roleConfig;
    }

    // 2. 레거시 파일 시스템 폴백
    let filePath = path.join(this.baseDir, `${name}.json`);
    if (!fs.existsSync(filePath)) {
      filePath = path.join(this.baseDir, name, 'config.json');
    }
    const config = readJson(filePath);
    if (!config) throw new Error(`Role/Profile '${name}' not found.`);
    const validated = this.validateSchema(config);
    this.cache.set(name, validated);
    return validated;
  }

  listRoles(): string[] {
    const profiles = this.orchestrator.listProfiles();
    if (profiles.length > 0) {
      return profiles.map((p) => p.profileId);
    }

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

