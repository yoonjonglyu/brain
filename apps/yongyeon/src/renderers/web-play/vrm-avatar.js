// apps/yongyeon/src/renderers/web-play/vrm-avatar.js
// VRChat-grade VRM 0.x/1.0 & standard GLB avatar loader/orchestrator for Yongyeon 3D Sanctuary.
// Powered by @pixiv/three-vrm (MToon cel-shading, VRMSpringBone physics, LookAt, Expressions)
// and Three.js r187 GLTFLoader (with optional DRACO/Meshopt decoders).

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
import { createMotionPlayer, fetchMotionLibrary } from './motion-player.js';
import { attachAgentArchetypeKit, getAgentPersonality, getAgentVrmProportion } from './agent-vrm-kit.js';
import { TARGET_HEIGHT, groundAndScale } from './avatars/vrm-idle-pose.js';
import { attachAriaDragonAccessories } from './avatars/dragon-accessories.js';
import { createVrmAnimator } from './avatars/vrm-animator.js';

export async function loadExternalAvatar(url, { format = 'vrm', renderer, theme = 'light', showDragonAccessories = true, archetypeId = null, preserveModelDesign = false } = {}) {
  const loader = new GLTFLoader();
  loader.register((parser) => new VRMLoaderPlugin(parser));

  // Optional compressed glTF decoders (never fail if unavailable)
  try {
    const { MeshoptDecoder } = await import('three/addons/libs/meshopt_decoder.module.js');
    loader.setMeshoptDecoder(MeshoptDecoder);
  } catch {}
  try {
    const { DRACOLoader, DRACO_GLTF_CONFIG } = await import('three/addons/loaders/DRACOLoader.js');
    if (DRACO_GLTF_CONFIG) {
      loader.setDRACOLoader(new DRACOLoader().setDecoderPath(DRACO_GLTF_CONFIG));
    }
  } catch {}

  const gltf = await loader.loadAsync(url);
  const vrm = gltf.userData?.vrm || null;
  const group = new THREE.Group();
  group.name = vrm ? (archetypeId ? `agent-avatar-vrm-${archetypeId}` : 'aria-avatar-vrm') : 'aria-avatar-glb';

  const modelRoot = vrm ? vrm.scene : gltf.scene;
  if (vrm) {
    try {
      VRMUtils.removeUnnecessaryVertices?.(vrm.scene);
      VRMUtils.combineSkeletons?.(vrm.scene);
      VRMUtils.rotateVRM0?.(vrm);
    } catch {}
  }

  modelRoot.traverse((obj) => {
    if (obj.isMesh) {
      const matList = Array.isArray(obj.material) ? obj.material : [obj.material];
      const matNames = matList.map((m) => m?.name || '').join(' ');
      const isFaceOrEye = /face|skin|eye|brow|lash/i.test(`${obj.name} ${matNames}`);
      obj.castShadow = true;
      obj.receiveShadow = !isFaceOrEye;
      if (obj.isSkinnedMesh) obj.frustumCulled = false;
    }
  });

  group.add(modelRoot);
  groundAndScale(modelRoot);

  // Differentiate companion VRM proportions by LLM archetype (re-grounded cleanly at y=0)
  const agentProp = !preserveModelDesign && !showDragonAccessories && archetypeId ? getAgentVrmProportion(archetypeId) : null;
  if (agentProp) {
    modelRoot.scale.set(
      modelRoot.scale.x * agentProp.widthScale,
      modelRoot.scale.y * agentProp.heightScale,
      modelRoot.scale.z * agentProp.widthScale
    );
    const scaledBox = new THREE.Box3().setFromObject(modelRoot);
    if (Number.isFinite(scaledBox.min.y)) {
      modelRoot.position.y -= scaledBox.min.y;
    }
  }

  // Measure final height for head/nameplate fallback
  const finalBox = new THREE.Box3().setFromObject(modelRoot);
  const avatarHeight = Math.max(1.2, finalBox.max.y - finalBox.min.y || TARGET_HEIGHT);

  // Explicit VRM 0.x vs VRM 1.0 local bone basis:
  // After VRMUtils.rotateVRM0(vrm), vrm.scene rotates 180 deg around Y, while normalized bones
  // on VRM 0.x remain in VRM 0.x local space (-Z forward, -X left arm -> +Z rotates down).
  const isVrm0 = vrm?.meta?.metaVersion === '0';
  const basis = {
    isVrm0,
    armSign: isVrm0 ? 1 : -1,
    fwdZ: isVrm0 ? -1 : 1,
    leftX: isVrm0 ? -1 : 1,
  };
  const hipsNodeForBase = vrm?.humanoid?.getNormalizedBoneNode?.('hips');
  const baseHipsPos = hipsNodeForBase ? hipsNodeForBase.position.clone() : null;

  // Canonical Aria Azure Dragon bone-mounted accessories (horns, hairpin, side bun, S-curve tail, orb)
  const dragonAcc = vrm && showDragonAccessories
    ? attachAriaDragonAccessories(vrm, group, avatarHeight, basis)
    : null;

  // LLM-gijinka bone-mounted 3D signature kit & personality profile for companion agent VRMs
  const agentKit = vrm && !preserveModelDesign && !showDragonAccessories && archetypeId
    ? attachAgentArchetypeKit(vrm, group, avatarHeight, basis, archetypeId, theme)
    : null;
  const agentPersonality = !showDragonAccessories && archetypeId ? getAgentPersonality(archetypeId) : null;

  // Optional LookAt target for VRM eyes & head
  const lookTargetObj = new THREE.Object3D();
  lookTargetObj.position.set(0, avatarHeight * 0.9, 2.5);
  if (vrm?.lookAt) {
    vrm.lookAt.target = lookTargetObj;
  }

  // Standard GLB AnimationMixer (when embedded clips exist)
  let mixer = null;
  if (!vrm && Array.isArray(gltf.animations) && gltf.animations.length > 0) {
    mixer = new THREE.AnimationMixer(modelRoot);
    const preferred =
      gltf.animations.find((c) => /idle|stand|breath/i.test(c.name)) ||
      gltf.animations[0];
    mixer.clipAction(preferred).play();
  }

  const headWorldTmp = new THREE.Vector3();
  const motionPlayer = createMotionPlayer({ crossfadeSec: 0.45 });
  if (vrm) {
    fetchMotionLibrary('/motions')
      .then(({ clips }) => {
        if (clips.length > 0) motionPlayer.loadClips(clips);
      })
      .catch(() => {});
  }

  // Sanctuary ink-wash MToon shadow tone & parametric rim-light adaptation on night/light toggle
  const inkShadeDay = new THREE.Color(0x6e8588);
  const inkShadeNight = new THREE.Color(0x284752);
  const rimAccentHex = agentProp?.rimColor ?? 0x62e8d4;
  const rimDayColor = new THREE.Color(rimAccentHex).lerp(new THREE.Color(0xffffff), 0.35);
  const rimNightColor = new THREE.Color(rimAccentHex);

  function setTheme(nextTheme) {
    const isNight = nextTheme === 'night';
    dragonAcc?.setTheme(isNight);
    agentKit?.setTheme(isNight);
    if (!vrm) return;
    vrm.scene.traverse((obj) => {
      if (!obj.isMesh || !obj.material) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (m.isMToonMaterial) {
          if (!m.userData) m.userData = {};
          const matName = `${obj.name || ''} ${m.name || ''}`;
          const isFaceOrEye = /face|skin|eye|brow|lash/i.test(matName);
          if (m.shadeColorFactor?.isColor) {
            if (!m.userData.__yyBaseShade) {
              m.userData.__yyBaseShade = m.shadeColorFactor.clone();
            }
            m.shadeColorFactor
              .copy(m.userData.__yyBaseShade)
              .lerp(isNight ? inkShadeNight : inkShadeDay, isNight ? (isFaceOrEye ? 0.18 : 0.34) : (isFaceOrEye ? 0.06 : 0.14));
          }
          // Subtle anime rim-light (stronger on hair/outfit, gentle on face)
          if (m.parametricRimColorFactor?.isColor) {
            if (!m.userData.__yyBaseRim) {
              m.userData.__yyBaseRim = m.parametricRimColorFactor.clone();
            }
            const rimStrength = isFaceOrEye ? (isNight ? 0.22 : 0.12) : (isNight ? 0.52 : 0.28);
            m.parametricRimColorFactor
              .copy(m.userData.__yyBaseRim)
              .lerp(isNight ? rimNightColor : rimDayColor, rimStrength);
          }
          if (typeof m.parametricRimFresnelPowerFactor === 'number') {
            m.parametricRimFresnelPowerFactor = isFaceOrEye ? 5.6 : 3.8;
          }
          if (typeof m.parametricRimLiftFactor === 'number') {
            m.parametricRimLiftFactor = isFaceOrEye ? 0.06 : (isNight ? 0.22 : 0.12);
          }
          m.needsUpdate = true;
        }
        if (m.emissiveIntensity !== undefined && isNight && m.emissive?.getHex?.() > 0) {
          m.emissiveIntensity = Math.max(0.25, m.emissiveIntensity);
        }
      }
    });
  }
  setTheme(theme);

  const animator = createVrmAnimator({
    vrm,
    group,
    modelRoot,
    finalBox,
    avatarHeight,
    basis,
    hipsNodeForBase,
    baseHipsPos,
    dragonAcc,
    agentKit,
    agentPersonality,
    lookTargetObj,
    mixer,
    motionPlayer,
  });

  function getHeadWorldPosition(target = headWorldTmp) {
    const headNode = vrm?.humanoid?.getNormalizedBoneNode?.('head');
    if (headNode) {
      headNode.getWorldPosition(target);
      return target;
    }
    return target.set(group.position.x, group.position.y + avatarHeight * 0.88, group.position.z);
  }

  function getStats() {
    let meshes = 0;
    let triangles = 0;
    modelRoot.traverse((o) => {
      if (o.isMesh && o.geometry) {
        meshes++;
        const idx = o.geometry.index;
        const pos = o.geometry.attributes?.position;
        if (idx) triangles += idx.count / 3;
        else if (pos) triangles += pos.count / 3;
      }
    });
    const meta = vrm?.meta || null;
    return {
      kind: vrm ? 'vrm' : 'glb',
      format,
      meshes,
      triangles: Math.round(triangles),
      height: Number(avatarHeight.toFixed(2)),
      hasSpringBones: Boolean(vrm?.springBoneManager),
      hasExpressions: Boolean(vrm?.expressionManager),
      motionClipCount: motionPlayer.listClips().length,
      activeMotionClip: motionPlayer.getState().activeClipId,
      vrmMeta: meta
        ? {
            specVersion: meta.metaVersion === '0' ? '0.x' : '1.0',
            title: meta.name || meta.title || null,
            license: meta.licenseUrl || meta.licenseName || null,
          }
        : null,
    };
  }

  function playMotionClip(clipId, opts = {}) {
    if (!vrm) return false;
    return motionPlayer.play(clipId, opts);
  }

  function getMotionState() {
    return motionPlayer.getState();
  }

  function dispose() {
    dragonAcc?.dispose();
    agentKit?.dispose();
    if (mixer) mixer.stopAllAction();
    if (vrm) {
      try {
        VRMUtils.deepDispose?.(vrm.scene);
        return;
      } catch {}
    }
    group.traverse((obj) => {
      if (obj.geometry) obj.geometry.dispose();
      if (obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) m.dispose();
      }
    });
  }

  return {
    group,
    kind: vrm ? 'vrm' : 'glb',
    getHeadWorldPosition,
    setTheme,
    update: animator.update,
    dispose,
    getStats,
    playMotionClip,
    getMotionState,
    setSpeechLevel: animator.setSpeechLevel,
    setVisemeWeights: animator.setVisemeWeights,
    setLookAtOffset: animator.setLookAtOffset,
    _debugRefs: dragonAcc?.refs || null,
    _basis: basis,
  };
}
