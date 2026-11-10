// src/agent-tools/builtins.ts
// Statically typed definitions and modular descriptors for built-in agent tools

import type { ToolModule } from './tool-module';

// ── Static JSON Manifests ────────────────────────────────────────────────────
import cronManifest from './cron/skill.json';
import editorManifest from './editor/skill.json';
import fileManifest from './file/skill.json';
import gitManifest from './git/skill.json';
import memoryManifest from './memory/skill.json';
import shellManifest from './shell/skill.json';
import skillManifest from './skill/skill.json';
import systemManifest from './system/skill.json';
import taskManifest from './task/skill.json';
import webManifest from './web/skill.json';
import clarifyManifest from './clarify/skill.json';

// ── Static Executable Modules ────────────────────────────────────────────────
import * as cronExecute from './cron';
import * as editorExecute from './editor';
import * as fileExecute from './file';
import * as gitExecute from './git';
import * as memoryExecute from './memory';
import * as shellExecute from './shell';
import * as skillExecute from './skill';
import * as systemExecute from './system';
import * as taskExecute from './task';
import * as webExecute from './web';
import * as clarifyExecute from './clarify';

export const builtInToolModules: ToolModule[] = [
  {
    name: 'clarify',
    manifest: clarifyManifest,
    execute: clarifyExecute,
    argAliases: {
      questions: ['questionList', 'items'],
      question: ['q', 'prompt'],
      options: ['choices', 'items'],
      is_multi_select: ['multi', 'isMultiSelect', 'allowMultiple'],
      timeoutMs: ['timeout'],
    },
  },
  {
    name: 'cron',
    manifest: cronManifest,
    execute: cronExecute,
    argAliases: {
      schedule: ['cron', 'cronExpression'],
      task: ['command', 'action'],
    },
  },
  {
    name: 'editor',
    manifest: editorManifest,
    execute: editorExecute,
    argAliases: {
      path: ['filePath', 'file', 'targetPath'],
      filePath: ['path', 'file', 'targetPath'],
      oldStr: ['oldText', 'targetText', 'match'],
      newStr: ['newText', 'replacement'],
      snippet: ['code', 'script'],
    },
  },
  {
    name: 'file',
    manifest: fileManifest,
    execute: fileExecute,
    argAliases: {
      path: ['filePath', 'file', 'targetPath'],
      filePath: ['path', 'file', 'targetPath'],
      dirPath: ['path', 'dir', 'targetDir'],
      content: ['data', 'text'],
    },
  },
  {
    name: 'git',
    manifest: gitManifest,
    execute: gitExecute,
    argAliases: {
      message: ['msg', 'commitMessage'],
      branch: ['branchName', 'name'],
    },
  },
  {
    name: 'memory',
    manifest: memoryManifest,
    execute: memoryExecute,
    argAliases: {
      key: ['name', 'id'],
      value: ['content', 'text', 'data'],
      query: ['q', 'searchQuery', 'keyword'],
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
      name: ['skillName'],
      url: ['repoUrl', 'sourceUrl'],
    },
  },
  {
    name: 'system',
    manifest: systemManifest,
    execute: systemExecute,
    argAliases: {
      query: ['q', 'keyword'],
    },
  },
  {
    name: 'task',
    manifest: taskManifest,
    execute: taskExecute,
    argAliases: {
      message: ['msg', 'text', 'description'],
      taskId: ['id'],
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
      // 도구 레벨 기본 별칭
      url: ['targetUrl', 'link', 'href'],
      targetUrl: ['url', 'link', 'href'],
      query: ['q', 'keyword', 'searchQuery'],
      targetPath: ['path', 'filePath', 'file'],
    },
  },
];

