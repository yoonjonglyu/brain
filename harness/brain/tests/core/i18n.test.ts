// tests/test_i18n.ts
// Verification Suite for Brain i18n Localization Engine

import assert from 'assert';
import { i18n, t, getLocale, setLocale, getLanguageDirective } from '../../src/infra/i18n/index.js';

console.log('🧪 Starting i18n Localization Engine Tests...\n');

async function runTests() {
  // 1. Initial State & Locale Switching
  console.log('▶ 1. Testing Locale Switching & Fallback...');
  setLocale('en');
  assert.strictEqual(getLocale(), 'en');
  assert.strictEqual(t('system.name'), 'Brain Autonomous Agent Harness');

  setLocale('ko');
  assert.strictEqual(getLocale(), 'ko');
  assert.strictEqual(t('system.name'), 'Brain 자율 에이전트 하네스');
  console.log('   ✅ Locale switching and basic translation verified.');

  // 2. Parameter Interpolation
  console.log('▶ 2. Testing Parameter Interpolation...');
  setLocale('en');
  const enMsg = t('cli.session.switched', { profile: 'developer' });
  assert.strictEqual(enMsg, 'Switched profile to: developer');

  setLocale('ko');
  const koMsg = t('cli.session.switched', { profile: 'developer' });
  assert.strictEqual(koMsg, '프로파일이 전환되었습니다: developer');
  console.log('   ✅ Parameter interpolation verified.');

  // 3. Language Directive for Agent Prompting
  console.log('▶ 3. Testing Language Directive generation for LLM Prompts...');
  const enDirective = getLanguageDirective('en');
  assert.ok(enDirective.includes('English'));

  const koDirective = getLanguageDirective('ko');
  assert.ok(koDirective.includes('한국어'));
  console.log('   ✅ Language directives verified.');

  // 4. Fallback for Unknown Keys
  console.log('▶ 4. Testing Unknown Key Fallback...');
  const unknown = t('non.existent.key');
  assert.strictEqual(unknown, 'non.existent.key');
  console.log('   ✅ Unknown key fallback verified.');

  console.log('\n🎉 ALL i18n LOCALIZATION TESTS PASSED CLEANLY!\n');
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});

