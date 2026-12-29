// apps/yongyeon/src/mods/capabilities.js
// [Zone B] v1 Mod Platform capability allowlist and Owner risk-preview builder (RFC v0.3 §5).

import { MOD_ERROR_CODES, createModError } from './errors.js';

export const CAPABILITY_SPECS = Object.freeze({
  'asset.render': {
    id: 'asset.render',
    risk: 'low',
    label: { ko: '정적 에셋 렌더링', en: 'Render static assets' },
    description: {
      ko: '검증된 GLB/VRM·이미지·오디오 정적 파일을 3D/2D 뷰어에 표시합니다.',
      en: 'Displays verified static GLB/VRM, image, and audio assets in 3D/2D viewers.',
    },
  },
  'world.zone.add': {
    id: 'world.zone.add',
    risk: 'low',
    label: { ko: '신규 구역 및 소품 추가', en: 'Add world zones & props' },
    description: {
      ko: '코어 구역을 덮어쓰지 않고 네임스페이스 구역·소품·NPC를 추가합니다.',
      en: 'Adds namespaced zones, props, and NPCs without overriding core zones.',
    },
  },
  'quest.define': {
    id: 'quest.define',
    risk: 'low',
    label: { ko: '선언형 퀘스트 정의', en: 'Define declarative quests' },
    description: {
      ko: '유한 상태 머신 기반의 짧은 퀘스트와 게임 내 수집 보상을 추가합니다.',
      en: 'Adds finite-state-machine quests and in-world collectible rewards.',
    },
  },
  'dialogue.define': {
    id: 'dialogue.define',
    risk: 'low',
    label: { ko: '정적 대화 트리 정의', en: 'Define static dialogue trees' },
    description: {
      ko: 'NPC 정적 대사와 선택지를 추가합니다 (시스템 명령/도구 실행 불가).',
      en: 'Adds static NPC dialogue trees and choices (no tool or command execution).',
    },
  },
  'avatar.preset': {
    id: 'avatar.preset',
    risk: 'low',
    label: { ko: '아바타·모션 프리셋 추가', en: 'Add avatar & motion presets' },
    description: {
      ko: 'NPC·에이전트 외형 및 yongyeon.vrma.v1 모션 프리셋을 제공합니다 (DOLL 정체성 불변).',
      en: 'Provides NPC/agent visual and yongyeon.vrma.v1 motion presets without altering DOLL identity.',
    },
  },
  'game.define': {
    id: 'game.define',
    risk: 'low',
    label: { ko: '선언형 미니게임 정의', en: 'Define declarative mini-games' },
    description: {
      ko: '코드 실행 없이 고정 규칙 템플릿(주사위 점괘·음률 기억·퀴즈 두루마리) 기반 미니게임을 추가합니다.',
      en: 'Adds zero-code finite-template mini-games (dice fortune, memory chime, quiz scroll).',
    },
  },
});

export const V1_ALLOWED_CAPABILITIES = Object.freeze(new Set(Object.keys(CAPABILITY_SPECS)));

export function validateCapabilities(capabilities) {
  if (!Array.isArray(capabilities)) {
    throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, 'manifest.capabilities must be an array');
  }
  const seen = new Set();
  const normalized = [];
  for (const raw of capabilities) {
    if (typeof raw !== 'string' || !raw.trim()) {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, 'Each capability must be a non-empty string');
    }
    const cap = raw.trim();
    if (!V1_ALLOWED_CAPABILITIES.has(cap)) {
      throw createModError(
        MOD_ERROR_CODES.ERR_MOD_CAPABILITY_DENIED,
        `Capability '${cap}' is forbidden or unsupported in Mod Platform v1`,
        { capability: cap, allowed: [...V1_ALLOWED_CAPABILITIES] }
      );
    }
    if (!seen.has(cap)) {
      seen.add(cap);
      normalized.push(cap);
    }
  }
  return normalized;
}

export function buildCapabilityPreview(manifest, resolvedSummary = {}, trustTier = 'local_unsigned') {
  const caps = (manifest.capabilities || []).map((id) => CAPABILITY_SPECS[id]).filter(Boolean);
  const warnings = [];
  if (trustTier === 'local_unsigned') {
    warnings.push({
      code: 'UNSIGNED_LOCAL_PACK',
      ko: '서명되지 않은 로컬 모드입니다. 출처를 신뢰하는 경우에만 설치하세요.',
      en: 'Unsigned local mod pack. Install only if you trust the source.',
    });
  }
  if (manifest.rating && manifest.rating !== 'general') {
    warnings.push({
      code: 'NON_GENERAL_RATING',
      ko: `콘텐츠 등급이 '${manifest.rating}'로 표기되어 있습니다.`,
      en: `Content rating is marked as '${manifest.rating}'.`,
    });
  }
  return {
    trustTier,
    rating: manifest.rating || 'general',
    license: manifest.license?.content || 'unspecified',
    capabilities: caps,
    additions: {
      zones: resolvedSummary.zones || 0,
      objects: resolvedSummary.objects || 0,
      npcs: resolvedSummary.npcs || 0,
      quests: resolvedSummary.quests || 0,
      dialogues: resolvedSummary.dialogues || 0,
      avatars: resolvedSummary.avatars || 0,
      ...(resolvedSummary.games > 0 ? { games: resolvedSummary.games } : {}),
    },
    warnings,
  };
}
