const fs = require('fs');
const path = require('path');

const skills = {};

fs.readdirSync(__dirname).forEach((dir) => {
  const dirPath = path.join(__dirname, dir);
  if (fs.statSync(dirPath).isDirectory()) {
    // 1. 코드 로드
    const module = require(`./${dir}`);
    // 2. 메타데이터 로드
    const manifest = require(`./${dir}/skill.json`);

    skills[dir] = {
      ...manifest,
      execute: module, // 실제 로직
    };
  }
});

// 추가된 호출 로직
skills.run = async (skillName, functionName, args) => {
  const skill = skills[skillName];
  if (!skill) throw new Error(`Skill ${skillName} not found`);

  const func = skill.execute[functionName];
  if (!func)
    throw new Error(`Function ${functionName} not found in ${skillName}`);

  return await func(...Object.values(args));
};

module.exports = skills;
