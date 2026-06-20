import { GoogleGenAI } from '@google/genai';
import * as fs from 'fs';
import * as path from 'path';
import 'dotenv/config';

const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const GOOGLE_CLOUD_PROJECT = process.env.GOOGLE_CLOUD_PROJECT;
const GOOGLE_CLOUD_LOCATION = process.env.GOOGLE_CLOUD_LOCATION;
const GOOGLE_GENAI_USE_VERTEXAI =
  process.env.GOOGLE_GENAI_USE_VERTEXAI === 'true'; // 문자열 체크 안전하게 변경
const MODEL_NAME = 'gemma-4-31b-it'; // 모델 이름 상수로 정의

// 1. Google AI Studio (무료 티어 및 개인 API 키 방식)
async function generateContentFromMLDev(codeContext, userPrompt) {
  const ai = new GoogleGenAI({ vertexai: false, apiKey: GEMINI_API_KEY });

  const responseStream = await ai.models.generateContentStream({
    model: MODEL_NAME, // 모델 이름 상수 사용
    config: {
      // 완고한 페르소나 주입으로 안티그래비티 같은 광범위 오지랖 원천 차단
      systemInstruction:
        '너는 담백하고 기민한 코드 조수야. 구구절절 설명하지 말고, 오직 요청사항이 반영되어 수정된 순수 소스코드(마크다운 코드 블록)만 반환해.',
    },
    contents: [`[Target Code]\n${codeContext}\n\n[Request]\n${userPrompt}`],
  });

  // 코드 완성 손맛을 위해 실시간 스트리밍 출력
  for await (const chunk of responseStream) {
    if (chunk.text) {
      process.stdout.write(chunk.text);
    }
  }
}

// 2. Vertex AI (구글 클라우드 엔터프라이즈 인프라 방식)
async function generateContentFromVertexAI(codeContext, userPrompt) {
  const ai = new GoogleGenAI({
    vertexai: true,
    project: GOOGLE_CLOUD_PROJECT,
    location: GOOGLE_CLOUD_LOCATION,
  });

  const responseStream = await ai.models.generateContentStream({
    model: MODEL_NAME, // 모델 이름 상수 사용
    config: {
      systemInstruction:
        '너는 담백하고 기민한 코드 조수야. 구구절절 설명하지 말고, 오직 요청사항이 반영되어 수정된 순수 소스코드(마크다운 코드 블록)만 반환해.',
    },
    contents: [`[Target Code]\n${codeContext}\n\n[Request]\n${userPrompt}`],
  });

  for await (const chunk of responseStream) {
    if (chunk.text) {
      process.stdout.write(chunk.text);
    }
  }
}

async function main() {
  // 터미널에서 실행 인자 받아오기 (예: node index.js <파일경로> "<요청사항>")
  const [, , filePath, userPrompt] = process.argv;

  if (!filePath || !userPrompt) {
    console.error('❌ 사용법: node index.js <파일경로> "<요청사항>"');
    process.exit(1);
  }

  try {
    const absolutePath = path.resolve(filePath);
    if (!fs.existsSync(absolutePath)) {
      console.error(`❌ 파일을 찾을 수 없습니다: ${absolutePath}`);
      process.exit(1);
    }

    // [전처리] 오지랖 차단: 사용자가 명시한 딱 '이 파일 하나만' 읽기
    let codeContext = fs.readFileSync(absolutePath, 'utf-8');

    // [토큰 다이어트] 연속된 공백 라인 및 불필요한 주석을 가볍게 지워 TPM(분당 토큰 한도) 방어
    codeContext = codeContext
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*/g, '')
      .replace(/^\s*[\r\n]/gm, '');

    console.log(
      `🤖 하네스 가동 중... (환경: ${GOOGLE_GENAI_USE_VERTEXAI ? 'Vertex AI' : 'AI Studio'})`,
    );
    console.log('--- AI Suggested Code ---\n');

    if (GOOGLE_GENAI_USE_VERTEXAI) {
      await generateContentFromVertexAI(codeContext, userPrompt);
    } else {
      await generateContentFromMLDev(codeContext, userPrompt);
    }

    console.log('\n-------------------------\n');
  } catch (e) {
    console.error('❌ 하네스 구동 중 에러 발생:', e);
  }
}

main();
