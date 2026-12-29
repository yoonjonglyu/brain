// apps/yongyeon/src/renderers/web-play/aria-avatar.js
// Adorable chibi-anime / Nendoroid-proportioned cel-shaded 3D Aria (청룡 / Azure Dragon Guardian).
// Built-in zero-download avatar delegating geometry/face helpers and animation loop to avatars/ modules.

import * as THREE from 'three';
import {
  createToonGradientMap,
  addAnimeOutline,
  createDragonScaleTexture,
  makeOmbreTube,
  makeSculptedTube,
  makeScallopedFinRibbon,
  createAnimeHeadGeometry,
  drawAnimeFace,
  makeFourPointStarGeo,
} from './avatars/aria-face-geometry.js';
import { createAriaRigAnimator } from './avatars/aria-rig-animator.js';

export function createAriaAvatar({ theme = 'light' } = {}) {
  const group = new THREE.Group();
  group.name = 'aria-avatar-3d';

  const disposables = [];
  const track = (obj) => {
    if (obj?.isBufferGeometry || obj?.isMaterial || obj?.isTexture) disposables.push(obj);
    return obj;
  };

  const gradMap = track(createToonGradientMap());
  const outlineMat = track(
    new THREE.MeshBasicMaterial({
      color: theme === 'night' ? 0x0e1922 : 0x1a2530,
      side: THREE.BackSide,
    })
  );

  // Dynamic anime face texture (safe in non-DOM Node checks)
  let faceCanvas = null;
  let faceCtx = null;
  let faceTex = null;
  const faceState = { expression: 'idle', blink: 0, lookX: 0, lookY: 0, mouthOpen: 0 };
  if (typeof document !== 'undefined') {
    faceCanvas = document.createElement('canvas');
    faceCanvas.width = 512;
    faceCanvas.height = 512;
    faceCtx = faceCanvas.getContext('2d');
    drawAnimeFace(faceCtx, faceState);
    faceTex = track(new THREE.CanvasTexture(faceCanvas));
    faceTex.colorSpace = THREE.SRGBColorSpace;
    faceTex.anisotropy = 4;
  }

  // Canonical Aria cel-shaded & crystal materials
  const skinMat = track(new THREE.MeshToonMaterial({ color: 0xfff0e8, gradientMap: gradMap }));
  const faceMat = track(
    new THREE.MeshToonMaterial({
      ...(faceTex ? { map: faceTex } : { color: 0xfff0e8 }),
      gradientMap: gradMap,
    })
  );
  const hairMat = track(new THREE.MeshToonMaterial({ color: 0xffffff, vertexColors: true, gradientMap: gradMap }));
  const hairBaseMat = track(new THREE.MeshToonMaterial({ color: 0xf0f5f8, gradientMap: gradMap }));
  const navyMat = track(new THREE.MeshToonMaterial({ color: 0x1f283f, gradientMap: gradMap }));
  const skirtMat = track(new THREE.MeshToonMaterial({ color: 0x242e48, gradientMap: gradMap }));
  const shirtMat = track(new THREE.MeshToonMaterial({ color: 0xf7f9fc, gradientMap: gradMap }));
  const sockMat = track(new THREE.MeshToonMaterial({ color: 0xf2f5fa, gradientMap: gradMap }));
  const laceMat = track(new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: gradMap }));
  const goldMat = track(new THREE.MeshStandardMaterial({ color: 0xdbb974, roughness: 0.3, metalness: 0.72 }));
  const ribbonJadeMat = track(new THREE.MeshToonMaterial({ color: 0x4fdac8, gradientMap: gradMap }));
  const hornMat = track(
    new THREE.MeshPhysicalMaterial({
      vertexColors: true,
      roughness: 0.16,
      metalness: 0.05,
      clearcoat: 0.9,
      clearcoatRoughness: 0.12,
      transparent: true,
      opacity: 0.9,
      emissive: new THREE.Color(0x2fd4c0),
      emissiveIntensity: theme === 'night' ? 0.85 : 0.48,
    })
  );
  const hornCoreMat = track(new THREE.MeshBasicMaterial({ color: 0xccfff8, transparent: true, opacity: 0.65 }));
  const scaleTex = track(createDragonScaleTexture());
  const tailMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      ...(scaleTex ? { map: scaleTex } : { color: 0x44c8ba }),
      roughness: 0.3,
      metalness: 0.06,
      clearcoat: 0.42,
      clearcoatRoughness: 0.28,
      emissive: new THREE.Color(0x1b8e84),
      emissiveIntensity: theme === 'night' ? 0.48 : 0.24,
    })
  );
  const crestMat = track(
    new THREE.MeshPhysicalMaterial({
      vertexColors: true,
      roughness: 0.2,
      metalness: 0.04,
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
      emissive: new THREE.Color(0x4be6d4),
      emissiveIntensity: 0.48,
      depthWrite: false,
    })
  );
  const orbCoreMat = track(new THREE.MeshBasicMaterial({ color: 0xa6fff4, transparent: true, opacity: 0.95 }));
  const orbShellMat = track(new THREE.MeshBasicMaterial({ color: 0x46e0cc, transparent: true, opacity: 0.34, depthWrite: false }));
  const orbRingMat = track(new THREE.MeshBasicMaterial({ color: 0xbafef4, transparent: true, opacity: 0.75, side: THREE.DoubleSide }));
  const starMat = track(new THREE.MeshBasicMaterial({ color: 0xffe89e, side: THREE.DoubleSide }));
  const bootMat = track(new THREE.MeshToonMaterial({ color: 0x1c2336, gradientMap: gradMap }));
  const cupMat = track(new THREE.MeshToonMaterial({ color: 0x62c5b6, gradientMap: gradMap }));

  // ── Cute Chibi-Anime Hierarchy (~3.8-head proportions, grounded at y=0, total ~1.48m) ──
  const hips = new THREE.Group();
  hips.position.set(0, 0.7, 0);
  group.add(hips);

  const spine = new THREE.Group();
  hips.add(spine);

  const chest = new THREE.Group();
  chest.position.set(0, 0.14, 0);
  spine.add(chest);

  const neck = new THREE.Group();
  neck.position.set(0, 0.19, 0);
  chest.add(neck);

  const head = new THREE.Group();
  head.position.set(0, 0.215, 0.01);
  neck.add(head);

  // Compact pelvis & fuller bell-flared pleated skirt with scalloped white lace trim
  const pelvisMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.128, 0.11, 16), skirtMat);
  pelvisMesh.scale.set(1.08, 1, 0.85);
  pelvisMesh.position.y = -0.01;
  hips.add(pelvisMesh);

  const skirtGroup = new THREE.Group();
  skirtGroup.position.y = 0.03;
  hips.add(skirtGroup);
  const skirtBase = new THREE.Mesh(new THREE.CylinderGeometry(0.112, 0.292, 0.3, 24, 1, false), skirtMat);
  skirtBase.position.y = -0.15;
  skirtBase.scale.set(1.06, 1, 0.94);
  skirtBase.castShadow = true;
  skirtBase.receiveShadow = true;
  addAnimeOutline(skirtBase, 1.028, outlineMat);
  skirtGroup.add(skirtBase);

  const pleatGeo = new THREE.BoxGeometry(0.058, 0.29, 0.016);
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    const pleat = new THREE.Mesh(pleatGeo, skirtMat);
    pleat.position.set(Math.sin(a) * 0.205 * 1.06, -0.152, Math.cos(a) * 0.205 * 0.94);
    pleat.rotation.y = a;
    pleat.rotation.x = -0.44;
    pleat.castShadow = true;
    skirtGroup.add(pleat);
  }
  const laceTrim = new THREE.Mesh(new THREE.TorusGeometry(0.282, 0.018, 8, 28), laceMat);
  laceTrim.rotation.x = Math.PI / 2;
  laceTrim.position.y = -0.295;
  laceTrim.scale.set(1.06, 0.94, 0.72);
  skirtGroup.add(laceTrim);

  // Petite torso: crisp white shirt + navy cropped blazer with antique-gold trim
  const waistShirt = new THREE.Mesh(new THREE.CylinderGeometry(0.112, 0.1, 0.17, 16), shirtMat);
  waistShirt.scale.set(1.08, 1, 0.78);
  waistShirt.position.y = 0.08;
  waistShirt.castShadow = true;
  spine.add(waistShirt);

  const chestShirt = new THREE.Mesh(new THREE.CylinderGeometry(0.118, 0.112, 0.19, 16), shirtMat);
  chestShirt.scale.set(1.12, 1, 0.78);
  chestShirt.position.y = 0.09;
  chestShirt.castShadow = true;
  chest.add(chestShirt);

  for (const side of [-1, 1]) {
    const panel = new THREE.Mesh(new THREE.BoxGeometry(0.118, 0.27, 0.18), navyMat);
    panel.position.set(side * 0.095, 0.05, -0.005);
    panel.rotation.z = side * -0.07;
    panel.castShadow = true;
    addAnimeOutline(panel, 1.034, outlineMat);
    chest.add(panel);

    const goldEdge = new THREE.Mesh(new THREE.BoxGeometry(0.011, 0.22, 0.016), goldMat);
    goldEdge.position.set(side * 0.044, 0.068, 0.088);
    goldEdge.rotation.z = side * -0.14;
    chest.add(goldEdge);

    const goldHem = new THREE.Mesh(new THREE.BoxGeometry(0.122, 0.011, 0.19), goldMat);
    goldHem.position.set(side * 0.095, -0.082, -0.004);
    chest.add(goldHem);
  }
  const blazerBack = new THREE.Mesh(new THREE.BoxGeometry(0.258, 0.27, 0.08), navyMat);
  blazerBack.position.set(0, 0.05, -0.068);
  blazerBack.castShadow = true;
  addAnimeOutline(blazerBack, 1.032, outlineMat);
  chest.add(blazerBack);

  for (const side of [-1, 1]) {
    const col = new THREE.Mesh(new THREE.BoxGeometry(0.082, 0.045, 0.018), shirtMat);
    col.position.set(side * 0.044, 0.18, 0.072);
    col.rotation.set(0.32, side * 0.35, side * -0.42);
    chest.add(col);
  }

  // Fluffy turquoise neck ribbon bow + glowing pearl-jade brooch
  const ribbonGroup = new THREE.Group();
  ribbonGroup.position.set(0, 0.155, 0.104);
  chest.add(ribbonGroup);
  for (const side of [-1, 1]) {
    const loop = new THREE.Mesh(new THREE.SphereGeometry(0.036, 12, 10), ribbonJadeMat);
    loop.scale.set(1.38, 0.78, 0.44);
    loop.position.set(side * 0.044, 0, 0);
    loop.rotation.z = side * 0.22;
    ribbonGroup.add(loop);

    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.11, 0.012), ribbonJadeMat);
    tail.position.set(side * 0.026, -0.062, 0);
    tail.rotation.z = side * 0.26;
    ribbonGroup.add(tail);
  }
  const brooch = new THREE.Mesh(new THREE.SphereGeometry(0.023, 14, 12), hornMat);
  brooch.position.set(0, 0, 0.014);
  ribbonGroup.add(brooch);

  // Short dainty neck
  const neckMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.048, 0.085, 12), skinMat);
  neckMesh.position.y = 0.025;
  neck.add(neckMesh);

  // ── Adorable Plump Chibi Head, Fluffy Hair, Ahoge & Crystal Horns ──
  const headMesh = new THREE.Mesh(createAnimeHeadGeometry(0.215), faceMat);
  headMesh.castShadow = true;
  headMesh.receiveShadow = false; // prevents shadow-map acne stripes on cute anime face
  addAnimeOutline(headMesh, 1.024, outlineMat);
  head.add(headMesh);

  // Rounded hair crown dome
  const crownGeo = new THREE.SphereGeometry(0.232, 30, 22, 0, Math.PI * 2, 0, Math.PI * 0.56);
  const crown = new THREE.Mesh(crownGeo, hairBaseMat);
  crown.position.set(0, 0.02, -0.014);
  crown.scale.set(1.06, 0.99, 1.05);
  crown.castShadow = true;
  addAnimeOutline(crown, 1.024, outlineMat);
  head.add(crown);

  // Cute bouncy silver-mint ahoge (바보털) on top of crown!
  const ahogePivot = new THREE.Group();
  ahogePivot.position.set(0.01, 0.238, 0.025);
  head.add(ahogePivot);
  const ahogeCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0.022, 0.068, 0.012),
    new THREE.Vector3(-0.028, 0.115, 0.024),
    new THREE.Vector3(-0.056, 0.092, 0.02),
  ]);
  ahogePivot.add(new THREE.Mesh(makeOmbreTube(ahogeCurve, 0.019, 0.004, 12, 8, 0xf2f7fa, 0x62e0cf, 0.8), hairMat));

  // Fluffy 7-strand wispy front bangs framing big sparkling eyes
  const bangDefs = [
    [-0.145, 0.18, 0.12, -0.148, 0.05, 0.23, -0.126, -0.025, 0.215, 0.044, 0.014],
    [-0.095, 0.2, 0.135, -0.092, 0.06, 0.242, -0.075, -0.01, 0.228, 0.042, 0.013],
    [-0.046, 0.21, 0.142, -0.044, 0.068, 0.248, -0.032, 0.002, 0.232, 0.04, 0.012],
    [0.0, 0.212, 0.144, 0.002, 0.072, 0.25, 0.006, 0.008, 0.234, 0.036, 0.012],
    [0.046, 0.21, 0.142, 0.048, 0.068, 0.248, 0.042, 0.002, 0.232, 0.04, 0.012],
    [0.096, 0.2, 0.135, 0.102, 0.058, 0.242, 0.09, -0.015, 0.226, 0.042, 0.013],
    [0.145, 0.18, 0.12, 0.152, 0.045, 0.228, 0.136, -0.03, 0.212, 0.044, 0.014],
  ];
  for (const b of bangDefs) {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(b[0], b[1], b[2]),
      new THREE.Vector3(b[3], b[4], b[5]),
      new THREE.Vector3(b[6], b[7], b[8]),
    ]);
    const strand = new THREE.Mesh(makeOmbreTube(curve, b[9], b[10], 10, 7, 0xf3f7fa, 0xcff2f0, 0.68), hairMat);
    strand.castShadow = true;
    head.add(strand);
  }

  // Fuller cheek-framing side locks (mint-cyan ombre tips)
  const hairLocks = [];
  for (const side of [-1, 1]) {
    const lockPivot = new THREE.Group();
    lockPivot.position.set(side * 0.208, 0.08, 0.082);
    head.add(lockPivot);

    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0.04, 0),
      new THREE.Vector3(side * 0.042, -0.1, 0.04),
      new THREE.Vector3(side * 0.028, -0.23, 0.018),
      new THREE.Vector3(side * 0.072, -0.32, 0.03),
    ]);
    const lockMesh = new THREE.Mesh(makeOmbreTube(curve, 0.068, 0.016, 14, 9, 0xf0f5f8, 0x56dac9, 0.72), hairMat);
    lockMesh.castShadow = true;
    addAnimeOutline(lockMesh, 1.028, outlineMat);
    lockPivot.add(lockMesh);
    hairLocks.push({ pivot: lockPivot, side });
  }

  // Fluffy flared shoulder-length bob back curtain
  const backHairGroup = new THREE.Group();
  backHairGroup.position.set(0, 0.06, -0.055);
  head.add(backHairGroup);
  const backAngles = [-0.95, -0.7, -0.45, -0.2, 0.05, 0.3, 0.55, 0.8, 1.02];
  for (const ang of backAngles) {
    const sx = Math.sin(ang) * 0.185;
    const sz = -Math.cos(ang) * 0.155;
    const flare = 0.12 + Math.abs(Math.sin(ang)) * 0.08;
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(sx * 0.86, 0.1, sz * 0.82),
      new THREE.Vector3(sx * 1.15, -0.08, sz * 1.12),
      new THREE.Vector3(sx * 1.28, -0.23, sz * 1.2),
      new THREE.Vector3(sx * (1.34 + flare), -0.33, sz * 1.32),
    ]);
    const curtain = new THREE.Mesh(makeOmbreTube(curve, 0.078, 0.02, 14, 8, 0xeef4f7, 0x5cd8c7, 0.78), hairMat);
    curtain.castShadow = true;
    addAnimeOutline(curtain, 1.026, outlineMat);
    backHairGroup.add(curtain);
  }

  // Fluffy side bun on Aria's left (+X) + dark navy ribbon bow
  const bunGroup = new THREE.Group();
  bunGroup.position.set(0.24, 0.08, -0.1);
  head.add(bunGroup);
  const bunMain = new THREE.Mesh(new THREE.SphereGeometry(0.098, 18, 14), hairBaseMat);
  bunMain.scale.set(0.96, 0.94, 0.98);
  bunMain.castShadow = true;
  addAnimeOutline(bunMain, 1.032, outlineMat);
  bunGroup.add(bunMain);
  const bunSwirl = new THREE.Mesh(new THREE.TorusGeometry(0.072, 0.022, 8, 18), hairBaseMat);
  bunSwirl.rotation.y = Math.PI * 0.45;
  bunGroup.add(bunSwirl);

  const bowGroup = new THREE.Group();
  bowGroup.position.set(0.045, -0.068, 0.032);
  bunGroup.add(bowGroup);
  for (const s of [-1, 1]) {
    const bowLoop = new THREE.Mesh(new THREE.SphereGeometry(0.04, 12, 10), navyMat);
    bowLoop.scale.set(1.22, 0.68, 0.42);
    bowLoop.position.set(s * 0.04, 0.006, 0);
    bowLoop.rotation.z = s * 0.34;
    bowGroup.add(bowLoop);
  }
  const bowTailPivots = [];
  for (const s of [-1, 1]) {
    const tp = new THREE.Group();
    tp.position.set(s * 0.016, -0.014, 0);
    bowGroup.add(tp);
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.145, 0.01), navyMat);
    tail.position.set(s * 0.018, -0.072, 0);
    tail.rotation.z = s * 0.24;
    tp.add(tail);
    bowTailPivots.push({ pivot: tp, s });
  }

  // Jade cloud hairpin on left fringe (+X front-temple)
  const hairpin = new THREE.Group();
  hairpin.position.set(0.142, 0.118, 0.198);
  hairpin.rotation.set(0.12, 0.56, -0.18);
  head.add(hairpin);
  for (const [cx, cy, cr] of [[-0.024, -0.006, 0.022], [0, 0.012, 0.028], [0.026, -0.006, 0.021]]) {
    const puff = new THREE.Mesh(new THREE.SphereGeometry(cr, 12, 10), ribbonJadeMat);
    puff.scale.set(1.08, 0.86, 0.46);
    puff.position.set(cx, cy, 0);
    hairpin.add(puff);
  }

  // Fluted clearcoat translucent crystal-jade coral dragon horns + gold root collars
  for (const side of [-1, 1]) {
    const hGroup = new THREE.Group();
    hGroup.position.set(side * 0.105, 0.175, 0.032);
    hGroup.rotation.set(-0.2, side * 0.14, side * -0.26);
    head.add(hGroup);

    const collar = new THREE.Mesh(new THREE.TorusGeometry(0.03, 0.0055, 8, 20), goldMat);
    collar.rotation.x = Math.PI * 0.5;
    collar.position.y = 0.008;
    hGroup.add(collar);

    const mainCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(side * 0.022, 0.068, -0.01),
      new THREE.Vector3(side * 0.052, 0.135, -0.002),
      new THREE.Vector3(side * 0.038, 0.198, 0.018),
    ]);
    hGroup.add(new THREE.Mesh(makeSculptedTube(mainCurve, 0.03, 0.006, 20, 12, 0x22ab9b, 0xbafff4, { fluteAmp: 0.07, fluteFreq: 5 }), hornMat));
    hGroup.add(new THREE.Mesh(makeSculptedTube(mainCurve, 0.009, 0.002, 14, 8, 0xa8fff4, 0xeafffc), hornCoreMat));

    const tine1 = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.018, 0.058, -0.008),
      new THREE.Vector3(side * 0.066, 0.098, 0.018),
      new THREE.Vector3(side * 0.088, 0.135, 0.03),
    ]);
    hGroup.add(new THREE.Mesh(makeSculptedTube(tine1, 0.017, 0.004, 12, 10, 0x3ad0bf, 0xc2fff6, { fluteAmp: 0.05, fluteFreq: 4 }), hornMat));

    const tine2 = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.04, 0.114, -0.004),
      new THREE.Vector3(side * 0.01, 0.15, -0.03),
      new THREE.Vector3(0, 0.178, -0.038),
    ]);
    hGroup.add(new THREE.Mesh(makeSculptedTube(tine2, 0.014, 0.0035, 10, 10, 0x52e0cf, 0xd0fff8, { fluteAmp: 0.04, fluteFreq: 4 }), hornMat));
  }

  // ── Cute Soft Arms (Blazer Sleeves + White Cuffs + Gold Trim + Rounded Hands) ──
  function makeArm(side) {
    const upperPivot = new THREE.Group();
    upperPivot.position.set(side * 0.17, 0.14, 0);
    chest.add(upperPivot);

    const upperMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.042, 0.2, 14), navyMat);
    upperMesh.position.y = -0.1;
    upperMesh.castShadow = true;
    addAnimeOutline(upperMesh, 1.036, outlineMat);
    upperPivot.add(upperMesh);

    const elbowPivot = new THREE.Group();
    elbowPivot.position.set(0, -0.2, 0);
    upperPivot.add(elbowPivot);

    const foreMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.038, 0.18, 14), navyMat);
    foreMesh.position.y = -0.09;
    foreMesh.castShadow = true;
    addAnimeOutline(foreMesh, 1.036, outlineMat);
    elbowPivot.add(foreMesh);

    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.04, 0.04, 14), shirtMat);
    cuff.position.y = -0.175;
    elbowPivot.add(cuff);
    const cuffGold = new THREE.Mesh(new THREE.TorusGeometry(0.041, 0.005, 6, 16), goldMat);
    cuffGold.rotation.x = Math.PI / 2;
    cuffGold.position.y = -0.158;
    elbowPivot.add(cuffGold);

    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.036, 14, 12), skinMat);
    hand.scale.set(0.92, 1.05, 0.78);
    hand.position.y = -0.22;
    elbowPivot.add(hand);

    return { upperPivot, elbowPivot, hand };
  }

  const leftArm = makeArm(1);
  const rightArm = makeArm(-1);

  const teacup = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.028, 0.056, 14), cupMat);
  teacup.position.set(0, -0.24, 0.046);
  teacup.rotation.x = 0.25;
  teacup.visible = false;
  rightArm.elbowPivot.add(teacup);

  // ── Cute Chibi Legs, White Knee-High Socks & Rounded Ankle Boots ──
  function makeLeg(side) {
    const thighPivot = new THREE.Group();
    thighPivot.position.set(side * 0.082, -0.02, 0);
    hips.add(thighPivot);

    const thigh = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.048, 0.28, 14), skinMat);
    thigh.position.y = -0.14;
    thigh.castShadow = true;
    addAnimeOutline(thigh, 1.03, outlineMat);
    thighPivot.add(thigh);

    const kneePivot = new THREE.Group();
    kneePivot.position.set(0, -0.28, 0);
    thighPivot.add(kneePivot);

    const sock = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.04, 0.24, 14), sockMat);
    sock.position.y = -0.12;
    sock.castShadow = true;
    addAnimeOutline(sock, 1.03, outlineMat);
    kneePivot.add(sock);

    const bootShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.045, 0.14, 14), bootMat);
    bootShaft.position.y = -0.295;
    bootShaft.castShadow = true;
    addAnimeOutline(bootShaft, 1.036, outlineMat);
    kneePivot.add(bootShaft);

    const bootFoot = new THREE.Mesh(new THREE.SphereGeometry(0.054, 14, 12), bootMat);
    bootFoot.scale.set(0.98, 0.72, 1.55);
    bootFoot.position.set(0, -0.375, 0.032);
    bootFoot.castShadow = true;
    addAnimeOutline(bootFoot, 1.036, outlineMat);
    kneePivot.add(bootFoot);

    return { thighPivot, kneePivot };
  }

  const leftLeg = makeLeg(1);
  const rightLeg = makeLeg(-1);

  // ── Scaled S-Curve Turquoise-Jade Dragon Tail + Scalloped Dorsal Fin Ribbon ──
  const tailRoot = new THREE.Group();
  tailRoot.name = 'aria-chibi-dragon-tail';
  tailRoot.position.set(0, -0.02, -0.11);
  hips.add(tailRoot);

  const tailPts = [
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0.1, -0.1, -0.15),
    new THREE.Vector3(0.26, -0.14, -0.25),
    new THREE.Vector3(0.41, -0.02, -0.22),
    new THREE.Vector3(0.46, 0.18, -0.17),
    new THREE.Vector3(0.4, 0.35, -0.14),
    new THREE.Vector3(0.48, 0.46, -0.11),
  ];
  const tailCurve = new THREE.CatmullRomCurve3(tailPts);
  const tailMesh = new THREE.Mesh(
    makeSculptedTube(tailCurve, 0.06, 0.0085, 44, 14, 0x22998e, 0x7af5e4, {
      power: 0.9,
      scaleX: 0.95,
      scaleY: 1.06,
      tipCap: true,
    }),
    tailMat
  );
  tailMesh.castShadow = true;
  tailRoot.add(tailMesh);

  tailRoot.add(new THREE.Mesh(makeScallopedFinRibbon(tailCurve, 0.06, 0.0085, 48, 9), crestMat));

  const tipPos = tailPts[tailPts.length - 1];
  const tipDir = new THREE.Vector3().subVectors(tipPos, tailPts[tailPts.length - 2]).normalize();
  const tipSpade = new THREE.Mesh(new THREE.ConeGeometry(0.022, 0.092, 6), crestMat);
  tipSpade.position.copy(tipPos).addScaledVector(tipDir, 0.028);
  tipSpade.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), tipDir);
  tipSpade.scale.set(0.55, 1, 1.25);
  tailRoot.add(tipSpade);

  // ── Celestial Azure Dragon Cloud Sash (청룡 운무 선녀 띠) ──
  const cloudSashCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.34, 0.56, -0.06),
    new THREE.Vector3(-0.32, 0.96, -0.22),
    new THREE.Vector3(0, 1.14, -0.28),
    new THREE.Vector3(0.32, 0.96, -0.22),
    new THREE.Vector3(0.34, 0.56, -0.06),
  ]);
  const cloudSashGeo = new THREE.TubeGeometry(cloudSashCurve, 32, 0.022, 8, false);
  const cloudSashMat = new THREE.MeshStandardMaterial({
    color: 0x8ef6e8,
    emissive: 0x2ec4b6,
    emissiveIntensity: theme === 'night' ? 0.62 : 0.34,
    transparent: true,
    opacity: 0.68,
    roughness: 0.22,
  });
  disposables.push(cloudSashGeo, cloudSashMat);
  const cloudSash = new THREE.Mesh(cloudSashGeo, cloudSashMat);
  group.add(cloudSash);

  // ── Hovering Glowing Jade Spirit Orb (여의주) + Dual Orbital Rings + Stars ──
  const orbGroup = new THREE.Group();
  orbGroup.position.set(-0.38, 1.02, 0.28);
  group.add(orbGroup);

  orbGroup.add(new THREE.Mesh(new THREE.SphereGeometry(0.072, 20, 16), orbCoreMat));
  orbGroup.add(new THREE.Mesh(new THREE.SphereGeometry(0.106, 20, 16), orbShellMat));
  const orbRing = new THREE.Mesh(new THREE.TorusGeometry(0.145, 0.007, 8, 36), orbRingMat);
  orbRing.rotation.set(Math.PI * 0.42, 0.35, 0);
  orbGroup.add(orbRing);

  const orbRing2Geo = new THREE.TorusGeometry(0.168, 0.0045, 8, 36);
  disposables.push(orbRing2Geo);
  const orbRing2 = new THREE.Mesh(orbRing2Geo, orbRingMat);
  orbRing2.rotation.set(-Math.PI * 0.34, -0.5, 0.25);
  orbGroup.add(orbRing2);

  const starGeo = makeFourPointStarGeo(0.032, 0.008);
  const stars = [0, 1, 2].map((i) => {
    const st = new THREE.Mesh(starGeo, starMat);
    orbGroup.add(st);
    return { mesh: st, phase: i * ((Math.PI * 2) / 3) };
  });

  // Soft jade point light radiating from the Spirit Orb onto Aria's face & outfit
  const orbLight = new THREE.PointLight(0x62f5e0, theme === 'night' ? 1.1 : 0.45, 2.6, 1.8);
  orbGroup.add(orbLight);

  const headWorldTmp = new THREE.Vector3();

  function setTheme(nextTheme) {
    const isNight = nextTheme === 'night';
    outlineMat.color.setHex(isNight ? 0x0e1922 : 0x1a2530);
    hornMat.emissiveIntensity = isNight ? 0.95 : 0.48;
    tailMat.emissiveIntensity = isNight ? 0.55 : 0.24;
    crestMat.emissiveIntensity = isNight ? 0.85 : 0.48;
    orbLight.intensity = isNight ? 1.1 : 0.45;
  }

  const animator = createAriaRigAnimator({
    group,
    hips,
    spine,
    chest,
    neck,
    head,
    leftArm,
    rightArm,
    leftLeg,
    rightLeg,
    teacup,
    ahogePivot,
    hairLocks,
    bowTailPivots,
    tailRoot,
    orbGroup,
    cloudSash,
    orbRing,
    orbRing2,
    stars,
    faceCtx,
    faceTex,
    faceState,
  });

  function getHeadWorldPosition(target = headWorldTmp) {
    head.getWorldPosition(target);
    return target;
  }

  function getStats() {
    let meshes = 0;
    let triangles = 0;
    group.traverse((o) => {
      if (o.isMesh && o.geometry) {
        meshes++;
        const idx = o.geometry.index;
        const pos = o.geometry.attributes?.position;
        if (idx) triangles += idx.count / 3;
        else if (pos) triangles += pos.count / 3;
      }
    });
    return { meshes, triangles: Math.round(triangles), kind: 'builtin-chibi' };
  }

  function dispose() {
    for (const d of disposables) d.dispose?.();
    group.traverse((obj) => {
      if (obj.geometry) obj.geometry.dispose();
    });
  }

  return {
    group,
    getHeadWorldPosition,
    setTheme,
    update: animator.update,
    dispose,
    getStats,
    setSpeechLevel: animator.setSpeechLevel,
    setVisemeWeights: animator.setVisemeWeights,
  };
}
