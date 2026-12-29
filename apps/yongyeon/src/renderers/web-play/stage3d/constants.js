// apps/yongyeon/src/renderers/web-play/stage3d/constants.js
// Shared constants, palettes, math helpers, and nameplate/disposal utilities for Yongyeon 3D stage.

import * as THREE from 'three';

export const REDUCED_MOTION =
  typeof window !== 'undefined' &&
  window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;

export const PALETTES = {
  light: {
    skyTop: 0xd5dfdb,
    skyHorizon: 0xe6eeea,
    fog: 0xd8e3df,
    fogDensity: 0.022,
    mountFar: 0x7e918d,
    mountMid: 0x4b5e5d,
    obsidian: 0x222b30,
    obsidianDark: 0x161e22,
    inkEdge: 0x12191c,
    waterDeep: 0x072627,
    waterShallow: 0x1d6c64,
    waterJadeGlow: 0x62d8b4,
    waterMirror: 0xe4f1ec,
    stone: 0x9aa6a1,
    stoneDark: 0x2e393c,
    wood: 0x3b2f28,
    roof: 0x1b262b,
    pineBark: 0x2e2622,
    pineNeedle: 0x213d37,
    moon: 0xfff8e6,
    hemiSky: 0xebf2ee,
    hemiGround: 0x243836,
    keyColor: 0xf6f2e4,
    keyIntensity: 2.35,
    hemiIntensity: 1.0,
    lanternGlow: 0xf3c96b,
    lanternEmissive: 0xd99b2e,
    lanternIntensity: 1.35,
    mistColor: 0xe5efec,
    mistOpacity: 0.34,
  },
  night: {
    skyTop: 0x0a161c,
    skyHorizon: 0x162e36,
    fog: 0x11252c,
    fogDensity: 0.022,
    mountFar: 0x1d343b,
    mountMid: 0x15282e,
    obsidian: 0x162229,
    obsidianDark: 0x0f181f,
    inkEdge: 0x4b777e,
    waterDeep: 0x041618,
    waterShallow: 0x115851,
    waterJadeGlow: 0x44ebb5,
    waterMirror: 0x9cded2,
    stone: 0x4d5e5f,
    stoneDark: 0x202d32,
    wood: 0x352924,
    roof: 0x16242a,
    pineBark: 0x292321,
    pineNeedle: 0x1c3a34,
    moon: 0xf9f0d2,
    hemiSky: 0x52828e,
    hemiGround: 0x122629,
    keyColor: 0xcbe8f0,
    keyIntensity: 2.1,
    hemiIntensity: 0.92,
    lanternGlow: 0xffcf6e,
    lanternEmissive: 0xf0a630,
    lanternIntensity: 2.45,
    mistColor: 0x527d84,
    mistOpacity: 0.22,
  },
};

export const ZONE_POS_3D = {
  pond: { x: 0, y: 0, z: 0, r: 4.1 },
  nest: { x: -11, y: 1.35, z: -9, r: 4.2 },
  archive: { x: 11, y: 1.5, z: -9, r: 4.2 },
  craft: { x: -12, y: 0.9, z: 7, r: 4.2 },
  observatory: { x: 12, y: 2.25, z: 7, r: 4.2 },
  courtyard: { x: 0, y: 0.52, z: 14.2, r: 3.9 },
};

export const CAMERA_PRESETS = {
  walk: null, // handled by grounded first-person controller
  overview: { pos: new THREE.Vector3(0, 19, 21.5), target: new THREE.Vector3(0, 1.1, 0.8) },
  pond: { pos: new THREE.Vector3(0, 8.2, 12.2), target: new THREE.Vector3(0, 0.3, 0) },
  courtyard: { pos: new THREE.Vector3(6.8, 5.6, 20.5), target: new THREE.Vector3(0, 1.0, 14) },
  follow: null, // dynamically computed from Aria's 3D position
};

export const WALK_CONSTANTS = {
  eyeHeight: 1.72,
  walkSpeed: 2.6,
  sprintSpeed: 3.8,
  maxRadius: 24.5,
  minPitch: -1.12,
  maxPitch: 0.96,
  bobVertAmp: 0.045,
  bobLatAmp: 0.015,
  bobFreq: 5.4,
  startPos: { x: 0, z: 10.6 },
  startYaw: 0,
  startPitch: -0.075,
  shoreRingRadius: 7.6,
};

export const COOP_BEACON_COORDS = {
  jade: { x: -3.4, z: -2.6, color: 0x44ebb5 },
  ink: { x: 3.4, z: -2.6, color: 0x60a5fa },
  gold: { x: -3.4, z: 2.6, color: 0xf3c96b },
  moon: { x: 3.4, z: 2.6, color: 0xc084fc },
};

export function shortestAngleDiff(from, to) {
  let d = ((to - from + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export function smoothFactor(rate, dt) {
  return 1 - Math.exp(-rate * dt);
}

export function seededNoise(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function addInkContours(mesh, color = 0x12191c, threshold = 26, opacity = 0.42) {
  const edges = new THREE.EdgesGeometry(mesh.geometry, threshold);
  const line = new THREE.LineSegments(
    edges,
    new THREE.LineBasicMaterial({ color, transparent: true, opacity })
  );
  mesh.add(line);
  return line;
}

export function createNameplateHelper() {
  const nameplateTextures = new Set();

  function drawNameplateCanvas(canvasEl, title, subtitle, accentColor = '#62d8b4') {
    const ctx = canvasEl.getContext('2d');
    const w = canvasEl.width;
    const h = canvasEl.height;
    ctx.clearRect(0, 0, w, h);

    // Rounded translucent ink pill
    const padX = 14;
    const padY = 12;
    const rx = 20;
    ctx.fillStyle = 'rgba(10, 20, 24, 0.78)';
    ctx.strokeStyle = accentColor;
    ctx.lineWidth = 3;
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') {
      ctx.roundRect(padX, padY, w - padX * 2, h - padY * 2, rx);
    } else {
      ctx.rect(padX, padY, w - padX * 2, h - padY * 2);
    }
    ctx.fill();
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#f2faf7';
    ctx.font = '700 26px "Malgun Gothic", sans-serif';
    ctx.fillText(String(title || '').slice(0, 22), w / 2, subtitle ? h * 0.39 : h * 0.5);
    if (subtitle) {
      ctx.fillStyle = accentColor;
      ctx.font = '500 18px "Malgun Gothic", sans-serif';
      ctx.fillText(String(subtitle || '').slice(0, 28), w / 2, h * 0.68);
    }
  }

  function createNameplateSprite(title, subtitle, accentColor = '#62d8b4', scaleX = 2.9, scaleY = 0.76) {
    const c = document.createElement('canvas');
    c.width = 420;
    c.height = 110;
    drawNameplateCanvas(c, title, subtitle, accentColor);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    nameplateTextures.add(tex);
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false });
    const sp = new THREE.Sprite(mat);
    sp.scale.set(scaleX * 0.68, scaleY * 0.68, 1);
    sp.userData = { canvas: c, tex, lastKey: `${title}|${subtitle}|${accentColor}` };
    return sp;
  }

  function updateNameplateSprite(sp, title, subtitle, accentColor = '#62d8b4') {
    const key = `${title}|${subtitle}|${accentColor}`;
    if (!sp?.userData?.canvas || sp.userData.lastKey === key) return;
    drawNameplateCanvas(sp.userData.canvas, title, subtitle, accentColor);
    sp.userData.tex.needsUpdate = true;
    sp.userData.lastKey = key;
  }

  function disposeObjectTree(root) {
    if (!root) return;
    root.traverse((obj) => {
      if (obj.userData?.tex) {
        nameplateTextures.delete(obj.userData.tex);
        try { obj.userData.tex.dispose(); } catch {}
      }
      if (obj.geometry) {
        try { obj.geometry.dispose(); } catch {}
      }
      if (obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m?.map && nameplateTextures.has(m.map)) {
            nameplateTextures.delete(m.map);
            try { m.map.dispose(); } catch {}
          }
          try { m?.dispose?.(); } catch {}
        }
      }
    });
  }

  function disposeAllTextures() {
    for (const tex of nameplateTextures) {
      try { tex.dispose(); } catch {}
    }
    nameplateTextures.clear();
  }

  return {
    createNameplateSprite,
    updateNameplateSprite,
    disposeObjectTree,
    disposeAllTextures,
  };
}
