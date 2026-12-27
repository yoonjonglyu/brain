// apps/yongyeon/src/renderers/web-play/live-stage.js
// Dedicated portrait / bust-up Three.js r187 3D stage for Aria Live Studio (1인 방송 · 미연시).
// Features 3-point portrait lighting, 4 studio backdrops (including OBS chroma-green),
// smooth camera shots (bust/half/full), pointer eye-contact, and live 5-viseme VRM lip-sync.

import * as THREE from 'three';
import { createAriaAvatar } from './aria-avatar.js';
import { loadExternalAvatar } from './vrm-avatar.js';

const CAMERA_SHOTS = {
  bust: { pos: new THREE.Vector3(0.04, 1.48, 2.38), target: new THREE.Vector3(0.0, 1.32, 0.0), fov: 36 },
  half: { pos: new THREE.Vector3(0.08, 1.32, 3.05), target: new THREE.Vector3(0.0, 1.14, 0.0), fov: 38 },
  full: { pos: new THREE.Vector3(0.14, 1.16, 4.15), target: new THREE.Vector3(0.0, 0.96, 0.0), fov: 39 },
};

function makeBokehTexture() {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
  g.addColorStop(0.0, 'rgba(255, 255, 255, 0.95)');
  g.addColorStop(0.35, 'rgba(130, 240, 210, 0.45)');
  g.addColorStop(1.0, 'rgba(20, 60, 60, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeBackdropGradientTexture(topHex, midHex, botHex) {
  const c = document.createElement('canvas');
  c.width = 4;
  c.height = 512;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, 512);
  g.addColorStop(0, topHex);
  g.addColorStop(0.55, midHex);
  g.addColorStop(1, botHex);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 4, 512);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export async function createLiveStudioStage(canvas, { backdrop = 'sanctuary_night', shot = 'bust', avatarUrl = null, avatarFormat = 'vrm' } = {}) {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'default',
    alpha: false,
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;

  const scene = new THREE.Scene();
  let curShotKey = CAMERA_SHOTS[shot] ? shot : 'bust';
  const camera = new THREE.PerspectiveCamera(CAMERA_SHOTS[curShotKey].fov, 16 / 9, 0.1, 60);

  const curCamPos = CAMERA_SHOTS[curShotKey].pos.clone();
  const curCamTarget = CAMERA_SHOTS[curShotKey].target.clone();
  camera.position.copy(curCamPos);
  camera.lookAt(curCamTarget);

  // 3-point portrait lighting rig
  const hemi = new THREE.HemisphereLight(0xd9f2ee, 0x1a282d, 1.05);
  scene.add(hemi);

  const keyLight = new THREE.DirectionalLight(0xfff4e2, 2.05);
  keyLight.position.set(1.8, 3.2, 2.6);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(1024, 1024);
  keyLight.shadow.bias = -0.0004;
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight(0x64f0cc, 1.45);
  rimLight.position.set(-2.2, 2.4, -2.1);
  scene.add(rimLight);

  const fillLight = new THREE.PointLight(0x7be0d0, 0.95, 8);
  fillLight.position.set(-1.6, 1.35, 1.6);
  scene.add(fillLight);

  const deskLampLight = new THREE.PointLight(0xffcb78, 1.4, 5);
  deskLampLight.position.set(0.85, 1.15, 0.55);
  scene.add(deskLampLight);

  // Soft studio floor pedestal
  const floorGeo = new THREE.CircleGeometry(6, 48);
  const floorMat = new THREE.MeshStandardMaterial({ color: 0x102026, roughness: 0.78, metalness: 0.08 });
  const floor = new THREE.Mesh(floorGeo, floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  // Backdrop textures
  const gradTextures = {
    sanctuary_night: makeBackdropGradientTexture('#071318', '#112d34', '#0b1e23'),
    studio_desk: makeBackdropGradientTexture('#121a22', '#1c2b35', '#151c22'),
    moon_window: makeBackdropGradientTexture('#0c1724', '#1b3545', '#132630'),
  };

  // Backdrop props group
  const bokehTex = makeBokehTexture();
  const bokehGroup = new THREE.Group();
  const bokehItems = [];
  for (let i = 0; i < 20; i++) {
    const isWarm = i % 3 === 0;
    const mat = new THREE.SpriteMaterial({
      map: bokehTex,
      color: isWarm ? 0xffd27a : 0x62f2cc,
      transparent: true,
      opacity: 0.14 + (i % 5) * 0.04,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const sp = new THREE.Sprite(mat);
    const x = (Math.random() - 0.5) * 6.5;
    const y = 0.5 + Math.random() * 2.8;
    const z = -1.6 - Math.random() * 3.8;
    const sc = 0.25 + Math.random() * 0.75;
    sp.position.set(x, y, z);
    sp.scale.set(sc, sc, 1);
    bokehGroup.add(sp);
    bokehItems.push({ sp, baseX: x, baseY: y, phase: Math.random() * Math.PI * 2, speed: 0.35 + Math.random() * 0.45 });
  }
  scene.add(bokehGroup);

  // Cozy broadcast desk foreground prop (shown in `studio_desk` mode)
  const deskGroup = new THREE.Group();
  const deskWoodMat = new THREE.MeshStandardMaterial({ color: 0x2c221d, roughness: 0.65, metalness: 0.06 });
  const deskTop = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.07, 0.68), deskWoodMat);
  deskTop.position.set(0, 0.86, 0.56);
  deskTop.receiveShadow = true;
  deskGroup.add(deskTop);
  const deskLegGeo = new THREE.BoxGeometry(0.09, 0.84, 0.56);
  const deskLegL = new THREE.Mesh(deskLegGeo, deskWoodMat);
  deskLegL.position.set(-1.12, 0.42, 0.56);
  const deskLegR = new THREE.Mesh(deskLegGeo, deskWoodMat);
  deskLegR.position.set(1.12, 0.42, 0.56);
  deskGroup.add(deskLegL, deskLegR);
  const deskEdge = new THREE.Mesh(
    new THREE.BoxGeometry(2.62, 0.025, 0.025),
    new THREE.MeshStandardMaterial({ color: 0x4ae0ba, emissive: 0x1e8f76, emissiveIntensity: 0.65, roughness: 0.3 })
  );
  deskEdge.position.set(0, 0.86, 0.22);
  deskGroup.add(deskEdge);
  // Jade teacup prop
  const cup = new THREE.Mesh(
    new THREE.CylinderGeometry(0.055, 0.042, 0.095, 16),
    new THREE.MeshStandardMaterial({ color: 0x72dec2, roughness: 0.25, metalness: 0.1 })
  );
  cup.position.set(-0.56, 0.942, 0.46);
  deskGroup.add(cup);
  // Minimal studio condenser mic on left edge
  const micStand = new THREE.Mesh(
    new THREE.CylinderGeometry(0.012, 0.014, 0.22, 10),
    new THREE.MeshStandardMaterial({ color: 0x252c31, roughness: 0.4, metalness: 0.7 })
  );
  micStand.position.set(0.54, 1.0, 0.46);
  deskGroup.add(micStand);
  const micCap = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.032, 0.05, 6, 12),
    new THREE.MeshStandardMaterial({ color: 0x3b444b, roughness: 0.3, metalness: 0.82 })
  );
  micCap.position.set(0.54, 1.13, 0.46);
  deskGroup.add(micCap);
  scene.add(deskGroup);

  // Moonlit lattice window prop (shown in `moon_window` mode)
  const windowGroup = new THREE.Group();
  const moonDisc = new THREE.Mesh(
    new THREE.CircleGeometry(0.88, 36),
    new THREE.MeshBasicMaterial({ color: 0xfff6dd })
  );
  moonDisc.position.set(0.75, 2.05, -3.4);
  windowGroup.add(moonDisc);
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x1a262c, roughness: 0.85 });
  const outerRing = new THREE.Mesh(new THREE.TorusGeometry(1.42, 0.06, 10, 48), frameMat);
  outerRing.position.set(0, 1.55, -2.55);
  windowGroup.add(outerRing);
  const barV = new THREE.Mesh(new THREE.BoxGeometry(0.03, 2.8, 0.03), frameMat);
  barV.position.set(0, 1.55, -2.52);
  windowGroup.add(barV);
  const barH1 = new THREE.Mesh(new THREE.BoxGeometry(2.75, 0.03, 0.03), frameMat);
  barH1.position.set(0, 1.85, -2.52);
  windowGroup.add(barH1);
  const barH2 = new THREE.Mesh(new THREE.BoxGeometry(2.75, 0.03, 0.03), frameMat);
  barH2.position.set(0, 1.25, -2.52);
  windowGroup.add(barH2);
  scene.add(windowGroup);

  let curBackdrop = backdrop;
  function setBackdrop(name) {
    curBackdrop = name || 'sanctuary_night';
    const isChroma = curBackdrop === 'chroma_green';
    bokehGroup.visible = !isChroma;
    deskGroup.visible = curBackdrop === 'studio_desk';
    windowGroup.visible = curBackdrop === 'moon_window';
    floor.visible = !isChroma;
    deskLampLight.visible = curBackdrop === 'studio_desk';

    if (isChroma) {
      scene.background = new THREE.Color(0x00b140);
      scene.fog = null;
      hemi.intensity = 1.15;
      keyLight.intensity = 1.9;
      rimLight.intensity = 0.65;
    } else if (curBackdrop === 'studio_desk') {
      scene.background = gradTextures.studio_desk;
      scene.fog = new THREE.FogExp2(0x16222a, 0.08);
      hemi.intensity = 1.05;
      keyLight.intensity = 2.0;
      rimLight.intensity = 1.3;
    } else if (curBackdrop === 'moon_window') {
      scene.background = gradTextures.moon_window;
      scene.fog = new THREE.FogExp2(0x122631, 0.075);
      hemi.intensity = 0.96;
      keyLight.intensity = 1.85;
      rimLight.intensity = 1.65;
    } else {
      scene.background = gradTextures.sanctuary_night;
      scene.fog = new THREE.FogExp2(0x0c1e24, 0.08);
      hemi.intensity = 1.02;
      keyLight.intensity = 2.0;
      rimLight.intensity = 1.5;
    }
  }
  setBackdrop(curBackdrop);

  // Load Aria avatar (prefers installed VRM/GLB, falls back to builtin procedural Aria)
  let activeAvatar = createAriaAvatar({ theme: 'night' });
  activeAvatar.group.position.set(0, 0, 0);
  scene.add(activeAvatar.group);

  let expression = 'idle';
  let activeEmote = null;
  let activeEmoteAt = null;
  let emoteTimer = 0;
  let visemeState = null;
  let targetLook = { x: 0, y: 0 };
  const smoothLook = { x: 0, y: 0 };
  const originPos = new THREE.Vector3(0, 0, 0);
  const gazeTargetPos = new THREE.Vector3(0, 1.38, 2.2);

  async function loadAvatarFromUrl(url, format = avatarFormat || 'vrm') {
    if (!url) return false;
    try {
      const next = await loadExternalAvatar(url, { format, renderer, theme: 'night' });
      if (!next) return false;
      scene.remove(activeAvatar.group);
      activeAvatar.dispose?.();
      activeAvatar = next;
      activeAvatar.group.position.set(0, 0, 0);
      scene.add(activeAvatar.group);
      if (visemeState) activeAvatar.setVisemeWeights?.(visemeState);
      return true;
    } catch {
      return false;
    }
  }

  async function resetAvatar() {
    scene.remove(activeAvatar.group);
    activeAvatar.dispose?.();
    activeAvatar = createAriaAvatar({ theme: 'night' });
    activeAvatar.group.position.set(0, 0, 0);
    scene.add(activeAvatar.group);
  }

  if (avatarUrl) {
    loadAvatarFromUrl(avatarUrl).catch(() => {});
  }

  // Interactive cursor gaze tracking
  const onPointerMove = (ev) => {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const nx = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
    const ny = ((ev.clientY - rect.top) / rect.height) * 2 - 1;
    targetLook.x = THREE.MathUtils.clamp(nx, -1, 1);
    targetLook.y = THREE.MathUtils.clamp(-ny * 0.7, -1, 1);
  };
  const onPointerLeave = () => {
    targetLook.x = 0;
    targetLook.y = 0;
  };
  window.addEventListener('pointermove', onPointerMove, { passive: true });
  canvas.addEventListener('pointerleave', onPointerLeave, { passive: true });

  function resize() {
    const parent = canvas.parentElement;
    const w = Math.max(320, parent?.clientWidth || window.innerWidth);
    const h = Math.max(240, parent?.clientHeight || window.innerHeight);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  const ro = new ResizeObserver(resize);
  if (canvas.parentElement) ro.observe(canvas.parentElement);
  resize();

  function setCameraShot(name) {
    if (CAMERA_SHOTS[name]) curShotKey = name;
  }

  function setExpression(nextExpr) {
    expression = nextExpr || 'idle';
  }

  function playEmote(name, duration = 2.0) {
    activeEmote = name;
    activeEmoteAt = Date.now();
    emoteTimer = duration;
  }

  function playMotionClip(clipId, opts = {}) {
    return activeAvatar?.playMotionClip?.(clipId, opts) || false;
  }

  function setVisemeWeights(weights) {
    visemeState = weights;
    activeAvatar?.setVisemeWeights?.(weights);
    if (weights && typeof weights.volume === 'number') {
      activeAvatar?.setSpeechLevel?.(weights.volume);
    }
  }

  // Main render loop (Three.js r187 Timer)
  const timer = new THREE.Timer();
  let elapsed = 0;
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;

  const renderFrame = () => {
    timer.update();
    const dt = Math.min(0.05, Math.max(0.001, timer.getDelta() || 0.016));
    elapsed += dt;

    if (emoteTimer > 0) {
      emoteTimer = Math.max(0, emoteTimer - dt);
      if (emoteTimer === 0) activeEmote = null;
    }

    // Smooth camera shot transitions
    const shotCfg = CAMERA_SHOTS[curShotKey] || CAMERA_SHOTS.bust;
    const camAlpha = 1 - Math.exp(-6.0 * dt);
    const breatheY = reducedMotion ? 0 : Math.sin(elapsed * 0.85) * 0.012;
    curCamPos.lerp(shotCfg.pos, camAlpha);
    curCamTarget.lerp(shotCfg.target, camAlpha);
    camera.position.set(curCamPos.x, curCamPos.y + breatheY, curCamPos.z);
    camera.lookAt(curCamTarget);
    if (Math.abs(camera.fov - shotCfg.fov) > 0.05) {
      camera.fov = THREE.MathUtils.lerp(camera.fov, shotCfg.fov, camAlpha);
      camera.updateProjectionMatrix();
    }

    // Smooth eye-contact offset
    const lookAlpha = 1 - Math.exp(-7.5 * dt);
    smoothLook.x = THREE.MathUtils.lerp(smoothLook.x, targetLook.x, lookAlpha);
    smoothLook.y = THREE.MathUtils.lerp(smoothLook.y, targetLook.y, lookAlpha);
    activeAvatar?.setLookAtOffset?.(smoothLook.x, smoothLook.y);

    // Subtle floating bokeh motes
    if (!reducedMotion && bokehGroup.visible) {
      for (const b of bokehItems) {
        b.sp.position.y = b.baseY + Math.sin(elapsed * b.speed + b.phase) * 0.14;
        b.sp.position.x = b.baseX + Math.cos(elapsed * b.speed * 0.6 + b.phase) * 0.1;
      }
    }

    gazeTargetPos.set(smoothLook.x * 1.1, 1.38 + smoothLook.y * 0.45, 2.2);
    activeAvatar?.update?.(dt, elapsed, {
      targetPos: originPos,
      playerPos: gazeTargetPos,
      expression,
      lastEmote: activeEmote,
      lastEmoteAt: activeEmoteAt,
      reducedMotion,
    });

    renderer.render(scene, camera);
  };

  renderer.setAnimationLoop(renderFrame);

  return {
    setBackdrop,
    setCameraShot,
    setExpression,
    playEmote,
    playMotionClip,
    setVisemeWeights,
    setAvatarUrl: loadAvatarFromUrl,
    resetAvatar,
    getAvatarStats: () => activeAvatar?.getStats?.() || null,
    resize,
    destroy() {
      renderer.setAnimationLoop(null);
      timer.dispose();
      ro.disconnect();
      window.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerleave', onPointerLeave);
      activeAvatar?.dispose?.();
      bokehTex.dispose();
      Object.values(gradTextures).forEach((t) => t.dispose());
      renderer.dispose();
    },
  };
}
