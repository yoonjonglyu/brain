import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import contextRouter from '../../src/core/context/context-router.js';
import orchestrator from '../../src/core/skills/orchestrator.js';
import skillLoader from '../../src/core/skills/skill-loader.js';
import { BrainUpdater } from '../../src/infra/updater.js';

const workIds = ['developer', 'chat', 'architect', 'reviewer', 'game-developer'];
const taego = [
  ['character-taego-cheonga', '청아', '24세', '화산파'],
  ['character-taego-unhyeon', '운현', '25세', '무당파'],
  ['character-taego-namyeon', '남연', '28세', '마교'],
  ['character-taego-hyewol', '혜월', '26세', '아미파'],
] as const;
const personaIds = ['character-seorin', 'character-iris', 'character-mira', ...taego.map(([id]) => id)];

test('voice is discoverable on work profiles without granting chat desktop control', () => {
  skillLoader.ensureFresh();
  assert.ok(skillLoader.getSkill('voice-control'));
  for (const id of workIds) {
    const profile = orchestrator.getProfile(id);
    assert.ok(profile, id);
    assert.ok(profile.tools?.includes('voice'));
    assert.equal(profile.traits?.language, undefined);
    assert.ok(profile.skills?.includes('voice'));
    assert.ok(profile.standardSkills?.includes('voice-control'));
    const route = contextRouter.route('[skill:voice-control] Read aloud using TTS', {}, { roleId: id });
    assert.ok(route.activeSkills.includes('voice'), id + ' must route voice');
    if (id === 'chat') assert.ok(!route.activeSkills.includes('system'), 'chat must not gain desktop permissions');
  }
  assert.equal(contextRouter.route('hello', {}, { roleId: 'chat' }).activeSkills.length, 0);
  const korean = contextRouter.route('음성으로 읽어줘', {}, { roleId: 'chat' });
  assert.ok(korean.activeSkills.includes('voice'));
});

test('new personas are registered with isolated conversation-only profile policy', () => {
  for (const id of personaIds) {
    const profile = orchestrator.getProfile(id);
    assert.ok(profile, id);
    assert.equal(profile.category, 'persona');
    assert.equal(profile.traits?.language, undefined);
    assert.equal(profile.isConversational, true);
    assert.ok(profile.character?.greeting && profile.character?.scenario);
    assert.ok(profile.character.examples?.length);
    assert.deepEqual(profile.tools, []);
    assert.deepEqual(profile.skills, []);
    assert.deepEqual(profile.standardSkills, []);
    assert.equal(profile.memoryPolicy?.enableProactive, false);
    assert.equal(profile.runtime?.maxIterations, 1);
    const route = contextRouter.route('[skill:voice-control] Read aloud using TTS', {}, { roleId: id });
    assert.deepEqual(route.activeSkills, []);
  }
});

test('Taego character seeds preserve the adult canonical stage and Korean independent dialogue', () => {
  for (const [id, name, age, faction] of taego) {
    const profile = orchestrator.getProfile(id);
    assert.ok(profile, id);
    assert.ok(profile.name?.includes(name));
    assert.ok(profile.instruction?.includes(age) && profile.instruction.includes(faction));
    assert.equal(profile.traits?.language, undefined);
    assert.ok(profile.constraints?.some((c) => c.includes('한국어')));
    assert.ok(profile.context?.includes('현이 15세'));
    assert.ok(profile.constraints?.some((c) => c.includes('연애 상대라고 단정하지 않으며')));
  }
});

test('existing installation sync adds new seeds and refreshes built-ins, preserves marked custom profiles and is idempotent', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-profile-seed-check-'));
  try {
    const dir = path.join(home, 'profiles');
    fs.mkdirSync(dir, { recursive: true });
    const custom = { profileId: 'chat', isUserCustom: true, instruction: 'Owned custom chat', tools: ['memory'], memoryPolicy: { enablePresence: false } };
    fs.writeFileSync(path.join(dir, 'chat.json'), JSON.stringify(custom));
    fs.writeFileSync(path.join(dir, 'developer.json'), JSON.stringify({ profileId: 'developer', instruction: 'Old built-in' }));
    const updater = new BrainUpdater({ packageRoot: process.cwd(), userHome: home });
    const first = updater.syncUserHomeAssets();
    assert.ok(first.profilesUpdated.includes('developer'));
    assert.ok(first.profilesSkippedCustom.includes('chat'));
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'chat.json'), 'utf8')), custom);
    for (const id of personaIds) {
      assert.ok(first.profilesAdded.includes(id));
      assert.ok(fs.existsSync(path.join(dir, id + '.json')));
    }
    const second = updater.syncUserHomeAssets();
    assert.deepEqual(second.profilesAdded, []);
    assert.deepEqual(second.profilesUpdated, []);
    assert.ok(second.profilesSkippedCustom.includes('chat'));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
