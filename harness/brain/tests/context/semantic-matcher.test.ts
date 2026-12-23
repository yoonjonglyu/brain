// tests/context/semantic-matcher.test.ts
// Verification for Semantic Intent Dictionary, Deterministic Seeding, and Key-Value Learning

import assert from 'assert';
import path from 'path';
import fs from 'fs';
import { IntentDictionary } from '../../src/core/intent/intent-dictionary.js';
import { SemanticMatcher } from '../../src/core/intent/semantic-matcher.js';

async function runTests() {
  console.log('🧪 [Test Suite] Starting Semantic Intent Dictionary & Matcher Verification...\n');

  const testDbDir = path.join(process.cwd(), '.brain', 'scratch', `test_intent_${Date.now()}`);
  fs.mkdirSync(testDbDir, { recursive: true });
  const testDbPath = path.join(testDbDir, 'semantic_dict.db');

  const dict = new IntentDictionary(testDbPath);
  const matcher = new SemanticMatcher(dict);

  // -------------------------------------------------------------
  // Test 1: Baseline Seeding on First Run
  // -------------------------------------------------------------
  console.log('▶ 1. Testing Initial Installation Seeding (Day 1)...');
  const skillKeys = dict.listKeys('skill');
  assert.ok(skillKeys.includes('git'), 'Skill keys must include git');
  assert.ok(skillKeys.includes('file'), 'Skill keys must include file');
  assert.ok(skillKeys.includes('editor'), 'Skill keys must include editor');

  const domainKeys = dict.listKeys('domain');
  assert.ok(domainKeys.includes('software-engineering'), 'Domain keys must include software-engineering');
  assert.ok(domainKeys.includes('3d-graphics'), 'Domain keys must include 3d-graphics');

  console.log(`   • Seeded Skill Keys: [${skillKeys.join(', ')}]`);
  console.log(`   • Seeded Domain Keys: [${domainKeys.join(', ')}]`);
  console.log('  ✅ Initial baseline seeding verified successfully.');

  // -------------------------------------------------------------
  // Test 2: Tier 1 0ms Deterministic Fast-Path Lookup
  // -------------------------------------------------------------
  console.log('\n▶ 2. Testing 0ms Deterministic Fast-Path Lookup...');
  const t1Start = Date.now();
  const match1 = dict.lookup('skill', 'commit to the main branch');
  const t1Duration = Date.now() - t1Start;

  assert.strictEqual(match1.matched, true);
  assert.strictEqual(match1.targetKey, 'git');
  assert.ok(match1.matchedKeyword === 'commit' || match1.matchedKeyword === 'branch');
  assert.strictEqual(match1.source, 'seed');
  assert.ok(t1Duration <= 5, 'Tier 1 lookup must take <= 5ms');

  const matchDomain = dict.lookup('domain', 'Blender 3D mesh rendering');
  assert.strictEqual(matchDomain.matched, true);
  assert.strictEqual(matchDomain.targetKey, '3d-graphics');

  console.log(`   • Fast lookup completed in ${t1Duration}ms: match="${match1.targetKey}" via "${match1.matchedKeyword}"`);
  console.log('  ✅ Deterministic Tier 1 fast path verified.');

  // -------------------------------------------------------------
  // Test 3: Unmatched Query Detection
  // -------------------------------------------------------------
  console.log('\n▶ 3. Testing Unmatched (Miss) Detection for Foreign Phrasing...');
  const foreignPrompt = 'synchronize with remote upstream';
  const missMatch = dict.lookup('skill', foreignPrompt);
  assert.strictEqual(missMatch.matched, false, 'Unseen term should initially miss dictionary');
  console.log('  ✅ Unmatched query successfully triggered miss state.');

  // -------------------------------------------------------------
  // Test 4: Key-Value Learning & Variant Update
  // -------------------------------------------------------------
  console.log('\n▶ 4. Testing Variant Key-Value Learning & Dictionary Update...');
  // Case A: Variant of existing key (bind 'synchronize' to 'git')
  const learnVariant = dict.learnOrUpdate('skill', 'git', 'synchronize');
  assert.strictEqual(learnVariant.isVariant, true, 'Binding to existing key must flag isVariant=true');
  assert.strictEqual(learnVariant.isNewKey, false, 'Binding to existing key must flag isNewKey=false');

  // Next time, the previously unseen phrase hits the dictionary in Tier 1!
  const hitAfterLearn = dict.lookup('skill', foreignPrompt);
  assert.strictEqual(hitAfterLearn.matched, true, 'Learned variant must now hit immediately');
  assert.strictEqual(hitAfterLearn.targetKey, 'git');
  assert.strictEqual(hitAfterLearn.matchedKeyword, 'synchronize');
  assert.strictEqual(hitAfterLearn.source, 'learned');
  console.log(`   • Learned variant verified: "${foreignPrompt}" ➔ git in 0ms!`);

  // Case B: Brand new domain registration ('bioinformatics')
  const learnNew = dict.learnOrUpdate('domain', 'bioinformatics', 'dna sequencing');
  assert.strictEqual(learnNew.isVariant, false, 'Brand new key must flag isVariant=false');
  assert.strictEqual(learnNew.isNewKey, true, 'Brand new key must flag isNewKey=true');

  const newDomainMatch = dict.lookup('domain', 'human genome dna sequencing analysis');
  assert.strictEqual(newDomainMatch.matched, true);
  assert.strictEqual(newDomainMatch.targetKey, 'bioinformatics');
  console.log(`   • Brand new domain registration verified: "dna sequencing" ➔ bioinformatics`);
  console.log('  ✅ Variant update vs. new key registration verified.');

  // -------------------------------------------------------------
  // Test 5: Multi-Key Resolution for Compound Intent
  // -------------------------------------------------------------
  console.log('\n▶ 5. Testing Multi-Key Resolution for Skills...');
  const multiRes = dict.lookupMultiple('skill', 'read the file, edit code, and commit');
  assert.strictEqual(multiRes.matched, true);
  assert.ok(multiRes.targetKeys.includes('file'), 'Must detect file skill');
  assert.ok(multiRes.targetKeys.includes('editor'), 'Must detect editor skill');
  assert.ok(multiRes.targetKeys.includes('git'), 'Must detect git skill');
  console.log(`   • Compound Intent detected skills: [${multiRes.targetKeys.join(', ')}]`);
  console.log('  ✅ Multi-key resolution verified.');

  // -------------------------------------------------------------
  // Test 6: Persistence Across Instance Reload
  // -------------------------------------------------------------
  console.log('\n▶ 6. Testing SQLite WAL Persistence Across Reload...');
  dict.close();

  const reloadedDict = new IntentDictionary(testDbPath);
  const reloadedGitMatch = reloadedDict.lookup('skill', 'synchronize with remote upstream');
  assert.strictEqual(reloadedGitMatch.matched, true);
  assert.strictEqual(reloadedGitMatch.targetKey, 'git');

  const reloadedBioMatch = reloadedDict.lookup('domain', 'dna sequencing');
  assert.strictEqual(reloadedBioMatch.matched, true);
  assert.strictEqual(reloadedBioMatch.targetKey, 'bioinformatics');

  reloadedDict.close();
  console.log('  ✅ SQLite persistence across reloads verified.');

  // -------------------------------------------------------------
  // Test 7: SemanticMatcher High-Level Facade & Fallback
  // -------------------------------------------------------------
  console.log('\n▶ 7. Testing SemanticMatcher Facade with Fallback...');
  const fallbackMatcher = new SemanticMatcher(new IntentDictionary(testDbPath));
  const fallbackResult = await fallbackMatcher.match('domain', 'completely unfamiliar alien phrase', () => 'general');
  assert.strictEqual(fallbackResult.targetKey, 'general', 'Fallback must be invoked on unknown without LLM');
  fallbackMatcher['dictionary'].close();
  console.log('  ✅ SemanticMatcher fallback verified.');

  // Cleanup
  try {
    fs.rmSync(testDbDir, { recursive: true, force: true });
  } catch (_) {}

  console.log('\n🎉 [Success] All Semantic Intent Dictionary & Matcher tests passed 100% cleanly!\n');
}

runTests().catch((err) => {
  console.error('\n❌ [Test Failed]:', err);
  process.exit(1);
});
