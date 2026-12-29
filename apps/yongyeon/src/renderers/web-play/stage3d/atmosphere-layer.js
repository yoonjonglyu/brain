// apps/yongyeon/src/renderers/web-play/stage3d/atmosphere-layer.js
// Curling ink-wash mist, drifting parchment lanterns, weather motes/rain, fireflies, and theme/atmosphere presets.

import * as THREE from 'three';
import { REDUCED_MOTION, PALETTES, seededNoise } from './constants.js';
import { buildParchmentLanterns } from './environment-builders.js';

export function createAtmosphereLayer({
  scene,
  lights,
  materials,
  textures,
  worldRefs,
  initialTheme = 'light',
  onThemeApplied,
}) {
  const { hemi, keyLight, rimLight, pondGlowLight } = lights;
  const {
    obsidianMat, obsidianDarkMat, stoneMat, stoneDarkMat,
    woodMat, roofMat, barkMat, needleMat, lanternPaperMat,
  } = materials;
  const { mistTex, glowTex } = textures;
  const { moonMesh, farMountains, midMountains, cliffs, waterMat, lanternLights } = worldRefs;

  let curTheme = initialTheme === 'night' ? 'night' : 'light';
  let pal = PALETTES[curTheme];

  // Curling ink-wash mist planes drifting over water and curling around cliff bases
  const mistMat = new THREE.SpriteMaterial({
    map: mistTex,
    color: pal.mistColor,
    transparent: true,
    opacity: pal.mistOpacity,
    depthWrite: false,
  });
  const mistLayers = [];
  const mistRng = seededNoise(55331);
  for (let i = 0; i < 28; i++) {
    const m = new THREE.Sprite(mistMat);
    const isLow = i < 16;
    const ang = (i / (isLow ? 16 : 12)) * Math.PI * 2 + mistRng() * 0.45;
    const rad = isLow ? 4.5 + mistRng() * 14.5 : 17.5 + mistRng() * 7.5;
    const baseY = isLow ? 0.55 + mistRng() * 1.45 : 3.2 + mistRng() * 7.5;
    const baseW = isLow ? 8.5 + mistRng() * 7.5 : 13.0 + mistRng() * 8.5;
    m.position.set(Math.cos(ang) * rad, baseY, Math.sin(ang) * rad);
    m.scale.set(baseW, baseW * 0.46, 1);
    scene.add(m);
    mistLayers.push({
      sprite: m,
      ang,
      rad,
      baseY,
      speed: (isLow ? 0.028 : 0.015) * (i % 2 === 0 ? 1 : -1),
      phase: mistRng() * Math.PI * 2,
    });
  }

  // Faint golden parchment lanterns drifting in quiet silence
  const lanternSet = buildParchmentLanterns(lanternPaperMat, woodMat, glowTex);
  scene.add(lanternSet.group);

  // Subtle ambient ink/rain/firefly motes
  const pCount = 200;
  const pPositions = new Float32Array(pCount * 3);
  const pRng = seededNoise(12889);
  for (let i = 0; i < pCount; i++) {
    pPositions[i * 3] = (pRng() - 0.5) * 44;
    pPositions[i * 3 + 1] = pRng() * 20 + 0.6;
    pPositions[i * 3 + 2] = (pRng() - 0.5) * 44;
  }
  const pGeo = new THREE.BufferGeometry();
  pGeo.setAttribute('position', new THREE.BufferAttribute(pPositions, 3));
  const pMat = new THREE.PointsMaterial({
    color: pal.lanternGlow,
    map: glowTex,
    size: 0.34,
    transparent: true,
    opacity: 0.65,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const particles = new THREE.Points(pGeo, pMat);
  scene.add(particles);

  // Single-draw-call jade/gold pond fireflies (paused under prefers-reduced-motion)
  const ffCount = 40;
  const ffBase = new Float32Array(ffCount * 3);
  const ffPos = new Float32Array(ffCount * 3);
  const ffPhase = new Float32Array(ffCount);
  const ffRng = seededNoise(99217);
  for (let i = 0; i < ffCount; i++) {
    const ang = ffRng() * Math.PI * 2;
    const rad = 2.6 + ffRng() * 14.5;
    ffBase[i * 3] = Math.cos(ang) * rad;
    ffBase[i * 3 + 1] = 0.8 + ffRng() * 3.4;
    ffBase[i * 3 + 2] = Math.sin(ang) * rad;
    ffPos[i * 3] = ffBase[i * 3];
    ffPos[i * 3 + 1] = ffBase[i * 3 + 1];
    ffPos[i * 3 + 2] = ffBase[i * 3 + 2];
    ffPhase[i] = ffRng() * Math.PI * 2;
  }
  const ffGeo = new THREE.BufferGeometry();
  ffGeo.setAttribute('position', new THREE.BufferAttribute(ffPos, 3));
  const ffMat = new THREE.PointsMaterial({
    color: 0x9ef7d4,
    map: glowTex,
    size: 0.42,
    transparent: true,
    opacity: 0.78,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const fireflies = new THREE.Points(ffGeo, ffMat);
  scene.add(fireflies);

  function applyTheme(nextTheme) {
    curTheme = nextTheme === 'night' ? 'night' : 'light';
    pal = PALETTES[curTheme];
    scene.background = new THREE.Color(pal.skyHorizon);
    scene.fog.color.setHex(pal.fog);
    scene.fog.density = pal.fogDensity;
    obsidianMat.color.setHex(pal.obsidian);
    obsidianDarkMat.color.setHex(pal.obsidianDark);
    if (cliffs.wallMesh?.material?.color) cliffs.wallMesh.material.color.setHex(pal.obsidianDark);
    stoneMat.color.setHex(pal.stone);
    stoneDarkMat.color.setHex(pal.stoneDark);
    woodMat.color.setHex(pal.wood);
    roofMat.color.setHex(pal.roof);
    barkMat.color.setHex(pal.pineBark);
    needleMat.color.setHex(pal.pineNeedle);
    moonMesh.material.color.setHex(pal.moon);
    farMountains.material.color.setHex(pal.mountFar);
    midMountains.material.color.setHex(pal.mountMid);
    waterMat.uniforms.uDeepColor.value.setHex(pal.waterDeep);
    waterMat.uniforms.uShallowColor.value.setHex(pal.waterShallow);
    waterMat.uniforms.uJadeGlow.value.setHex(pal.waterJadeGlow);
    waterMat.uniforms.uMirrorColor.value.setHex(pal.waterMirror);
    hemi.color.setHex(pal.hemiSky);
    hemi.groundColor.setHex(pal.hemiGround);
    hemi.intensity = pal.hemiIntensity;
    keyLight.color.setHex(pal.keyColor);
    keyLight.intensity = pal.keyIntensity;
    rimLight.color.setHex(curTheme === 'night' ? 0x8ef2e0 : 0xdceee8);
    rimLight.intensity = curTheme === 'night' ? 1.15 : 0.65;
    pondGlowLight.color.setHex(pal.waterJadeGlow);
    pondGlowLight.intensity = curTheme === 'night' ? 3.2 : 1.6;
    lanternPaperMat.color.setHex(pal.lanternGlow);
    lanternPaperMat.emissive.setHex(pal.lanternEmissive);
    lanternPaperMat.emissiveIntensity = pal.lanternIntensity;
    mistMat.color.setHex(pal.mistColor);
    mistMat.opacity = pal.mistOpacity;
    pMat.color.setHex(pal.lanternGlow);
    for (const lt of lanternLights) {
      lt.color.setHex(pal.lanternGlow);
      lt.intensity = curTheme === 'night' ? 2.4 : 1.35;
    }
    onThemeApplied?.(curTheme, pal);
  }

  function setAtmospherePreset(mode = 'day') {
    const m = String(mode || 'day').toLowerCase();
    if (m === 'night') {
      applyTheme('night');
      scene.fog.density = 0.021;
      keyLight.color.setHex(0xcbe8f0);
      keyLight.intensity = 2.05;
      return;
    }
    if (m === 'dusk') {
      applyTheme('night');
      scene.fog.color.setHex(0x3a2538);
      scene.fog.density = 0.024;
      keyLight.color.setHex(0xffa970);
      keyLight.intensity = 2.35;
      hemi.color.setHex(0xf3b8a0);
      hemi.intensity = 1.05;
      return;
    }
    if (m === 'rain') {
      applyTheme('night');
      scene.fog.color.setHex(0x162932);
      scene.fog.density = 0.031;
      keyLight.color.setHex(0x9fc4d4);
      keyLight.intensity = 1.55;
      return;
    }
    applyTheme('light');
    scene.fog.density = 0.021;
  }

  function update(world) {
    if (!world) return;
    waterMat.uniforms.uRipple.value = world.atmosphere?.rippleIntensity ?? 0.18;
    waterMat.uniforms.uClarity.value = world.atmosphere?.pondClarity ?? 0.9;

    const aria = world.entities?.find((e) => e.id === 'aria');
    if (aria) {
      const expr = aria.state?.expression || 'idle';
      const baseJade = new THREE.Color(pal.waterJadeGlow);
      if (expr === 'working') {
        baseJade.lerp(new THREE.Color(0x3ad6e8), 0.35);
      } else if (expr === 'success') {
        baseJade.lerp(new THREE.Color(0x9ee08e), 0.32);
      } else if (expr === 'resting') {
        baseJade.lerp(new THREE.Color(0x1f6b73), 0.4);
      } else if (expr === 'sweating') {
        baseJade.lerp(new THREE.Color(0xd6a656), 0.35);
      }
      waterMat.uniforms.uJadeGlow.value.copy(baseJade);
      pondGlowLight.color.copy(baseJade);
      pondGlowLight.intensity = (curTheme === 'night' ? 3.2 : 1.6) * (expr === 'success' ? 1.25 : expr === 'resting' ? 0.72 : 1.0);
    }
  }

  function tick(dt, elapsed, currentWorld) {
    waterMat.uniforms.uTime.value = elapsed;

    // Gentle curling ink-wash mist drift
    if (!REDUCED_MOTION) {
      for (const m of mistLayers) {
        m.ang += m.speed * dt;
        m.sprite.position.x = Math.cos(m.ang) * m.rad;
        m.sprite.position.z = Math.sin(m.ang) * m.rad;
        m.sprite.position.y = m.baseY + Math.sin(elapsed * 0.38 + m.phase) * 0.22;
      }
    }

    // Faint golden parchment lanterns drifting quietly
    for (const l of lanternSet.lanterns) {
      if (!REDUCED_MOTION) {
        const swayX = Math.sin(elapsed * l.driftSpeed + l.phase) * (l.isRising ? 0.85 : 0.45);
        const swayZ = Math.cos(elapsed * l.driftSpeed * 0.8 + l.phase) * (l.isRising ? 0.85 : 0.45);
        let y = l.baseY;
        if (l.isRising) {
          y = 1.6 + ((l.baseY - 1.6 + elapsed * l.riseSpeed) % 18.5);
        } else {
          y = l.baseY + Math.sin(elapsed * 0.65 + l.phase) * 0.18;
        }
        l.mesh.position.set(l.baseX + swayX, y, l.baseZ + swayZ);
        l.mesh.rotation.y = elapsed * 0.12 + l.phase;
      }
      l.haloMat.opacity = (l.isRising ? 0.46 : 0.6) * (0.86 + 0.14 * Math.sin(elapsed * 1.4 + l.phase));
    }

    // Weather motes / rain & fireflies
    const isRain = currentWorld?.atmosphere?.weather === 'rain' || currentWorld?.atmosphere?.weather === 'storm';
    if (!REDUCED_MOTION) {
      const arr = pGeo.attributes.position.array;
      for (let i = 0; i < pCount; i++) {
        arr[i * 3 + 1] -= dt * (isRain ? 10.5 : 0.22);
        if (arr[i * 3 + 1] < 0.2) arr[i * 3 + 1] = 20.5;
      }
      pGeo.attributes.position.needsUpdate = true;

      const fArr = ffGeo.attributes.position.array;
      for (let i = 0; i < ffCount; i++) {
        const ph = ffPhase[i];
        fArr[i * 3] = ffBase[i * 3] + Math.sin(elapsed * 0.65 + ph) * 0.75;
        fArr[i * 3 + 1] = ffBase[i * 3 + 1] + Math.sin(elapsed * 1.15 + ph * 1.7) * 0.42;
        fArr[i * 3 + 2] = ffBase[i * 3 + 2] + Math.cos(elapsed * 0.58 + ph) * 0.75;
      }
      ffGeo.attributes.position.needsUpdate = true;
      ffMat.opacity = (curTheme === 'night' ? 0.85 : 0.42) * (0.78 + 0.22 * Math.sin(elapsed * 2.1));
    }
  }

  function setParticlesVisible(visible) {
    particles.visible = visible;
    fireflies.visible = visible;
  }

  return {
    name: 'atmosphere',
    getTheme: () => curTheme,
    getPalette: () => pal,
    applyTheme,
    setAtmospherePreset,
    setParticlesVisible,
    update,
    tick,
  };
}
