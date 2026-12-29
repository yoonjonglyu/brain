// apps/yongyeon/src/renderers/web-play/agent-avatars.js
// Built-in zero-download 3D chibi-anime preset pack orchestrator for Yongyeon teammates & external AI agents.

import * as THREE from 'three';
import {
  AGENT_ARCHETYPES,
  getAgentArchetype,
  resolveAgentArchetype,
  getToonGradientMap,
  addChibiOutline,
  createChibiFaceTexture,
} from './avatars/agent-archetypes.js';
import { attachAgentChibiAccessories } from './avatars/agent-chibi-accessories.js';

export { AGENT_ARCHETYPES, getAgentArchetype, resolveAgentArchetype };

export function createAgentChibiAvatar(presetOrId, { theme = 'light' } = {}) {
  const spec = typeof presetOrId === 'string' ? getAgentArchetype(presetOrId) : (presetOrId || AGENT_ARCHETYPES[0]);
  const grad = getToonGradientMap();
  const group = new THREE.Group();
  const disposables = [];
  const emissiveEntries = [];

  const trackMat = (mat) => {
    disposables.push(mat);
    return mat;
  };
  const trackEmissive = (mat, dayI, nightI) => {
    disposables.push(mat);
    emissiveEntries.push({ mat, dayI, nightI });
    mat.emissiveIntensity = theme === 'night' ? nightI : dayI;
    return mat;
  };
  const trackGeo = (geo) => {
    disposables.push(geo);
    return geo;
  };

  const outlineMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: theme === 'night' ? 0x0d1822 : 0x1c2532,
      side: THREE.BackSide,
    })
  );

  const skinMat = trackMat(new THREE.MeshToonMaterial({ color: 0xfff1e6, gradientMap: grad }));
  const sockMat = trackMat(new THREE.MeshToonMaterial({ color: 0xf4f7fb, gradientMap: grad }));
  const hairTopMat = trackMat(new THREE.MeshToonMaterial({ color: new THREE.Color(spec.hairTop), gradientMap: grad }));
  const hairTipMat = trackMat(new THREE.MeshToonMaterial({ color: new THREE.Color(spec.hairTip), gradientMap: grad }));
  const outfitMat = trackMat(new THREE.MeshToonMaterial({ color: new THREE.Color(spec.outfitMain), gradientMap: grad }));
  const trimMat = trackMat(new THREE.MeshToonMaterial({ color: new THREE.Color(spec.outfitTrim), gradientMap: grad }));
  const accentMat = trackEmissive(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(spec.accent),
      emissive: new THREE.Color(spec.accent),
      roughness: 0.28,
      metalness: 0.24,
    }),
    0.26,
    0.68
  );

  const root = new THREE.Group();
  root.scale.setScalar(spec.scale || 0.96);
  group.add(root);

  // Rounded chibi legs, white socks & dainty rounded ankle boots
  const thighGeo = trackGeo(new THREE.CapsuleGeometry(0.052, 0.12, 6, 12));
  const sockGeo = trackGeo(new THREE.CapsuleGeometry(0.05, 0.12, 6, 12));
  const bootGeo = trackGeo(new THREE.SphereGeometry(0.068, 12, 10));
  for (const sx of [-0.082, 0.082]) {
    const thigh = new THREE.Mesh(thighGeo, skinMat);
    thigh.position.set(sx, 0.3, 0);
    thigh.castShadow = true;
    root.add(thigh);
    const sock = new THREE.Mesh(sockGeo, sockMat);
    sock.position.set(sx, 0.16, 0);
    sock.castShadow = true;
    root.add(sock);
    const boot = new THREE.Mesh(bootGeo, trimMat);
    boot.position.set(sx, 0.058, 0.025);
    boot.scale.set(0.92, 0.72, 1.32);
    boot.castShadow = true;
    addChibiOutline(boot, outlineMat, 1.05);
    root.add(boot);
  }

  // Torso (tailored to outfitStyle)
  const isDress = spec.outfitStyle === 'crystal_dress' || spec.outfitStyle === 'starlight_mantle';
  const body = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(isDress ? 0.135 : 0.145, isDress ? 0.26 : 0.22, 0.44, 18)),
    outfitMat
  );
  body.position.y = 0.56;
  body.castShadow = true;
  addChibiOutline(body, outlineMat, 1.03);
  root.add(body);

  const hem = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(isDress ? 0.255 : 0.218, 0.022, 8, 26)), trimMat);
  hem.rotation.x = Math.PI / 2;
  hem.position.y = 0.35;
  root.add(hem);

  if (spec.outfitStyle === 'academic_vest') {
    const vest = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.15, 0.185, 0.24, 18)), trimMat);
    vest.position.y = 0.63;
    root.add(vest);
    const btnGeo = trackGeo(new THREE.SphereGeometry(0.014, 8, 8));
    for (const by of [0.67, 0.61, 0.55]) {
      const btn = new THREE.Mesh(btnGeo, accentMat);
      btn.position.set(0, by, 0.168);
      root.add(btn);
    }
  } else if (spec.outfitStyle === 'techwear_crop') {
    const highNeck = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.138, 0.148, 0.12, 16)), trimMat);
    highNeck.position.y = 0.72;
    root.add(highNeck);
    const stripe = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.175, 0.016, 8, 22)), accentMat);
    stripe.rotation.x = Math.PI / 2;
    stripe.position.y = 0.57;
    root.add(stripe);
  } else if (spec.outfitStyle === 'school_suspender') {
    const skirt = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.17, 0.245, 0.22, 18)), trimMat);
    skirt.position.y = 0.45;
    root.add(skirt);
    const strapGeo = trackGeo(new THREE.BoxGeometry(0.022, 0.24, 0.018));
    for (const sx of [-0.068, 0.068]) {
      const strap = new THREE.Mesh(strapGeo, trimMat);
      strap.position.set(sx, 0.66, 0.156);
      root.add(strap);
    }
    const hemStarMat = trackMat(new THREE.MeshBasicMaterial({ color: 0xfef08a }));
    const hemStarGeo = trackGeo(new THREE.OctahedronGeometry(0.016, 0));
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2;
      const st = new THREE.Mesh(hemStarGeo, hemStarMat);
      st.position.set(Math.sin(ang) * 0.238, 0.365, Math.cos(ang) * 0.238);
      root.add(st);
    }
  } else if (spec.outfitStyle === 'scribe_cape' || spec.outfitStyle === 'starlight_mantle' || spec.outfitStyle === 'wanderer_poncho') {
    const cape = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.16, 0.29, 0.24, 18, 1, true)),
      spec.outfitStyle === 'wanderer_poncho' ? accentMat : trimMat
    );
    cape.position.y = 0.67;
    cape.material.side = THREE.DoubleSide;
    root.add(cape);
  } else if (spec.outfitStyle === 'cyber_hood' || spec.outfitStyle === 'zephyr_jacket') {
    const hoodCollar = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.165, 0.042, 10, 22)), trimMat);
    hoodCollar.rotation.x = Math.PI * 0.44;
    hoodCollar.position.set(0, 0.76, -0.02);
    root.add(hoodCollar);
  } else if (spec.outfitStyle === 'whale_maid') {
    const apron = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.145, 0.23, 0.34, 16, 1, true, -0.95, 1.9)), trimMat);
    apron.position.set(0, 0.49, 0.015);
    apron.material.side = THREE.DoubleSide;
    root.add(apron);
    const bib = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.14, 0.13, 0.02)), trimMat);
    bib.position.set(0, 0.69, 0.142);
    root.add(bib);
  } else if (spec.outfitStyle === 'sailor_collar') {
    const sailorFlap = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.28, 0.024, 0.16)), trimMat);
    sailorFlap.position.set(0, 0.74, -0.08);
    sailorFlap.rotation.x = 0.25;
    root.add(sailorFlap);
  } else if (spec.outfitStyle === 'crystal_dress') {
    const waistBow = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.175, 0.018, 8, 22)), accentMat);
    waistBow.rotation.x = Math.PI / 2;
    waistBow.position.y = 0.57;
    root.add(waistBow);
  }

  const collar = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.135, 0.024, 8, 20)), trimMat);
  collar.rotation.x = Math.PI / 2;
  collar.position.y = 0.76;
  root.add(collar);

  const ribbon = new THREE.Mesh(trackGeo(new THREE.OctahedronGeometry(0.052, 0)), accentMat);
  ribbon.position.set(0, 0.72, 0.145);
  ribbon.scale.set(1.25, 0.85, 0.6);
  root.add(ribbon);

  const jadeBroochMat = trackEmissive(
    new THREE.MeshPhysicalMaterial({
      color: 0x5ce4d2,
      emissive: new THREE.Color(0x26ad9d),
      roughness: 0.16,
      metalness: 0.22,
      clearcoat: 0.85,
    }),
    0.45,
    0.92
  );
  const jadeBrooch = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.025, 12, 10)), jadeBroochMat);
  jadeBrooch.position.set(0, 0.72, 0.178);
  root.add(jadeBrooch);
  const broochRim = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.029, 0.005, 6, 16)), trimMat);
  broochRim.position.set(0, 0.72, 0.175);
  root.add(broochRim);

  // Arms + dainty hands
  const isWideSleeve = spec.outfitStyle === 'astral_sleeves';
  const armGeo = trackGeo(
    isWideSleeve
      ? new THREE.CylinderGeometry(0.044, 0.092, 0.26, 12)
      : new THREE.CapsuleGeometry(0.046, 0.19, 6, 10)
  );
  const handGeo = trackGeo(new THREE.SphereGeometry(0.04, 10, 8));
  const lArm = new THREE.Group();
  lArm.position.set(-0.205, 0.68, 0.015);
  const lArmMesh = new THREE.Mesh(armGeo, outfitMat);
  lArmMesh.position.y = -0.1;
  lArmMesh.castShadow = true;
  lArm.add(lArmMesh);
  const lHand = new THREE.Mesh(handGeo, skinMat);
  lHand.position.y = -0.23;
  lArm.add(lHand);
  lArm.rotation.z = 0.28;
  root.add(lArm);

  const rArm = new THREE.Group();
  rArm.position.set(0.205, 0.68, 0.015);
  const rArmMesh = new THREE.Mesh(armGeo, outfitMat);
  rArmMesh.position.y = -0.1;
  rArmMesh.castShadow = true;
  rArm.add(rArmMesh);
  const rHand = new THREE.Mesh(handGeo, skinMat);
  rHand.position.y = -0.23;
  rArm.add(rHand);
  rArm.rotation.z = -0.28;
  root.add(rArm);

  // Head pivot
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 1.03, 0);
  root.add(headPivot);

  const faceTexObj = createChibiFaceTexture(spec);
  const headGeo = trackGeo(new THREE.SphereGeometry(0.275, 24, 20));
  const headMat = faceTexObj
    ? trackMat(new THREE.MeshToonMaterial({ map: faceTexObj.tex, gradientMap: grad }))
    : skinMat;
  if (faceTexObj) disposables.push(faceTexObj.tex);
  const head = new THREE.Mesh(headGeo, headMat);
  head.rotation.y = -Math.PI / 2;
  head.scale.set(1.02, 0.96, 0.98);
  head.castShadow = true;
  addChibiOutline(head, outlineMat, 1.026);
  headPivot.add(head);

  const hairCap = new THREE.Mesh(
    trackGeo(new THREE.SphereGeometry(0.292, 22, 16, 0, Math.PI * 2, 0, Math.PI * 0.62)),
    hairTopMat
  );
  hairCap.position.y = 0.022;
  hairCap.castShadow = true;
  addChibiOutline(hairCap, outlineMat, 1.025);
  headPivot.add(hairCap);

  const bangGeo = trackGeo(new THREE.ConeGeometry(0.056, 0.185, 8));
  for (let i = -2; i <= 2; i++) {
    const bang = new THREE.Mesh(bangGeo, i % 2 === 0 ? hairTopMat : hairTipMat);
    const sweep = spec.hairStyle === 'wind_swept' ? 0.28 : spec.hairStyle === 'cyber_short' ? -0.14 : 0;
    bang.position.set(i * 0.068 + sweep * 0.08, 0.148, 0.236 - Math.abs(i) * 0.022);
    bang.rotation.x = Math.PI + 0.22;
    bang.rotation.z = -i * 0.12 + sweep;
    headPivot.add(bang);
  }

  const sideLockGeo = trackGeo(new THREE.CapsuleGeometry(0.044, 0.22, 6, 10));
  for (const sx of [-0.24, 0.24]) {
    const lock = new THREE.Mesh(sideLockGeo, hairTipMat);
    const lockLen = spec.hairStyle === 'deep_wave' || spec.hairStyle === 'astral_buns' ? 1.35 : spec.hairStyle === 'cyber_short' ? 0.68 : 1.0;
    lock.scale.set(1, lockLen, 1);
    lock.position.set(sx, -0.06 - (lockLen - 1) * 0.08, 0.08);
    lock.rotation.z = sx < 0 ? 0.12 : -0.12;
    headPivot.add(lock);
  }

  if (spec.hairStyle === 'long_wave_ribbon') {
    const longWave = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.24, 0.31, 0.58, 18)), hairTopMat);
    longWave.position.set(0, -0.24, -0.12);
    longWave.rotation.x = 0.14;
    addChibiOutline(longWave, outlineMat, 1.03);
    headPivot.add(longWave);
  } else if (spec.hairStyle === 'silver_bob') {
    const bob = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.285, 18, 14)), hairTopMat);
    bob.position.set(0, -0.04, -0.06);
    bob.scale.set(1.04, 0.94, 0.92);
    addChibiOutline(bob, outlineMat, 1.025);
    headPivot.add(bob);
  } else if (spec.hairStyle === 'side_ponytail') {
    const back = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.275, 18, 14)), hairTipMat);
    back.position.set(0, -0.05, -0.075);
    headPivot.add(back);
    const pony = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(0.11, 0.42, 12)), hairTipMat);
    pony.position.set(-0.24, -0.18, -0.16);
    pony.rotation.set(0.35, 0, 0.42);
    addChibiOutline(pony, outlineMat, 1.03);
    headPivot.add(pony);
  } else if (spec.hairStyle === 'cyber_short') {
    const back = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.268, 16, 12)), hairTopMat);
    back.position.set(0, -0.01, -0.065);
    back.scale.set(1.02, 0.92, 0.88);
    headPivot.add(back);
    const spikeGeo = trackGeo(new THREE.ConeGeometry(0.052, 0.16, 6));
    for (let i = -2; i <= 2; i++) {
      const sp = new THREE.Mesh(spikeGeo, hairTipMat);
      sp.position.set(i * 0.085, -0.12, -0.22);
      sp.rotation.x = -0.85;
      headPivot.add(sp);
    }
  } else if (spec.hairStyle === 'twin_tails') {
    const back = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.272, 16, 12)), hairTopMat);
    back.position.set(0, -0.03, -0.068);
    headPivot.add(back);
    const tailGeo = trackGeo(new THREE.ConeGeometry(0.095, 0.48, 12));
    for (const sx of [-1, 1]) {
      const tt = new THREE.Mesh(tailGeo, hairTipMat);
      tt.position.set(sx * 0.29, -0.16, -0.1);
      tt.rotation.z = sx * 0.34;
      tt.rotation.x = 0.16;
      addChibiOutline(tt, outlineMat, 1.03);
      headPivot.add(tt);
    }
  } else if (spec.hairStyle === 'deep_wave') {
    const longBack = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.24, 0.32, 0.56, 16)), hairTipMat);
    longBack.position.set(0, -0.24, -0.12);
    longBack.rotation.x = 0.16;
    addChibiOutline(longBack, outlineMat, 1.03);
    headPivot.add(longBack);
  } else if (spec.hairStyle === 'fluffy_bob') {
    const puff = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.315, 20, 16)), hairTopMat);
    puff.position.set(0, -0.06, -0.08);
    puff.scale.set(1.12, 1.05, 0.92);
    addChibiOutline(puff, outlineMat, 1.025);
    headPivot.add(puff);
  } else if (spec.hairStyle === 'astral_buns') {
    const longBack = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.22, 0.28, 0.5, 16)), hairTipMat);
    longBack.position.set(0, -0.22, -0.12);
    headPivot.add(longBack);
    const bunGeo = trackGeo(new THREE.SphereGeometry(0.09, 12, 10));
    for (const sx of [-0.19, 0.19]) {
      const b = new THREE.Mesh(bunGeo, hairTopMat);
      b.position.set(sx, 0.25, -0.04);
      addChibiOutline(b, outlineMat, 1.04);
      headPivot.add(b);
    }
  } else if (spec.hairStyle === 'wind_swept') {
    const back = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.27, 16, 12)), hairTopMat);
    back.position.set(0, -0.03, -0.07);
    headPivot.add(back);
    const swept = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(0.115, 0.42, 10)), hairTipMat);
    swept.position.set(0.14, -0.02, -0.26);
    swept.rotation.set(-0.95, 0, -0.45);
    addChibiOutline(swept, outlineMat, 1.03);
    headPivot.add(swept);
  } else if (spec.hairStyle === 'crystal_twins') {
    const back = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.275, 18, 14)), hairTipMat);
    back.position.set(0, -0.05, -0.07);
    headPivot.add(back);
    const bunGeo = trackGeo(new THREE.SphereGeometry(0.085, 12, 10));
    for (const sx of [-0.24, 0.24]) {
      const b = new THREE.Mesh(bunGeo, hairTopMat);
      b.position.set(sx, 0.14, -0.06);
      headPivot.add(b);
    }
  }

  const { floatingProp, dragonTail, miniWings, orbitRing } = attachAgentChibiAccessories({
    spec,
    root,
    headPivot,
    hairTopMat,
    outfitMat,
    trimMat,
    accentMat,
    trackMat,
    trackEmissive,
    trackGeo,
  });

  let nextBlinkAt = 1.5 + Math.random() * 3.0;
  let blinkPhase = 0;

  function setTheme(nextTheme) {
    const isNight = nextTheme === 'night';
    outlineMat.color.setHex(isNight ? 0x0d1822 : 0x1c2532);
    for (const entry of emissiveEntries) {
      entry.mat.emissiveIntensity = isNight ? entry.nightI : entry.dayI;
    }
  }

  function update(dt, { elapsed = 0 } = {}) {
    const breath = Math.sin(elapsed * 2.2) * 0.016;
    root.position.y = breath;
    headPivot.rotation.z = Math.sin(elapsed * 1.15) * 0.035;
    lArm.rotation.z = 0.28 + Math.sin(elapsed * 1.9) * 0.05;
    rArm.rotation.z = -0.28 - Math.sin(elapsed * 1.9) * 0.05;

    if (dragonTail) {
      dragonTail.rotation.y = Math.sin(elapsed * 2.8) * 0.22;
    }
    if (miniWings) {
      const flap = Math.sin(elapsed * 5.2) * 0.14;
      miniWings.children[0].rotation.y = flap;
      miniWings.children[1].rotation.y = -flap;
    }
    if (orbitRing) {
      orbitRing.rotation.z += dt * 2.2;
    }

    if (floatingProp) {
      floatingProp.rotation.y += dt * 1.4;
      floatingProp.position.y = 0.98 + Math.sin(elapsed * 2.4) * 0.065;
    }

    if (faceTexObj) {
      if (elapsed >= nextBlinkAt) {
        blinkPhase += dt * 9.5;
        if (blinkPhase >= 2) {
          blinkPhase = 0;
          nextBlinkAt = elapsed + 2.4 + Math.random() * 3.2;
          faceTexObj.draw(0);
          faceTexObj.tex.needsUpdate = true;
        } else {
          const val = blinkPhase <= 1 ? blinkPhase : 2 - blinkPhase;
          faceTexObj.draw(val);
          faceTexObj.tex.needsUpdate = true;
        }
      }
    }
  }

  function dispose() {
    for (const d of disposables) {
      try { d.dispose?.(); } catch {}
    }
  }

  return {
    kind: 'chibi_preset',
    presetId: spec.id,
    spec,
    group,
    setTheme,
    update,
    dispose,
  };
}
