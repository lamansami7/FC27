/**
 * Static-geometry merge tests.
 *
 * The stadium is assembled from dozens of little boxes and planes that never
 * move; src/render/merge.js bakes them into one mesh per material so the
 * renderer issues a fraction of the draw calls. The merge must be invisible in
 * every other way: same world-space shape, same material, animation-sensitive
 * meshes left alone, and no geometry leaks.
 */
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { mergeStaticMeshes } from '../src/render/merge.js';

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`  ok  ${name}`);
}

const countMeshes = (root) => {
  let n = 0;
  root.traverse((o) => {
    if (o.isMesh) n++;
  });
  return n;
};

test('two same-material boxes collapse into one mesh with the same bounds', () => {
  const root = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial();
  const a = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), mat);
  a.position.set(-4, 0, 0);
  const b = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), mat);
  b.position.set(4, 1, 0);
  b.rotation.y = Math.PI / 4;
  root.add(a, b);

  const removed = mergeStaticMeshes(root);

  assert.equal(countMeshes(root), 1, 'one merged mesh remains');
  assert.equal(removed, 1, 'net removal reported');
  const merged = root.children[0];
  merged.geometry.computeBoundingBox();
  const box = merged.geometry.boundingBox;
  // world-space extent of both boxes, baked through the root transform
  assert.ok(box.min.x < -4.9 && box.max.x > 4.9, `x extent ${box.min.x}..${box.max.x}`);
  assert.ok(box.min.y > -1.1 && box.max.y > 1.9, `y extent ${box.min.y}..${box.max.y}`);
  assert.equal(merged.material, mat, 'material preserved');
  assert.ok(!merged.geometry.index, 'merged geometry is non-indexed');
  assert.ok(merged.geometry.attributes.uv && merged.geometry.attributes.normal, 'attributes kept');
});

test('different materials never merge', () => {
  const root = new THREE.Group();
  root.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial()));
  root.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial()));
  mergeStaticMeshes(root);
  assert.equal(countMeshes(root), 2, 'both meshes kept');
});

test('keep predicate protects animated meshes', () => {
  const root = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial();
  const moving = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat);
  moving.name = 'moving';
  root.add(moving);
  root.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat));
  root.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat));

  mergeStaticMeshes(root, { keep: (o) => o.name === 'moving' });

  assert.equal(countMeshes(root), 2, 'two static merged + one kept');
  assert.equal(root.children.some((o) => o.name === 'moving'), true, 'kept mesh still present');
});

test('shadow/renderOrder differences stay in separate buckets', () => {
  const root = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial();
  const caster = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat);
  caster.castShadow = true;
  const plain = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat);
  root.add(caster, plain);
  mergeStaticMeshes(root);
  assert.equal(countMeshes(root), 2, 'shadow flags split the bucket');
});

test('mixed indexed/non-indexed inputs merge cleanly', () => {
  const root = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial();
  const indexed = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat); // BoxGeometry is indexed
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
  plane.geometry = plane.geometry.toNonIndexed();
  root.add(indexed, plane);
  mergeStaticMeshes(root);
  assert.equal(countMeshes(root), 1, 'one merged mesh');
  const g = root.children[0].geometry;
  assert.ok(!g.index, 'output non-indexed');
  assert.equal(g.attributes.position.count, 36 + 6, 'both shapes present (12 tris + 2 tris)');
});

test('single-member groups are left untouched', () => {
  const root = new THREE.Group();
  root.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial()));
  const removed = mergeStaticMeshes(root);
  assert.equal(removed, 0, 'nothing to gain, nothing changed');
  assert.equal(countMeshes(root), 1, 'original kept');
});

test('instanced meshes are never merged', () => {
  const root = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial();
  const im = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), mat, 4);
  im.name = 'instanced';
  root.add(im);
  root.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat));
  root.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat));
  mergeStaticMeshes(root);
  assert.equal(countMeshes(root), 2, 'instanced + one merged static');
  assert.equal(root.children.some((o) => o.isInstancedMesh), true, 'instanced mesh kept');
});

test('baking survives a transformed root', () => {
  const root = new THREE.Group();
  root.position.set(10, 5, -3);
  root.rotation.y = 0.7;
  const mat = new THREE.MeshStandardMaterial();
  const a = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), mat);
  const b = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), mat);
  b.position.set(3, 0, 0);
  root.add(a, b);

  const before = new THREE.Box3().setFromObject(root);
  mergeStaticMeshes(root);
  const after = new THREE.Box3().setFromObject(root);

  assert.ok(before.min.distanceTo(after.min) < 1e-6, `min preserved (${before.min} vs ${after.min})`);
  assert.ok(before.max.distanceTo(after.max) < 1e-6, `max preserved (${before.max} vs ${after.max})`);
  assert.equal(countMeshes(root), 1, 'merged');
});

console.log(`\n=== merge: ${passed} passed ===`);
