// apps/yongyeon/src/renderers/web-play/avatars/dragon-accessories.js
// Canonical Aria Azure Dragon bone-mounted accessories (horns, hairpin, side bun, tail, hovering spirit orb).

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { smoothFactor } from './vrm-idle-pose.js';
import {
  createDragonScaleTexture,
  makeSculptedTube,
  makeScallopedFinRibbon,
} from './dragon-geometry.js';

export function attachAriaDragonAccessories(vrm, group, avatarHeight, basis) {
  const { isVrm0, fwdZ, leftX } = basis;
  const disposables = [];
  const track = (obj) => {
    if (obj?.isBufferGeometry || obj?.isMaterial || obj?.isTexture) disposables.push(obj);
    return obj;
  };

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
      emissiveIntensity: 0.56,
    })
  );
  const hornCoreMat = track(
    new THREE.MeshBasicMaterial({
      color: 0xc8fff8,
      transparent: true,
      opacity: 0.65,
    })
  );
  const hornCollarMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xdbb974,
      roughness: 0.3,
      metalness: 0.72,
      emissive: new THREE.Color(0x725928),
      emissiveIntensity: 0.18,
    })
  );
  const jadeMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x52dccb,
      roughness: 0.28,
      metalness: 0.1,
      emissive: new THREE.Color(0x28b8a6),
      emissiveIntensity: 0.34,
    })
  );
  const bunHairMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xeef3f6,
      roughness: 0.62,
      metalness: 0.02,
      emissive: new THREE.Color(0x9fb8c2),
      emissiveIntensity: 0.14,
    })
  );
  const bowNavyMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x1e273c,
      roughness: 0.55,
      metalness: 0.08,
    })
  );
  const scaleTex = track(createDragonScaleTexture());
  const tailMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      ...(scaleTex ? { map: scaleTex } : { vertexColors: true }),
      roughness: 0.3,
      metalness: 0.06,
      clearcoat: 0.42,
      clearcoatRoughness: 0.28,
      emissive: new THREE.Color(0x1b8e84),
      emissiveIntensity: 0.28,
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
      emissiveIntensity: 0.5,
      depthWrite: false,
    })
  );
  const orbCoreMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xa6fff4,
      emissive: new THREE.Color(0x42e8d4),
      emissiveIntensity: 1.45,
      roughness: 0.1,
      metalness: 0.04,
    })
  );
  const orbShellMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x62e8d8,
      emissive: new THREE.Color(0x3ad8c4),
      emissiveIntensity: 0.45,
      transparent: true,
      opacity: 0.34,
      roughness: 0.08,
      depthWrite: false,
    })
  );
  const orbRingMat = track(
    new THREE.MeshBasicMaterial({
      color: 0xb6fff6,
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
    })
  );
  const sparkleMat = track(
    new THREE.MeshBasicMaterial({
      color: 0xfff3b8,
      transparent: true,
      opacity: 0.92,
    })
  );

  // ── Head accessories (cyan-jade coral horns, jade cloud hairpin, left side bun + navy bow) ──
  const headNode = vrm?.humanoid?.getNormalizedBoneNode?.('head');
  const headAcc = new THREE.Group();
  headAcc.name = 'aria-dragon-head-accessories';
  let hornTipRef = null;
  let hairpinRef = null;
  let bunRef = null;

  if (headNode) {
    headNode.add(headAcc);

    for (const side of [-1, 1]) {
      const hGroup = new THREE.Group();
      hGroup.name = side < 0 ? 'aria-horn-a' : 'aria-horn-b';
      hGroup.position.set(side * 0.066, 0.152, 0.026 * fwdZ);
      hGroup.rotation.set(-0.2 * fwdZ, 0, side * -0.24);
      headAcc.add(hGroup);

      // Delicate antique-gold root collar nestled cleanly into silver hair crown
      const collar = new THREE.Mesh(track(new THREE.TorusGeometry(0.023, 0.0042, 8, 20)), hornCollarMat);
      collar.rotation.x = Math.PI * 0.5;
      collar.position.y = 0.006;
      hGroup.add(collar);

      // Sculpted fluted translucent crystal-jade main antler + inner glowing filament core
      const mainCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(side * 0.014, 0.052, -0.008 * fwdZ),
        new THREE.Vector3(side * 0.036, 0.108, -0.002 * fwdZ),
        new THREE.Vector3(side * 0.04, 0.145, 0.01 * fwdZ),
        new THREE.Vector3(side * 0.022, 0.172, 0.02 * fwdZ),
      ]);
      hGroup.add(
        new THREE.Mesh(
          track(
            makeSculptedTube(mainCurve, 0.023, 0.0045, 22, 14, 0x22ab9b, 0xbafff4, {
              power: 0.85,
              fluteAmp: 0.075,
              fluteFreq: 5,
              tipCap: true,
            })
          ),
          hornMat
        )
      );
      hGroup.add(
        new THREE.Mesh(
          track(makeSculptedTube(mainCurve, 0.0075, 0.0018, 16, 8, 0xa8fff4, 0xeafffc, { tipCap: true })),
          hornCoreMat
        )
      );

      // Forward-outer coral fork
      const tine1 = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 0.013, 0.046, -0.006 * fwdZ),
        new THREE.Vector3(side * 0.05, 0.078, 0.014 * fwdZ),
        new THREE.Vector3(side * 0.068, 0.114, 0.024 * fwdZ),
      ]);
      hGroup.add(
        new THREE.Mesh(
          track(
            makeSculptedTube(tine1, 0.0135, 0.0032, 14, 10, 0x3ad0bf, 0xc2fff6, {
              power: 0.9,
              fluteAmp: 0.05,
              fluteFreq: 4,
              tipCap: true,
            })
          ),
          hornMat
        )
      );

      // Upper-back crest tine
      const tine2 = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 0.03, 0.092, -0.004 * fwdZ),
        new THREE.Vector3(side * 0.008, 0.125, -0.026 * fwdZ),
        new THREE.Vector3(side * 0.001, 0.148, -0.032 * fwdZ),
      ]);
      hGroup.add(
        new THREE.Mesh(
          track(
            makeSculptedTube(tine2, 0.011, 0.0028, 12, 10, 0x52e0cf, 0xd0fff8, {
              power: 0.9,
              fluteAmp: 0.045,
              fluteFreq: 4,
              tipCap: true,
            })
          ),
          hornMat
        )
      );

      if (!hornTipRef) {
        hornTipRef = new THREE.Object3D();
        hornTipRef.position.set(side * 0.022, 0.172, 0.02 * fwdZ);
        hGroup.add(hornTipRef);
      }
    }

    // Jade cloud hairpin on Aria's FRONT-LEFT temple fringe (matching aria-2d.png)
    const hairpin = new THREE.Group();
    hairpin.name = 'aria-jade-hairpin';
    hairpin.position.set(0.086 * leftX, 0.104, 0.104 * fwdZ);
    hairpin.rotation.set(0.08 * fwdZ, isVrm0 ? Math.PI - 0.56 : 0.56, -0.18 * leftX);
    headAcc.add(hairpin);
    for (const [cx, cy, cr] of [[-0.018, -0.004, 0.016], [0, 0.008, 0.021], [0.019, -0.004, 0.015]]) {
      const puff = new THREE.Mesh(track(new THREE.SphereGeometry(cr, 12, 10)), jadeMat);
      puff.scale.set(1.12, 0.86, 0.42);
      puff.position.set(cx, cy, 0);
      hairpin.add(puff);
    }
    hairpinRef = hairpin;

    // Canonical left side hair bun + dark navy ribbon bow (matching aria-2d.png)
    const bunGroup = new THREE.Group();
    bunGroup.name = 'aria-side-bun';
    bunGroup.position.set(0.138 * leftX, 0.112, -0.048 * fwdZ);
    headAcc.add(bunGroup);
    const bunMain = new THREE.Mesh(track(new THREE.SphereGeometry(0.068, 16, 14)), bunHairMat);
    bunMain.scale.set(0.92, 0.94, 0.96);
    bunMain.castShadow = true;
    bunGroup.add(bunMain);
    const bunSwirl = new THREE.Mesh(track(new THREE.TorusGeometry(0.052, 0.016, 8, 18)), bunHairMat);
    bunSwirl.rotation.y = Math.PI * 0.45;
    bunGroup.add(bunSwirl);

    const bowGroup = new THREE.Group();
    bowGroup.position.set(0.022 * leftX, -0.048, 0.02 * fwdZ);
    bowGroup.rotation.y = isVrm0 ? Math.PI - 0.65 : 0.65;
    bunGroup.add(bowGroup);
    for (const s of [-1, 1]) {
      const loop = new THREE.Mesh(track(new THREE.SphereGeometry(0.028, 10, 8)), bowNavyMat);
      loop.scale.set(1.25, 0.62, 0.36);
      loop.position.set(s * 0.028, 0.004, 0);
      loop.rotation.z = s * 0.3;
      bowGroup.add(loop);

      const tail = new THREE.Mesh(track(new THREE.BoxGeometry(0.02, 0.105, 0.008)), bowNavyMat);
      tail.position.set(s * 0.018, -0.055, -0.004);
      tail.rotation.z = s * 0.24;
      bowGroup.add(tail);
    }
    bunRef = bunGroup;
  }

  // ── Hips accessory: graceful S-curved turquoise-jade dragon tail behind back ──
  // Always sweeps strictly BEHIND (-fwdZ), gracefully out to Aria's LEFT (+leftX), and UP
  // so it peeks elegantly beside her left waist/hip just like aria-2d.png!
  const hipsNode = vrm?.humanoid?.getNormalizedBoneNode?.('hips');
  const tailRoot = new THREE.Group();
  tailRoot.name = 'aria-dragon-tail';
  let tailTipRef = null;
  if (hipsNode) {
    tailRoot.position.set(0, -0.03, -0.095 * fwdZ);
    hipsNode.add(tailRoot);

    const backZ = -fwdZ; // strictly BEHIND Aria's back
    const tailPts = [
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0.08 * leftX, -0.11, 0.16 * backZ),
      new THREE.Vector3(0.24 * leftX, -0.16, 0.27 * backZ),
      new THREE.Vector3(0.39 * leftX, -0.05, 0.24 * backZ),
      new THREE.Vector3(0.45 * leftX, 0.16, 0.19 * backZ),
      new THREE.Vector3(0.39 * leftX, 0.34, 0.15 * backZ),
      new THREE.Vector3(0.48 * leftX, 0.45, 0.12 * backZ),
    ];
    const tailCurve = new THREE.CatmullRomCurve3(tailPts);
    const tailMesh = new THREE.Mesh(
      track(
        makeSculptedTube(tailCurve, 0.056, 0.0075, 48, 16, 0x22998e, 0x7af5e4, {
          power: 0.92,
          scaleX: 0.94,
          scaleY: 1.08,
          tipCap: true,
        })
      ),
      tailMat
    );
    tailMesh.castShadow = true;
    tailRoot.add(tailMesh);

    // Continuous translucent scalloped dorsal fin ribbon (matching aria-2d.png!)
    const finRibbon = new THREE.Mesh(
      track(makeScallopedFinRibbon(tailCurve, 0.056, 0.0075, 56, 10)),
      crestMat
    );
    tailRoot.add(finRibbon);

    // Sleek pointed aqua fin-spade at tail tip
    const tipPos = tailPts[tailPts.length - 1];
    const tipPrev = tailPts[tailPts.length - 2];
    const tipDir = new THREE.Vector3().subVectors(tipPos, tipPrev).normalize();
    const tipSpade = new THREE.Mesh(track(new THREE.ConeGeometry(0.02, 0.088, 6)), crestMat);
    tipSpade.position.copy(tipPos).addScaledVector(tipDir, 0.025);
    tipSpade.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), tipDir);
    tipSpade.scale.set(0.55, 1.0, 1.25);
    tailRoot.add(tipSpade);

    tailTipRef = new THREE.Object3D();
    tailTipRef.position.copy(tipPos);
    tailRoot.add(tailTipRef);
  }

  // ── Hovering Jade Spirit Orb (여의주) on Aria's front-right side (world -X, viewer's left) ──
  const orbGroup = new THREE.Group();
  orbGroup.name = 'aria-spirit-orb';
  const orbBaseY = avatarHeight * 0.65;
  orbGroup.position.set(-0.44, orbBaseY, 0.28);
  group.add(orbGroup);

  orbGroup.add(new THREE.Mesh(track(new THREE.SphereGeometry(0.055, 18, 16)), orbCoreMat));
  orbGroup.add(new THREE.Mesh(track(new THREE.SphereGeometry(0.082, 18, 16)), orbShellMat));
  const orbRing1 = new THREE.Mesh(track(new THREE.TorusGeometry(0.125, 0.0055, 8, 36)), orbRingMat);
  orbRing1.rotation.set(Math.PI * 0.36, 0.38, 0);
  orbGroup.add(orbRing1);
  const orbRing2 = new THREE.Mesh(track(new THREE.TorusGeometry(0.155, 0.0035, 6, 36)), orbRingMat);
  orbRing2.rotation.set(Math.PI * 0.62, -0.45, 0.25);
  orbGroup.add(orbRing2);

  // Two delicate floating 4-point sparkle stars around the orb (matching aria-2d.png)
  const stars = [];
  for (const [sx, sy, sz, sr] of [[-0.14, 0.09, 0.03, 0.022], [0.12, -0.09, 0.05, 0.016]]) {
    const sGeo = track(new THREE.OctahedronGeometry(sr, 0));
    const star = new THREE.Mesh(sGeo, sparkleMat);
    star.position.set(sx, sy, sz);
    star.scale.set(0.65, 1.45, 0.65);
    orbGroup.add(star);
    stars.push(star);
  }

  // Soft jade point light radiating from the Spirit Orb onto Aria's face, hair & outfit
  const orbLight = new THREE.PointLight(0x62f5e0, 0.48, 2.6, 1.8);
  orbGroup.add(orbLight);

  // Track GLB emissive materials so setTheme(isNight) also updates Blender-crafted kit parts
  const kitEmissiveMats = [];
  let lastIsNight = false;
  const registerKitEmissive = (rootObj) => {
    if (!rootObj) return;
    rootObj.traverse((o) => {
      if (!o.isMesh || !o.material) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (m && m.emissive && m.emissive.getHex() > 0 && typeof m.emissiveIntensity === 'number') {
          const base = Math.max(0.28, m.emissiveIntensity);
          kitEmissiveMats.push({ mat: m, dayI: base, nightI: Math.min(2.2, base * 1.75) });
          m.emissiveIntensity = lastIsNight ? Math.min(2.2, base * 1.75) : base;
        }
      }
    });
  };

  // Upgrade sculpted dragon accessories asynchronously from Blender-crafted /models/aria_dragon_kit.glb
  // (keeps procedural meshes as instant zero-latency fallback).
  const kitLoader = new GLTFLoader();
  kitLoader
    .loadAsync('/models/aria_dragon_kit.glb')
    .then((kitGltf) => {
      if (!headAcc.parent && !tailRoot.parent && !orbGroup.parent) return;
      const sceneRoot = kitGltf?.scene;
      if (!sceneRoot) return;
      const pick = (name) => sceneRoot.getObjectByName(name)?.clone(true) || null;
      const kitHornL = pick('HornL');
      const kitHornR = pick('HornR');
      const kitHairpin = pick('Hairpin');
      const kitTail = pick('Tail');
      const kitOrb = pick('SpiritOrb');
      if (headNode && kitHornL && kitHornR) {
        const oldHornA = headAcc.getObjectByName('aria-horn-a');
        const oldHornB = headAcc.getObjectByName('aria-horn-b');
        if (oldHornA && oldHornB) {
          kitHornL.position.copy(oldHornA.position);
          kitHornL.rotation.copy(oldHornA.rotation);
          kitHornR.position.copy(oldHornB.position);
          kitHornR.rotation.copy(oldHornB.rotation);
          headAcc.remove(oldHornA, oldHornB);
          headAcc.add(kitHornL, kitHornR);
          registerKitEmissive(kitHornL);
          registerKitEmissive(kitHornR);
        }
      }
      if (headNode && kitHairpin && hairpinRef) {
        kitHairpin.position.set(0.118 * leftX, 0.118, -0.025 * fwdZ);
        kitHairpin.rotation.set(0.12 * fwdZ, isVrm0 ? Math.PI * 0.35 : -Math.PI * 0.65, -0.22 * leftX);
        headAcc.remove(hairpinRef);
        headAcc.add(kitHairpin);
        hairpinRef = kitHairpin;
        registerKitEmissive(kitHairpin);
      }
      if (hipsNode && kitTail) {
        for (const ch of [...tailRoot.children]) tailRoot.remove(ch);
        // Flip Z relative to VRM normalized bone forward so the dragon tail sweeps strictly BEHIND Aria's back
        kitTail.scale.set(leftX, 1, fwdZ);
        tailRoot.add(kitTail);
        registerKitEmissive(kitTail);
      }
      if (kitOrb) {
        for (const ch of [...orbGroup.children]) {
          if (!stars.includes(ch) && ch !== orbLight) orbGroup.remove(ch);
        }
        orbGroup.add(kitOrb);
        registerKitEmissive(kitOrb);
      }
    })
    .catch(() => {
      // Keep procedural dragon accessories silently on offline/test failure
    });

  return {
    refs: { hornTipRef, hairpinRef, bunRef, tailRoot, tailTipRef, orbGroup },
    setTheme(isNight) {
      lastIsNight = Boolean(isNight);
      hornMat.emissiveIntensity = isNight ? 0.92 : 0.52;
      jadeMat.emissiveIntensity = isNight ? 0.65 : 0.34;
      tailMat.emissiveIntensity = isNight ? 0.5 : 0.26;
      orbCoreMat.emissiveIntensity = isNight ? 2.1 : 1.45;
      orbLight.intensity = isNight ? 1.15 : 0.48;
      for (const entry of kitEmissiveMats) {
        entry.mat.emissiveIntensity = isNight ? entry.nightI : entry.dayI;
      }
    },
    update(dt, elapsed, { isWalking, activeEmote, reducedMotion, orbFocus = 0 }) {
      const motion = reducedMotion ? 0 : 1;
      const swayRate = activeEmote === 'celebrate' ? 4.2 : isWalking ? 3.8 : 1.55;
      const swayAmp = activeEmote === 'celebrate' ? 0.14 : isWalking ? 0.1 : 0.068;
      tailRoot.rotation.y = motion ? Math.sin(elapsed * swayRate) * swayAmp : 0;
      tailRoot.rotation.z = motion ? Math.cos(elapsed * swayRate * 0.65) * 0.038 : 0;

      const excited = activeEmote === 'focus' || activeEmote === 'celebrate' || activeEmote === 'sparkle';
      const scaleY = avatarHeight / 1.62;
      const restX = -0.44 + (motion ? Math.sin(elapsed * 0.9) * 0.045 : 0);
      const restY = orbBaseY + (motion ? Math.sin(elapsed * (excited ? 3.2 : 1.5)) * (excited ? 0.075 : 0.042) : 0);
      const restZ = 0.28 + (motion ? Math.cos(elapsed * 0.7) * 0.035 : 0);
      // When Aria performs `orb_cradle`, glide the orb right above her raised right palm (-0.32, 1.38, 0.30)
      const palmX = -0.32 + (motion ? Math.sin(elapsed * 1.4) * 0.015 : 0);
      const palmY = 1.38 * scaleY + (motion ? Math.sin(elapsed * 2.2) * 0.018 : 0);
      const palmZ = 0.30;
      const targetX = THREE.MathUtils.lerp(restX, palmX, orbFocus);
      const targetY = THREE.MathUtils.lerp(restY, palmY, orbFocus);
      const targetZ = THREE.MathUtils.lerp(restZ, palmZ, orbFocus);
      const orbAlpha = smoothFactor(4.5, dt);
      orbGroup.position.set(
        THREE.MathUtils.lerp(orbGroup.position.x, targetX, orbAlpha),
        THREE.MathUtils.lerp(orbGroup.position.y, targetY, orbAlpha),
        THREE.MathUtils.lerp(orbGroup.position.z, targetZ, orbAlpha)
      );
      if (motion) {
        orbRing1.rotation.z += dt * (excited ? 2.1 : 0.85 + orbFocus * 0.9);
        orbRing2.rotation.y -= dt * (excited ? 1.8 : 0.62 + orbFocus * 0.7);
        stars[0].rotation.y += dt * (1.4 + orbFocus * 1.1);
        stars[1].rotation.y -= dt * (1.8 + orbFocus * 1.0);
      }
    },
    dispose() {
      headAcc.parent?.remove(headAcc);
      tailRoot.parent?.remove(tailRoot);
      orbGroup.parent?.remove(orbGroup);
      for (const d of disposables) d.dispose?.();
    },
  };
}
