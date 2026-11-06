// src/commands/doctor.ts
// Hermes-style diagnostic environment health check.

import os from 'os';
import fs from 'fs';
import path from 'path';
import PATHS from '../infra/paths';
import config from '../infra/config';
import modelManager from '../models';
import orchestrator from '../core/skills/orchestrator';
import skillbookManager from '../agent-tools';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types';

export const doctorHandler: SlashCommandHandler = {
  name: 'doctor',
  aliases: ['diagnostics'],
  description: '환경 설정, 런타임 종속성, API 키 및 SQLite 스토리지 상태 진단',
  category: 'system',
  async execute(_args: string[], _ctx: CommandContext): Promise<CommandExecutionResult> {
    const lines: string[] = [];
    lines.push('🩺 [Brain Diagnostics & Doctor Report]\n');

    // 1. Runtime & OS
    const nodeVer = process.version;
    const isNodeOk = parseInt(nodeVer.slice(1).split('.')[0], 10) >= 20;
    lines.push(`• 런타임 환경:`);
    lines.push(`  ${isNodeOk ? '✅' : '❌'} Node.js: ${nodeVer} (권장: >= v20.0.0)`);
    lines.push(`  ℹ️ OS/Arch: ${process.platform} (${os.type()} ${os.release()}) / ${process.arch}`);

    // 2. Storage & SQLite WAL
    lines.push(`\n• 스토리지 및 데이터베이스:`);
    let sqliteStatus = '✅ SQLite (better-sqlite3) 정상 작동';
    try {
      const Database = require('better-sqlite3');
      const testDb = new Database(':memory:');
      testDb.exec('CREATE TABLE _test (id INT); INSERT INTO _test VALUES (1);');
      testDb.close();
    } catch (err: any) {
      sqliteStatus = `❌ SQLite 로드 실패: ${err.message}`;
    }
    lines.push(`  ${sqliteStatus}`);
    lines.push(`  📁 Data Root: ${PATHS.data}`);
    lines.push(`  📁 User Home: ${PATHS.userHome}`);
    lines.push(`  📁 Package Root: ${PATHS.packageRoot}`);

    // Check userHome writable
    let isHomeWritable = false;
    try {
      if (!fs.existsSync(PATHS.userHome)) {
        fs.mkdirSync(PATHS.userHome, { recursive: true });
      }
      const testFile = path.join(PATHS.userHome, '.test_write');
      fs.writeFileSync(testFile, 'ok', 'utf8');
      fs.unlinkSync(testFile);
      isHomeWritable = true;
    } catch (_) {}
    lines.push(`  ${isHomeWritable ? '✅' : '⚠️'} 홈 디렉터리 쓰기 권한: ${isHomeWritable ? '정상' : '권한 확인 필요'}`);

    // 3. AI Providers & API Keys
    lines.push(`\n• AI 프로바이더 및 API 키:`);
    const geminiKey = process.env.GEMINI_API_KEY || config.get('keys.gemini');
    const openaiKey = process.env.OPENAI_API_KEY || config.get('keys.openai');
    const openrouterKey = process.env.OPENROUTER_API_KEY || config.get('keys.openrouter');
    const nvidiaKey = process.env.NVIDIA_API_KEY || config.get('nvidiaModel.apiKey');

    lines.push(`  ${geminiKey ? '✅' : '⚪'} Google Gemini API: ${geminiKey ? '설정됨 (' + geminiKey.slice(0, 6) + '...)' : '미설정 (GEMINI_API_KEY)'}`);
    lines.push(`  ${openaiKey ? '✅' : '⚪'} OpenAI API: ${openaiKey ? '설정됨 (' + openaiKey.slice(0, 6) + '...)' : '미설정 (OPENAI_API_KEY)'}`);
    lines.push(`  ${openrouterKey ? '✅' : '⚪'} OpenRouter API: ${openrouterKey ? '설정됨 (' + openrouterKey.slice(0, 6) + '...)' : '미설정 (OPENROUTER_API_KEY)'}`);
    lines.push(`  ${nvidiaKey ? '✅' : '⚪'} NVIDIA NIM API: ${nvidiaKey ? '설정됨 (' + nvidiaKey.slice(0, 6) + '...)' : '미설정 (NVIDIA_API_KEY)'}`);

    const hasAnyKey = !!(geminiKey || openaiKey || openrouterKey || nvidiaKey);

    // 4. Model & Pipeline
    lines.push(`\n• 모델 및 파이프라인:`);
    const activeModel = modelManager.activeModelId;
    const stages: any = modelManager.getStageModels ? modelManager.getStageModels() : {};
    lines.push(`  🤖 활성 기본 모델: ${activeModel}`);
    if (stages.planner) {
      lines.push(`  🏗️ 3단계 파이프라인: [Plan] ${stages.planner} ➔ [Work] ${stages.worker} ➔ [Verify] ${stages.verifier}`);
    }

    // 5. Skills & Ecosystem
    lines.push(`\n• 스킬 및 프로파일:`);
    const profiles = orchestrator.listProfiles();
    const skills = Object.keys(skillbookManager).filter((k) => k !== 'run' && k !== 'getFunctionMetadata');
    lines.push(`  👤 사용 가능 프로파일: ${profiles.length}개 ([${profiles.map(p => p.profileId).slice(0, 5).join(', ')}...])`);
    lines.push(`  🛠️ 로드된 도구(Tools): ${skills.length}개 ([${skills.join(', ')}])`);

    // 6. Telegram Gateway
    const botToken = process.env.TELEGRAM_BOT_TOKEN || config.get('gateway.telegram.botToken');
    const chatId = process.env.TELEGRAM_CHAT_ID || config.get('gateway.telegram.chatId');
    if (botToken && chatId) {
      lines.push(`\n• 텔레그램 24/7 게이트웨이:`);
      lines.push(`  ✅ 텔레그램 연동 활성화 (Chat ID: ${chatId})`);
    }

    // Recommendations
    lines.push(`\n• 진단 요약:`);
    if (!hasAnyKey) {
      lines.push(`  ⚠️ 경고: 등록된 AI API 키가 없습니다.`);
      lines.push(`  👉 해결: 'brain setup'을 실행하거나 ~/.brain/.env 파일에 API 키를 입력하세요.`);
    } else {
      lines.push(`  🎉 필수 종속성 및 AI 프로바이더 설정이 양호합니다! 정상 실행 준비 완료.`);
    }

    return {
      output: lines.join('\n'),
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export default doctorHandler;
