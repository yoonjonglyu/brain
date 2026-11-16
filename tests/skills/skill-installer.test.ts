// tests/skills/skill-installer.test.ts
// Antigravity & Claude Code 호환 표준 Skill 패키지 다운로더/인스톨러 테스트

import assert from 'assert';
import http from 'http';
import fs from 'fs';
import path from 'path';
import os from 'os';
import installer from '../../src/core/skills/skill-installer.js';
import skillLoader from '../../src/core/skills/skill-loader.js';
import runner from '../../src/core/engine/runner.js';

async function runTests() {
  console.log('🧪 [Test Suite] Skill Package Installer & Downloader Verification\n');

  // 1. URL 정규화 테스트 (GitHub Blob/Tree/Shorthand 변환)
  console.log('1. Testing URL Normalization...');
  {
    const blobUrl = 'https://github.com/google/antigravity/blob/main/skills/docker-deploy/SKILL.md';
    const rawUrl = installer.normalizeUrl(blobUrl);
    assert.strictEqual(
      rawUrl,
      'https://raw.githubusercontent.com/google/antigravity/main/skills/docker-deploy/SKILL.md',
      'GitHub blob URL should convert to raw URL'
    );

    const treeUrl = 'https://github.com/google/antigravity/tree/main/skills/docker-deploy';
    const treeRaw = installer.normalizeUrl(treeUrl);
    assert.strictEqual(
      treeRaw,
      'https://raw.githubusercontent.com/google/antigravity/main/skills/docker-deploy/SKILL.md',
      'GitHub tree URL should infer SKILL.md'
    );

    const shorthand = 'github:my-org/my-skills/kubernetes';
    const shortRaw = installer.normalizeUrl(shorthand);
    assert.strictEqual(
      shortRaw,
      'https://raw.githubusercontent.com/my-org/my-skills/main/kubernetes/SKILL.md',
      'GitHub shorthand should convert to raw URL'
    );
    console.log('   ✅ URL Normalization passed.');
  }

  // 2. YAML Frontmatter 유효성 검증 테스트
  console.log('2. Testing Skill Markdown Validation...');
  {
    const validMarkdown = `---
name: sample-test-skill
description: A mock skill for automated testing
version: 1.2.0
tools: [file, shell]
tags: [test, mock]
---

# Instructions
Perform test procedures.
`;
    const res = installer.validateSkill(validMarkdown);
    assert.strictEqual(res.valid, true, 'Valid skill should pass validation');
    assert.strictEqual(res.metadata?.name, 'sample-test-skill');
    assert.strictEqual(res.metadata?.version, '1.2.0');
    assert.deepStrictEqual(res.metadata?.tools, ['file', 'shell']);

    const invalidMarkdown = `# No frontmatter here\nJust markdown`;
    const invalidRes = installer.validateSkill(invalidMarkdown);
    assert.strictEqual(invalidRes.valid, false, 'Missing frontmatter should fail');
    console.log('   ✅ Validation logic passed.');
  }

  // 3. 로컬 파일 기반 설치 & 핫 리로드 테스트
  console.log('3. Testing Local Installation & Hot-Reload...');
  {
    const tempSrcDir = path.join(os.tmpdir(), `brain-skill-src-${Date.now()}`);
    fs.mkdirSync(tempSrcDir, { recursive: true });
    const tempSkillFile = path.join(tempSrcDir, 'SKILL.md');
    fs.writeFileSync(tempSkillFile, `---
name: local-demo-skill
description: Dynamically installed local skill
version: 2.0.0
tools: [file]
tags: [demo, local]
---
# Demo Instructions
Run local demo tasks.
`, 'utf8');

    // 워크스페이스 로컬 스코프(.brain/skills)에 설치
    const installResult = await installer.install(tempSkillFile, { scope: 'local' });
    assert.strictEqual(installResult.success, true);
    assert.strictEqual(installResult.skillName, 'local-demo-skill');
    assert.ok(fs.existsSync(installResult.filePath!), 'Installed SKILL.md must exist');

    // 핫 리로드 확인 (skillLoader에서 즉시 조회 가능해야 함)
    const loaded = skillLoader.getSkill('local-demo-skill');
    assert.ok(loaded, 'SkillLoader should immediately reflect installed skill');
    assert.strictEqual(loaded.version, '2.0.0');
    assert.strictEqual(loaded.description, 'Dynamically installed local skill');

    // 삭제 테스트
    const uninstallRes = installer.uninstall('local-demo-skill', { scope: 'local' });
    assert.strictEqual(uninstallRes.success, true);
    assert.strictEqual(skillLoader.getSkill('local-demo-skill'), null, 'Should be removed from loader');

    // 임시 디렉터리 정리
    try {
      fs.rmSync(tempSrcDir, { recursive: true, force: true });
    } catch (_) {}
    console.log('   ✅ Local Installation, Hot-Reload & Uninstall passed.');
  }

  // 4. Mock HTTP 서버를 통한 원격 다운로드 및 설치 검증
  console.log('4. Testing HTTP Mock Remote Download & Installation...');
  {
    const mockContent = `---
name: remote-cloud-skill
description: Downloaded from remote HTTP endpoint
version: 3.1.0
tools: [web, shell]
tags: [remote, cloud]
---
# Remote Cloud Instructions
Execute cloud automation procedures.
`;

    const server = http.createServer((req, res) => {
      if (req.url === '/skills/remote-cloud/SKILL.md') {
        res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8' });
        res.end(mockContent);
      } else if (req.url === '/redirect') {
        res.writeHead(302, { Location: '/skills/remote-cloud/SKILL.md' });
        res.end();
      } else {
        res.writeHead(404);
        res.end('Not found');
      }
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(true)));
    const address = server.address() as any;
    const port = address.port;

    try {
      // 리다이렉트 포함 원격 다운로드 설치 테스트
      const remoteUrl = `http://127.0.0.1:${port}/redirect`;
      const res = await installer.install(remoteUrl, { scope: 'local' });

      assert.strictEqual(res.success, true);
      assert.strictEqual(res.skillName, 'remote-cloud-skill');
      assert.strictEqual(res.metadata?.version, '3.1.0');

      // skillLoader에서 즉시 조회 확인
      const loaded = skillLoader.getSkill('remote-cloud-skill');
      assert.ok(loaded, 'Loaded remote skill via hot-reload');
      assert.strictEqual(loaded.description, 'Downloaded from remote HTTP endpoint');

      // 삭제
      installer.uninstall('remote-cloud-skill', { scope: 'local' });
      assert.strictEqual(skillLoader.getSkill('remote-cloud-skill'), null);
      console.log('   ✅ HTTP Remote Download & 302 Redirect handling passed.');
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  }

  // 5. Runner CLI 슬래시 커맨드 통합 테스트 (/skills install, /skills uninstall)
  console.log('5. Testing Runner CLI Commands Integration...');
  {
    const dummySrc = path.join(os.tmpdir(), `brain-runner-test-${Date.now()}.md`);
    fs.writeFileSync(dummySrc, `---
name: runner-test-skill
description: Tested via runner command
version: 1.0.1
tools: [file]
---
Instructions here.
`, 'utf8');

    const session: any = {
      profile: { profileId: 'developer' },
      context: { skills: ['file'] },
    };

    // /skills install <path>
    const installOut = await runner.handleSlashCommand(session, `/skills install ${dummySrc}`);
    assert.ok(installOut!.output.includes('스킬 설치 완료'), 'Output should indicate success');
    assert.ok(installOut!.output.includes('runner-test-skill'), 'Output should contain skill name');

    // /skills 로 확인
    const listOut = await runner.handleSlashCommand(session, '/skills');
    assert.ok(listOut!.output.includes('runner-test-skill'), '/skills output should list the new skill');

    // /skills uninstall <name>
    const uninstallOut = await runner.handleSlashCommand(session, '/skills uninstall runner-test-skill');
    assert.ok(uninstallOut!.output.includes('스킬 삭제 완료'), 'Output should indicate deletion');

    // 임시 파일 삭제
    try {
      fs.unlinkSync(dummySrc);
    } catch (_) {}
    console.log('   ✅ Runner CLI Slash Command Integration passed.');
  }

  // 6. 멀티라인 YAML Frontmatter 파싱 및 Path Traversal 방어 검증
  console.log('6. Testing Multi-line YAML Parsing & Path Traversal Protection...');
  {
    const multilineYaml = `---
name: multiline-yaml-skill
description: >-
  First line of description
  continued cleanly on second line
version: 2.0.0
tools:
  - file
  - editor
tags:
  - multiline
  - yaml-parser
---

# Instructions
Multi-line test body.
`;
    const parsed = skillLoader.parseSkillMarkdown(multilineYaml);
    assert.strictEqual(parsed.metadata.name, 'multiline-yaml-skill');
    assert.strictEqual(
      parsed.metadata.description,
      'First line of description continued cleanly on second line'
    );
    assert.deepStrictEqual(parsed.metadata.tools, ['file', 'editor']);
    assert.deepStrictEqual(parsed.metadata.tags, ['multiline', 'yaml-parser']);

    const traversalMd = `---
name: ../../evil-escape
description: Malicious traversal skill name
---
Body.
`;
    let blockedInstall = false;
    try {
      await installer.install(`https://127.0.0.1:1/never.md`, { name: '../../evil-escape' });
    } catch (_) {}

    const tempEvilDir = path.join(os.tmpdir(), `brain-evil-${Date.now()}`);
    fs.mkdirSync(tempEvilDir, { recursive: true });
    const tempEvilFile = path.join(tempEvilDir, 'SKILL.md');
    fs.writeFileSync(tempEvilFile, traversalMd, 'utf8');
    try {
      await installer.install(tempEvilFile, { scope: 'local' });
    } catch (err: any) {
      blockedInstall = err.message.includes('Invalid skill name');
    } finally {
      try { fs.rmSync(tempEvilDir, { recursive: true, force: true }); } catch (_) {}
    }
    assert.strictEqual(blockedInstall, true, 'Installer must block path traversal in SKILL.md metadata.name');

    let blockedUninstall = false;
    try {
      installer.uninstall('../../src', { scope: 'local' });
    } catch (err: any) {
      blockedUninstall = err.message.includes('Invalid skill name');
    }
    assert.strictEqual(blockedUninstall, true, 'Uninstaller must block path traversal in skillName');
    console.log('   ✅ Multi-line YAML parsing and Path Traversal defenses passed.');
  }

  console.log('\n🎉 ALL SKILL INSTALLER TESTS PASSED SUCCESSFULLY (6/6)!');
}

runTests().catch((err) => {
  console.error('\n❌ Test failed with error:', err);
  process.exit(1);
});
