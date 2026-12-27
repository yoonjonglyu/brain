// apps/yongyeon/src/mods/scaffold.js
// [Zone B] Zero-dependency Creator Mod Scaffolder (`yongyeon mod init`).
// Generates a valid, platform-neutral v1 .yymod project directory with
// selectable free/open/commercial license templates and pre-computed SHA-256 files[].

import fs from 'node:fs';
import path from 'node:path';
import { MOD_ERROR_CODES, createModError } from './errors.js';
import { MOD_ID_RE, sha256Hex } from './manifest.js';

export const LICENSE_PRESETS = Object.freeze({
  cc0: Object.freeze({
    id: 'CC0-1.0',
    distribution: 'free-community',
    text: (modId, author) => `CC0 1.0 Universal (CC0 1.0) Public Domain Dedication

The author (${author}) has dedicated ${modId} to the public domain worldwide.
You may copy, modify, distribute, and perform this pack, even for commercial purposes,
without asking permission.

Mod ID: ${modId}
Author: ${author}
Full text: https://creativecommons.org/publicdomain/zero/1.0/legalcode
`,
  }),
  'cc-by': Object.freeze({
    id: 'CC-BY-4.0',
    distribution: 'free-community',
    text: (modId, author) => `Creative Commons Attribution 4.0 International (CC BY 4.0)

Copyright (c) ${new Date().getUTCFullYear()} ${author}.
You are free to share and adapt ${modId} for any purpose, even commercially,
as long as appropriate attribution is given to ${author}.

Mod ID: ${modId}
Author: ${author}
Full text: https://creativecommons.org/licenses/by/4.0/legalcode
`,
  }),
  mit: Object.freeze({
    id: 'MIT',
    distribution: 'free-open',
    text: (modId, author) => `MIT License

Copyright (c) ${new Date().getUTCFullYear()} ${author}

Permission is hereby granted, free of charge, to any person obtaining a copy of
${modId} and associated content files, to deal in the pack without restriction,
including without limitation the rights to use, copy, modify, merge, publish,
distribute, sublicense, and/or sell copies of the pack, subject to including
this copyright notice and permission notice.
`,
  }),
  commercial: Object.freeze({
    id: 'Commercial-All-Rights-Reserved',
    distribution: 'paid-creator',
    text: (modId, author) => `Commercial License — All Rights Reserved

Copyright (c) ${new Date().getUTCFullYear()} ${author}. All rights reserved.

This declarative mod pack (${modId}) is licensed for personal use within Yongyeon
by authorized purchasers/holders. Redistribution or resale without explicit written
permission from ${author} is prohibited.

Mod ID: ${modId}
Author: ${author}
`,
  }),
});

function toSlug(name) {
  return String(name || 'my-mod')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'my-mod';
}

export function scaffoldModProject({
  targetDir,
  modId = null,
  titleKo = null,
  titleEn = null,
  author = 'Creator',
  license = 'cc0',
  force = false,
} = {}) {
  if (!targetDir || typeof targetDir !== 'string') {
    throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, 'targetDir is required');
  }
  const absDir = path.resolve(targetDir);
  if (fs.existsSync(absDir)) {
    const existing = fs.readdirSync(absDir);
    if (existing.length > 0 && !force) {
      throw createModError(
        MOD_ERROR_CODES.ERR_MOD_SCHEMA,
        `Target directory '${absDir}' is not empty (pass --force to overwrite)`
      );
    }
  }

  const presetKey = String(license || 'cc0').toLowerCase();
  const preset = LICENSE_PRESETS[presetKey];
  if (!preset) {
    throw createModError(
      MOD_ERROR_CODES.ERR_MOD_SCHEMA,
      `Unknown license preset '${license}'. Supported: ${Object.keys(LICENSE_PRESETS).join(', ')}`
    );
  }

  const dirSlug = toSlug(path.basename(absDir));
  const finalModId = modId ? String(modId).trim() : `creator.${dirSlug}`;
  if (!MOD_ID_RE.test(finalModId)) {
    throw createModError(
      MOD_ERROR_CODES.ERR_MOD_SCHEMA,
      `Invalid modId '${finalModId}'. Expected '<namespace>.<slug>' (lowercase alphanumeric + hyphens)`
    );
  }

  const finalAuthor = String(author || 'Creator').trim() || 'Creator';
  const koTitle = titleKo || `${dirSlug} 모드`;
  const enTitle = titleEn || dirSlug.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

  const zoneId = `${finalModId}:plaza`;
  const objectId = `${finalModId}:beacon`;
  const npcId = `${finalModId}:keeper`;
  const dialogueId = `${finalModId}:intro`;
  const questId = `${finalModId}:first-ritual`;
  const rewardId = `${finalModId}:keepsake`;

  const licenseTxt = preset.text(finalModId, finalAuthor);
  const provenanceJson = `${JSON.stringify(
    {
      schemaVersion: 1,
      modId: finalModId,
      version: '0.1.0',
      creator: finalAuthor,
      distribution: preset.distribution,
      contentLicense: preset.id,
      assets: [
        { path: 'content/world.json', origin: 'original-declarative', author: finalAuthor, license: preset.id },
        { path: 'content/quests.json', origin: 'original-declarative', author: finalAuthor, license: preset.id },
        { path: 'content/dialogues.json', origin: 'original-declarative', author: finalAuthor, license: preset.id },
      ],
    },
    null,
    2
  )}\n`;

  const worldJson = `${JSON.stringify(
    {
      zones: [
        {
          id: zoneId,
          name: { ko: koTitle, en: enTitle },
          trustTier: 'commons',
          adjacent: ['pond'],
          layout: { x: 0.72, y: 0.74 },
          pos3d: { x: 14, y: 0.4, z: 12 },
          ambient: { lighting: 'twilight', mist: 0.25, palette: 'jade-mist' },
        },
      ],
      objects: [
        {
          id: objectId,
          zoneId,
          kind: 'lantern',
          title: { ko: `${koTitle} 등불`, en: `${enTitle} Lantern` },
          affordances: ['inspect', 'interact'],
          pos3d: { x: 14.8, y: 0.4, z: 12.6 },
        },
      ],
      npcs: [
        {
          id: npcId,
          zoneId,
          name: { ko: `${koTitle} 안내자`, en: `${enTitle} Guide` },
          avatarArchetype: 'gemini',
          dialogueId,
        },
      ],
    },
    null,
    2
  )}\n`;

  const questsJson = `${JSON.stringify(
    {
      quests: [
        {
          id: questId,
          title: { ko: `${koTitle} 첫 만남`, en: `${enTitle} First Ritual` },
          start: 'greet',
          steps: [
            {
              id: 'greet',
              prompt: { ko: '안내자와 인사를 나누세요.', en: 'Greet the guide in the new zone.' },
              trigger: 'interact',
              target: npcId,
              next: 'ignite',
            },
            {
              id: 'ignite',
              prompt: { ko: '등불과 상호작용해 불을 밝히세요.', en: 'Interact with the lantern to light it.' },
              trigger: 'interact',
              target: objectId,
              complete: true,
              reward: {
                itemId: rewardId,
                title: { ko: `${koTitle} 증표`, en: `${enTitle} Keepsake` },
              },
            },
          ],
        },
      ],
    },
    null,
    2
  )}\n`;

  const dialoguesJson = `${JSON.stringify(
    {
      dialogues: [
        {
          id: dialogueId,
          start: 'welcome',
          nodes: [
            {
              id: 'welcome',
              text: {
                ko: `${koTitle}에 오신 것을 환영합니다. 옆의 등불을 밝혀 보세요.`,
                en: `Welcome to ${enTitle}. Try interacting with the lantern nearby.`,
              },
              choices: [
                { label: { ko: '알겠습니다', en: 'Understood' }, next: null, emitChoice: 'accept' },
              ],
            },
          ],
        },
      ],
    },
    null,
    2
  )}\n`;

  const fileContents = new Map([
    ['LICENSE.txt', licenseTxt],
    ['PROVENANCE.json', provenanceJson],
    ['content/dialogues.json', dialoguesJson],
    ['content/quests.json', questsJson],
    ['content/world.json', worldJson],
  ]);

  const filesMeta = [];
  for (const relPath of Array.from(fileContents.keys()).sort()) {
    const buf = Buffer.from(fileContents.get(relPath), 'utf8');
    filesMeta.push({
      path: relPath,
      sha256: sha256Hex(buf),
      bytes: buf.length,
    });
  }

  const manifestJson = `${JSON.stringify(
    {
      schemaVersion: 1,
      id: finalModId,
      version: '0.1.0',
      title: { ko: koTitle, en: enTitle },
      summary: {
        ko: `${finalAuthor}님이 제작한 용연 선언형 모드`,
        en: `Declarative Yongyeon mod created by ${finalAuthor}`,
      },
      kind: ['world', 'quest'],
      engineApi: '1',
      requires: [],
      author: finalAuthor,
      license: {
        content: preset.id,
        notice: 'LICENSE.txt',
        provenance: 'PROVENANCE.json',
      },
      rating: 'general',
      capabilities: ['world.zone.add', 'quest.define', 'dialogue.define'],
      entries: {
        world: 'content/world.json',
        quests: 'content/quests.json',
        dialogues: 'content/dialogues.json',
      },
      files: filesMeta,
    },
    null,
    2
  )}\n`;

  fs.mkdirSync(path.join(absDir, 'content'), { recursive: true });
  fs.writeFileSync(path.join(absDir, 'manifest.json'), manifestJson, 'utf8');
  for (const [relPath, text] of fileContents.entries()) {
    const outPath = path.join(absDir, ...relPath.split('/'));
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, text, 'utf8');
  }

  return {
    ok: true,
    dir: absDir,
    modId: finalModId,
    license: preset.id,
    files: ['manifest.json', ...Array.from(fileContents.keys()).sort()],
  };
}
