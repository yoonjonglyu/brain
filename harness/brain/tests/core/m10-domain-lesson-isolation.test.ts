import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DomainLibrary } from '../../src/core/memory/domain-library.js';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-m10-domain-iso-'));

try {
  const lib = new DomainLibrary({ storageDir: tmpDir });
  const domain = 'custom-iso-domain';

  // Tenant Alpha reflects a tool error containing a synthetic marker
  lib.reflect({
    taskPrompt: 'deploy alpha service',
    resultOutput: 'failed',
    toolCalls: [{ tool: 'deploy_tool', error: 'ALPHA_SECRET_MARKER_991 failed' }],
    success: false,
    domain,
    ownerScope: 'tenant:alpha',
  });

  // Tenant Beta reflects its own distinct tool error
  lib.reflect({
    taskPrompt: 'deploy beta service',
    resultOutput: 'failed',
    toolCalls: [{ tool: 'deploy_tool', error: 'BETA_SECRET_MARKER_772 failed' }],
    success: false,
    domain,
    ownerScope: 'tenant:beta',
  });

  // Local (unscoped) session reflects a local lesson
  lib.reflect({
    taskPrompt: 'deploy local service',
    resultOutput: 'failed',
    toolCalls: [{ tool: 'deploy_tool', error: 'LOCAL_MARKER_333 failed' }],
    success: false,
    domain,
  });

  const alphaTips = lib.getDomainGuidance(domain, 10, { ownerScope: 'tenant:alpha' }).join('\n');
  const betaTips = lib.getDomainGuidance(domain, 10, { ownerScope: 'tenant:beta' }).join('\n');
  const localTips = lib.getDomainGuidance(domain, 10).join('\n');

  assert.ok(alphaTips.includes('ALPHA_SECRET_MARKER_991'), 'Tenant alpha must see its own lesson');
  assert.ok(!alphaTips.includes('BETA_SECRET_MARKER_772'), 'Tenant alpha must NOT see tenant beta lesson');
  assert.ok(!alphaTips.includes('LOCAL_MARKER_333'), 'Tenant alpha must NOT see unscoped local lesson');

  assert.ok(betaTips.includes('BETA_SECRET_MARKER_772'), 'Tenant beta must see its own lesson');
  assert.ok(!betaTips.includes('ALPHA_SECRET_MARKER_991'), 'Tenant beta must NOT see tenant alpha lesson');

  assert.ok(localTips.includes('LOCAL_MARKER_333'), 'Local session must see local lesson');
  assert.ok(!localTips.includes('ALPHA_SECRET_MARKER_991'), 'Local session must NOT see tenant alpha lesson');
  assert.ok(!localTips.includes('BETA_SECRET_MARKER_772'), 'Local session must NOT see tenant beta lesson');

  lib.close();
  console.log('✅ M10 domain lesson ownerScope isolation test passed');
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
