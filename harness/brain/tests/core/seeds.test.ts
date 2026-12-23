import assert from 'assert';
import seeds, {
  INITIAL_SKILL_SEEDS,
  INITIAL_DOMAIN_SEEDS,
  INITIAL_INTENT_SEEDS,
  SEED_DOMAIN_LESSONS,
  INITIAL_LTM_TEMPLATE,
  DEFAULT_SOFT_LANDING_TEMPLATES,
  BUILTIN_RECIPES,
  DEFAULT_BUDGET_CONFIG,
  DEFAULT_MODEL_ID,
  ENGINE_LOOP_DEFAULTS,
  CRON_ALIASES,
} from '../../src/core/seeds/index.js';
import intentDictionary from '../../src/core/intent/intent-dictionary.js';
import domainLibrary from '../../src/core/memory/domain-library.js';
import contextRouter from '../../src/core/context/context-router.js';
import longTermMemory from '../../src/core/memory/long-term-memory.js';

async function runSeedsTests() {
  console.log('🧪 Starting Core Seeds & Initial Configuration Test Suite...\n');

  // 1. Intent Seeds Structure Verification
  console.log('▶ 1. Testing Intent Seeds definitions');
  assert.ok(INITIAL_SKILL_SEEDS && typeof INITIAL_SKILL_SEEDS === 'object');
  assert.ok(Object.keys(INITIAL_SKILL_SEEDS).length >= 10, 'Should define seeds for at least 10 core skills');
  assert.ok(Array.isArray(INITIAL_SKILL_SEEDS.file) && INITIAL_SKILL_SEEDS.file.includes('file'));
  assert.ok(Array.isArray(INITIAL_SKILL_SEEDS.cron) && INITIAL_SKILL_SEEDS.cron.includes('cron'));

  assert.ok(INITIAL_DOMAIN_SEEDS && typeof INITIAL_DOMAIN_SEEDS === 'object');
  assert.ok(INITIAL_DOMAIN_SEEDS.cron && INITIAL_DOMAIN_SEEDS.cron.includes('schedule'));
  assert.ok(INITIAL_DOMAIN_SEEDS.security && INITIAL_DOMAIN_SEEDS.security.includes('token'));

  assert.ok(INITIAL_INTENT_SEEDS.conversational && INITIAL_INTENT_SEEDS.conversational.greeting);
  console.log('   ✅ Intent seeds are well-formed and comprehensive.');

  // 2. Domain Seeds Structure Verification
  console.log('▶ 2. Testing Domain Lessons seed records');
  assert.ok(SEED_DOMAIN_LESSONS && typeof SEED_DOMAIN_LESSONS === 'object');
  assert.ok(Array.isArray(SEED_DOMAIN_LESSONS.cron) && SEED_DOMAIN_LESSONS.cron.length > 0);
  assert.ok(Array.isArray(SEED_DOMAIN_LESSONS.security) && SEED_DOMAIN_LESSONS.security.length > 0);

  const cronLesson = SEED_DOMAIN_LESSONS.cron[0];
  assert.ok(cronLesson.keyLearnings.some((k) => k.includes('.env')));
  assert.ok(cronLesson.toolGuidance.some((g) => g.includes('deliver: "telegram"')));
  console.log('   ✅ Domain lessons seeds correctly capture Telegram delivery and security guardrails.');

  // 3. Long-Term Memory Template Verification
  console.log('▶ 3. Testing Long-Term Memory initial template');
  assert.ok(typeof INITIAL_LTM_TEMPLATE === 'string' && INITIAL_LTM_TEMPLATE.length > 200);
  assert.ok(INITIAL_LTM_TEMPLATE.includes('## User Preferences & Guidelines'));
  assert.ok(INITIAL_LTM_TEMPLATE.includes('--no-gpg-sign'));
  console.log('   ✅ Initial LTM template contains standard developer preferences.');

  // 4. Integration with Consuming Modules
  console.log('▶ 4. Testing clean consumption by Core engines');
  
  // ContextRouter uses shared skill seeds
  assert.ok(contextRouter.skillKeywords && contextRouter.skillKeywords.file);
  assert.ok(contextRouter.route('read src/index.js', {}).activeSkills.includes('file'));

  // DomainLibrary loads seed lessons
  domainLibrary.ensureSeedDomains();
  const cronGuidance = domainLibrary.getDomainGuidance('cron');
  assert.ok(cronGuidance.length > 0);
  assert.ok(cronGuidance.some((g) => g.includes('.env') || g.includes('deliver')));

  // IntentDictionary lookups work
  const dictMatch = intentDictionary.lookup('skill', 'file');
  assert.strictEqual(dictMatch.matched, true);
  assert.strictEqual(dictMatch.targetKey, 'file');

  console.log('   ✅ All consuming engines (ContextRouter, DomainLibrary, IntentDictionary) consume seeds flawlessly.');

  // Consolidated Character, Recipe & Runtime Constants Verification
  assert.ok(DEFAULT_SOFT_LANDING_TEMPLATES.elena && DEFAULT_SOFT_LANDING_TEMPLATES.generic);
  assert.ok(Array.isArray(BUILTIN_RECIPES) && BUILTIN_RECIPES.length >= 4);
  assert.strictEqual(DEFAULT_BUDGET_CONFIG.slotRatios.static, 0.25);
  assert.strictEqual(DEFAULT_MODEL_ID, 'gemma-4-26b');
  assert.strictEqual(ENGINE_LOOP_DEFAULTS.DEFAULT_MAX_XML_RETRIES, 5);
  assert.strictEqual(CRON_ALIASES['@daily'], '0 0 * * *');
  assert.ok(seeds.BUILTIN_RECIPES && seeds.DEFAULT_BUDGET_CONFIG, 'Default bridge must expose consolidated constants');
  console.log('   ✅ Consolidated character/recipe seeds and runtime constants verified.');

  console.log('\n🎉 [Success] All Core Seeds tests passed 100%!');
}

runSeedsTests().catch((err) => {
  console.error('\n❌ [Test Failed]:', err);
  process.exit(1);
});
