// apps/yongyeon/src/renderers/web-play/stage3d/mod-layer.js
// Declarative Mod World Overlay (zones, bridges, props, NPCs, GLB assets) & interactive water ripples.

import * as THREE from 'three';
import { t, getLang } from '../i18n.js';
import { REDUCED_MOTION, WALK_CONSTANTS, COOP_BEACON_COORDS } from './constants.js';

function pickLoc(val, fallback) {
  if (!val) return fallback;
  if (typeof val === 'string') return val;
  return getLang() === 'en' ? (val.en || val.ko || fallback) : (val.ko || val.en || fallback);
}
import { sharedGlbLoader } from './glb-loader.js';

const MOD_PALETTES = {
  'jade-bamboo': { floor: 0x184852, trim: 0x2c6e73, accent: 0x62d8b4, light: 0x7be6c8, style: 'bamboo' },
  'bamboo-mist': { floor: 0x1b423f, trim: 0x326a5a, accent: 0x7ce3b0, light: 0x93f2c4, style: 'bamboo' },
  'moonlit-tea': { floor: 0x2c3645, trim: 0x5c4a38, accent: 0xf3c96b, light: 0xffd78c, style: 'tea' },
  'celestial-jade': { floor: 0x1c354c, trim: 0x3f6e86, accent: 0x7dd3fc, light: 0x93e1ff, style: 'academy' },
  'star-archive': { floor: 0x252d47, trim: 0x58537c, accent: 0xc4b5fd, light: 0xd8ccff, style: 'academy' },
  'observatory-gold': { floor: 0x2a2f3d, trim: 0x8f7141, accent: 0xfbbf24, light: 0xffd970, style: 'observatory' },
};

function getModVerbForObject(o) {
  return Array.isArray(o?.affordances) && o.affordances.includes('collect') ? 'collect' : 'interact';
}

function getModObjectIcon(o, isLit) {
  if (isLit) return '✨';
  switch (o?.kind) {
    case 'collectible': return '🍃';
    case 'tea_table': return '🍵';
    case 'wind_chime':
    case 'shrine_bell': return '🎐';
    case 'incense':
    case 'brazier': return '🪔';
    case 'astrolabe': return '🌐';
    case 'telescope': return '🔭';
    case 'lectern': return '📜';
    case 'seal_chest': return '🗝️';
    case 'stele':
    case 'altar': return '🪨';
    default: return '🕯️';
  }
}

export function createModLayer({ scene, nameplateHelper }) {
  const { createNameplateSprite, disposeObjectTree } = nameplateHelper;

  const modOverlayGroup = new THREE.Group();
  scene.add(modOverlayGroup);
  const modHitMeshes = [];
  const modAnimNodes = [];
  const modInteractAnchors = [];
  const modWalkSlabs = [];
  let lastModOverlaySig = '';

  const rippleGroup = new THREE.Group();
  scene.add(rippleGroup);
  const waterRipples = [];

  function spawnWaterRipple(x, z, colorHex = 0x62d8b4, maxScale = 2.6) {
    if (REDUCED_MOTION) return;
    if (waterRipples.length > 18) {
      const oldest = waterRipples.shift();
      rippleGroup.remove(oldest.mesh);
      oldest.geo.dispose();
      oldest.mat.dispose();
    }
    const geo = new THREE.RingGeometry(0.28, 0.36, 36);
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, -0.14, z);
    rippleGroup.add(mesh);
    waterRipples.push({ mesh, geo, mat, age: 0, duration: 1.35, maxScale, baseOpacity: 0.72 });
  }

  function pulseCoopBeacon(beaconId) {
    const b = COOP_BEACON_COORDS[beaconId];
    if (!b) return;
    spawnWaterRipple(b.x, b.z, b.color, 3.8);
    spawnWaterRipple(b.x, b.z, 0xffffff, 2.1);
  }

  function buildModPropMesh(o, isLit, modVerb, oIdx) {
    const g = new THREE.Group();
    const stoneMat = new THREE.MeshStandardMaterial({ color: 0x34464e, roughness: 0.8 });
    const darkWoodMat = new THREE.MeshStandardMaterial({ color: 0x4b3629, roughness: 0.72 });
    const brassMat = new THREE.MeshStandardMaterial({ color: 0xc99c4a, roughness: 0.35, metalness: 0.65 });
    const jadeMat = new THREE.MeshStandardMaterial({
      color: isLit ? 0x99f6e4 : 0x2f8f83,
      emissive: isLit ? 0x14b8a6 : 0x0f3d39,
      emissiveIntensity: isLit ? 0.65 : 0.2,
      roughness: 0.35,
    });
    const glowMat = new THREE.MeshStandardMaterial({
      color: isLit ? 0xfef08a : 0x62d8b4,
      emissive: isLit ? 0xf59e0b : 0x134e4a,
      emissiveIntensity: isLit ? 1.4 : 0.45,
      roughness: 0.25,
    });

    const tag = (mesh) => {
      mesh.userData = { modTargetId: o.id, modVerb };
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      modHitMeshes.push(mesh);
      return mesh;
    };

    if (o.kind === 'astrolabe') {
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.56, 0.58, 8), stoneMat);
      base.position.y = 0.29;
      g.add(tag(base));
      const r1 = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.045, 8, 28), brassMat);
      r1.position.y = 1.25;
      g.add(tag(r1));
      const r2 = new THREE.Mesh(new THREE.TorusGeometry(0.48, 0.036, 8, 24), jadeMat);
      r2.position.y = 1.25;
      r2.rotation.x = Math.PI / 3;
      g.add(tag(r2));
      const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.18, 1), glowMat);
      core.position.y = 1.25;
      g.add(tag(core));
      modAnimNodes.push({ kind: 'spin', mesh: r1, speed: isLit ? 0.9 : 0.3 });
      modAnimNodes.push({ kind: 'spinTilt', mesh: r2, speed: isLit ? -1.1 : -0.35 });
      modAnimNodes.push({ kind: 'orb', mesh: core, baseY: 1.25, phase: oIdx * 1.1 });
    } else if (o.kind === 'tea_table') {
      const top = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 0.72, 0.1, 8), darkWoodMat);
      top.position.y = 0.42;
      g.add(tag(top));
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.24, 0.38, 6), darkWoodMat);
      leg.position.y = 0.19;
      g.add(leg);
      const pot = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 10), jadeMat);
      pot.position.set(0, 0.59, 0);
      g.add(tag(pot));
      for (const side of [-0.28, 0.28]) {
        const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.05, 0.09, 8), glowMat);
        cup.position.set(side, 0.51, 0.14);
        g.add(cup);
      }
    } else if (o.kind === 'wind_chime' || o.kind === 'shrine_bell') {
      for (const side of [-0.42, 0.42]) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.07, 1.85, 6), darkWoodMat);
        post.position.set(side, 0.925, 0);
        g.add(post);
      }
      const beam = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.11, 0.14), darkWoodMat);
      beam.position.y = 1.82;
      g.add(beam);
      const bell = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.22, 0.42, 10), isLit ? glowMat : brassMat);
      bell.position.y = 1.38;
      g.add(tag(bell));
      modAnimNodes.push({ kind: 'sway', mesh: bell, phase: oIdx * 1.4, amp: isLit ? 0.18 : 0.06 });
    } else if (o.kind === 'incense' || o.kind === 'brazier') {
      const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.24, 0.44, 8), brassMat);
      bowl.position.y = 0.52;
      g.add(tag(bowl));
      const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.22, 0.34, 6), stoneMat);
      ped.position.y = 0.17;
      g.add(ped);
      const ember = new THREE.Mesh(new THREE.OctahedronGeometry(0.2, 1), glowMat);
      ember.position.y = 0.88;
      g.add(tag(ember));
      modAnimNodes.push({ kind: 'orb', mesh: ember, baseY: 0.88, phase: oIdx * 0.9 });
    } else if (o.kind === 'telescope') {
      const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.34, 1.05, 6), stoneMat);
      ped.position.y = 0.525;
      g.add(ped);
      const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.14, 1.15, 10), brassMat);
      tube.position.set(0, 1.28, 0.12);
      tube.rotation.x = Math.PI * 0.32;
      g.add(tag(tube));
      const lens = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 8), glowMat);
      lens.position.set(0, 1.56, 0.58);
      g.add(tag(lens));
    } else if (o.kind === 'lectern') {
      const stand = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.92, 0.32), darkWoodMat);
      stand.position.y = 0.46;
      g.add(tag(stand));
      const desk = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.08, 0.52), darkWoodMat);
      desk.position.y = 0.98;
      desk.rotation.x = -0.38;
      g.add(tag(desk));
      const book = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.05, 0.32), isLit ? glowMat : jadeMat);
      book.position.set(0, 1.04, 0.02);
      book.rotation.x = -0.38;
      g.add(tag(book));
    } else if (o.kind === 'stele' || o.kind === 'altar') {
      const base = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.24, 0.58), stoneMat);
      base.position.y = 0.12;
      g.add(base);
      const slab = new THREE.Mesh(new THREE.BoxGeometry(0.68, 1.48, 0.22), stoneMat);
      slab.position.y = 0.96;
      g.add(tag(slab));
      const glyph = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.88, 0.25), glowMat);
      glyph.position.y = 1.0;
      g.add(tag(glyph));
    } else if (o.kind === 'seal_chest') {
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.48, 0.52), darkWoodMat);
      box.position.y = 0.24;
      g.add(tag(box));
      const band = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.1, 0.56), brassMat);
      band.position.y = 0.42;
      g.add(band);
      const seal = new THREE.Mesh(new THREE.OctahedronGeometry(0.12, 0), glowMat);
      seal.position.set(0, 0.42, 0.28);
      g.add(tag(seal));
    } else if (o.kind === 'collectible') {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.035, 8, 20), jadeMat);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = 0.18;
      g.add(ring);
      const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.26, 0), glowMat);
      gem.position.y = 0.92;
      g.add(tag(gem));
      modAnimNodes.push({ kind: 'orb', mesh: gem, baseY: 0.92, phase: oIdx * 1.25 });
    } else {
      const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.34, 0.22, 6), stoneMat);
      foot.position.y = 0.11;
      g.add(foot);
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, 0.88, 6), stoneMat);
      shaft.position.y = 0.64;
      g.add(tag(shaft));
      const chamber = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.34, 6), glowMat);
      chamber.position.y = 1.24;
      g.add(tag(chamber));
      const roof = new THREE.Mesh(new THREE.ConeGeometry(0.46, 0.32, 6), stoneMat);
      roof.position.y = 1.56;
      g.add(tag(roof));
      modAnimNodes.push({ kind: 'orb', mesh: chamber, baseY: 1.24, phase: oIdx * 1.3 });
    }
    return g;
  }

  function buildModNpcFigure(n, nIdx) {
    const robeColors = {
      gemini: 0x2dd4bf,
      aria: 0x7dd3fc,
      claude: 0xc9a684,
      codex: 0x93c5fd,
      deepseek: 0x60a5fa,
    };
    const robeColor = robeColors[n.avatarArchetype] || 0x4fd1c5;
    const g = new THREE.Group();
    const robe = new THREE.Mesh(
      new THREE.ConeGeometry(0.36, 1.02, 10),
      new THREE.MeshStandardMaterial({ color: robeColor, emissive: robeColor, emissiveIntensity: 0.18, roughness: 0.65 })
    );
    robe.position.y = 0.54;
    robe.castShadow = true;
    robe.userData = { modTargetId: n.id, modVerb: 'talk' };
    g.add(robe);
    const sash = new THREE.Mesh(
      new THREE.TorusGeometry(0.2, 0.045, 8, 16),
      new THREE.MeshStandardMaterial({ color: 0xf3c96b, roughness: 0.4, metalness: 0.4 })
    );
    sash.rotation.x = Math.PI / 2;
    sash.position.y = 0.78;
    g.add(sash);
    const head = new THREE.Mesh(
      new THREE.SphereGeometry(0.22, 12, 10),
      new THREE.MeshStandardMaterial({ color: 0xfde6d8, roughness: 0.7 })
    );
    head.position.y = 1.2;
    head.castShadow = true;
    head.userData = { modTargetId: n.id, modVerb: 'talk' };
    g.add(head);
    const halo = new THREE.Mesh(
      new THREE.TorusGeometry(0.3, 0.02, 6, 20),
      new THREE.MeshBasicMaterial({ color: robeColor, transparent: true, opacity: 0.65 })
    );
    halo.rotation.x = Math.PI / 2;
    halo.position.y = 1.5;
    g.add(halo);
    modHitMeshes.push(robe, head);
    modAnimNodes.push({ kind: 'npc', mesh: g, baseY: g.position.y, phase: nIdx * 1.7 + 0.5 });
    return g;
  }

  function addSteppingBridge(ax, az, ay, bx, bz, by, color = 0x2a4a50) {
    const dist = Math.hypot(bx - ax, bz - az);
    if (dist < 1.2) return;
    const steps = Math.max(2, Math.min(8, Math.round(dist / 1.9)));
    for (let s = 1; s <= steps; s++) {
      const frac = s / (steps + 1);
      const sx = THREE.MathUtils.lerp(ax, bx, frac);
      const sz = THREE.MathUtils.lerp(az, bz, frac);
      const sy = THREE.MathUtils.lerp(ay, by, frac);
      const slab = new THREE.Mesh(
        new THREE.CylinderGeometry(0.68, 0.78, 0.16, 7),
        new THREE.MeshStandardMaterial({ color, roughness: 0.82 })
      );
      slab.position.set(sx, sy - 0.06, sz);
      slab.receiveShadow = true;
      modOverlayGroup.add(slab);
      modWalkSlabs.push({ x: sx, z: sz, r: 0.85, y: sy + 0.04 });
    }
  }

  function syncModOverlay(modOverlay) {
    const sig = JSON.stringify({
      z: (modOverlay?.zones || []).map((z) => [z.id, z.visited, z.radius || 2.9]),
      o: (modOverlay?.objects || []).map((o) => [o.id, Boolean(o.state?.lit), o.state?.count || 0, o.meshAssetUrl || null]),
      n: (modOverlay?.npcs || []).map((n) => [n.id, n.state?.count || 0, n.pos3d?.x ?? null]),
      p: (modOverlay?.disabledPlaceholders || []).map((p) => [p.modId, p.completedQuests, p.inventoryCount]),
    });
    if (sig === lastModOverlaySig) return;
    lastModOverlaySig = sig;

    while (modOverlayGroup.children.length > 0) {
      const ch = modOverlayGroup.children[0];
      modOverlayGroup.remove(ch);
      disposeObjectTree(ch);
    }
    modHitMeshes.length = 0;
    modAnimNodes.length = 0;
    modInteractAnchors.length = 0;
    modWalkSlabs.length = 0;
    if (!modOverlay) return;

    const zoneMap = new Map();
    for (const z of modOverlay.zones || []) {
      const zp = z.pos3d || { x: 16, y: 0.4, z: -12 };
      const zr = Number(z.radius) || 2.9;
      const pal = MOD_PALETTES[z.ambient?.palette] || MOD_PALETTES['jade-bamboo'];
      zoneMap.set(z.id, { z, pos: zp, radius: zr, pal });

      const plat = new THREE.Mesh(
        new THREE.CylinderGeometry(zr, zr + 0.34, 0.38, 12),
        new THREE.MeshStandardMaterial({ color: pal.floor, roughness: 0.72, metalness: 0.14 })
      );
      plat.position.set(zp.x, zp.y, zp.z);
      plat.receiveShadow = true;
      plat.userData = { modZoneId: z.id };
      modOverlayGroup.add(plat);
      modHitMeshes.push(plat);
      modWalkSlabs.push({ x: zp.x, z: zp.z, r: zr + 0.25, y: zp.y + 0.19 });

      const ring = new THREE.Mesh(
        new THREE.RingGeometry(zr - 0.18, zr + 0.12, 36),
        new THREE.MeshBasicMaterial({ color: z.visited ? 0xf3c96b : pal.accent, side: THREE.DoubleSide, transparent: true, opacity: 0.62 })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(zp.x, zp.y + 0.21, zp.z);
      modOverlayGroup.add(ring);

      const decorCount = pal.style === 'bamboo' ? 7 : 6;
      for (let d = 0; d < decorCount; d++) {
        const ang = -Math.PI * 0.85 + (d / Math.max(1, decorCount - 1)) * Math.PI * 1.1;
        const dx = zp.x + Math.cos(ang) * (zr - 0.32);
        const dz = zp.z + Math.sin(ang) * (zr - 0.32);
        if (pal.style === 'bamboo') {
          const h = 2.6 + (d % 3) * 0.7;
          const stalk = new THREE.Mesh(
            new THREE.CylinderGeometry(0.06, 0.085, h, 6),
            new THREE.MeshStandardMaterial({ color: d % 2 ? 0x3b7d5b : 0x2d664d, roughness: 0.72 })
          );
          stalk.position.set(dx, zp.y + 0.18 + h * 0.5, dz);
          modOverlayGroup.add(stalk);
        } else {
          const post = new THREE.Mesh(
            new THREE.CylinderGeometry(0.09, 0.12, pal.style === 'tea' ? 1.5 : 1.15, 6),
            new THREE.MeshStandardMaterial({ color: pal.trim, roughness: 0.65 })
          );
          post.position.set(dx, zp.y + (pal.style === 'tea' ? 0.92 : 0.74), dz);
          modOverlayGroup.add(post);
          if (d % 2 === 0) {
            const capGlow = new THREE.Mesh(
              new THREE.SphereGeometry(0.11, 8, 8),
              new THREE.MeshBasicMaterial({ color: pal.accent })
            );
            capGlow.position.set(dx, zp.y + (pal.style === 'tea' ? 1.72 : 1.38), dz);
            modOverlayGroup.add(capGlow);
          }
        }
      }

      if (pal.style === 'observatory' || pal.style === 'academy') {
        const skyRing = new THREE.Mesh(
          new THREE.TorusGeometry(zr * 0.68, 0.035, 6, 36),
          new THREE.MeshBasicMaterial({ color: pal.accent, transparent: true, opacity: 0.32 })
        );
        skyRing.rotation.x = Math.PI / 2;
        skyRing.position.set(zp.x, zp.y + 3.2, zp.z);
        modOverlayGroup.add(skyRing);
        modAnimNodes.push({ kind: 'spin', mesh: skyRing, speed: 0.12 });
      }

      const ptLight = new THREE.PointLight(pal.light, z.visited ? 1.8 : 1.1, zr * 2.8, 1.5);
      ptLight.position.set(zp.x, zp.y + 2.4, zp.z);
      modOverlayGroup.add(ptLight);

      const plate = createNameplateSprite(`🏮 ${pickLoc(z.name, z.id)}`, z.visited ? t('stage3d.mod.visited') : t('stage3d.mod.zone'), '#' + pal.accent.toString(16).padStart(6, '0'), 2.7, 0.62);
      plate.position.set(zp.x, zp.y + 2.85, zp.z);
      modOverlayGroup.add(plate);
    }

    const bridgedPairs = new Set();
    for (const [id, info] of zoneMap.entries()) {
      const { z, pos: zp, radius: zr, pal } = info;
      for (const adj of z.adjacent || []) {
        if (adj === 'pond') {
          const distZ = Math.hypot(zp.x, zp.z);
          if (distZ > WALK_CONSTANTS.shoreRingRadius + zr * 0.8) {
            const startR = WALK_CONSTANTS.shoreRingRadius + 0.4;
            const endR = distZ - zr - 0.15;
            addSteppingBridge(
              (zp.x / distZ) * startR, (zp.z / distZ) * startR, 0.14,
              (zp.x / distZ) * endR, (zp.z / distZ) * endR, zp.y + 0.04,
              pal.trim
            );
          }
        } else if (zoneMap.has(adj)) {
          const key = id < adj ? `${id}|${adj}` : `${adj}|${id}`;
          if (bridgedPairs.has(key)) continue;
          bridgedPairs.add(key);
          const other = zoneMap.get(adj);
          const dx = other.pos.x - zp.x;
          const dz = other.pos.z - zp.z;
          const d = Math.hypot(dx, dz) || 1;
          addSteppingBridge(
            zp.x + (dx / d) * (zr + 0.1), zp.z + (dz / d) * (zr + 0.1), zp.y + 0.04,
            other.pos.x - (dx / d) * (other.radius + 0.1), other.pos.z - (dz / d) * (other.radius + 0.1), other.pos.y + 0.04,
            pal.trim
          );
        }
      }
    }

    const overlayEpoch = sig;
    (modOverlay.objects || []).forEach((o, oIdx) => {
      const zInfo = zoneMap.get(o.zoneId);
      const fallback = zInfo?.pos || { x: 16, y: 0.4, z: -12 };
      const op = o.pos3d || { x: fallback.x + 1.1, y: fallback.y, z: fallback.z + 0.8 };
      const isLit = Boolean(o.state?.lit);
      const modVerb = getModVerbForObject(o);
      const icon = getModObjectIcon(o, isLit);
      const group = new THREE.Group();
      group.position.set(op.x, op.y + 0.2, op.z);
      const fallbackGroup = buildModPropMesh(o, isLit, modVerb, oIdx);
      group.add(fallbackGroup);
      modInteractAnchors.push({
        targetId: o.id,
        verb: modVerb,
        zoneId: o.zoneId,
        x: op.x,
        z: op.z,
        label: `[E] ${icon} ${o.title?.ko || o.id}`,
      });

      if (o.meshAssetUrl && sharedGlbLoader) {
        sharedGlbLoader.load(
          o.meshAssetUrl,
          (gltf) => {
            if (lastModOverlaySig !== overlayEpoch || !gltf?.scene) return;
            const model = gltf.scene;
            const box = new THREE.Box3().setFromObject(model);
            const size = new THREE.Vector3();
            box.getSize(size);
            const maxDim = Math.max(size.x, size.y, size.z, 0.001);
            const scale = 1.4 / maxDim;
            model.scale.setScalar(scale);
            const scaledBox = new THREE.Box3().setFromObject(model);
            model.position.y -= scaledBox.min.y;
            model.traverse((node) => {
              if (node.isMesh) {
                node.castShadow = true;
                node.receiveShadow = true;
                node.userData = { modTargetId: o.id, modVerb };
                modHitMeshes.push(node);
              }
            });
            fallbackGroup.visible = false;
            group.add(model);
          },
          undefined,
          () => {}
        );
      }

      const sub = isLit ? (modVerb === 'collect' ? t('stage3d.mod.collected') : t('stage3d.mod.activated')) : modVerb === 'collect' ? t('stage3d.mod.clickCollect') : t('stage3d.mod.clickInteract');
      const plate = createNameplateSprite(`${icon} ${o.title?.ko || o.id}`, sub, isLit ? '#f3c96b' : '#7dd3fc', 2.35, 0.54);
      plate.position.y = 2.05;
      group.add(plate);
      modOverlayGroup.add(group);
    });

    (modOverlay.npcs || []).forEach((n, nIdx) => {
      const zInfo = zoneMap.get(n.zoneId);
      const zp = zInfo?.pos || { x: 16, y: 0.4, z: -12 };
      const np = n.pos3d || { x: zp.x - 1.3, y: zp.y, z: zp.z + 1.0 };
      const group = new THREE.Group();
      group.position.set(np.x, np.y + 0.2, np.z);
      const figure = buildModNpcFigure(n, nIdx);
      group.add(figure);
      modInteractAnchors.push({
        targetId: n.id,
        verb: 'talk',
        zoneId: n.zoneId,
        x: np.x,
        z: np.z,
        label: t('stage3d.mod.talkPrompt', { name: pickLoc(n.name, n.id) }),
      });
      const plate = createNameplateSprite(`💬 ${pickLoc(n.name, n.id)}`, t('stage3d.mod.clickTalk'), '#a6f4dc', 2.4, 0.56);
      plate.position.y = 1.98;
      group.add(plate);
      modOverlayGroup.add(group);
    });

    (modOverlay.disabledPlaceholders || []).forEach((ph, idx) => {
      const stone = new THREE.Mesh(
        new THREE.CylinderGeometry(0.45, 0.55, 0.9, 6),
        new THREE.MeshStandardMaterial({ color: 0x64748b, transparent: true, opacity: 0.55 })
      );
      stone.position.set(16 + idx * 2.5, 0.6, -12);
      modOverlayGroup.add(stone);
      const plate = createNameplateSprite(`⏸️ ${pickLoc(ph.title, ph.modId)}`, t('stage3d.mod.disabledPlaceholder'), '#94a3b8', 2.8, 0.62);
      plate.position.set(16 + idx * 2.5, 1.75, -12);
      modOverlayGroup.add(plate);
    });
  }

  function update(world) {
    if (!world) return;
    syncModOverlay(world.modOverlay || null);
  }

  function tick(dt, elapsed) {
    if (!REDUCED_MOTION) {
      for (const node of modAnimNodes) {
        if (!node.mesh?.parent) continue;
        if (node.kind === 'orb') {
          node.mesh.rotation.y += dt * 1.15;
          node.mesh.position.y = node.baseY + Math.sin(elapsed * 2.1 + node.phase) * 0.08;
        } else if (node.kind === 'npc') {
          node.mesh.position.y = node.baseY + Math.sin(elapsed * 1.85 + node.phase) * 0.06;
        } else if (node.kind === 'spin') {
          node.mesh.rotation.z += dt * (node.speed || 0.4);
          node.mesh.rotation.y += dt * (node.speed || 0.4) * 0.6;
        } else if (node.kind === 'spinTilt') {
          node.mesh.rotation.x += dt * (node.speed || -0.5) * 0.7;
          node.mesh.rotation.y += dt * (node.speed || -0.5);
        } else if (node.kind === 'sway') {
          node.mesh.rotation.z = Math.sin(elapsed * 1.9 + node.phase) * (node.amp || 0.1);
        }
      }
    }

    for (let i = waterRipples.length - 1; i >= 0; i--) {
      const r = waterRipples[i];
      r.age += dt;
      const p = r.age / r.duration;
      if (p >= 1) {
        rippleGroup.remove(r.mesh);
        r.geo.dispose();
        r.mat.dispose();
        waterRipples.splice(i, 1);
      } else {
        const s = 0.35 + p * r.maxScale;
        r.mesh.scale.set(s, s, 1);
        r.mat.opacity = (1 - p) * (1 - p) * r.baseOpacity;
      }
    }
  }

  return {
    name: 'mods',
    update,
    tick,
    spawnWaterRipple,
    pulseCoopBeacon,
    getModHitMeshes: () => modHitMeshes,
    getModInteractAnchors: () => modInteractAnchors,
    getModWalkSlabs: () => modWalkSlabs,
  };
}
