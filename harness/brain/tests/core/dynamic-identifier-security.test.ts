// tests/core/dynamic-identifier-security.test.ts
// P0 Regression Suite: Dynamic Identifier Security Audit
// Covers: safe-identifiers, Registry<T>, XML Parser, Tool Registry & Output lookup, Profile Loader, FactLedger

import '../../src/composition/bootstrap.js';
import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  isForbiddenDynamicKey,
  isObjectPrototypeKey,
  isSafeIdentifier,
  sanitizeDynamicObject,
  safeMergeObjects,
  Registry,
} from '../../src/kernel/index.js';
import { parseAgentXml, parseLooseJsonArgs, parseToolCall } from '../../src/protocol/parser.js';
import skills, { registerToolModule, unregisterToolModule } from '../../src/agent-tools/index.js';
import outputInterceptor from '../../src/guards/output-interceptor.js';
import orchestrator from '../../src/core/skills/orchestrator.js';
import factLedger from '../../src/core/context/fact-ledger.js';

async function runTests() {
  console.log('🧪 [P0 Dynamic Identifier Security Suite] Starting verification...\n');

  // 1. Safe identifier utilities & prototype non-pollution
  {
    assert.strictEqual(isForbiddenDynamicKey('__proto__'), true);
    assert.strictEqual(isForbiddenDynamicKey('constructor'), true);
    assert.strictEqual(isForbiddenDynamicKey('prototype'), true);
    assert.strictEqual(isForbiddenDynamicKey('__defineGetter__'), true);
    assert.strictEqual(isForbiddenDynamicKey('normalKey'), false);

    assert.strictEqual(isObjectPrototypeKey('toString'), true);
    assert.strictEqual(isObjectPrototypeKey('valueOf'), true);
    assert.strictEqual(isObjectPrototypeKey('hasOwnProperty'), true);
    assert.strictEqual(isObjectPrototypeKey('readFileAsync'), false);

    assert.strictEqual(isSafeIdentifier('my-tool_1.0'), true);
    assert.strictEqual(isSafeIdentifier('__proto__'), false);
    assert.strictEqual(isSafeIdentifier('../escape'), false);
    assert.strictEqual(isSafeIdentifier('a/b'), false);

    const poisoned = JSON.parse('{"safe":1,"__proto__":{"polluted":true},"nested":{"constructor":{"x":1},"ok":"yes"}}');
    const clean = sanitizeDynamicObject(poisoned);
    assert.strictEqual(clean.safe, 1);
    assert.strictEqual(clean.nested.ok, 'yes');
    assert.strictEqual(Object.prototype.hasOwnProperty.call(clean, '__proto__'), false);
    assert.strictEqual(Object.prototype.hasOwnProperty.call(clean.nested, 'constructor'), false);
    assert.strictEqual(({} as any).polluted, undefined);

    const merged = safeMergeObjects({ a: 1, nested: { x: 1 } } as Record<string, any>, poisoned);
    assert.strictEqual(merged.a, 1);
    assert.strictEqual(merged.safe, 1);
    assert.strictEqual(merged.nested.x, 1);
    assert.strictEqual(merged.nested.ok, 'yes');
    assert.strictEqual(({} as any).polluted, undefined);
    console.log('  ✅ 1. safe-identifiers utilities & prototype non-pollution verified');
  }

  // 2. Registry<T> blocks forbidden names and aliases
  {
    const reg = new Registry<{ name: string; aliases?: string[] }>('test-sec');
    assert.throws(() => reg.register({ name: '__proto__' }), /Forbidden dynamic key/i);
    assert.throws(() => reg.register({ name: 'constructor' }), /Forbidden dynamic key/i);
    assert.throws(() => reg.register({ name: 'valid', aliases: ['prototype'] }), /Forbidden alias/i);
    reg.register({ name: 'valid', aliases: ['ok'] });
    assert.strictEqual(reg.get('constructor'), undefined);
    assert.strictEqual(reg.get('__proto__'), undefined);
    assert.strictEqual(reg.get('toString'), undefined);
    assert.strictEqual(reg.get('ok')?.name, 'valid');
    assert.strictEqual(reg.unregister('constructor'), false);
    console.log('  ✅ 2. Registry<T> forbidden key & alias rejection verified');
  }

  // 3. XML Parser strips forbidden keys & rejects forbidden skill/skillName
  {
    const loose = parseLooseJsonArgs('{"__proto__":{"polluted":true},"constructor":"bad","path":"README.md"}');
    assert.strictEqual(loose.path, 'README.md');
    assert.strictEqual(Object.prototype.hasOwnProperty.call(loose, '__proto__'), false);
    assert.strictEqual(Object.prototype.hasOwnProperty.call(loose, 'constructor'), false);
    assert.strictEqual(({} as any).polluted, undefined);

    const kvFallback = parseLooseJsonArgs('__proto__: evil, constructor: bad, filePath: "ok.txt"');
    assert.strictEqual(kvFallback.filePath, 'ok.txt');
    assert.strictEqual(Object.prototype.hasOwnProperty.call(kvFallback, '__proto__'), false);
    assert.strictEqual(Object.prototype.hasOwnProperty.call(kvFallback, 'constructor'), false);

    const tcTags = parseToolCall(
      '<skill>constructor</skill><skillName>toString</skillName><args><__proto__>bad</__proto__><constructor>bad</constructor><path>a.txt</path></args>'
    );
    assert.strictEqual(tcTags.skill, '');
    assert.strictEqual(tcTags.skillName, 'toString'); // non-forbidden? Wait: toString is checked at registry layer; args stripped
    assert.strictEqual(tcTags.args.path, 'a.txt');
    assert.strictEqual(Object.prototype.hasOwnProperty.call(tcTags.args, '__proto__'), false);
    assert.strictEqual(Object.prototype.hasOwnProperty.call(tcTags.args, 'constructor'), false);

    const tcJson = parseToolCall('{"skill":"__proto__","skillName":"constructor","__proto__":{"pwn":1},"ok":true}');
    assert.strictEqual(tcJson.skill, '');
    assert.strictEqual(tcJson.skillName, '');
    assert.strictEqual(tcJson.args.ok, true);
    assert.strictEqual(Object.prototype.hasOwnProperty.call(tcJson.args, '__proto__'), false);

    const xmlParsed = parseAgentXml(
      '<agent_response><tool_call><skill>file</skill><skillName>readFileAsync</skillName><args>{"__proto__":{"pwned":1},"filePath":"package.json"}</args></tool_call></agent_response>'
    );
    assert.ok(xmlParsed.tool_call);
    assert.strictEqual(xmlParsed.tool_call!.args.filePath, 'package.json');
    assert.strictEqual(Object.prototype.hasOwnProperty.call(xmlParsed.tool_call!.args, '__proto__'), false);
    assert.strictEqual(({} as any).pwned, undefined);
    console.log('  ✅ 3. XML Parser dynamic key stripping & skill guard verified');
  }

  // 4. Tool Registry & OutputInterceptor tool lookup harden prototype keys & reserved names
  {
    assert.strictEqual(skills.getFunctionMetadata('file', 'constructor'), null);
    assert.strictEqual(skills.getFunctionMetadata('file', 'toString'), null);
    assert.strictEqual(skills.getFunctionMetadata('constructor', 'foo'), null);
    assert.strictEqual(skills.getFunctionMetadata('__proto__', 'bar'), null);

    await assert.rejects(() => skills.run('file', 'constructor', {}), /Security Violation/i);
    await assert.rejects(() => skills.run('file', 'toString', {}), /Security Violation/i);
    await assert.rejects(() => skills.run('file', 'valueOf', {}), /Security Violation/i);
    await assert.rejects(() => skills.run('constructor', 'constructor', {}), /not found/i);
    await assert.rejects(() => skills.run('register', 'foo', {}), /not found/i);

    assert.throws(
      () =>
        registerToolModule({
          name: '__proto__',
          manifest: { name: '__proto__', description: 'bad', functions: [] },
          execute: {},
          isDynamic: true,
          source: 'plugin',
        }),
      /Security Violation/i
    );
    assert.throws(
      () =>
        registerToolModule({
          name: 'run',
          manifest: { name: 'run', description: 'bad', functions: [] },
          execute: {},
          isDynamic: true,
          source: 'plugin',
        }),
      /Security Violation/i
    );
    assert.strictEqual(unregisterToolModule('__proto__'), false);
    assert.strictEqual(unregisterToolModule('run'), false);

    // OutputInterceptor raw tool leak guard must NOT treat Object.prototype keys as known tools
    const leakProto = outputInterceptor._checkRawToolCallLeak({
      final_response: 'constructor\n{\n "x": 1 }',
    });
    assert.strictEqual(leakProto.isValid, true);
    console.log('  ✅ 4. Tool Registry & OutputInterceptor prototype-key guards verified');
  }

  // 5. Profile Loader rejects forbidden profileIds/aliases & strips __proto__ in updateMemoryPolicy
  {
    assert.strictEqual(orchestrator.getProfile('constructor'), null);
    assert.strictEqual(orchestrator.getProfile('__proto__'), null);
    assert.strictEqual(orchestrator.getProfile('prototype'), null);
    assert.throws(() => orchestrator.bindProfile({ sessionId: 's1', context: {} } as any, 'constructor'), /Invalid profileId/i);
    assert.throws(() => orchestrator.switchProfile({ sessionId: 's1', context: {} } as any, '__proto__'), /Invalid profileId/i);

    const userDir = orchestrator.getUserProfilesDir();
    fs.mkdirSync(userDir, { recursive: true });
    const badTravFile = path.join(userDir, 'bad-trav-test.json');
    const badAliasFile = path.join(userDir, 'bad-alias-test.json');
    const savedDevFile = path.join(userDir, 'sec-policy-test.json');
    try {
      fs.writeFileSync(
        badTravFile,
        JSON.stringify({ profileId: '../escape', name: 'Evil', instruction: 'nope' }),
        'utf8'
      );
      fs.writeFileSync(
        badAliasFile,
        JSON.stringify({
          profileId: 'bad-alias-test',
          name: 'AliasTest',
          instruction: 'ok',
          aliases: ['__proto__', 'constructor', 'safe-sec-alias'],
        }),
        'utf8'
      );
      orchestrator.reloadProfiles();
      assert.strictEqual(orchestrator.getProfile('../escape'), null);
      assert.strictEqual(orchestrator.getProfile('constructor'), null);
      assert.strictEqual(orchestrator.getProfile('__proto__'), null);
      assert.strictEqual(orchestrator.getProfile('safe-sec-alias')?.profileId, 'bad-alias-test');

      orchestrator.saveProfile({
        profileId: 'sec-policy-test',
        name: 'SecPolicy',
        instruction: 'Test instruction',
      });
      const pollutedPatch = JSON.parse('{"enablePresence":true,"__proto__":{"polluted":true}}');
      orchestrator.updateMemoryPolicy('sec-policy-test', pollutedPatch);
      assert.strictEqual(({} as any).polluted, undefined);
      const written = JSON.parse(fs.readFileSync(savedDevFile, 'utf8'));
      assert.strictEqual(Object.prototype.hasOwnProperty.call(written.memoryPolicy, '__proto__'), false);
    } finally {
      for (const f of [badTravFile, badAliasFile, savedDevFile]) {
        if (fs.existsSync(f)) fs.unlinkSync(f);
      }
      orchestrator.reloadProfiles();
    }

    // FactLedger skips forbidden keys in attributes
    const ledgerSession: any = { sessionId: 'fl-sec', history: [], context: {} };
    factLedger.recordToolExecution(ledgerSession, {
      skill: 'task',
      skillName: 'createTaskAsync',
      args: {},
      output: '{"id":"t-1","__proto__":{"polluted":true},"constructor":"bad","status":"open","priority":"high"}',
      success: true,
    });
    const ent = ledgerSession.context.ledger.entities['task:t-1'];
    assert.ok(ent);
    assert.strictEqual(ent.status, 'open');
    assert.strictEqual(ent.attributes.priority, 'high');
    assert.strictEqual(Object.prototype.hasOwnProperty.call(ent.attributes, '__proto__'), false);
    assert.strictEqual(Object.prototype.hasOwnProperty.call(ent.attributes, 'constructor'), false);
    assert.strictEqual(({} as any).polluted, undefined);
    console.log('  ✅ 5. Profile Loader & FactLedger dynamic identifier guards verified');
  }

  console.log('\n🎉 ALL P0 DYNAMIC IDENTIFIER SECURITY CHECKS PASSED!\n');
}

runTests().catch((err) => {
  console.error('❌ P0 Dynamic Identifier Security Suite failed:', err);
  process.exit(1);
});
