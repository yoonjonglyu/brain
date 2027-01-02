// src/agent-tools/builtins.ts
// Statically typed definitions and modular descriptors for built-in agent tools

import type { ToolModule } from './tool-module.js';

// ── Static JSON Manifests ────────────────────────────────────────────────────
import cronManifest from './cron/skill.json' with { type: 'json' };
import deckManifest from './deck/skill.json' with { type: 'json' };
import editorManifest from './editor/skill.json' with { type: 'json' };
import fileManifest from './file/skill.json' with { type: 'json' };
import gitManifest from './git/skill.json' with { type: 'json' };
import memoryManifest from './memory/skill.json' with { type: 'json' };
import selfManifest from './self/skill.json' with { type: 'json' };
import shellManifest from './shell/skill.json' with { type: 'json' };
import skillManifest from './skill/skill.json' with { type: 'json' };
import systemManifest from './system/skill.json' with { type: 'json' };
import taskManifest from './task/skill.json' with { type: 'json' };
import voiceManifest from './voice/skill.json' with { type: 'json' };
import webManifest from './web/skill.json' with { type: 'json' };
import clarifyManifest from './clarify/skill.json' with { type: 'json' };

// ── Static Executable Modules ────────────────────────────────────────────────
import * as cronExecute from './cron/index.js';
import * as deckExecute from './deck/index.js';
import * as editorExecute from './editor/index.js';
import * as fileExecute from './file/index.js';
import * as gitExecute from './git/index.js';
import * as memoryExecute from './memory/index.js';
import * as selfExecute from './self/index.js';
import * as shellExecute from './shell/index.js';
import * as skillExecute from './skill/index.js';
import * as systemExecute from './system/index.js';
import * as taskExecute from './task/index.js';
import * as voiceExecute from './voice/index.js';
import * as webExecute from './web/index.js';
import * as clarifyExecute from './clarify/index.js';

export function createBuiltInToolModules(): ToolModule[] {
  return [
  {
    name: 'clarify',
    manifest: clarifyManifest,
    execute: clarifyExecute,
    argAliases: {
      questions: ['questionList', 'items'],
      question: ['q', 'prompt'],
      options: ['choices', 'items'],
      isMultiSelect: ['is_multi_select', 'multi', 'allowMultiple'],
      timeoutMs: ['timeout'],
    },
  },
  {
    name: 'cron',
    manifest: cronManifest,
    execute: cronExecute,
    argAliases: {
      schedule: ['cronExpression', 'cron', 'expression', 'time'],
      idOrName: ['jobId', 'id', 'cronId', 'name'],
      prompt: ['task', 'instruction', 'message', 'command', 'action'],
      name: ['jobName', 'title'],
    },
  },
  {
    name: 'deck',
    manifest: deckManifest,
    execute: deckExecute,
    argAliases: {
      idOrSlug: ['id', 'slug', 'actionId', 'action'],
      invocationId: ['invId', 'id'],
      limit: ['count', 'max'],
    },
  },
  {
    name: 'editor',
    manifest: editorManifest,
    execute: editorExecute,
    argAliases: {
      filePath: ['path', 'file', 'targetFile', 'targetPath'],
      targetContent: ['oldContent', 'oldText', 'oldStr', 'old_string', 'search', 'target', 'find'],
      replacementContent: ['newContent', 'newText', 'newStr', 'new_string', 'replace', 'replacement'],
      query: ['pattern', 'search', 'keyword'],
      searchPath: ['path', 'dir', 'dirPath'],
      code: ['snippet', 'script'],
    },
  },
  {
    name: 'file',
    manifest: fileManifest,
    execute: fileExecute,
    argAliases: {
      filePath: ['path', 'file', 'targetPath'],
      dirPath: ['path', 'dir', 'targetDir'],
      targetPath: ['path', 'filePath', 'file', 'dirPath'],
      src: ['source', 'from', 'srcPath'],
      dest: ['destination', 'to', 'destPath', 'targetPath'],
      data: ['content', 'text'],
    },
  },
  {
    name: 'git',
    manifest: gitManifest,
    execute: gitExecute,
    argAliases: {
      message: ['msg', 'commitMessage'],
      branchName: ['branch', 'name'],
    },
  },
  {
    name: 'memory',
    manifest: memoryManifest,
    execute: memoryExecute,
    argAliases: {
      entry: ['text', 'content', 'value', 'memory'],
      content: ['entry', 'text', 'value', 'memory'],
      source: ['url', 'filePath', 'path', 'text'],
      atomId: ['id', 'targetId'],
      slotKey: ['slot', 'key'],
      dueAt: ['due', 'deadline', 'scheduledAt'],
      sectionOrScope: ['section', 'scope'],
      profileId: ['profile', 'role', 'agent'],
      keyword: ['query', 'q', 'key', 'text'],
      currentFocus: ['focus', 'task', 'value'],
      outerEvent: ['event', 'outer', 'description'],
      innerVoice: ['outcome', 'inner', 'reflection', 'thought'],
      query: ['q', 'searchQuery', 'keyword'],
      category: ['cat', 'group'],
      targetKey: ['target', 'key', 'archetype'],
    },
  },
  {
    name: 'self',
    manifest: selfManifest,
    execute: selfExecute,
    argAliases: {
      scope: ['section', 'domain'],
      targetPath: ['path', 'filePath', 'file'],
      command: ['cmd'],
      proposalId: ['id'],
      diagnosisRef: ['diagnosis', 'signature', 'finding'],
      gateMode: ['mode'],
      dbName: ['db', 'database'],
      statements: ['sql', 'queries'],
    },
  },
  {
    name: 'shell',
    manifest: shellManifest,
    execute: shellExecute,
    argAliases: {
      command: ['cmd'],
    },
  },
  {
    name: 'skill',
    manifest: skillManifest,
    execute: skillExecute,
    argAliases: {
      source: ['url', 'repoUrl', 'sourceUrl', 'filePath', 'path'],
      skillName: ['name', 'id', 'skill'],
      name: ['skillName', 'id', 'keyword', 'query'],
      names: ['skills', 'tools', 'toolNames', 'skillNames', 'name'],
      targetText: ['oldText', 'oldContent', 'search', 'target'],
      replacementText: ['newText', 'newContent', 'replacement', 'content'],
      refName: ['fileName', 'ref', 'file'],
      fileName: ['name', 'refName', 'scriptName', 'file'],
      assetType: ['type', 'kind'],
    },
  },
  {
    name: 'system',
    manifest: systemManifest,
    execute: systemExecute,
    argAliases: {
      query: ['filter', 'q', 'keyword', 'app', 'name'],
      filter: ['query', 'q', 'keyword'],
      windowQuery: ['window', 'app', 'query'],
      target: ['window', 'app', 'title', 'url', 'file', 'name'],
      markId: ['elementId', 'id', 'index'],
    },
  },
  {
    name: 'task',
    manifest: taskManifest,
    execute: taskExecute,
    argAliases: {
      prompt: ['instruction', 'description', 'task', 'command', 'message'],
      title: ['name', 'subject'],
      taskId: ['id', 'jobId'],
      status: ['state'],
      statuses: ['status', 'states'],
    },
  },
  {
    name: 'voice',
    manifest: voiceManifest,
    execute: voiceExecute,
    argAliases: {
      text: ['message', 'utterance', 'speech', 'content'],
      timeoutSeconds: ['timeout', 'seconds', 'duration'],
      language: ['lang', 'locale'],
      sessionId: ['session', 'id'],
    },
  },
  {
    name: 'web',
    manifest: webManifest,
    execute: webExecute,
    argAliases: {
      fetchUrlContentAsync: {
        url: ['targetUrl', 'link', 'href'],
        maxLength: ['limit', 'maxChars'],
      },
      downloadFileAsync: {
        url: ['targetUrl', 'link', 'href'],
        targetPath: ['path', 'filePath', 'file'],
      },
      searchWebAsync: {
        query: ['q', 'keyword', 'searchQuery'],
        limit: ['maxResults', 'count'],
      },
      // Tool-level default aliases
      url: ['targetUrl', 'link', 'href'],
      query: ['q', 'keyword', 'searchQuery'],
      targetPath: ['path', 'filePath', 'file'],
    },
  },
  ];
}

export const builtInToolModules: ToolModule[] = createBuiltInToolModules();
