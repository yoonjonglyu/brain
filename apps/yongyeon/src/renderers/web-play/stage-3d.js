// apps/yongyeon/src/renderers/web-play/stage-3d.js
// Zone A 3D Stage Orchestrator for East Asian Ink-Wash Yongyeon Sanctuary on Three.js r187.
// Wires renderer, scene, lights, shared materials, and modular StageLayers (atmosphere, agents, mods, walk).

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { REDUCED_MOTION, PALETTES, smoothFactor, createNameplateHelper } from './stage3d/constants.js';
import {
  createMistCanvasTexture,
  createLanternGlowTexture,
  buildSanctuaryWorld,
} from './stage3d/environment-builders.js';
import { createAtmosphereLayer } from './stage3d/atmosphere-layer.js';
import { createAgentsLayer } from './stage3d/agents-layer.js';
import { createModLayer } from './stage3d/mod-layer.js';
import { createWalkController } from './stage3d/walk-controller.js';

export async function createStage3D(
  canvas,
  { onZoneClick, onZoneHover, onWalkZoneChange, onProximityPrompt, onAriaApproach, onFootstep, onBellRing, theme = 'light' } = {}
) {
  const isCompact =
    window.innerWidth <= 920 ||
    Boolean(window.matchMedia?.('(pointer: coarse)')?.matches);

  const rendererAttempts = [
    { canvas, antialias: !isCompact, powerPreference: 'default', precision: isCompact ? 'mediump' : 'highp' },
    { canvas, antialias: false, powerPreference: 'low-power', precision: 'mediump' },
    { canvas, antialias: false, alpha: false, depth: true, stencil: false },
  ];
  let renderer = null;
  let lastGlErr = null;
  for (const opts of rendererAttempts) {
    try {
      renderer = new THREE.WebGLRenderer(opts);
      break;
    } catch (err) {
      lastGlErr = err;
    }
  }
  if (!renderer) {
    throw lastGlErr || new Error('WebGLRenderer initialization failed');
  }
  const onContextLost = (ev) => {
    ev.preventDefault();
  };
  canvas.addEventListener('webglcontextlost', onContextLost, false);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isCompact ? 1.25 : 1.5));
  const maxTexSize = renderer.capabilities?.maxTextureSize ?? 4096;
  const shadowsSupported = maxTexSize >= 2048;
  renderer.shadowMap.enabled = shadowsSupported;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;

  const scene = new THREE.Scene();
  const initialTheme = theme === 'night' ? 'night' : 'light';
  const pal = PALETTES[initialTheme];
  scene.background = new THREE.Color(pal.skyHorizon);
  scene.fog = new THREE.FogExp2(pal.fog, pal.fogDensity);

  const camera = new THREE.PerspectiveCamera(50, 16 / 10, 0.25, 220);

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.06;
  controls.maxPolarAngle = 1.38;
  controls.minPolarAngle = 0.2;
  controls.minDistance = 2.6;
  controls.maxDistance = 38;
  controls.enabled = false; // default mode is 'walk' (first-person)

  // Lighting rig (physically based r187 intensities)
  const hemi = new THREE.HemisphereLight(pal.hemiSky, pal.hemiGround, pal.hemiIntensity);
  scene.add(hemi);

  const keyLight = new THREE.DirectionalLight(pal.keyColor, pal.keyIntensity);
  keyLight.position.set(16, 28, -22);
  keyLight.castShadow = shadowsSupported;
  keyLight.shadow.mapSize.set(isCompact ? 1024 : 2048, isCompact ? 1024 : 2048);
  const sc = keyLight.shadow.camera;
  sc.near = 4; sc.far = 78; sc.left = -26; sc.right = 26; sc.top = 26; sc.bottom = -26;
  keyLight.shadow.bias = -0.0004;
  keyLight.shadow.normalBias = 0.02;
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight(initialTheme === 'night' ? 0x8ef2e0 : 0xdceee8, initialTheme === 'night' ? 1.15 : 0.65);
  rimLight.position.set(-14, 12, 18);
  scene.add(rimLight);

  const pondGlowLight = new THREE.PointLight(pal.waterJadeGlow, initialTheme === 'night' ? 3.2 : 1.6, 24);
  pondGlowLight.position.set(0, 1.35, 0);
  scene.add(pondGlowLight);

  const materials = {
    obsidianMat: new THREE.MeshStandardMaterial({ color: pal.obsidian, roughness: 0.48, metalness: 0.12 }),
    obsidianDarkMat: new THREE.MeshStandardMaterial({ color: pal.obsidianDark, roughness: 0.44, metalness: 0.14 }),
    stoneMat: new THREE.MeshStandardMaterial({ color: pal.stone, roughness: 0.88, metalness: 0.03 }),
    stoneDarkMat: new THREE.MeshStandardMaterial({ color: pal.stoneDark, roughness: 0.82, metalness: 0.06 }),
    woodMat: new THREE.MeshStandardMaterial({ color: pal.wood, roughness: 0.86, metalness: 0.03 }),
    roofMat: new THREE.MeshStandardMaterial({ color: pal.roof, roughness: 0.68, metalness: 0.09 }),
    barkMat: new THREE.MeshStandardMaterial({ color: pal.pineBark, roughness: 0.94, metalness: 0.02 }),
    needleMat: new THREE.MeshStandardMaterial({ color: pal.pineNeedle, roughness: 0.92, metalness: 0 }),
    goldMat: new THREE.MeshStandardMaterial({ color: 0xd8a852, roughness: 0.34, metalness: 0.72 }),
    lanternPaperMat: new THREE.MeshStandardMaterial({
      color: pal.lanternGlow,
      emissive: new THREE.Color(pal.lanternEmissive),
      emissiveIntensity: pal.lanternIntensity,
      roughness: 0.55,
    }),
  };

  const mistTex = createMistCanvasTexture();
  const glowTex = createLanternGlowTexture();
  const nameplateHelper = createNameplateHelper();

  // Build static sanctuary geometry & landmarks
  const worldRefs = buildSanctuaryWorld({ scene, pal, materials });

  let currentWorld = null;
  let lastBellCount = 0;
  let bellSwingEnergy = 0;
  let smoothedFps = 60;

  // Assemble modular StageLayers
  let agentsLayer = null;
  let walkController = null;

  const atmosphereLayer = createAtmosphereLayer({
    scene,
    lights: { hemi, keyLight, rimLight, pondGlowLight },
    materials,
    textures: { mistTex, glowTex },
    worldRefs,
    initialTheme,
    onThemeApplied: (nextTheme) => {
      agentsLayer?.onThemeChange(nextTheme);
    },
  });

  agentsLayer = createAgentsLayer({
    scene,
    camera,
    renderer,
    glowTex,
    nameplateHelper,
    getTheme: () => atmosphereLayer.getTheme(),
    onAriaZoneChange: (zoneId) => walkController?.setSelectedZoneId(zoneId),
  });

  const modLayer = createModLayer({ scene, nameplateHelper });

  walkController = createWalkController({
    camera,
    controls,
    canvas,
    pathsSlabs: worldRefs.paths.slabs,
    hitMeshes: worldRefs.hitMeshes,
    waterMesh: worldRefs.waterMesh,
    getPalette: () => atmosphereLayer.getPalette(),
    getCurrentWorld: () => currentWorld,
    agentsLayer,
    modLayer,
    callbacks: { onZoneClick, onZoneHover, onWalkZoneChange, onProximityPrompt, onAriaApproach, onFootstep },
  });

  function update(world) {
    currentWorld = world;
    if (!world) return;

    atmosphereLayer.update(world);
    agentsLayer.update(world);
    modLayer.update(world);

    const bellObj = world.objects.find((o) => o.id === 'obs_cron_bell');
    const bellCount = bellObj?.state?.ringCount || 0;
    if (bellCount > lastBellCount) {
      lastBellCount = bellCount;
      bellSwingEnergy = 0.55;
      onBellRing?.(bellCount);
    }

    const crafted = world.objects.filter((o) => o.kind === 'relic' && o.id.startsWith('relic_')).length;
    worldRefs.syncRelicCrystals(crafted);
  }

  const resize = () => {
    const rect = canvas.parentElement?.getBoundingClientRect();
    const w = Math.max(200, Math.floor(rect?.width || window.innerWidth));
    const h = Math.max(200, Math.floor(rect?.height || 460));
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
  };
  const ro = new ResizeObserver(resize);
  if (canvas.parentElement) ro.observe(canvas.parentElement);
  resize();

  const timer = new THREE.Timer();
  timer.connect(document);
  let elapsed = 0;

  renderer.setAnimationLoop(() => {
    timer.update();
    if (document.hidden) return;
    const dt = Math.min(Math.max(timer.getDelta(), 0), 0.1);
    elapsed += REDUCED_MOTION ? 0 : dt;

    walkController.tick(dt);
    agentsLayer.tick(dt, elapsed, walkController.getWalkPos());
    atmosphereLayer.tick(dt, elapsed, currentWorld);
    modLayer.tick(dt, elapsed);

    // Zone ring highlight
    const ringAlpha = smoothFactor(7, dt);
    const selectedZoneId = walkController.getSelectedZoneId();
    const hoveredZoneId = walkController.getHoveredZoneId();
    for (const [zid, ring] of worldRefs.zoneRings.entries()) {
      const targetOp = zid === selectedZoneId ? 0.54 : zid === hoveredZoneId ? 0.42 : 0.12;
      ring.material.opacity = THREE.MathUtils.lerp(ring.material.opacity, targetOp, ringAlpha);
      ring.material.color.setHex(zid === selectedZoneId ? 0xf3c96b : 0x62d8b4);
    }

    // Observatory armillary, bronze cron bell, and crafted relics
    if (worldRefs.armillaryGroup && !REDUCED_MOTION) {
      const ringsNode = worldRefs.armillaryGroup.getObjectByName('ArmillaryRings');
      if (ringsNode) {
        ringsNode.rotation.y += dt * 0.35;
      } else {
        worldRefs.armillaryGroup.rotation.y += dt * 0.32;
      }
    }
    if (worldRefs.cronBellPivot) {
      bellSwingEnergy = Math.max(0, bellSwingEnergy - dt * 0.18);
      worldRefs.cronBellPivot.rotation.z = REDUCED_MOTION ? 0 : Math.sin(elapsed * 5.2) * bellSwingEnergy;
    }
    if (!REDUCED_MOTION) worldRefs.relicsGroup.rotation.y += dt * 0.38;

    if (dt > 0.001) smoothedFps = smoothedFps * 0.9 + (1 / dt) * 0.1;
    renderer.render(scene, camera);
  });

  function captureScreenshot() {
    try {
      renderer.render(scene, camera);
      return canvas.toDataURL('image/png');
    } catch {
      return null;
    }
  }

  function applyGraphicsSettings(opts = {}) {
    const quality = opts.quality || 'balanced';
    const dprCap = quality === 'low' ? 1.0 : quality === 'balanced' ? 1.5 : quality === 'high' ? 2.0 : Math.min(window.devicePixelRatio || 2, 3);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, dprCap));
    if (typeof opts.shadows === 'boolean') {
      renderer.shadowMap.enabled = opts.shadows;
      renderer.shadowMap.needsUpdate = true;
    }
    if (typeof opts.particles === 'boolean') {
      atmosphereLayer.setParticlesVisible(opts.particles);
    }
    resize();
  }

  function getRenderStats() {
    return {
      fps: Math.round(smoothedFps),
      calls: renderer.info?.render?.calls || 0,
      triangles: renderer.info?.render?.triangles || 0,
    };
  }

  const publicMethods = {
    walkToZone: walkController.walkToZone,
    walkToAria: walkController.walkToAria,
    walkToEntity: walkController.walkToEntity,
    triggerCollabBeam: agentsLayer.triggerCollabBeam,
    reactBot: agentsLayer.reactBot,
    pulseCoopBeacon: modLayer.pulseCoopBeacon,
    setAtmospherePreset: atmosphereLayer.setAtmospherePreset,
    setVirtualMove: walkController.setVirtualMove,
    loadCustomAvatar: agentsLayer.loadCustomAvatar,
    resetDefaultAvatar: agentsLayer.resetDefaultAvatar,
    loadAgentAvatar: agentsLayer.loadAgentAvatar,
    resetAgentAvatar: agentsLayer.resetAgentAvatar,
    setAgentPreset: agentsLayer.setAgentPreset,
    applyGraphicsSettings,
    getRenderStats,
    setFaceTrackingFrame: agentsLayer.setFaceTrackingFrame,
    playMotionClip: agentsLayer.playMotionClip,
    getMotionState: agentsLayer.getMotionState,
    setSpeechLevel: agentsLayer.setSpeechLevel,
    setAriaVisemes: agentsLayer.setAriaVisemes,
    captureScreenshot,
  };

  // Expose handle for debugging / Playwright smoke checks
  window.__yongyeon3d = {
    renderer,
    scene,
    camera,
    controls,
    ariaAvatar: agentsLayer.getActiveAvatar(),
    getWalkState: walkController.getWalkState,
    ...publicMethods,
  };

  return {
    mode: '3d',
    update,
    resize,
    setTheme: atmosphereLayer.applyTheme,
    setCameraPreset: walkController.setCameraPreset,
    ...publicMethods,
    destroy() {
      renderer.setAnimationLoop(null);
      timer.dispose();
      ro.disconnect();
      walkController.dispose();
      canvas.removeEventListener('webglcontextlost', onContextLost, false);
      controls.dispose();
      mistTex.dispose();
      glowTex.dispose();
      agentsLayer.dispose();
      nameplateHelper.disposeAllTextures();
      scene.traverse((obj) => {
        if (obj.geometry) obj.geometry.dispose();
        if (obj.material) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) m.dispose();
        }
      });
      renderer.dispose();
    },
  };
}
