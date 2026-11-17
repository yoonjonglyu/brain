#!/usr/bin/env node
// scripts/install_skill.js
// Antigravity & Claude Code 호환 표준 Skill 패키지 설치 CLI 스크립트

import path from 'path';
import fs from 'fs';
import { register } from 'tsx/esm/api';

register();
const { default: installer } = await import('../src/core/skills/skill-installer.ts');
const { default: skillLoader } = await import('../src/core/skills/skill-loader.ts');

async function main() {
  const args = process.argv.slice(2);

  if (args.length === 0 || args[0] === '--help' || args[0] === '-h') {
    console.log(`
=== 📦 Brain 표준 스킬 인스톨러 CLI ===
사용법:
  node scripts/install_skill.js <source_url_or_path> [options]

옵션:
  -g, --global      사용자 홈 디렉터리(~/.brain/skills/)에 글로벌 설치
  -p, --project     프로젝트 내장 디렉터리(skills/)에 설치
  -l, --local       런타임 스킬 디렉터리(~/.brain/skills/)에 설치 (기본값)
  --name <name>     스킬 이름 강제 지정
  --list            설치된 모든 표준 스킬 목록 출력
  --uninstall <name> 스킬 삭제

예시:
  # 1. GitHub Raw SKILL.md 다운로드 설치
  node scripts/install_skill.js https://raw.githubusercontent.com/owner/repo/main/skills/docker/SKILL.md

  # 2. GitHub 웹 URL 다운로드 (글로벌 설치)
  node scripts/install_skill.js https://github.com/owner/repo/blob/main/skills/docker/SKILL.md --global

  # 3. 로컬 파일에서 스킬 설치
  node scripts/install_skill.js ./my-skill/SKILL.md
`);
    process.exit(0);
  }

  // 목록 조회
  if (args[0] === '--list') {
    const list = skillLoader.listSkills();
    console.log(`\n총 ${list.length}개의 표준 스킬이 활성화되어 있습니다:`);
    list.forEach(s => {
      console.log(`  • 📦 ${s.name} (v${s.version}): ${s.description} [${s.skillDir}]`);
    });
    process.exit(0);
  }

  // 삭제
  if (args[0] === '--uninstall' || args[0] === '-u') {
    const targetName = args[1];
    if (!targetName) {
      console.error('❌ 삭제할 스킬 이름을 지정해주세요.');
      process.exit(1);
    }
    const res = installer.uninstall(targetName, { scope: 'all' });
    if (res.success) {
      console.log(`✅ 스킬 '${targetName}' 삭제 완료:`);
      res.removed.forEach(r => console.log(`   - ${r}`));
    } else {
      console.error(`❌ ${res.message || '삭제 실패'}`);
    }
    process.exit(0);
  }

  const source = args[0];
  let scope = 'local';
  let customName = null;

  for (let i = 1; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--global' || arg === '-g') scope = 'global';
    else if (arg === '--project' || arg === '-p') scope = 'project';
    else if (arg === '--local' || arg === '-l') scope = 'local';
    else if (arg === '--name' && args[i + 1]) {
      customName = args[i + 1];
      i++;
    }
  }

  console.log(`\n📥 스킬 다운로드 및 검증 시작...`);
  console.log(`• 소스: ${source}`);
  console.log(`• 스코프: ${scope}`);

  try {
    const result = await installer.install(source, { scope, name: customName });
    console.log(`\n🎉 [설치 완료] 표준 스킬 '${result.skillName}'이(가) 성공적으로 설치되었습니다!`);
    console.log(`• 버전: ${result.metadata.version || '1.0.0'}`);
    console.log(`• 설명: ${result.metadata.description || '(없음)'}`);
    console.log(`• 경로: ${result.filePath}`);
    console.log(`• 스코프: ${result.scope}`);
    console.log(`\n💡 팁: 세션 재부팅 없이 즉시 에이전트 프롬프트 및 /profile, /skills 에서 사용할 수 있습니다.`);
  } catch (err) {
    console.error(`\n❌ [설치 실패]: ${err.message}`);
    process.exit(1);
  }
}

const isMain = process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(import.meta.filename);
if (isMain) {
  main();
}

