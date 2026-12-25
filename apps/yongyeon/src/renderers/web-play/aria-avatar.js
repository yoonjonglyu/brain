// apps/yongyeon/src/renderers/web-play/aria-avatar.js
// Articulated VRChat-style cel-shaded 3D anime avatar for Aria (청룡 / Azure Dragon Guardian).
// Faithfully modeled after harness/brain/assets/dolls/aria-2d.png:
// - Silver-white shoulder-length hair fading to mint-cyan tips, side bun, navy ribbon bow, jade cloud hairpin
// - Pair of translucent cyan-jade branched coral dragon horns
// - Dynamic 512x512 anime face CanvasTexture (blinking, pupil look-at, lip-sync, 7 DOLL expressions)
// - White collared shirt, turquoise-jade neck ribbon + pearl brooch, navy cropped blazer with gold trim
// - Fluted dark navy pleated skirt with white lace trim, anime legs, navy ankle boots
// - 6-bone articulated sinuous turquoise-jade dragon tail with dorsal ridges & tuft
// - Hovering glowing jade spirit orb (여의주) with orbital ring & golden sparkles + optional teacup prop

import * as THREE from 'three';

function smoothFactor(rate, dt) {
  return 1 - Math.exp(-rate * dt);
}

function clampAngle(a, max) {
  return Math.max(-max, Math.min(max, a));
}

function shortestAngleDiff(current, target) {
  let diff = (target - current) % (Math.PI * 2);
  if (diff > Math.PI) diff -= Math.PI * 2;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

function createToonGradientMap() {
  const data = new Uint8Array([
    132, 136, 148, 255, // cool soft shadow band
    206, 208, 214, 255, // midtone band
    255, 255, 255, 255, // lit band
  ]);
  const tex = new THREE.DataTexture(data, 3, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

function addAnimeOutline(mesh, thickness = 1.032, mat) {
  const outline = new THREE.Mesh(mesh.geometry, mat);
  outline.scale.setScalar(thickness);
  outline.castShadow = false;
  outline.receiveShadow = false;
  mesh.add(outline);
  return outline;
}

// Tapered curved hair/tail tube with smooth vertex-color ombre from rootHex -> tipHex
function makeOmbreTube(curve, radStart, radEnd, tubularSegs, radialSegs, rootHex, tipHex, flatScaleZ = 1) {
  const frames = curve.computeFrenetFrames(tubularSegs, false);
  const cRoot = new THREE.Color(rootHex);
  const cTip = new THREE.Color(tipHex);
  const cMid = new THREE.Color();

  const positions = [];
  const normals = [];
  const colors = [];
  const indices = [];
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();

  for (let i = 0; i <= tubularSegs; i++) {
    const t = i / tubularSegs;
    curve.getPointAt(t, p);
    const r = THREE.MathUtils.lerp(radStart, radEnd, Math.pow(t, 0.85));
    // Smooth ombre holds silver-white through upper 58% of hair, then blooms into mint-cyan
    const gradT = THREE.MathUtils.smoothstep(t, 0.52, 0.96);
    cMid.copy(cRoot).lerp(cTip, gradT);

    const N = frames.normals[i];
    const B = frames.binormals[i];
    for (let j = 0; j <= radialSegs; j++) {
      const v = (j / radialSegs) * Math.PI * 2;
      const sin = Math.sin(v);
      const cos = -Math.cos(v);
      n.x = cos * N.x + sin * B.x * flatScaleZ;
      n.y = cos * N.y + sin * B.y;
      n.z = cos * N.z + sin * B.z * flatScaleZ;
      n.normalize();
      positions.push(
        p.x + r * (cos * N.x + sin * B.x * flatScaleZ),
        p.y + r * (cos * N.y + sin * B.y),
        p.z + r * (cos * N.z + sin * B.z * flatScaleZ)
      );
      normals.push(n.x, n.y, n.z);
      colors.push(cMid.r, cMid.g, cMid.b);
    }
  }

  const row = radialSegs + 1;
  for (let i = 0; i < tubularSegs; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * row + j;
      const b = (i + 1) * row + j;
      const c = (i + 1) * row + (j + 1);
      const d = i * row + (j + 1);
      indices.push(a, b, d, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  return geo;
}

// Sculpted anime head with UV seam cleanly at -Z and front face squarely on +Z (u = 0.5)
function createAnimeHeadGeometry(radius = 0.175) {
  const geo = new THREE.SphereGeometry(radius, 36, 28);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    // Gentle anime jaw taper on lower hemisphere + softer cheekbones
    if (y < 0) {
      const t = Math.min(1, -y / radius);
      const taper = 1 - Math.pow(t, 1.55) * 0.24;
      x *= taper;
      z *= 1 - Math.pow(t, 1.7) * 0.12;
      if (t > 0.65) y -= (t - 0.65) * 0.032; // delicate chin point
    } else {
      x *= 1.03;
      z *= 0.96;
    }
    pos.setXYZ(i, x, y, z);
  }
  geo.rotateY(-Math.PI / 2); // moves u=0.5 (+X) onto +Z front, seam (u=0/1) onto -Z back
  geo.computeVertexNormals();
  return geo;
}

function drawAnimeFace(ctx, { expression = 'idle', blink = 0, lookX = 0, lookY = 0, mouthOpen = 0 }) {
  const W = 512;
  const H = 512;
  ctx.clearRect(0, 0, W, H);

  // Warm porcelain skin base
  ctx.fillStyle = '#fdece2';
  ctx.fillRect(0, 0, W, H);

  // Soft vertical chin shading
  const faceShade = ctx.createLinearGradient(0, 180, 0, 410);
  faceShade.addColorStop(0, 'rgba(255, 250, 245, 0)');
  faceShade.addColorStop(1, 'rgba(241, 204, 190, 0.42)');
  ctx.fillStyle = faceShade;
  ctx.fillRect(0, 0, W, H);

  // Soft rose anime blush on cheeks
  for (const bx of [210, 302]) {
    const g = ctx.createRadialGradient(bx, 302, 2, bx, 302, 34);
    g.addColorStop(0, expression === 'sweating' || expression === 'success' ? 'rgba(248, 152, 152, 0.56)' : 'rgba(248, 165, 168, 0.36)');
    g.addColorStop(1, 'rgba(248, 165, 168, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(bx, 302, 30, 16, 0, 0, Math.PI * 2);
    ctx.fill();

    // Subtle delicate blush hatch strokes
    ctx.strokeStyle = 'rgba(232, 128, 134, 0.4)';
    ctx.lineWidth = 1.6;
    for (let s = -8; s <= 8; s += 8) {
      ctx.beginPath();
      ctx.moveTo(bx + s - 2, 306);
      ctx.lineTo(bx + s + 2, 297);
      ctx.stroke();
    }
  }

  // Face coordinates centered around (256, 266) — positioned squarely on front +Z hemisphere
  const eyeY = 266;
  const eyeXs = [222, 290];
  const isClosedHappy = expression === 'success' && blink < 0.2;
  const isSleepy = expression === 'resting';
  const effectiveBlink = isSleepy ? 0.92 : blink;

  for (let side = 0; side < 2; side++) {
    const ex = eyeXs[side];
    const dir = side === 0 ? -1 : 1;

    if (isClosedHappy) {
      // Sparkling happy curved eye arcs (^_^)
      ctx.strokeStyle = '#252130';
      ctx.lineWidth = 5.5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(ex, eyeY + 8, 22, Math.PI * 1.12, Math.PI * 1.88);
      ctx.stroke();
      continue;
    }

    if (effectiveBlink > 0.78) {
      // Closed gentle sleeping/blinking eyelash curve
      ctx.strokeStyle = '#2a2232';
      ctx.lineWidth = 4.6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(ex - 20, eyeY + 2);
      ctx.quadraticCurveTo(ex, eyeY + 12, ex + 20, eyeY + 2);
      ctx.stroke();
      continue;
    }

    const openScale = Math.max(0.18, 1 - effectiveBlink);
    const rx = 21;
    const ry = 25 * openScale;

    ctx.save();
    ctx.beginPath();
    ctx.ellipse(ex, eyeY, rx, ry, 0, 0, Math.PI * 2);
    ctx.clip();

    // Crisp sclera
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(ex - 26, eyeY - 30, 52, 60);

    // Top eyelid cast shadow on sclera
    ctx.fillStyle = 'rgba(182, 198, 220, 0.45)';
    ctx.fillRect(ex - 26, eyeY - 30, 52, 16);

    // Sapphire-to-cyan gradient iris (Aria canonical eye palette)
    const ix = ex + lookX * 5.2;
    const iy = eyeY + 2 + lookY * 3.8;
    const irisGrad = ctx.createLinearGradient(ix, iy - 22, ix, iy + 22);
    irisGrad.addColorStop(0, '#0f285e');
    irisGrad.addColorStop(0.45, '#1e66b8');
    irisGrad.addColorStop(0.82, '#39c6df');
    irisGrad.addColorStop(1, '#98f5ee');
    ctx.fillStyle = irisGrad;
    ctx.beginPath();
    ctx.ellipse(ix, iy, 15.5, 19.5 * openScale, 0, 0, Math.PI * 2);
    ctx.fill();

    // Soft glowing lower crescent inside iris
    ctx.fillStyle = 'rgba(164, 252, 245, 0.65)';
    ctx.beginPath();
    ctx.ellipse(ix, iy + 9 * openScale, 10, 5.5 * openScale, 0, 0, Math.PI * 2);
    ctx.fill();

    // Deep sapphire pupil
    ctx.fillStyle = '#0e1d3b';
    ctx.beginPath();
    ctx.ellipse(ix, iy + 1, 6.2, 8.2 * openScale, 0, 0, Math.PI * 2);
    ctx.fill();

    // Twin anime white catchlights
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.ellipse(ix - 5.5, iy - 7.5 * openScale, 5.2, 4.4 * openScale, -0.35, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(ix + 6, iy + 5 * openScale, 2.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();

    // Upper winged anime eyelash
    ctx.strokeStyle = '#1f1b2b';
    ctx.lineWidth = 5.4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(ex - rx - dir * 1.5, eyeY - 2 * openScale);
    ctx.quadraticCurveTo(ex, eyeY - ry - 5, ex + rx + dir * 4.5, eyeY - 4 * openScale);
    ctx.stroke();

    // Soft lower lash hint
    ctx.strokeStyle = 'rgba(42, 34, 52, 0.55)';
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    ctx.moveTo(ex - 11, eyeY + ry + 0.5);
    ctx.quadraticCurveTo(ex, eyeY + ry + 3, ex + 11, eyeY + ry + 0.5);
    ctx.stroke();
  }

  // Expressive eyebrows
  ctx.strokeStyle = '#5a6875';
  ctx.lineWidth = 3.0;
  ctx.lineCap = 'round';
  const browTilt =
    expression === 'working' ? 5 :
    expression === 'sweating' ? -6 :
    expression === 'awaiting' ? -3 :
    0;
  const browDrop = expression === 'working' ? 4 : expression === 'resting' ? 6 : 0;
  for (let side = 0; side < 2; side++) {
    const ex = eyeXs[side];
    const sgn = side === 0 ? 1 : -1;
    ctx.beginPath();
    ctx.moveTo(ex - 16 * sgn, eyeY - 38 + browDrop - browTilt * 0.5);
    ctx.quadraticCurveTo(ex, eyeY - 44 + browDrop, ex + 15 * sgn, eyeY - 36 + browDrop + browTilt);
    ctx.stroke();
  }

  // Tiny delicate nose dot
  ctx.fillStyle = 'rgba(216, 162, 148, 0.72)';
  ctx.beginPath();
  ctx.arc(256, 294, 2.2, 0, Math.PI * 2);
  ctx.fill();

  // Dynamic mouth + lip-sync
  const mouthY = 324;
  ctx.lineCap = 'round';
  if (mouthOpen > 0.22) {
    ctx.fillStyle = '#cf6f77';
    ctx.strokeStyle = '#7e3b42';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.ellipse(256, mouthY, 9.5 + mouthOpen * 4, 4 + mouthOpen * 8.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#f2a1a6';
    ctx.beginPath();
    ctx.ellipse(256, mouthY + 3.5, 6.5, 3.2, 0, 0, Math.PI * 2);
    ctx.fill();
  } else if (expression === 'sweating') {
    ctx.strokeStyle = '#995358';
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    ctx.moveTo(244, mouthY + 2);
    ctx.quadraticCurveTo(250, mouthY - 3, 256, mouthY + 2);
    ctx.quadraticCurveTo(262, mouthY + 7, 268, mouthY + 2);
    ctx.stroke();
  } else if (expression === 'awaiting' || expression === 'observing') {
    ctx.strokeStyle = '#9e5c62';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.arc(256, mouthY - 2, 7.5, Math.PI * 0.15, Math.PI * 0.85);
    ctx.stroke();
  } else {
    // Signature gentle Aria smile
    ctx.strokeStyle = '#9c5860';
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    ctx.moveTo(242, mouthY - 2);
    ctx.quadraticCurveTo(256, mouthY + 9, 270, mouthY - 2);
    ctx.stroke();
  }

  // Sweat drop overlay on temple for `sweating` state
  if (expression === 'sweating') {
    ctx.fillStyle = '#80e5ff';
    ctx.strokeStyle = '#2c86b5';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(318, 224);
    ctx.quadraticCurveTo(331, 244, 318, 252);
    ctx.quadraticCurveTo(305, 244, 318, 224);
    ctx.fill();
    ctx.stroke();
  }
}

function makeFourPointStarGeo(outerR = 0.042, innerR = 0.011) {
  const s = new THREE.Shape();
  for (let i = 0; i < 8; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const a = (i / 8) * Math.PI * 2;
    if (i === 0) s.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    else s.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  s.closePath();
  return new THREE.ShapeGeometry(s);
}

export function createAriaAvatar({ theme = 'light' } = {}) {
  const group = new THREE.Group();
  group.name = 'aria-avatar-3d';

  const gradMap = createToonGradientMap();

  const outlineMat = new THREE.MeshBasicMaterial({
    color: theme === 'night' ? 0x0e1922 : 0x1a2530,
    side: THREE.BackSide,
  });

  // Dynamic face texture
  const faceCanvas = document.createElement('canvas');
  faceCanvas.width = 512;
  faceCanvas.height = 512;
  const faceCtx = faceCanvas.getContext('2d');
  const faceState = { expression: 'idle', blink: 0, lookX: 0, lookY: 0, mouthOpen: 0 };
  drawAnimeFace(faceCtx, faceState);
  const faceTex = new THREE.CanvasTexture(faceCanvas);
  faceTex.colorSpace = THREE.SRGBColorSpace;
  faceTex.anisotropy = 4;

  // Canonical Aria cel-shaded materials
  const skinMat = new THREE.MeshToonMaterial({ color: 0xfdece2, gradientMap: gradMap });
  const faceMat = new THREE.MeshToonMaterial({ map: faceTex, gradientMap: gradMap });
  const hairMat = new THREE.MeshToonMaterial({ color: 0xffffff, vertexColors: true, gradientMap: gradMap });
  const hairBaseMat = new THREE.MeshToonMaterial({ color: 0xeef3f6, gradientMap: gradMap });
  const navyMat = new THREE.MeshToonMaterial({ color: 0x20283c, gradientMap: gradMap });
  const skirtMat = new THREE.MeshToonMaterial({ color: 0x242d46, gradientMap: gradMap });
  const shirtMat = new THREE.MeshToonMaterial({ color: 0xf4f7fa, gradientMap: gradMap });
  const laceMat = new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: gradMap });
  const goldMat = new THREE.MeshStandardMaterial({ color: 0xd9ba74, roughness: 0.34, metalness: 0.72 });
  const ribbonJadeMat = new THREE.MeshToonMaterial({ color: 0x56d4c2, gradientMap: gradMap });
  const hornMat = new THREE.MeshStandardMaterial({
    color: 0x5ce2cf,
    emissive: 0x25a899,
    emissiveIntensity: theme === 'night' ? 0.58 : 0.34,
    roughness: 0.28,
    metalness: 0.08,
    transparent: true,
    opacity: 0.94,
  });
  const tailMat = new THREE.MeshToonMaterial({ color: 0x45c8bc, gradientMap: gradMap });
  const tailBellyMat = new THREE.MeshToonMaterial({ color: 0xc2f2e8, gradientMap: gradMap });
  const orbCoreMat = new THREE.MeshBasicMaterial({ color: 0x9cfef0, transparent: true, opacity: 0.92 });
  const orbShellMat = new THREE.MeshBasicMaterial({ color: 0x46e0cc, transparent: true, opacity: 0.34, depthWrite: false });
  const orbRingMat = new THREE.MeshBasicMaterial({ color: 0xbafef4, transparent: true, opacity: 0.65, side: THREE.DoubleSide });
  const starMat = new THREE.MeshBasicMaterial({ color: 0xf9e296, side: THREE.DoubleSide });
  const bootMat = new THREE.MeshToonMaterial({ color: 0x1c2336, gradientMap: gradMap });
  const cupMat = new THREE.MeshToonMaterial({ color: 0x62c5b6, gradientMap: gradMap });

  // ── Humanoid Bone Hierarchy (Total height ~1.63m grounded at y=0) ──
  const hips = new THREE.Group();
  hips.position.set(0, 0.86, 0);
  group.add(hips);

  const spine = new THREE.Group();
  hips.add(spine);

  const chest = new THREE.Group();
  chest.position.set(0, 0.16, 0);
  spine.add(chest);

  const neck = new THREE.Group();
  neck.position.set(0, 0.22, 0);
  chest.add(neck);

  const head = new THREE.Group();
  head.position.set(0, 0.2, 0.01);
  neck.add(head);

  // Pelvis / Waist core
  const pelvisMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.125, 0.12, 16), skirtMat);
  pelvisMesh.scale.set(1.08, 1, 0.82);
  pelvisMesh.position.y = -0.02;
  hips.add(pelvisMesh);

  // Fluted dark navy pleated skirt (18 overlapping pleats + white lace bottom trim)
  const skirtGroup = new THREE.Group();
  skirtGroup.position.y = 0.02;
  hips.add(skirtGroup);
  const skirtBase = new THREE.Mesh(new THREE.CylinderGeometry(0.118, 0.268, 0.34, 24, 1, false), skirtMat);
  skirtBase.position.y = -0.17;
  skirtBase.scale.set(1.05, 1, 0.92);
  skirtBase.castShadow = true;
  skirtBase.receiveShadow = true;
  addAnimeOutline(skirtBase, 1.032, outlineMat);
  skirtGroup.add(skirtBase);

  const pleatCount = 16;
  const pleatGeo = new THREE.BoxGeometry(0.056, 0.33, 0.016);
  for (let i = 0; i < pleatCount; i++) {
    const a = (i / pleatCount) * Math.PI * 2;
    const pleat = new THREE.Mesh(pleatGeo, skirtMat);
    pleat.position.set(Math.sin(a) * 0.195 * 1.05, -0.175, Math.cos(a) * 0.195 * 0.92);
    pleat.rotation.y = a;
    pleat.rotation.x = -0.34;
    pleat.castShadow = true;
    skirtGroup.add(pleat);
  }
  const laceTrim = new THREE.Mesh(new THREE.TorusGeometry(0.258, 0.016, 8, 28), laceMat);
  laceTrim.rotation.x = Math.PI / 2;
  laceTrim.position.y = -0.335;
  laceTrim.scale.set(1.06, 0.93, 0.7);
  skirtGroup.add(laceTrim);

  // Torso: white collared shirt + cropped dark navy blazer with gold trim
  const waistShirt = new THREE.Mesh(new THREE.CylinderGeometry(0.118, 0.105, 0.2, 16), shirtMat);
  waistShirt.scale.set(1.08, 1, 0.76);
  waistShirt.position.y = 0.09;
  waistShirt.castShadow = true;
  spine.add(waistShirt);

  const chestShirt = new THREE.Mesh(new THREE.CylinderGeometry(0.125, 0.118, 0.22, 16), shirtMat);
  chestShirt.scale.set(1.12, 1, 0.76);
  chestShirt.position.y = 0.1;
  chestShirt.castShadow = true;
  chest.add(chestShirt);

  // Blazer side panels (cropped open front revealing crisp white shirt)
  for (const side of [-1, 1]) {
    const panel = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.31, 0.19), navyMat);
    panel.position.set(side * 0.1, 0.06, -0.005);
    panel.rotation.z = side * -0.06;
    panel.castShadow = true;
    addAnimeOutline(panel, 1.036, outlineMat);
    chest.add(panel);

    // Gold lapel trim accent
    const goldEdge = new THREE.Mesh(new THREE.BoxGeometry(0.011, 0.26, 0.018), goldMat);
    goldEdge.position.set(side * 0.048, 0.08, 0.092);
    goldEdge.rotation.z = side * -0.14;
    chest.add(goldEdge);

    // Gold bottom hem bar
    const goldHem = new THREE.Mesh(new THREE.BoxGeometry(0.125, 0.011, 0.2), goldMat);
    goldHem.position.set(side * 0.1, -0.09, -0.004);
    chest.add(goldHem);
  }
  const blazerBack = new THREE.Mesh(new THREE.BoxGeometry(0.27, 0.31, 0.08), navyMat);
  blazerBack.position.set(0, 0.06, -0.072);
  blazerBack.castShadow = true;
  addAnimeOutline(blazerBack, 1.034, outlineMat);
  chest.add(blazerBack);

  // Shirt collar
  for (const side of [-1, 1]) {
    const col = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.045, 0.018), shirtMat);
    col.position.set(side * 0.046, 0.205, 0.072);
    col.rotation.set(0.32, side * 0.35, side * -0.45);
    chest.add(col);
  }

  // Signature turquoise-jade neck ribbon bow + glowing pearl brooch
  const ribbonGroup = new THREE.Group();
  ribbonGroup.position.set(0, 0.175, 0.106);
  chest.add(ribbonGroup);
  for (const side of [-1, 1]) {
    const loop = new THREE.Mesh(new THREE.SphereGeometry(0.032, 10, 8), ribbonJadeMat);
    loop.scale.set(1.35, 0.72, 0.42);
    loop.position.set(side * 0.04, 0, 0);
    loop.rotation.z = side * 0.24;
    ribbonGroup.add(loop);

    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.115, 0.012), ribbonJadeMat);
    tail.position.set(side * 0.024, -0.065, 0);
    tail.rotation.z = side * 0.26;
    ribbonGroup.add(tail);
  }
  const brooch = new THREE.Mesh(new THREE.SphereGeometry(0.02, 12, 12), hornMat);
  brooch.position.set(0, 0, 0.012);
  ribbonGroup.add(brooch);

  // Neck
  const neckMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.048, 0.11, 12), skinMat);
  neckMesh.position.y = 0.03;
  neck.add(neckMesh);

  // ── Head, Sculpted Anime Face, Hair & Dragon Horns ──
  const headMesh = new THREE.Mesh(createAnimeHeadGeometry(0.175), faceMat);
  headMesh.castShadow = true;
  addAnimeOutline(headMesh, 1.028, outlineMat);
  head.add(headMesh);

  // Soft hair crown dome
  const crownGeo = new THREE.SphereGeometry(0.19, 28, 22, 0, Math.PI * 2, 0, Math.PI * 0.56);
  const crown = new THREE.Mesh(crownGeo, hairBaseMat);
  crown.position.set(0, 0.02, -0.012);
  crown.scale.set(1.03, 1.01, 1.04);
  crown.castShadow = true;
  addAnimeOutline(crown, 1.028, outlineMat);
  head.add(crown);

  // Front wispy silver-white bangs framing eyes cleanly
  const bangDefs = [
    [-0.1, 0.16, 0.11, -0.09, 0.04, 0.195, -0.075, -0.02, 0.185, 0.042, 0.014],
    [-0.04, 0.17, 0.12, -0.03, 0.05, 0.2, -0.018, -0.005, 0.188, 0.04, 0.012],
    [0.02, 0.17, 0.12, 0.025, 0.045, 0.2, 0.032, -0.01, 0.188, 0.038, 0.013],
    [0.08, 0.16, 0.11, 0.09, 0.04, 0.195, 0.098, -0.025, 0.182, 0.04, 0.013],
  ];
  for (const b of bangDefs) {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(b[0], b[1], b[2]),
      new THREE.Vector3(b[3], b[4], b[5]),
      new THREE.Vector3(b[6], b[7], b[8]),
    ]);
    const strand = new THREE.Mesh(makeOmbreTube(curve, b[9], b[10], 10, 6, 0xf2f6f8, 0xd9efee, 0.65), hairMat);
    strand.castShadow = true;
    head.add(strand);
  }

  // Side cheek-framing locks (mint-cyan ombre tips, animated lightly as PhysBones)
  const hairLocks = [];
  for (const side of [-1, 1]) {
    const lockPivot = new THREE.Group();
    lockPivot.position.set(side * 0.165, 0.08, 0.075);
    head.add(lockPivot);

    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0.03, 0),
      new THREE.Vector3(side * 0.035, -0.11, 0.035),
      new THREE.Vector3(side * 0.02, -0.24, 0.01),
      new THREE.Vector3(side * 0.055, -0.35, 0.025),
    ]);
    const lockMesh = new THREE.Mesh(makeOmbreTube(curve, 0.056, 0.014, 14, 8, 0xeef3f6, 0x5cd8c8, 0.72), hairMat);
    lockMesh.castShadow = true;
    addAnimeOutline(lockMesh, 1.032, outlineMat);
    lockPivot.add(lockMesh);
    hairLocks.push({ pivot: lockPivot, side });
  }

  // Layered shoulder-length back hair curtain fading to mint-cyan tips
  const backHairGroup = new THREE.Group();
  backHairGroup.position.set(0, 0.06, -0.05);
  head.add(backHairGroup);
  const backAngles = [-0.85, -0.58, -0.32, -0.08, 0.16, 0.42, 0.68, 0.92];
  for (const ang of backAngles) {
    const sx = Math.sin(ang) * 0.145;
    const sz = -Math.cos(ang) * 0.12;
    const flare = 0.06 + Math.abs(Math.sin(ang)) * 0.05;
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(sx * 0.85, 0.09, sz * 0.82),
      new THREE.Vector3(sx * 1.12, -0.08, sz * 1.14),
      new THREE.Vector3(sx * 1.24, -0.24, sz * 1.22),
      new THREE.Vector3(sx * (1.26 + flare), -0.37, sz * 1.32),
    ]);
    const curtain = new THREE.Mesh(makeOmbreTube(curve, 0.068, 0.018, 14, 7, 0xecf2f5, 0x62d9ca, 0.8), hairMat);
    curtain.castShadow = true;
    addAnimeOutline(curtain, 1.028, outlineMat);
    backHairGroup.add(curtain);
  }

  // Twisted side bun on Aria's left (+X) tied with dark navy ribbon bow & fluttering tails
  const bunGroup = new THREE.Group();
  bunGroup.position.set(0.195, 0.055, -0.095);
  head.add(bunGroup);
  const bunMain = new THREE.Mesh(new THREE.SphereGeometry(0.082, 16, 14), hairBaseMat);
  bunMain.scale.set(0.95, 0.92, 0.98);
  bunMain.castShadow = true;
  addAnimeOutline(bunMain, 1.036, outlineMat);
  bunGroup.add(bunMain);
  const bunSwirl = new THREE.Mesh(new THREE.TorusGeometry(0.062, 0.02, 8, 18), hairBaseMat);
  bunSwirl.rotation.y = Math.PI * 0.45;
  bunGroup.add(bunSwirl);

  const bowGroup = new THREE.Group();
  bowGroup.position.set(0.04, -0.055, 0.03);
  bunGroup.add(bowGroup);
  for (const s of [-1, 1]) {
    const bowLoop = new THREE.Mesh(new THREE.SphereGeometry(0.036, 10, 8), navyMat);
    bowLoop.scale.set(1.2, 0.65, 0.42);
    bowLoop.position.set(s * 0.035, 0.006, 0);
    bowLoop.rotation.z = s * 0.35;
    bowGroup.add(bowLoop);
  }
  const bowTailPivots = [];
  for (const s of [-1, 1]) {
    const tp = new THREE.Group();
    tp.position.set(s * 0.015, -0.012, 0);
    bowGroup.add(tp);
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.14, 0.01), navyMat);
    tail.position.set(s * 0.016, -0.07, 0);
    tail.rotation.z = s * 0.22;
    tp.add(tail);
    bowTailPivots.push({ pivot: tp, s });
  }

  // Canonical jade cloud hairpin on Aria's left fringe (+X front-temple)
  const hairpin = new THREE.Group();
  hairpin.position.set(0.118, 0.105, 0.168);
  hairpin.rotation.set(0.12, 0.56, -0.18);
  head.add(hairpin);
  for (const [cx, cy, cr] of [[-0.022, -0.006, 0.02], [0, 0.01, 0.025], [0.024, -0.005, 0.019]]) {
    const puff = new THREE.Mesh(new THREE.SphereGeometry(cr, 12, 10), ribbonJadeMat);
    puff.scale.set(1.05, 0.85, 0.48);
    puff.position.set(cx, cy, 0);
    hairpin.add(puff);
  }

  // Pair of translucent cyan-jade branched coral dragon horns
  for (const side of [-1, 1]) {
    const hGroup = new THREE.Group();
    hGroup.position.set(side * 0.095, 0.15, 0.03);
    hGroup.rotation.set(-0.22, side * 0.18, side * -0.26);
    head.add(hGroup);

    const mainCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(side * 0.025, 0.068, -0.012),
      new THREE.Vector3(side * 0.052, 0.132, -0.004),
      new THREE.Vector3(side * 0.036, 0.19, 0.014),
    ]);
    const mainHorn = new THREE.Mesh(makeOmbreTube(mainCurve, 0.028, 0.008, 12, 8, 0x3ecab8, 0xa8fff0), hornMat);
    hGroup.add(mainHorn);

    const tine1Curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.02, 0.058, -0.01),
      new THREE.Vector3(side * 0.064, 0.095, 0.018),
      new THREE.Vector3(side * 0.082, 0.128, 0.03),
    ]);
    hGroup.add(new THREE.Mesh(makeOmbreTube(tine1Curve, 0.016, 0.006, 8, 6, 0x4ddbc8, 0xb2fff3), hornMat));

    const tine2Curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.04, 0.112, -0.006),
      new THREE.Vector3(side * 0.012, 0.148, -0.032),
      new THREE.Vector3(side * 0.002, 0.172, -0.042),
    ]);
    hGroup.add(new THREE.Mesh(makeOmbreTube(tine2Curve, 0.013, 0.005, 7, 6, 0x62e5d4, 0xb8fff5), hornMat));
  }

  // ── Articulated Arms (Blazer Sleeves + White Cuffs + Gold Trim + Hands) ──
  function makeArm(side) {
    const upperPivot = new THREE.Group();
    upperPivot.position.set(side * 0.18, 0.165, 0);
    chest.add(upperPivot);

    const upperMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.04, 0.24, 12), navyMat);
    upperMesh.position.y = -0.12;
    upperMesh.castShadow = true;
    addAnimeOutline(upperMesh, 1.04, outlineMat);
    upperPivot.add(upperMesh);

    const elbowPivot = new THREE.Group();
    elbowPivot.position.set(0, -0.24, 0);
    upperPivot.add(elbowPivot);

    const foreMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.034, 0.21, 12), navyMat);
    foreMesh.position.y = -0.105;
    foreMesh.castShadow = true;
    addAnimeOutline(foreMesh, 1.04, outlineMat);
    elbowPivot.add(foreMesh);

    // White folded cuff + gold band
    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.039, 0.037, 0.042, 12), shirtMat);
    cuff.position.y = -0.205;
    elbowPivot.add(cuff);
    const cuffGold = new THREE.Mesh(new THREE.TorusGeometry(0.038, 0.005, 6, 16), goldMat);
    cuffGold.rotation.x = Math.PI / 2;
    cuffGold.position.y = -0.186;
    elbowPivot.add(cuffGold);

    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.032, 12, 10), skinMat);
    hand.scale.set(0.86, 1.15, 0.68);
    hand.position.y = -0.255;
    elbowPivot.add(hand);

    return { upperPivot, elbowPivot, hand };
  }

  const leftArm = makeArm(1);
  const rightArm = makeArm(-1);

  // Optional celadon teacup prop mounted in right hand during `tea` emote
  const teacup = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.028, 0.056, 14), cupMat);
  teacup.position.set(0, -0.28, 0.042);
  teacup.rotation.x = 0.25;
  teacup.visible = false;
  rightArm.elbowPivot.add(teacup);

  // ── Articulated Legs & Dark Navy Ankle Boots ──
  function makeLeg(side) {
    const thighPivot = new THREE.Group();
    thighPivot.position.set(side * 0.082, -0.02, 0);
    hips.add(thighPivot);

    const thigh = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.046, 0.36, 14), skinMat);
    thigh.position.y = -0.18;
    thigh.castShadow = true;
    addAnimeOutline(thigh, 1.032, outlineMat);
    thighPivot.add(thigh);

    const kneePivot = new THREE.Group();
    kneePivot.position.set(0, -0.36, 0);
    thighPivot.add(kneePivot);

    const shin = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.036, 0.34, 14), skinMat);
    shin.position.y = -0.17;
    shin.castShadow = true;
    addAnimeOutline(shin, 1.032, outlineMat);
    kneePivot.add(shin);

    // Ankle boot
    const bootShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.042, 0.14, 14), bootMat);
    bootShaft.position.y = -0.35;
    bootShaft.castShadow = true;
    addAnimeOutline(bootShaft, 1.04, outlineMat);
    kneePivot.add(bootShaft);

    const bootFoot = new THREE.Mesh(new THREE.SphereGeometry(0.048, 12, 10), bootMat);
    bootFoot.scale.set(0.95, 0.68, 1.65);
    bootFoot.position.set(0, -0.445, 0.036);
    bootFoot.castShadow = true;
    addAnimeOutline(bootFoot, 1.04, outlineMat);
    kneePivot.add(bootFoot);

    return { thighPivot, kneePivot };
  }

  const leftLeg = makeLeg(1);
  const rightLeg = makeLeg(-1);

  // ── 6-Bone Articulated Sinuous Turquoise-Jade Dragon Tail ──
  const tailBones = [];
  let parentBone = hips;
  const segLen = 0.175;
  for (let i = 0; i < 6; i++) {
    const b = new THREE.Group();
    if (i === 0) {
      b.position.set(0, -0.05, -0.12);
      b.rotation.x = 0.25;
    } else {
      b.position.set(0, 0.035, -segLen);
    }
    parentBone.add(b);

    const r1 = THREE.MathUtils.lerp(0.068, 0.022, i / 6);
    const r2 = THREE.MathUtils.lerp(0.068, 0.016, (i + 1) / 6);
    const seg = new THREE.Mesh(new THREE.CylinderGeometry(r2, r1, segLen * 1.15, 10), tailMat);
    seg.rotation.x = -Math.PI / 2;
    seg.position.set(0, 0.018, -segLen * 0.5);
    seg.castShadow = true;
    addAnimeOutline(seg, 1.042, outlineMat);
    b.add(seg);

    // Pale mint ventral scale strip
    const belly = new THREE.Mesh(new THREE.CylinderGeometry(r2 * 0.72, r1 * 0.72, segLen * 1.08, 8), tailBellyMat);
    belly.rotation.x = -Math.PI / 2;
    belly.position.set(0, 0.002, -segLen * 0.5);
    b.add(belly);

    // Dorsal ridge fin
    const fin = new THREE.Mesh(new THREE.ConeGeometry(r1 * 0.42, 0.055 + (5 - i) * 0.006, 4), hornMat);
    fin.position.set(0, r1 * 0.92 + 0.024, -segLen * 0.5);
    fin.rotation.x = -0.35;
    b.add(fin);

    // Leafy dragon tail flame tuft on final bone
    if (i === 5) {
      const tuft = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.19, 6), hornMat);
      tuft.rotation.x = -Math.PI / 2 + 0.25;
      tuft.scale.set(0.75, 1, 1.25);
      tuft.position.set(0, 0.04, -segLen - 0.05);
      b.add(tuft);
    }

    tailBones.push(b);
    parentBone = b;
  }

  // ── Hovering Glowing Jade Spirit Orb (여의주) + Tilted Orbital Ring + 4-Point Stars ──
  const orbGroup = new THREE.Group();
  orbGroup.position.set(-0.34, 1.18, 0.28);
  group.add(orbGroup);

  const orbCore = new THREE.Mesh(new THREE.SphereGeometry(0.088, 20, 16), orbCoreMat);
  orbGroup.add(orbCore);
  const orbShell = new THREE.Mesh(new THREE.SphereGeometry(0.128, 20, 16), orbShellMat);
  orbGroup.add(orbShell);
  const orbRing = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.008, 8, 36), orbRingMat);
  orbRing.rotation.set(Math.PI * 0.42, 0.35, 0);
  orbGroup.add(orbRing);

  const starGeo = makeFourPointStarGeo(0.036, 0.009);
  const stars = [0, 1, 2].map((i) => {
    const st = new THREE.Mesh(starGeo, starMat);
    orbGroup.add(st);
    return { mesh: st, phase: i * ((Math.PI * 2) / 3) };
  });

  // ── Runtime Animation State ──
  let facingYaw = 0;
  let lastEmoteAt = null;
  let lastSpeechAt = null;
  let activeEmote = null;
  let emoteTimer = 0;
  let speechTimer = 0;
  let blinkCooldown = 3.2;
  let blinkProgress = -1;
  let lastFaceDrawTime = 0;
  let walkCycle = 0;
  const headWorldTmp = new THREE.Vector3();

  function setTheme(nextTheme) {
    const isNight = nextTheme === 'night';
    outlineMat.color.setHex(isNight ? 0x0e1922 : 0x1a2530);
    hornMat.emissiveIntensity = isNight ? 0.62 : 0.34;
  }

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

    // Trigger choreographed emote
    if (incomingEmoteAt && incomingEmoteAt !== lastEmoteAt) {
      lastEmoteAt = incomingEmoteAt;
      activeEmote = lastEmote || 'wave';
      emoteTimer = 1.85;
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

    // Natural head & eye look-at toward player
    let lookYaw = 0;
    let lookPitch = 0;
    if (playerPos) {
      const pdx = playerPos.x - group.position.x;
      const pdy = playerPos.y - (group.position.y + 1.46);
      const pdz = playerPos.z - group.position.z;
      const distXZ = Math.max(0.001, Math.hypot(pdx, pdz));
      if (distXZ < 12) {
        lookYaw = clampAngle(shortestAngleDiff(facingYaw, Math.atan2(pdx, pdz)), 0.85);
        lookPitch = clampAngle(-Math.atan2(pdy, distXZ), 0.42);
      }
    }

    // Emote & speech timers
    let emotePhase = 0;
    if (emoteTimer > 0) {
      emoteTimer = Math.max(0, emoteTimer - dt);
      emotePhase = 1 - emoteTimer / 1.85;
      if (emoteTimer === 0) activeEmote = null;
    }
    if (speechTimer > 0) speechTimer = Math.max(0, speechTimer - dt);

    // Randomized natural blinking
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

    // Mouth lip-sync during active speech
    const mouthOpen = !reducedMotion && speechTimer > 0
      ? Math.max(0, Math.sin(elapsed * 16) * 0.5 + 0.5) * Math.min(1, speechTimer * 1.5)
      : 0;

    // Redraw dynamic face texture cleanly (throttled when idle, responsive on state changes)
    const effectiveExpr =
      activeEmote === 'wave' || activeEmote === 'celebrate' || activeEmote === 'sparkle' ? 'success' :
      activeEmote === 'rest' ? 'resting' :
      activeEmote === 'focus' ? 'working' :
      expression;

    const faceDirty =
      faceState.expression !== effectiveExpr ||
      Math.abs(faceState.blink - blink) > 0.08 ||
      Math.abs(faceState.mouthOpen - mouthOpen) > 0.12 ||
      Math.abs(faceState.lookX - lookYaw / 0.85) > 0.12 ||
      Math.abs(faceState.lookY - lookPitch / 0.42) > 0.12;

    if (faceDirty && elapsed - lastFaceDrawTime >= 0.03) {
      faceState.expression = effectiveExpr;
      faceState.blink = blink;
      faceState.mouthOpen = mouthOpen;
      faceState.lookX = clampAngle(lookYaw / 0.85, 1);
      faceState.lookY = clampAngle(lookPitch / 0.42, 1);
      drawAnimeFace(faceCtx, faceState);
      faceTex.needsUpdate = true;
      lastFaceDrawTime = elapsed;
    }

    // Breathing & locomotion cycles
    const isWalking = moveSpeed > 0.18;
    const motion = reducedMotion ? 0 : 1;
    if (isWalking && motion) walkCycle += dt * Math.min(8.5, 3.2 + moveSpeed * 2.2);
    const breath = motion ? Math.sin(elapsed * 2.1) : 0;

    // Base resting pose targets
    let hipY = 0.86 + breath * 0.008;
    let spineX = 0;
    let chestX = breath * 0.025;
    let headZ = motion ? Math.sin(elapsed * 0.9) * 0.025 : 0;
    let lArmX = 0.08, lArmZ = 0.16, lElbowX = -0.18;
    let rArmX = 0.08, rArmZ = -0.16, rElbowX = -0.18;
    let lLegX = 0, lKneeX = 0, rLegX = 0, rKneeX = 0;
    let orbTargetX = -0.34, orbTargetY = 1.18 + breath * 0.055, orbTargetZ = 0.28;
    teacup.visible = false;

    if (isWalking && motion) {
      const sw = Math.sin(walkCycle);
      hipY = 0.86 + Math.abs(Math.cos(walkCycle)) * 0.032;
      lLegX = sw * 0.42;
      lKneeX = Math.max(0, -sw) * 0.35;
      rLegX = -sw * 0.42;
      rKneeX = Math.max(0, sw) * 0.35;
      lArmX = -sw * 0.28;
      rArmX = sw * 0.28;
      spineX = 0.06;
    } else if (activeEmote) {
      if (activeEmote === 'wave') {
        rArmX = -2.35;
        rArmZ = -0.55;
        rElbowX = -0.35 + (motion ? Math.sin(emotePhase * Math.PI * 5) * 0.32 : 0);
        headZ = 0.12;
        hipY += motion ? Math.abs(Math.sin(emotePhase * Math.PI * 2)) * 0.04 : 0;
      } else if (activeEmote === 'celebrate' || activeEmote === 'sparkle') {
        lArmX = -2.45; lArmZ = 0.38; lElbowX = -0.22;
        rArmX = -2.45; rArmZ = -0.38; rElbowX = -0.22;
        hipY += motion ? Math.abs(Math.sin(emotePhase * Math.PI * 3)) * 0.16 * (1 - emotePhase * 0.4) : 0;
        orbTargetX = 0; orbTargetY = 1.88; orbTargetZ = 0.12;
      } else if (activeEmote === 'focus') {
        lArmX = -1.05; lArmZ = -0.22; lElbowX = -0.65;
        rArmX = -1.05; rArmZ = 0.22; rElbowX = -0.65;
        orbTargetX = 0; orbTargetY = 1.12; orbTargetZ = 0.38;
        chestX = 0.08;
      } else if (activeEmote === 'tea') {
        teacup.visible = true;
        rArmX = -1.15; rArmZ = 0.12; rElbowX = -0.52;
        spineX = 0.18;
      } else if (activeEmote === 'rest') {
        hipY = 0.8 + breath * 0.015;
        chestX = 0.09;
        headZ = -0.14;
        lArmX = -0.22; rArmX = -0.22;
      } else if (activeEmote === 'observe') {
        rArmX = -1.42; rArmZ = 0.3; rElbowX = -1.15;
        headZ = 0.15;
      }
    } else if (expression === 'working') {
      lArmX = -0.68; rArmX = -0.68; lElbowX = -0.7; rElbowX = -0.7;
      orbTargetX = 0; orbTargetY = 1.16; orbTargetZ = 0.42;
    } else if (expression === 'resting') {
      headZ = -0.09;
      chestX = 0.06;
    }

    const poseAlpha = smoothFactor(9, dt);
    hips.position.y = THREE.MathUtils.lerp(hips.position.y, hipY, poseAlpha);
    spine.rotation.x = THREE.MathUtils.lerp(spine.rotation.x, spineX, poseAlpha);
    chest.rotation.x = THREE.MathUtils.lerp(chest.rotation.x, chestX, poseAlpha);

    neck.rotation.y = THREE.MathUtils.lerp(neck.rotation.y, lookYaw * 0.35, poseAlpha);
    neck.rotation.x = THREE.MathUtils.lerp(neck.rotation.x, lookPitch * 0.35, poseAlpha);
    head.rotation.y = THREE.MathUtils.lerp(head.rotation.y, lookYaw * 0.65, poseAlpha);
    head.rotation.x = THREE.MathUtils.lerp(head.rotation.x, lookPitch * 0.65, poseAlpha);
    head.rotation.z = THREE.MathUtils.lerp(head.rotation.z, headZ, poseAlpha);

    leftArm.upperPivot.rotation.x = THREE.MathUtils.lerp(leftArm.upperPivot.rotation.x, lArmX, poseAlpha);
    leftArm.upperPivot.rotation.z = THREE.MathUtils.lerp(leftArm.upperPivot.rotation.z, lArmZ, poseAlpha);
    leftArm.elbowPivot.rotation.x = THREE.MathUtils.lerp(leftArm.elbowPivot.rotation.x, lElbowX, poseAlpha);
    rightArm.upperPivot.rotation.x = THREE.MathUtils.lerp(rightArm.upperPivot.rotation.x, rArmX, poseAlpha);
    rightArm.upperPivot.rotation.z = THREE.MathUtils.lerp(rightArm.upperPivot.rotation.z, rArmZ, poseAlpha);
    rightArm.elbowPivot.rotation.x = THREE.MathUtils.lerp(rightArm.elbowPivot.rotation.x, rElbowX, poseAlpha);

    leftLeg.thighPivot.rotation.x = THREE.MathUtils.lerp(leftLeg.thighPivot.rotation.x, lLegX, poseAlpha);
    leftLeg.kneePivot.rotation.x = THREE.MathUtils.lerp(leftLeg.kneePivot.rotation.x, lKneeX, poseAlpha);
    rightLeg.thighPivot.rotation.x = THREE.MathUtils.lerp(rightLeg.thighPivot.rotation.x, rLegX, poseAlpha);
    rightLeg.kneePivot.rotation.x = THREE.MathUtils.lerp(rightLeg.kneePivot.rotation.x, rKneeX, poseAlpha);

    // PhysBone-like gentle lag on cheek hair locks & bow ribbon tails
    if (motion) {
      for (const hl of hairLocks) {
        hl.pivot.rotation.z = hl.side * (0.04 + Math.sin(elapsed * 1.9 + hl.side) * 0.035) + moveSpeed * 0.05 * hl.side;
        hl.pivot.rotation.x = Math.cos(elapsed * 1.5) * 0.025 + Math.min(0.18, moveSpeed * 0.08);
      }
      for (const bt of bowTailPivots) {
        bt.pivot.rotation.z = bt.s * 0.08 + Math.sin(elapsed * 2.6 + bt.s) * 0.08;
        bt.pivot.rotation.x = Math.sin(elapsed * 1.7) * 0.06 + Math.min(0.25, moveSpeed * 0.12);
      }
      // Sinuous 6-bone turquoise dragon tail wave
      tailBones.forEach((b, idx) => {
        b.rotation.y = Math.sin(elapsed * 1.85 - idx * 0.58) * (0.14 + idx * 0.045);
        b.rotation.x = (idx === 0 ? 0.25 : 0.08) + Math.cos(elapsed * 1.25 - idx * 0.42) * 0.045;
      });
    }

    // Hovering glowing jade spirit orb & orbiting golden 4-point stars
    orbGroup.position.x = THREE.MathUtils.lerp(orbGroup.position.x, orbTargetX, poseAlpha);
    orbGroup.position.y = THREE.MathUtils.lerp(orbGroup.position.y, orbTargetY, poseAlpha);
    orbGroup.position.z = THREE.MathUtils.lerp(orbGroup.position.z, orbTargetZ, poseAlpha);
    if (motion) {
      orbRing.rotation.z += dt * (activeEmote === 'focus' || activeEmote === 'celebrate' ? 2.4 : 0.72);
      for (const s of stars) {
        const a = elapsed * 1.45 + s.phase;
        s.mesh.position.set(Math.cos(a) * 0.19, Math.sin(a * 1.7) * 0.09, Math.sin(a) * 0.19);
        s.mesh.rotation.z = a;
      }
    }
  }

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
    return { meshes, triangles: Math.round(triangles), tailBones: tailBones.length };
  }

  function dispose() {
    gradMap.dispose();
    faceTex.dispose();
    group.traverse((obj) => {
      if (obj.geometry) obj.geometry.dispose();
      if (obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) m.dispose();
      }
    });
  }

  return { group, getHeadWorldPosition, setTheme, update, dispose, getStats };
}
