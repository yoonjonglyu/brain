// skillbook/blender/index.ts
// 3D Blender & Procedural Mesh Execution Skill for Brain Agent

import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import logger from '../../log';

/**
 * 시스템 PATH 또는 일반적인 설치 경로에서 blender 실행 파일을 탐색합니다.
 */
export function findBlenderBinary(): string {
  const commonPaths = [
    'blender',
    'C:\\Program Files\\Blender Foundation\\Blender 4.2\\blender.exe',
    'C:\\Program Files\\Blender Foundation\\Blender 4.1\\blender.exe',
    'C:\\Program Files\\Blender Foundation\\Blender 4.0\\blender.exe',
    'C:\\Program Files\\Blender Foundation\\Blender 3.6\\blender.exe',
  ];

  for (const p of commonPaths) {
    if (p === 'blender') continue;
    if (fs.existsSync(p)) return p;
  }
  return 'blender';
}

/**
 * 1. Blender 헤드리스 Python 스크립트 실행
 */
export async function executeBlenderScriptAsync(scriptPath: string, args: string[] = []): Promise<any> {
  const fullPath = path.resolve(scriptPath);
  if (!fs.existsSync(fullPath)) {
    throw new Error(`Blender script not found: ${fullPath}`);
  }

  const blenderBin = findBlenderBinary();

  return new Promise((resolve) => {
    // 1차 시도: Blender -b -P <script>
    const child = spawn(blenderBin, ['-b', '-P', fullPath, '--', ...args], {
      windowsHide: true,
      shell: true,
    });

    let stdout = '';
    let stderr = '';

    child.stdout?.on('data', (d) => { stdout += d.toString(); });
    child.stderr?.on('data', (d) => { stderr += d.toString(); });

    child.on('close', (code) => {
      if (code === 0) {
        logger.info(`[BlenderSkill] Script executed via Blender successfully: ${path.basename(fullPath)}`);
        return resolve({ success: true, mode: 'blender-native', output: stdout, exitCode: 0 });
      }

      // 2차 시도 (Fallback): Blender가 미설치된 환경인 경우 python 3D 브릿지로 폴백 실행
      logger.warn(`[BlenderSkill] Blender native execution failed/not available. Falling back to Python 3D bridge...`);
      const pyChild = spawn('python', [fullPath, ...args], {
        windowsHide: true,
        shell: true,
      });

      let pyStdout = '';
      let pyStderr = '';
      pyChild.stdout?.on('data', (d) => { pyStdout += d.toString(); });
      pyChild.stderr?.on('data', (d) => { pyStderr += d.toString(); });

      pyChild.on('close', (pyCode) => {
        resolve({
          success: pyCode === 0,
          mode: 'python-bridge',
          output: pyStdout || stdout,
          error: pyCode === 0 ? null : (pyStderr || stderr),
          exitCode: pyCode,
        });
      });

      pyChild.on('error', (err: any) => {
        resolve({
          success: false,
          mode: 'error',
          output: stdout,
          error: `Execution error: ${err.message}`,
          exitCode: 1,
        });
      });
    });

    child.on('error', () => {
      // Direct Python Fallback
      const pyChild = spawn('python', [fullPath, ...args], { windowsHide: true, shell: true });
      let pyStdout = '';
      let pyStderr = '';
      pyChild.stdout?.on('data', (d) => { pyStdout += d.toString(); });
      pyChild.stderr?.on('data', (d) => { pyStderr += d.toString(); });
      pyChild.on('close', (pyCode) => {
        resolve({
          success: pyCode === 0,
          mode: 'python-bridge',
          output: pyStdout,
          error: pyCode === 0 ? null : pyStderr,
          exitCode: pyCode,
        });
      });
    });
  });
}

/**
 * 2. 선언적 스펙 기반 3D 메쉬 (.obj / .json) 즉시 합성
 */
export async function generate3DMeshAsync(outputPath: string, meshType: string = 'box', spec: any = {}): Promise<any> {
  const fullPath = path.resolve(outputPath);
  const dir = path.dirname(fullPath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  let vertices: number[][] = [];
  let faces: number[][] = [];

  const w = (spec.width || 1) / 2;
  const h = (spec.height || 1) / 2;
  const d = (spec.depth || 1) / 2;

  if (meshType === 'box') {
    vertices = [
      [-w, -h,  d], [ w, -h,  d], [ w,  h,  d], [-w,  h,  d],
      [ w, -h, -d], [-w, -h, -d], [-w,  h, -d], [ w,  h, -d],
    ];
    faces = [
      [1, 2, 3], [1, 3, 4], [5, 6, 7], [5, 7, 8],
      [4, 3, 8], [4, 8, 7], [6, 5, 2], [6, 2, 1],
      [6, 1, 4], [6, 4, 7], [2, 5, 8], [2, 8, 3],
    ];
  } else if (meshType === 'sphere' || meshType === 'octahedron') {
    const r = spec.radius || 1;
    vertices = [
      [0, r, 0], [-r, 0, 0], [0, 0, r], [r, 0, 0], [0, 0, -r], [0, -r, 0]
    ];
    faces = [
      [1, 2, 3], [1, 3, 4], [1, 4, 5], [1, 5, 2],
      [6, 3, 2], [6, 4, 3], [6, 5, 4], [6, 2, 5]
    ];
  } else if (meshType === 'custom' && spec.vertices && spec.faces) {
    vertices = spec.vertices;
    faces = spec.faces;
  } else {
    // Default Box
    vertices = [[-w, -h, d], [w, -h, d], [w, h, d], [-w, h, d], [w, -h, -d], [-w, -h, -d], [-w, h, -d], [w, h, -d]];
    faces = [[1, 2, 3], [1, 3, 4], [5, 6, 7], [5, 7, 8], [4, 3, 8], [4, 8, 7], [6, 5, 2], [6, 2, 1], [6, 1, 4], [6, 4, 7], [2, 5, 8], [2, 8, 3]];
  }

  const isObj = fullPath.endsWith('.obj');
  if (isObj) {
    let objContent = `# Brain 3D Mesh: ${meshType}\n`;
    for (const v of vertices) {
      objContent += `v ${v[0]} ${v[1]} ${v[2]}\n`;
    }
    objContent += 's 1\n';
    for (const f of faces) {
      objContent += `f ${f[0]} ${f[1]} ${f[2]}\n`;
    }
    fs.writeFileSync(fullPath, objContent, 'utf8');
  } else {
    const jsonContent = JSON.stringify({
      meshType,
      vertices,
      faces: faces.map(f => [f[0] - 1, f[1] - 1, f[2] - 1]), // 0-indexed for web JSON
      metadata: spec,
    }, null, 2);
    fs.writeFileSync(fullPath, jsonContent, 'utf8');
  }

  logger.info(`[BlenderSkill] Generated 3D mesh: ${path.basename(fullPath)} (${vertices.length} verts, ${faces.length} faces)`);
  return {
    success: true,
    path: fullPath,
    format: isObj ? 'wavefront-obj' : 'json-mesh',
    vertexCount: vertices.length,
    faceCount: faces.length,
  };
}

/**
 * 3. 3D 에셋 파일 검사 및 무결성 판독
 */
export async function inspect3DAssetAsync(assetPath: string): Promise<any> {
  const fullPath = path.resolve(assetPath);
  if (!fs.existsSync(fullPath)) {
    throw new Error(`3D asset not found: ${fullPath}`);
  }

  const stats = fs.statSync(fullPath);
  const ext = path.extname(fullPath).toLowerCase();
  let vertexCount = 0;
  let faceCount = 0;

  if (ext === '.obj') {
    const content = fs.readFileSync(fullPath, 'utf8');
    const lines = content.split('\n');
    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed.startsWith('v ')) vertexCount++;
      else if (trimmed.startsWith('f ')) faceCount++;
    }
  } else if (ext === '.json') {
    try {
      const parsed = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
      vertexCount = (parsed.vertices || []).length;
      faceCount = (parsed.faces || []).length;
    } catch (_) {}
  }

  return {
    path: fullPath,
    sizeBytes: stats.size,
    extension: ext,
    vertexCount,
    faceCount,
    isValid: vertexCount > 0 && faceCount > 0,
  };
}

const blenderSkill = {
  findBlenderBinary,
  executeBlenderScriptAsync,
  generate3DMeshAsync,
  inspect3DAssetAsync,
};

export default blenderSkill;
module.exports = blenderSkill;

