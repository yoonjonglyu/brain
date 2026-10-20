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
  return await func(...Object.values(args));
};

skills.getFunctionMetadata = (skillName, functionName) => {
  const skill = skills[skillName];
  if (!skill || !Array.isArray(skill.functions)) return null;
  return skill.functions.find((f) => f.name === functionName) || null;
};

skills.listSkills = () => {
  const reserved = new Set(['run', 'getFunctionMetadata', 'listSkills']);
  return Object.keys(skills)
    .filter((k) => !reserved.has(k))
    .map((name) => {
      const item = skills[name];
      return {
        name: item.name || name,
        description: item.description || '',
        category: item.category || 'general',
        functions: (item.functions || []).map((f) => ({
          name: f.name,
          description: f.description || '',
          tier: f.tier || 1,
          parameters: f.parameters || {},
        })),
      };
    });
};

module.exports = skills;

