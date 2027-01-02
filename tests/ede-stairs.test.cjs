const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { registerHooks } = require('node:module');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const test = require('node:test');
const { gunzipSync } = require('node:zlib');

const asset = JSON.parse(gunzipSync(readFileSync(join(__dirname, '../assets/ede-stairs.json.gz'))));

function area(rings) {
  let total = 0;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
      total += ring[j + 1] * ring[i] - ring[j] * ring[i + 1];
    }
  }
  return total / 2;
}

test('BGT stair courses preserve the surveyed footprints including holes and separate parts', () => {
  const { stairs } = asset;
  assert.equal(new Set(stairs.map(s => s.id)).size, 291);
  assert.equal(stairs.filter(s => s.municipal).length, 245);
  assert.equal(stairs.filter(s => s.layer).length, 6);
  assert.equal(stairs.filter(s => s.method.endsWith('-estimated')).length, 76);
  assert.equal(stairs.filter(s => Math.hypot(s.line[0] - 70, s.line[1]) < 15).length, 3);
  assert.ok(stairs.some(s => s.outline.length > 1));
  assert.ok(stairs.some(s => s.treads.some(parts => parts.length > 1)));
  for (const stair of stairs) {
    assert.ok(stair.samples > 0 && Number.isFinite(stair.midY) && stair.rise > 0, stair.id);
    assert.ok(stair.treads.length && stair.treads.every(parts => parts.length), stair.id);
    const areas = stair.treads.flat().map(area);
    assert.ok(areas.every(a => a > 0), stair.id);
    assert.ok(Math.abs(areas.reduce((a, b) => a + b) - area(stair.outline)) < 0.01, stair.id);
  }
});

test('the rendered Ede stairs have matching foot surfaces, landings and terrain cuts', async t => {
  const vendor = pathToFileURL(join(__dirname, '../vendor/three/'));
  const hooks = registerHooks({
    resolve(name, context, next) {
      if (name === 'three' || name === 'three/webgpu') name = new URL('build/three.webgpu.js', vendor).href;
      if (name === 'three/tsl') name = new URL('build/three.tsl.js', vendor).href;
      if (name.startsWith('three/addons/')) name = new URL(name.replace('three/addons/', 'examples/jsm/'), vendor).href;
      return next(name, context);
    }
  });
  t.after(() => hooks.deregister());
  t.mock.method(globalThis, 'fetch', async url => new Response(readFileSync(url)));
  const THREE = await import('three/webgpu');
  const terrain = await import('../js/terrain.js');
  const grade = await import('../js/ede-grade.js');
  const { buildEdeBgtWorld } = await import('../js/ede-bgt-world.js');
  const { buildEdeGradeWorld } = await import('../js/ede-grade-world.js');
  const { buildEdeStairs, loadEdeStairs } = await import('../js/ede-stairs.js');
  const scene = new THREE.Scene();
  await terrain.loadTerrain({ expanded: true });
  await grade.loadEdeGrade();
  const structures = await buildEdeBgtWorld(scene, grade.structureGradeAt, asset);
  const { group, cuts, terrainCells, platforms } = buildEdeStairs(scene, await loadEdeStairs(), structures);
  grade.setEdePlatforms([...platforms, ...structures.platforms]);
  grade.setEdeStairCuts(cuts, terrainCells);
  const routes = buildEdeGradeWorld(scene, structures.bridgeFootprints);
  scene.updateMatrixWorld(true);
  const obstacles = [];
  for (const root of [structures.group, routes.group]) {
    root.traverse(node => { if (node.isMesh) obstacles.push(node); });
  }
  assert.deepEqual(group.userData.counts, { flights: 291, treads: 2071 });
  assert.equal(platforms.length, 2085);
  assert.ok(cuts.some(cut => cut.tunnelAccess));

  // The largest triangle gives a reliable interior sample for concave and perforated treads.
  const ring = points => points.map(p => new THREE.Vector2(p.x, p.z));
  const down = new THREE.Vector3(0, -1, 0);
  for (const p of platforms) {
    const outer = ring(p.outer), holes = p.holes.map(ring), vertices = outer.concat(...holes);
    let sample, largest = 0;
    for (const indices of THREE.ShapeUtils.triangulateShape(outer, holes)) {
      const [a, b, c] = indices.map(i => vertices[i]);
      const size = Math.abs(b.clone().sub(a).cross(c.clone().sub(a)));
      if (size <= largest) continue;
      largest = size;
      sample = a.clone().add(b).add(c).divideScalar(3);
    }
    const { x, y: z } = sample;
    const h = p.height(x, z);
    assert.equal(grade.gradeProfileAt(x, z, 'person', undefined, h)?.id, p.id);
    const ray = new THREE.Raycaster(new THREE.Vector3(x, h + 0.025, z), down, 0, 0.05);
    assert.ok(ray.intersectObject(group).some(f => Math.abs(f.point.y - h) < 0.004), p.id);
    // Check clearance above the step against station crossings, walls and bridge decks.
    ray.ray.origin.y = h + 1.6;
    ray.far = 1.599;
    assert.equal(ray.intersectObjects(obstacles, false).length, 0, p.id);
  }
  for (const s of asset.stairs) {
    // For a U-shaped entrance the centreline can fall outside the footprint.
    const [x, z] = s.outline[0], [, , bx, bz] = s.line;
    const bounds = { minX: x - 0.01, minZ: z - 0.01, maxX: x + 0.01, maxZ: z + 0.01 };
    const isStairCut = cut => cuts.includes(cut);
    assert.equal(grade.terrainGradeCuts(bounds).some(isStairCut), !s.layer, s.id);
    assert.equal(grade.expansionGradeCuts(bounds).some(isStairCut), !s.layer, s.id);
    const landing = asset.landings[s.support];
    if (landing) {
      const last = platforms.find(p => p.id === 'stair-' + s.id + '-' + (s.treads.length - 1));
      assert.ok(Math.abs(last.height(bx, bz) - landing.y) < 0.001);
    }
  }
  for (const cell of terrainCells) {
    assert.ok(grade.expansionGradeCuts(cell).includes(cell));
    assert.ok(!grade.terrainGradeCuts(cell).includes(cell));
    const { minX: x, minZ: z } = cell;
    const context = terrain.captureTerrainContext([x, z, x + 5, z + 5]);
    const sampler = terrain.createTerrainSampler(context);
    assert.equal(sampler.terrainHeightAt(x + 2, z + 3), terrain.terrainHeightAt(x + 2, z + 3));
  }
  assert.ok(terrainCells.length);
  const refined = terrain.getTerrainPatches().filter(p => p.step === 1.5);
  assert.ok(refined.length > 100);
  for (const { minX: x, minZ: z } of refined) {
    const context = terrain.captureTerrainContext([x, z, x + 12, z + 12]);
    const sampler = terrain.createTerrainSampler(context);
    assert.equal(sampler.terrainHeightAt(x + 5, z + 7), terrain.terrainHeightAt(x + 5, z + 7));
    assert.ok(Math.abs(terrain.terrainHeightAt(x - 0.001, z + 6) - terrain.terrainHeightAt(x, z + 6)) < 0.005);
  }

  grade.setEdeStairCuts([]);
  grade.setEdePlatforms([]);
  const town = await terrain.loadTerrain({ compact: true });
  const compact = buildEdeStairs(new THREE.Scene(), asset);
  assert.equal(compact.terrainCells.length, 0);
  assert.ok(compact.ids.size > 0 && compact.ids.size < asset.stairs.length);
  for (const { id, line: [x, z] } of asset.stairs) {
    assert.equal(compact.ids.has(id), x >= town.minX && x <= town.maxX && z >= town.minZ && z <= town.maxZ);
  }
});
