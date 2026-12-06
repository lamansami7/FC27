import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Merge static, single-material meshes under `root` into one mesh per
 * (material, renderOrder, shadow-flags) combination.
 *
 * The stadium is assembled from dozens of little boxes and planes that never
 * move — each one costs a draw call (and a second one in the shadow pass when
 * it casts). Baking their transforms into one geometry keeps the image
 * identical while collapsing the call count.
 *
 * What is deliberately left alone:
 *  - multi-material meshes (their groups are separate draw calls anyway),
 *  - instanced, skinned, sprite, point and line objects,
 *  - invisible meshes and anything matching `keep` (dynamically toggled or
 *    animated meshes must keep their own identity),
 *  - buckets with a single member (merging buys nothing).
 *
 * Returns the number of draw calls removed (original meshes − new meshes).
 */
export function mergeStaticMeshes(root, { keep = () => false } = {}) {
  root.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();

  const buckets = new Map();
  root.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh || o.isSkinnedMesh) return;
    if (Array.isArray(o.material) || !o.material || !o.visible) return;
    if (keep(o)) return;
    const key = `${o.material.uuid}|${o.renderOrder}|${o.castShadow ? 1 : 0}|${o.receiveShadow ? 1 : 0}`;
    let list = buckets.get(key);
    if (!list) buckets.set(key, (list = []));
    list.push(o);
  });

  const removedMeshes = [];
  let netRemoved = 0;

  for (const list of buckets.values()) {
    if (list.length < 2) continue;

    const geos = [];
    for (const mesh of list) {
      // normalise to non-indexed so mixed inputs merge cleanly
      const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
      g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(invRoot, mesh.matrixWorld));
      // keep only the attributes every input is guaranteed to share
      for (const name of Object.keys(g.attributes)) {
        if (name !== 'position' && name !== 'normal' && name !== 'uv') g.deleteAttribute(name);
      }
      if (!g.attributes.uv) {
        g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      }
      if (!g.attributes.normal) g.computeVertexNormals();
      geos.push(g);
    }

    let merged = null;
    try {
      merged = mergeGeometries(geos, false);
    } catch (e) {
      console.warn('mergeStaticMeshes: merge failed, keeping originals', e);
    }
    for (const g of geos) g.dispose(); // clones only; merge copied the data out
    if (!merged) continue;

    const first = list[0];
    const out = new THREE.Mesh(merged, first.material);
    out.renderOrder = first.renderOrder;
    out.castShadow = first.castShadow;
    out.receiveShadow = first.receiveShadow;
    out.name = 'merged-static';
    root.add(out);
    netRemoved += list.length - 1;

    for (const mesh of list) {
      mesh.parent?.remove(mesh);
      removedMeshes.push(mesh);
    }
  }

  // Dispose geometries that no remaining mesh references (the merged-away
  // originals may have been uploaded to the GPU already).
  if (removedMeshes.length) {
    const stillUsed = new Set();
    root.traverse((o) => {
      if (o.isMesh) stillUsed.add(o.geometry);
    });
    for (const mesh of removedMeshes) {
      if (!stillUsed.has(mesh.geometry)) mesh.geometry.dispose();
    }
  }
  return netRemoved;
}
