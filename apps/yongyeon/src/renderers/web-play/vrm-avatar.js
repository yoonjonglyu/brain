// apps/yongyeon/src/renderers/web-play/vrm-avatar.js
// VRChat-grade VRM 0.x/1.0 & standard GLB avatar loader/animator for Yongyeon 3D Sanctuary.
// Powered by @pixiv/three-vrm (MToon cel-shading, VRMSpringBone physics, LookAt, Expressions)
// and Three.js r187 GLTFLoader (with optional DRACO/Meshopt decoders).

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';

const TARGET_HEIGHT = 1.62;

function smoothFactor(rate, dt) {
  return 1 - Math.exp(-rate * dt);
}

function shortestAngleDiff(current, target) {
  let diff = (target - current) % (Math.PI * 2);
  if (diff > Math.PI) diff -= Math.PI * 2;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

function setBoneRot(vrm, name, x, y, z, alpha) {
  const node = vrm?.humanoid?.getNormalizedBoneNode?.(name);
  if (!node) return;
  node.rotation.x = THREE.MathUtils.lerp(node.rotation.x, x, alpha);
  node.rotation.y = THREE.MathUtils.lerp(node.rotation.y, y, alpha);
  node.rotation.z = THREE.MathUtils.lerp(node.rotation.z, z, alpha);
}

function setExpr(mgr, names, weight) {
  if (!mgr) return false;
  for (const name of names) {
    try {
      const expr = mgr.getExpression?.(name);
      if (expr) {
        mgr.setValue(name, weight);
        return true;
      }
    } catch {}
  }
  return false;
}

function groundAndScale(root) {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  if (box.isEmpty()) return 1;
  const size = box.getSize(new THREE.Vector3());
  let scale = 1;
  if (size.y > 0.05 && (size.y < 1.15 || size.y > 2.0)) {
    scale = TARGET_HEIGHT / size.y;
    root.scale.multiplyScalar(scale);
    root.updateMatrixWorld(true);
  }
  const scaledBox = new THREE.Box3().setFromObject(root);
  if (Number.isFinite(scaledBox.min.y)) {
    root.position.y -= scaledBox.min.y;
  }
  root.updateMatrixWorld(true);
  return scale;
}

export async function loadExternalAvatar(url, { format = 'vrm', renderer, theme = 'light' } = {}) {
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
  group.name = vrm ? 'aria-avatar-vrm' : 'aria-avatar-glb';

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
      obj.castShadow = true;
      obj.receiveShadow = true;
      if (obj.isSkinnedMesh) obj.frustumCulled = false;
    }
  });

  group.add(modelRoot);
  groundAndScale(modelRoot);

  // Measure final height for head/nameplate fallback
  const finalBox = new THREE.Box3().setFromObject(modelRoot);
  const avatarHeight = Math.max(1.2, finalBox.max.y - finalBox.min.y || TARGET_HEIGHT);

  // Optional LookAt target for VRM eyes & head
  const lookTargetObj = new THREE.Object3D();
  lookTargetObj.position.set(0, avatarHeight * 0.9, 2.5);
  if (vrm?.lookAt) {
    vrm.lookAt.target = lookTargetObj;
  }

  // Standard GLB AnimationMixer (when embedded clips exist)
  let mixer = null;
  let activeClipAction = null;
  if (!vrm && Array.isArray(gltf.animations) && gltf.animations.length > 0) {
    mixer = new THREE.AnimationMixer(modelRoot);
    const preferred =
      gltf.animations.find((c) => /idle|stand|breath/i.test(c.name)) ||
      gltf.animations[0];
    activeClipAction = mixer.clipAction(preferred);
    activeClipAction.play();
  }

  // Runtime state
  let facingYaw = 0;
  let lastEmoteAt = null;
  let lastSpeechAt = null;
  let activeEmote = null;
  let emoteTimer = 0;
  let speechTimer = 0;
  let blinkCooldown = 3.0;
  let blinkProgress = -1;
  let walkCycle = 0;
  const headWorldTmp = new THREE.Vector3();

  // Gentle shadow/MToon adaptation on night/light toggle
  function setTheme(nextTheme) {
    if (!vrm) return;
    const isNight = nextTheme === 'night';
    vrm.scene.traverse((obj) => {
      if (!obj.isMesh || !obj.material) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (m.isMToonMaterial && 'shadeColorFactor' in m) {
          m.needsUpdate = false;
        }
        if (m.emissiveIntensity !== undefined && isNight && m.emissive?.getHex?.() > 0) {
          m.emissiveIntensity = Math.max(0.25, m.emissiveIntensity);
        }
      }
    });
  }
  setTheme(theme);

  function update(dt, elapsed, opts = {}) {
    const {
      targetPos,
      playerPos,
      expression = 'idle',
      lastEmote = null,
      lastEmoteAt: incomingEmoteAt = null,
      lastSpeechAt: incomingSpeechAt = null,
      reducedMotion = false,
    } = opts;

    if (incomingEmoteAt && incomingEmoteAt !== lastEmoteAt) {
      lastEmoteAt = incomingEmoteAt;
      activeEmote = lastEmote || 'wave';
      emoteTimer = 1.9;
    }
    if (incomingSpeechAt && incomingSpeechAt !== lastSpeechAt) {
      lastSpeechAt = incomingSpeechAt;
      speechTimer = 3.4;
    }

    // Smooth locomotion along ground toward targetPos
    let moveSpeed = 0;
    if (targetPos) {
      const dx = targetPos.x - group.position.x;
      const dz = targetPos.z - group.position.z;
      const dist = Math.hypot(dx, dz);
      const alpha = smoothFactor(3.4, dt);
      const prevX = group.position.x;
      const prevZ = group.position.z;
      group.position.x = THREE.MathUtils.lerp(group.position.x, targetPos.x, alpha);
      group.position.y = THREE.MathUtils.lerp(group.position.y, targetPos.y, smoothFactor(5, dt));
      group.position.z = THREE.MathUtils.lerp(group.position.z, targetPos.z, alpha);
      moveSpeed = dt > 0 ? Math.hypot(group.position.x - prevX, group.position.z - prevZ) / dt : 0;

      if (dist > 0.25 && moveSpeed > 0.25) {
        const travelYaw = Math.atan2(dx, dz);
        facingYaw += shortestAngleDiff(facingYaw, travelYaw) * smoothFactor(5.5, dt);
      } else if (playerPos) {
        const pdx = playerPos.x - group.position.x;
        const pdz = playerPos.z - group.position.z;
        if (Math.hypot(pdx, pdz) < 10.5) {
          const toPlayer = Math.atan2(pdx, pdz);
          facingYaw += shortestAngleDiff(facingYaw, toPlayer) * smoothFactor(3.5, dt);
        }
      }
      group.rotation.y = facingYaw;
    }

    // Update lookAt world target
    if (playerPos) {
      const d = Math.hypot(playerPos.x - group.position.x, playerPos.z - group.position.z);
      if (d < 12) {
        lookTargetObj.position.lerp(playerPos, smoothFactor(8, dt));
      } else {
        lookTargetObj.position.set(
          group.position.x + Math.sin(facingYaw) * 2.5,
          group.position.y + avatarHeight * 0.9,
          group.position.z + Math.cos(facingYaw) * 2.5
        );
      }
    }

    let emotePhase = 0;
    if (emoteTimer > 0) {
      emoteTimer = Math.max(0, emoteTimer - dt);
      emotePhase = 1 - emoteTimer / 1.9;
      if (emoteTimer === 0) activeEmote = null;
    }
    if (speechTimer > 0) speechTimer = Math.max(0, speechTimer - dt);

    const motion = reducedMotion ? 0 : 1;
    const breath = motion ? Math.sin(elapsed * 2.0) : 0;
    const isWalking = moveSpeed > 0.18;
    if (isWalking && motion) walkCycle += dt * Math.min(8.5, 3.2 + moveSpeed * 2.2);

    if (vrm) {
      // ── 1) Blink & Expression Manager ──
      let blink = 0;
      if (!reducedMotion) {
        if (blinkProgress >= 0) {
          blinkProgress += dt / 0.16;
          if (blinkProgress >= 1) {
            blinkProgress = -1;
            blinkCooldown = 2.6 + Math.random() * 2.8;
          } else {
            blink = Math.sin(blinkProgress * Math.PI);
          }
        } else {
          blinkCooldown -= dt;
          if (blinkCooldown <= 0) blinkProgress = 0;
        }
      }

      const mgr = vrm.expressionManager;
      if (mgr) {
        // Clear primary emotion channels gently
        for (const key of ['happy', 'joy', 'relaxed', 'fun', 'sad', 'sorrow', 'surprised', 'angry', 'aa', 'a', 'ih', 'i', 'ou', 'u']) {
          setExpr(mgr, [key], 0);
        }
        const effectiveExpr =
          activeEmote === 'wave' || activeEmote === 'celebrate' || activeEmote === 'sparkle' ? 'success' :
          activeEmote === 'rest' ? 'resting' :
          activeEmote === 'focus' ? 'working' :
          expression;

        if (effectiveExpr === 'success') {
          setExpr(mgr, ['happy', 'joy'], 0.85);
          blink *= 0.2;
        } else if (effectiveExpr === 'resting') {
          setExpr(mgr, ['relaxed', 'fun'], 0.72);
          blink = Math.max(blink, 0.92);
        } else if (effectiveExpr === 'sweating') {
          setExpr(mgr, ['sad', 'sorrow'], 0.45);
          setExpr(mgr, ['surprised'], 0.35);
        } else if (effectiveExpr === 'awaiting') {
          setExpr(mgr, ['surprised'], 0.25);
          setExpr(mgr, ['relaxed'], 0.3);
        } else if (effectiveExpr === 'observing') {
          setExpr(mgr, ['relaxed', 'fun'], 0.25);
        }

        setExpr(mgr, ['blink'], blink);

        if (!reducedMotion && speechTimer > 0) {
          const mouthWave = Math.max(0, Math.sin(elapsed * 16) * 0.5 + 0.5) * Math.min(1, speechTimer * 1.4);
          setExpr(mgr, ['aa', 'a'], mouthWave * 0.72);
          setExpr(mgr, ['ih', 'i'], mouthWave * 0.22);
        }
      }

      // ── 2) Normalized Humanoid Pose & Emotes (fixes T-pose automatically) ──
      const poseAlpha = smoothFactor(9, dt);
      let lUpperZ = 1.18, lUpperX = 0.06, lLowerZ = 0.08, lLowerX = 0;
      let rUpperZ = -1.18, rUpperX = 0.06, rLowerZ = -0.08, rLowerX = 0;
      let lLegX = 0, lKneeX = 0, rLegX = 0, rKneeX = 0;
      let spineX = breath * 0.02, headZ = motion ? Math.sin(elapsed * 0.85) * 0.025 : 0;
      let bounceY = 0;

      if (isWalking && motion) {
        const sw = Math.sin(walkCycle);
        lLegX = sw * 0.38;
        lKneeX = Math.max(0, -sw) * 0.32;
        rLegX = -sw * 0.38;
        rKneeX = Math.max(0, sw) * 0.32;
        lUpperX = -sw * 0.25;
        rUpperX = sw * 0.25;
        spineX = 0.05;
        bounceY = Math.abs(Math.cos(walkCycle)) * 0.028;
      } else if (activeEmote) {
        if (activeEmote === 'wave') {
          rUpperZ = -0.22;
          rUpperX = -0.35;
          rLowerZ = 0.45 + (motion ? Math.sin(emotePhase * Math.PI * 5) * 0.36 : 0);
          rLowerX = -0.5;
          headZ = 0.1;
          bounceY = motion ? Math.abs(Math.sin(emotePhase * Math.PI * 2)) * 0.03 : 0;
        } else if (activeEmote === 'celebrate' || activeEmote === 'sparkle') {
          lUpperZ = -0.2; lUpperX = -0.2;
          rUpperZ = 0.2; rUpperX = -0.2;
          bounceY = motion ? Math.abs(Math.sin(emotePhase * Math.PI * 3)) * 0.14 * (1 - emotePhase * 0.4) : 0;
        } else if (activeEmote === 'focus') {
          lUpperZ = 0.72; lUpperX = -0.68; lLowerX = -0.62;
          rUpperZ = -0.72; rUpperX = -0.68; rLowerX = -0.62;
          spineX = 0.08;
        } else if (activeEmote === 'tea') {
          rUpperZ = -0.65; rUpperX = -0.78; rLowerX = -0.42;
          spineX = 0.16;
        } else if (activeEmote === 'rest') {
          spineX = 0.06;
          headZ = -0.12;
        } else if (activeEmote === 'observe') {
          rUpperZ = -0.42; rUpperX = -0.82; rLowerX = -1.1;
          headZ = 0.14;
        }
      }

      setBoneRot(vrm, 'spine', spineX, 0, 0, poseAlpha);
      setBoneRot(vrm, 'chest', breath * 0.02, 0, 0, poseAlpha);
      setBoneRot(vrm, 'head', 0, 0, headZ, poseAlpha);

      setBoneRot(vrm, 'leftUpperArm', lUpperX, 0, lUpperZ, poseAlpha);
      setBoneRot(vrm, 'leftLowerArm', lLowerX, 0, lLowerZ, poseAlpha);
      setBoneRot(vrm, 'rightUpperArm', rUpperX, 0, rUpperZ, poseAlpha);
      setBoneRot(vrm, 'rightLowerArm', rLowerX, 0, rLowerZ, poseAlpha);

      setBoneRot(vrm, 'leftUpperLeg', lLegX, 0, 0, poseAlpha);
      setBoneRot(vrm, 'leftLowerLeg', lKneeX, 0, 0, poseAlpha);
      setBoneRot(vrm, 'rightUpperLeg', rLegX, 0, 0, poseAlpha);
      setBoneRot(vrm, 'rightLowerLeg', rKneeX, 0, 0, poseAlpha);

      modelRoot.position.y = THREE.MathUtils.lerp(
        modelRoot.position.y,
        (finalBox.min.y !== undefined ? -finalBox.min.y : 0) + bounceY,
        poseAlpha
      );

      // Update VRM SpringBone physics, LookAt, ExpressionManager & Humanoid
      vrm.update(dt);
    } else {
      // Standard GLB fallback animation
      if (mixer) mixer.update(reducedMotion ? 0 : dt);
      const bounceY = activeEmote && motion
        ? Math.abs(Math.sin(emotePhase * Math.PI * 3)) * 0.12 * (1 - emotePhase * 0.4)
        : motion ? Math.sin(elapsed * 2.0) * 0.015 : 0;
      modelRoot.position.y = (Number.isFinite(finalBox.min.y) ? -finalBox.min.y : 0) + bounceY;
    }
  }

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
    return {
      kind: vrm ? 'vrm' : 'glb',
      format,
      meshes,
      triangles: Math.round(triangles),
      height: Number(avatarHeight.toFixed(2)),
      hasSpringBones: Boolean(vrm?.springBoneManager),
      hasExpressions: Boolean(vrm?.expressionManager),
    };
  }

  function dispose() {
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

  return { group, kind: vrm ? 'vrm' : 'glb', getHeadWorldPosition, setTheme, update, dispose, getStats };
}
