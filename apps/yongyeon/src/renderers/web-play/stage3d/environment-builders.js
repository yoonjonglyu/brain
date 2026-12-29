// apps/yongyeon/src/renderers/web-play/stage3d/environment-builders.js
// Sanctuary world assembly for the East Asian Ink-Wash Yongyeon Sanctuary.
// Pure procedural geometry/texture builders live in ./terrain-builders.js.

import * as THREE from 'three';
import { ZONE_POS_3D, addInkContours } from './constants.js';
import { loadGlbTemplate, upgradeGroupWithGlb } from './glb-loader.js';
import {
  createMistCanvasTexture,
  createLanternGlowTexture,
  makeZonePlatform,
  makePavilion,
  makeGnarledPine,
  buildObsidianCliffs,
  makeMountainRing,
  createWaterShaderMaterial,
  buildSteppingPaths,
  buildParchmentLanterns,
} from './terrain-builders.js';

export { createMistCanvasTexture, createLanternGlowTexture, buildParchmentLanterns };

// Assemble the static sanctuary terrain, water, lotus, lanterns, 6 zone landmarks, and pine trees
export function buildSanctuaryWorld({ scene, pal, materials }) {
  const {
    obsidianMat, obsidianDarkMat, stoneMat, stoneDarkMat,
    woodMat, roofMat, barkMat, needleMat, goldMat, lanternPaperMat,
  } = materials;

  const moonMesh = new THREE.Mesh(
    new THREE.CircleGeometry(4.4, 32),
    new THREE.MeshBasicMaterial({ color: pal.moon, fog: false })
  );
  moonMesh.position.set(16, 25, -48);
  moonMesh.lookAt(0, 4, 0);
  scene.add(moonMesh);

  const farMountains = makeMountainRing(62, 16, 18, 44, pal.mountFar, 0.86, 1.3);
  const midMountains = makeMountainRing(44, 11, 14, 38, pal.mountMid, 0.92, 2.9);
  scene.add(farMountains, midMountains);

  const cliffs = buildObsidianCliffs(obsidianMat, obsidianDarkMat, pal.inkEdge);
  scene.add(cliffs.group);

  const waterMat = createWaterShaderMaterial(pal);
  const waterMesh = new THREE.Mesh(new THREE.CircleGeometry(30, 72), waterMat);
  waterMesh.rotation.x = -Math.PI / 2;
  waterMesh.position.y = -0.18;
  waterMesh.receiveShadow = true;
  scene.add(waterMesh);

  // Floating lotus flowers near pond center
  const padMat = new THREE.MeshStandardMaterial({ color: 0x265c52, roughness: 0.82 });
  const petalMat = new THREE.MeshStandardMaterial({ color: 0xf1e2e4, roughness: 0.65, emissive: 0x201015, emissiveIntensity: 0.14 });
  const lotusCoords = [[-2.75, 4.45], [2.75, 4.35], [-5.25, -0.65], [5.25, -0.65], [-0.45, -4.65], [2.25, -5.05]];
  lotusCoords.forEach(([lx, lz], idx) => {
    const lotusGroup = new THREE.Group();
    lotusGroup.position.set(lx, -0.14, lz);
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 0.7, 0.05, 12), padMat);
    pad.position.set(0, 0.04, 0);
    lotusGroup.add(pad);
    const bloom = new THREE.Mesh(new THREE.ConeGeometry(0.3, 0.35, 6), petalMat);
    bloom.rotation.x = Math.PI;
    bloom.position.set(0, 0.26, 0);
    lotusGroup.add(bloom);
    upgradeGroupWithGlb(lotusGroup, '/models/lotus.glb', { scale: 0.88 + (idx % 3) * 0.12, rotY: idx * 1.15 });
    scene.add(lotusGroup);
  });

  // 4 sentinel granite stone lanterns framing the Iljumun gate & courtyard approach
  const stoneLanternCoords = [
    [-2.35, 0.12, 7.6],
    [2.35, 0.12, 7.6],
    [-2.15, 0.16, 12.8],
    [2.15, 0.16, 12.8],
  ];
  stoneLanternCoords.forEach(([sx, sy, sz], idx) => {
    const slGroup = new THREE.Group();
    slGroup.position.set(sx, sy, sz);
    const fallbackShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.24, 1.4, 6), stoneMat);
    fallbackShaft.position.y = 0.7;
    slGroup.add(fallbackShaft);
    const fallbackGlow = new THREE.Mesh(new THREE.OctahedronGeometry(0.16, 0), lanternPaperMat);
    fallbackGlow.position.y = 1.25;
    slGroup.add(fallbackGlow);
    upgradeGroupWithGlb(slGroup, '/models/stone_lantern.glb', { scale: 0.96, rotY: idx % 2 === 0 ? 0.3 : -0.3 });
    scene.add(slGroup);
  });

  const paths = buildSteppingPaths(stoneMat, stoneDarkMat, woodMat, pal.inkEdge);
  scene.add(paths.group);

  // 6 sanctuary zone platforms & landmarks
  const zoneRings = new Map();
  const hitMeshes = [];
  let armillaryGroup = null;
  let cronBellPivot = null;
  const relicsGroup = new THREE.Group();
  const lanternLights = [];
  let currentRelicCount = 0;

  for (const [id, p] of Object.entries(ZONE_POS_3D)) {
    const grp = id === 'pond' ? new THREE.Group() : makeZonePlatform(p, p.r, p.y, stoneMat, stoneDarkMat, pal.inkEdge);
    if (id === 'pond') grp.position.set(0, 0, 0);
    grp.userData.zoneId = id;
    scene.add(grp);

    const ring = new THREE.Mesh(
      new THREE.RingGeometry(p.r * 0.92, p.r * 1.04, 36),
      new THREE.MeshBasicMaterial({ color: 0x62d8b4, side: THREE.DoubleSide, transparent: true, opacity: 0.14 })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(p.x, id === 'pond' ? -0.11 : p.y + 0.12, p.z);
    scene.add(ring);
    zoneRings.set(id, ring);

    const hit = new THREE.Mesh(
      new THREE.CylinderGeometry(p.r * 1.08, p.r * 1.08, 4.4, 10),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    hit.position.set(p.x, Math.max(0.5, p.y) + 1.2, p.z);
    hit.userData.zoneId = id;
    hitMeshes.push(hit);
    scene.add(hit);

    if (id === 'nest') {
      const pav = makePavilion(roofMat, woodMat, lanternPaperMat, pal.inkEdge, 0.86);
      pav.group.position.set(0, p.y, 0);
      upgradeGroupWithGlb(pav.group, '/models/pavilion.glb', { scale: 0.86 });
      grp.add(pav.group);
      const lt = new THREE.PointLight(pal.lanternGlow, 1.5, 13);
      lt.position.set(p.x, p.y + 2.1, p.z);
      scene.add(lt);
      lanternLights.push(lt);
    } else if (id === 'archive') {
      const pav = makePavilion(roofMat, woodMat, lanternPaperMat, pal.inkEdge, 0.96);
      pav.group.position.set(0, p.y, 0);
      upgradeGroupWithGlb(pav.group, '/models/pavilion.glb', { scale: 0.96 });
      grp.add(pav.group);
      const scrollRackGroup = new THREE.Group();
      scrollRackGroup.position.set(0, p.y + 0.36, -0.82);
      const rackFallback = new THREE.Mesh(new THREE.BoxGeometry(1.15, 1.25, 0.32), woodMat);
      rackFallback.position.y = 0.625;
      scrollRackGroup.add(rackFallback);
      upgradeGroupWithGlb(scrollRackGroup, '/models/scroll_rack.glb', { scale: 0.78 });
      grp.add(scrollRackGroup);
      const lt = new THREE.PointLight(pal.lanternGlow, 1.55, 14);
      lt.position.set(p.x, p.y + 2.3, p.z);
      scene.add(lt);
      lanternLights.push(lt);
    } else if (id === 'craft') {
      const pav = makePavilion(roofMat, woodMat, lanternPaperMat, pal.inkEdge, 0.9);
      pav.group.position.set(0, p.y, 0);
      upgradeGroupWithGlb(pav.group, '/models/pavilion.glb', { scale: 0.9 });
      grp.add(pav.group);
      const benchGroup = new THREE.Group();
      benchGroup.position.set(0, p.y + 0.08, 1.3);
      const bench = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.55, 0.85), woodMat);
      bench.position.set(0, 0.27, 0);
      bench.castShadow = true;
      benchGroup.add(bench);
      upgradeGroupWithGlb(benchGroup, '/models/craft_bench.glb', { scale: 0.95 });
      grp.add(benchGroup);
      relicsGroup.position.set(p.x, p.y + 1.35, p.z);
      scene.add(relicsGroup);
      const lt = new THREE.PointLight(pal.lanternGlow, 1.5, 13);
      lt.position.set(p.x, p.y + 2.2, p.z);
      scene.add(lt);
      lanternLights.push(lt);
    } else if (id === 'observatory') {
      armillaryGroup = new THREE.Group();
      armillaryGroup.position.set(0, p.y + 2.2, 0);
      for (let k = 0; k < 3; k++) {
        const torus = new THREE.Mesh(new THREE.TorusGeometry(1.22 - k * 0.14, 0.055, 8, 36), goldMat);
        torus.rotation.set(k * 0.9, k * 0.65, 0);
        armillaryGroup.add(torus);
      }
      armillaryGroup.add(new THREE.Mesh(new THREE.OctahedronGeometry(0.28, 0), lanternPaperMat));
      grp.add(armillaryGroup);
      upgradeGroupWithGlb(armillaryGroup, '/models/armillary.glb', { scale: 1.0, yOffset: -1.95 });

      const bellTowerGroup = new THREE.Group();
      bellTowerGroup.position.set(-1.95, p.y, 1.35);
      cronBellPivot = new THREE.Group();
      cronBellPivot.position.set(-1.95, p.y + 2.30, 1.35);
      const standBar = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.18, 0.25), woodMat);
      standBar.position.set(0, 2.42, 0);
      const sL = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 2.4, 6), woodMat);
      sL.position.set(-0.6, 1.2, 0);
      const sR = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 2.4, 6), woodMat);
      sR.position.set(0.6, 1.2, 0);
      bellTowerGroup.add(standBar, sL, sR);
      const bell = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.56, 1.05, 16), goldMat);
      bell.position.y = -0.78;
      bell.castShadow = true;
      cronBellPivot.add(bell);
      grp.add(bellTowerGroup, cronBellPivot);
      loadGlbTemplate('/models/bell_tower.glb').then((tpl) => {
        if (!tpl) return;
        const inst = tpl.clone(true);
        const bellNode = inst.getObjectByName('BellBody');
        if (bellNode) {
          bellNode.parent?.remove(bellNode);
          bellNode.position.set(0, 0, 0);
          while (cronBellPivot.children.length > 0) cronBellPivot.remove(cronBellPivot.children[0]);
          cronBellPivot.add(bellNode);
        }
        while (bellTowerGroup.children.length > 0) bellTowerGroup.remove(bellTowerGroup.children[0]);
        bellTowerGroup.add(inst);
      });
    } else if (id === 'pond') {
      const mirrorGroup = new THREE.Group();
      mirrorGroup.position.set(0, -0.08, 0);
      const mirrorStone = new THREE.Mesh(new THREE.DodecahedronGeometry(1.08, 0), stoneDarkMat);
      mirrorStone.scale.set(1.38, 0.44, 1.2);
      mirrorStone.position.set(0, 0.14, 0);
      mirrorStone.receiveShadow = true;
      addInkContours(mirrorStone, pal.inkEdge, 22, 0.5);
      mirrorGroup.add(mirrorStone);
      upgradeGroupWithGlb(mirrorGroup, '/models/mirror_stone.glb', { scale: 1.0 });
      grp.add(mirrorGroup);
    } else if (id === 'courtyard') {
      const teaGroup = new THREE.Group();
      teaGroup.position.set(0, p.y + 0.08, 0);
      const teaTable = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 0.85, 0.36, 8), woodMat);
      teaTable.position.set(0, 0.2, 0);
      addInkContours(teaTable, pal.inkEdge, 24, 0.45);
      teaGroup.add(teaTable);
      const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.11, 0.18, 10), stoneMat);
      cup.position.set(0.28, 0.46, 0.1);
      teaGroup.add(cup);
      const guestbook = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.08, 0.72), lanternPaperMat);
      guestbook.position.set(-0.35, 0.42, -0.15);
      teaGroup.add(guestbook);
      upgradeGroupWithGlb(teaGroup, '/models/tea_set.glb', { scale: 1.0 });
      grp.add(teaGroup);
    }
  }

  // Gnarled pine trees along banks and perched obsidian cliff ledges
  const bankPines = [
    { x: -13.6, y: 1.25, z: -10.8, s: 1.22, lean: 1, seed: 1 },
    { x: 13.8, y: 1.4, z: -10.5, s: 1.15, lean: -1, seed: 2 },
    { x: -14.8, y: 0.82, z: 8.6, s: 1.08, lean: 1, seed: 3 },
    { x: -6.2, y: 0.05, z: 12.2, s: 1.1, lean: 1, seed: 4 },
    { x: 6.4, y: 0.08, z: 11.8, s: 1.0, lean: -1, seed: 5 },
  ];
  for (const bp of bankPines) {
    const pine = makeGnarledPine(barkMat, needleMat, pal.inkEdge, bp.s, bp.lean, bp.seed);
    pine.position.set(bp.x, bp.y, bp.z);
    upgradeGroupWithGlb(pine, '/models/pine.glb', { scale: bp.s, rotY: bp.lean < 0 ? Math.PI : bp.seed * 0.65 });
    scene.add(pine);
  }
  cliffs.cliffLedges.slice(0, 3).forEach((ledge, idx) => {
    const pine = makeGnarledPine(barkMat, needleMat, pal.inkEdge, 1.35, ledge.lean, 20 + idx);
    pine.position.set(ledge.x, ledge.y, ledge.z);
    upgradeGroupWithGlb(pine, '/models/pine.glb', { scale: 1.3, rotY: ledge.lean < 0 ? Math.PI : idx * 1.1 });
    scene.add(pine);
  });

  function syncRelicCrystals(count) {
    if (count === currentRelicCount) return;
    currentRelicCount = count;
    while (relicsGroup.children.length > 0) relicsGroup.remove(relicsGroup.children[0]);
    const cap = Math.min(8, count);
    for (let i = 0; i < cap; i++) {
      const ang = (i / Math.max(1, cap)) * Math.PI * 2;
      const rGrp = new THREE.Group();
      rGrp.position.set(Math.cos(ang) * 1.9, 0.25 + (i % 2) * 0.35, Math.sin(ang) * 1.9);
      const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.26, 0), lanternPaperMat);
      rGrp.add(crystal);
      upgradeGroupWithGlb(rGrp, '/models/relic_jade.glb', { scale: 0.85, rotY: ang });
      relicsGroup.add(rGrp);
    }
  }

  return {
    moonMesh,
    farMountains,
    midMountains,
    cliffs,
    waterMat,
    waterMesh,
    paths,
    zoneRings,
    hitMeshes,
    armillaryGroup,
    cronBellPivot,
    relicsGroup,
    lanternLights,
    syncRelicCrystals,
  };
}
