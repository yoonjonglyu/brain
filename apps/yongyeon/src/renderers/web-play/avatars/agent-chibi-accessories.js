// apps/yongyeon/src/renderers/web-play/avatars/agent-chibi-accessories.js
// Archetype-specific 3D accessories for built-in chibi AI agent avatars.

import * as THREE from 'three';

export function attachAgentChibiAccessories({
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
}) {
  let floatingProp = null;
  let dragonTail = null;
  let miniWings = null;
  let orbitRing = null;
  const wireMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xf8fafc, metalness: 0.72, roughness: 0.22 }));

  if (spec.accessory === 'claude_academic' || spec.accessory === 'whale_glasses') {
    const ringGeo = trackGeo(new THREE.TorusGeometry(0.062, 0.007, 8, 20));
    for (const gx of [-0.082, 0.082]) {
      const lens = new THREE.Mesh(ringGeo, wireMat);
      lens.position.set(gx, 0.005, 0.268);
      headPivot.add(lens);
    }
    const bridge = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.045, 0.007, 0.007)), wireMat);
    bridge.position.set(0, 0.008, 0.268);
    headPivot.add(bridge);
  }

  if (spec.accessory === 'claude_academic') {
    const ribWingGeo = trackGeo(new THREE.ConeGeometry(0.045, 0.09, 6));
    for (const sx of [-1, 1]) {
      const w = new THREE.Mesh(ribWingGeo, trimMat);
      w.position.set(0.2 + sx * 0.04, 0.22, 0.08);
      w.rotation.z = sx * (Math.PI * 0.52);
      headPivot.add(w);
    }
    const book = new THREE.Group();
    const cover = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.14, 0.18, 0.042)), trimMat);
    const emblem = new THREE.Mesh(trackGeo(new THREE.OctahedronGeometry(0.028, 0)), accentMat);
    emblem.position.set(0, 0, 0.024);
    emblem.scale.set(0.85, 1.15, 0.2);
    book.add(cover, emblem);
    book.position.set(0.35, 0.96, 0.12);
    root.add(book);
    floatingProp = book;
  } else if (spec.accessory === 'gpt_earpiece') {
    const pod = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.036, 0.09, 0.052)), trimMat);
    pod.position.set(-0.275, 0.01, 0.02);
    headPivot.add(pod);
    const led = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.014, 0.068, 0.024)), accentMat);
    led.position.set(-0.295, 0.01, 0.025);
    headPivot.add(led);

    floatingProp = new THREE.Group();
    floatingProp.add(new THREE.Mesh(trackGeo(new THREE.OctahedronGeometry(0.048, 0)), accentMat));
    orbitRing = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.105, 0.008, 8, 28)), accentMat);
    orbitRing.rotation.x = Math.PI * 0.4;
    floatingProp.add(orbitRing);
    floatingProp.position.set(0.35, 1.0, 0.12);
    root.add(floatingProp);
  } else if (spec.accessory === 'grok_x_pin') {
    const pin = new THREE.Group();
    const plate = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.074, 0.074, 0.014)), trimMat);
    pin.add(plate);
    for (const theta of [-Math.PI / 4, Math.PI / 4]) {
      const bar = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.011, 0.056, 0.008)), accentMat);
      bar.position.z = 0.011;
      bar.rotation.z = theta;
      pin.add(bar);
    }
    pin.position.set(0.18, 0.14, 0.22);
    pin.rotation.z = -0.14;
    headPivot.add(pin);
  } else if (spec.accessory === 'gemini_ribbons') {
    const ribWingGeo = trackGeo(new THREE.ConeGeometry(0.048, 0.1, 6));
    const ribTailGeo = trackGeo(new THREE.BoxGeometry(0.022, 0.095, 0.01));
    for (const side of [-1, 1]) {
      for (const sx of [-1, 1]) {
        const w = new THREE.Mesh(ribWingGeo, accentMat);
        w.position.set(side * 0.26 + sx * 0.04, 0.2, -0.02);
        w.rotation.z = sx * (Math.PI * 0.52);
        headPivot.add(w);
        const rt = new THREE.Mesh(ribTailGeo, accentMat);
        rt.position.set(side * 0.26 + sx * 0.025, 0.145, -0.02);
        rt.rotation.z = sx * 0.22;
        headPivot.add(rt);
      }
    }
    const pinkSparkMat = trackEmissive(
      new THREE.MeshStandardMaterial({ color: 0xf9a8d4, emissive: new THREE.Color(0xec4899), roughness: 0.2 }),
      0.4,
      0.95
    );
    floatingProp = new THREE.Group();
    const sGeo = trackGeo(new THREE.OctahedronGeometry(0.068, 0));
    const s1 = new THREE.Mesh(sGeo, accentMat);
    s1.scale.set(0.38, 1.55, 0.3);
    const s2 = new THREE.Mesh(sGeo, pinkSparkMat);
    s2.scale.set(1.55, 0.38, 0.3);
    floatingProp.add(s1, s2);
    floatingProp.position.set(0.36, 1.05, 0.12);
    root.add(floatingProp);
  } else if (spec.accessory === 'deepseek_whale_maid') {
    const band = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.295, 0.028, 8, 22, Math.PI * 0.9)), trimMat);
    band.position.set(0, 0.08, 0.02);
    band.rotation.z = Math.PI * 0.05;
    headPivot.add(band);

    const finEarGeo = trackGeo(new THREE.ConeGeometry(0.065, 0.19, 8));
    for (const sx of [-1, 1]) {
      const ear = new THREE.Mesh(finEarGeo, outfitMat);
      ear.position.set(sx * 0.285, 0.09, 0.01);
      ear.rotation.z = -sx * 1.18;
      ear.scale.set(0.85, 1.0, 0.35);
      headPivot.add(ear);
    }
    const bow = new THREE.Mesh(trackGeo(new THREE.OctahedronGeometry(0.042, 0)), accentMat);
    bow.position.set(0.24, 0.17, 0.08);
    bow.scale.set(1.3, 0.8, 0.5);
    headPivot.add(bow);

    const tail = new THREE.Group();
    const tailCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, -0.05, -0.18),
      new THREE.Vector3(0.08, 0.12, -0.34),
    ]);
    tail.add(new THREE.Mesh(trackGeo(new THREE.TubeGeometry(tailCurve, 12, 0.045, 8, false)), outfitMat));
    const flukeGeo = trackGeo(new THREE.ConeGeometry(0.085, 0.21, 8));
    for (const sx of [-1, 1]) {
      const fin = new THREE.Mesh(flukeGeo, outfitMat);
      fin.position.set(0.08 + sx * 0.075, 0.18, -0.34);
      fin.rotation.z = -sx * 0.7;
      fin.scale.set(1.0, 1.0, 0.3);
      tail.add(fin);
    }
    tail.position.set(0, 0.42, -0.18);
    root.add(tail);
    dragonTail = tail;
  } else if (spec.accessory === 'llama_coat_ears') {
    const earGeo = trackGeo(new THREE.ConeGeometry(0.075, 0.18, 10));
    for (const sx of [-0.165, 0.165]) {
      const ear = new THREE.Mesh(earGeo, hairTopMat);
      ear.position.set(sx, 0.305, 0.01);
      ear.rotation.z = sx < 0 ? 0.28 : -0.28;
      ear.scale.set(0.95, 1.0, 0.55);
      headPivot.add(ear);
    }
    const scarfTail = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.11, 0.28, 0.045)), outfitMat);
    scarfTail.position.set(-0.11, 0.56, 0.14);
    scarfTail.rotation.x = -0.12;
    root.add(scarfTail);
  } else if (spec.accessory === 'qwen_fan_cap') {
    const cap = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.11, 0.12, 0.05, 16)), hairTopMat);
    cap.position.set(-0.11, 0.31, 0.02);
    cap.rotation.z = 0.28;
    headPivot.add(cap);

    const fan = new THREE.Mesh(
      trackGeo(new THREE.CircleGeometry(0.16, 14, Math.PI * 0.15, Math.PI * 0.7)),
      trackMat(new THREE.MeshStandardMaterial({ color: 0x7c6cf0, roughness: 0.45, side: THREE.DoubleSide }))
    );
    fan.position.set(-0.36, 0.96, 0.12);
    root.add(fan);
    floatingProp = fan;
  } else if (spec.accessory === 'mistral_red_hat') {
    const hat = new THREE.Group();
    const brim = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.38, 0.4, 0.025, 22)), outfitMat);
    const cone = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(0.21, 0.42, 16)), outfitMat);
    cone.position.y = 0.21;
    cone.rotation.z = -0.14;
    const band = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.21, 0.022, 8, 20)), accentMat);
    band.rotation.x = Math.PI / 2;
    band.position.y = 0.03;
    hat.add(brim, cone, band);
    hat.position.set(0, 0.29, -0.01);
    headPivot.add(hat);

    floatingProp = new THREE.Group();
    orbitRing = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.105, 0.009, 8, 24)), accentMat);
    orbitRing.rotation.x = Math.PI * 0.42;
    floatingProp.add(orbitRing);
    floatingProp.position.set(0.35, 0.98, 0.12);
    root.add(floatingProp);
  } else if (spec.accessory === 'gemma_sister_ribbon') {
    const ribWingGeo = trackGeo(new THREE.ConeGeometry(0.04, 0.08, 6));
    for (const sx of [-1, 1]) {
      const w = new THREE.Mesh(ribWingGeo, accentMat);
      w.position.set(-0.22 + sx * 0.035, 0.2, 0.04);
      w.rotation.z = sx * (Math.PI * 0.52);
      headPivot.add(w);
    }
    const pinGem = new THREE.Mesh(trackGeo(new THREE.OctahedronGeometry(0.036, 0)), accentMat);
    pinGem.position.set(0.18, 0.21, 0.16);
    headPivot.add(pinGem);

    floatingProp = new THREE.Mesh(trackGeo(new THREE.OctahedronGeometry(0.055, 0)), accentMat);
    floatingProp.position.set(0.34, 0.96, 0.12);
    root.add(floatingProp);
  }

  return { floatingProp, dragonTail, miniWings, orbitRing };
}
