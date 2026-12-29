// tests/test_i18n.ts
// Verification Suite for Brain i18n Localization Engine

import assert from 'assert';
import {
  i18n,
  t,
  getLocale,
  setLocale,
  getLanguageDirective,
  normalizeLocale,
  resolveLocale,
  translate,
  withLocale,
  explicitResponseLanguageDirective,
  listCatalogKeys,
  formatNumber,
  formatDateTime,
} from '../../src/infra/i18n/index.js';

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

  // Request scope must not leak across asynchronous sessions.
  assert.strictEqual(normalizeLocale('ko-KR'), 'ko');
  assert.strictEqual(normalizeLocale('en_US.UTF-8'), 'en');
  assert.strictEqual(normalizeLocale('korean'), undefined);
  assert.strictEqual(resolveLocale({ explicit: 'invalid', session: 'ko', channel: 'en', configured: 'en', environment: {} }), 'ko');
  assert.strictEqual(resolveLocale({ explicit: 'en', session: 'ko', configured: 'ko', environment: {} }), 'en');
  assert.strictEqual(resolveLocale({ channel: 'ko-KR', configured: 'en', environment: {} }), 'ko');
  assert.strictEqual(resolveLocale({ configured: 'ko', environment: { BRAIN_LOCALE: 'en' } }), 'ko');
  assert.strictEqual(resolveLocale({ environment: { LC_ALL: 'ko_KR.UTF-8', LANG: 'en_US' } }), 'ko');
  setLocale('en');
  const parallel = await Promise.all([
    withLocale('ko', async () => { await new Promise(r => setTimeout(r, 10)); return getLocale(); }),
    withLocale('en', async () => { await new Promise(r => setTimeout(r, 1)); return getLocale(); }),
  ]);
  assert.deepStrictEqual(parallel, ['ko', 'en']);
  assert.strictEqual(getLocale(), 'en');
  assert.strictEqual(translate('en', 'cli.session.switched', { profile: '$&' }), 'Switched profile to: $&');
  assert.strictEqual(explicitResponseLanguageDirective(undefined), '');
  assert.match(explicitResponseLanguageDirective('ko'), /Korean.*XML protocol unchanged/);

  // 4. Fallback for Unknown Keys
  console.log('▶ 4. Testing Unknown Key Fallback...');
  const unknown = t('non.existent.key');
  assert.strictEqual(unknown, 'non.existent.key');
  console.log('   ✅ Unknown key fallback verified.');

  // 5. Modular catalog parity & Intl formatters
  console.log('▶ 5. Testing Modular Catalog Parity & Intl Formatters...');
  const enKeys = listCatalogKeys('en');
  const koKeys = listCatalogKeys('ko');
  assert.ok(enKeys.length > 100, `Expected >100 catalog keys, got ${enKeys.length}`);
  assert.deepStrictEqual(enKeys, koKeys, 'EN and KO catalog keys must have 100% parity');
  assert.strictEqual(formatNumber(1234567, 'en'), '1,234,567');
  assert.strictEqual(formatNumber(1234567, 'ko'), '1,234,567');
  assert.ok(formatDateTime('2026-12-30T00:00:00Z', 'en').length > 0);
  assert.ok(formatDateTime('2026-12-30T00:00:00Z', 'ko').length > 0);
  console.log(`   ✅ Catalog parity (${enKeys.length} keys) and Intl formatters verified.`);

  console.log('\n🎉 ALL i18n LOCALIZATION TESTS PASSED CLEANLY!\n');
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});

