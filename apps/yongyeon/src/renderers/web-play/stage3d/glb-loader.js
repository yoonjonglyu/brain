// apps/yongyeon/src/renderers/web-play/stage3d/glb-loader.js
// Cached GLTF/GLB template loader and ink-wash contour upgrade helper.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { addInkContours } from './constants.js';

const glbTemplateCache = new Map();
export const sharedGlbLoader = new GLTFLoader();

export function loadGlbTemplate(url) {
  if (!glbTemplateCache.has(url)) {
    glbTemplateCache.set(
      url,
      sharedGlbLoader
        .loadAsync(url)
        .then((gltf) => {
          const root = gltf.scene;
          root.traverse((obj) => {
            if (obj.isMesh) {
              obj.castShadow = true;
              obj.receiveShadow = true;
            }
          });
          return root;
        })
        .catch(() => null)
    );
  }
  return glbTemplateCache.get(url);
}

export function upgradeGroupWithGlb(
  group,
  url,
  { scale = 1, rotY = 0, yOffset = 0, tintColor = null, tintNames = [], keepChildren = [], inkContours = true } = {}
) {
  loadGlbTemplate(url).then((tpl) => {
    if (!tpl) return;
    const inst = tpl.clone(true);
    inst.scale.setScalar(scale);
    inst.rotation.y = rotY;
    inst.position.y = yOffset;
    const col = tintColor && tintNames.length > 0 ? new THREE.Color(tintColor) : null;
    inst.traverse((obj) => {
      if (!obj.isMesh) return;
      if (col && tintNames.some((n) => obj.name.includes(n))) {
        const m = obj.material?.clone?.();
        if (m) {
          if (m.color) m.color.copy(col);
          if (m.emissive) m.emissive.copy(col);
          obj.material = m;
        }
      }
      // Subtle sumi-e ink-wash edge contour so Blender GLB props blend seamlessly with the ink-wash world
      if (inkContours && obj.geometry && !obj.userData.__yyContourAdded) {
        const posCount = obj.geometry.attributes?.position?.count || 0;
        if (posCount > 0 && posCount <= 4500) {
          addInkContours(obj, 0x111a1e, 34, 0.22);
          obj.userData.__yyContourAdded = true;
        }
      }
    });
    const keepSet = new Set(keepChildren);
    for (const child of [...group.children]) {
      if (!keepSet.has(child)) {
        group.remove(child);
      }
    }
    group.add(inst);
  });
}
