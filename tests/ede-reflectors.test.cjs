const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { registerHooks } = require('node:module');
const { join } = require('node:path');
const test = require('node:test');
const { pathToFileURL } = require('node:url');

const marker = (n, extra) => ({
  type: 'hecto', wegnummer: 'N224', hectometer: '41,' + n,
  x: n * 100, z: 0, roadTangent: [1, 0], ...extra,
});
const road = { ref: 'N224', kind: 'primary', limits: { speed: 80 }, layer: 0 };
const edge = { a: { x: 0, z: 0 }, ux: 1, uz: 0, len: 200, road };
const strip = (kind, lo, hi, layer = 0) => ({ function: kind, layer,
  polygons: [[[-10, lo, 210, lo, 210, hi, -10, hi]]] });

test('NWB chains share endpoints, tighten bends, and break at gaps, ramps and side changes', async () => {
  const { reflectorStations } = await import('../js/ede-reflectors.js');
  const line = reflectorStations([marker(1), marker(2), marker(0)]);
  assert.deepEqual(line.map(p => p.x).sort((a, b) => a - b), [0, 50, 100, 150, 200]);
  assert.equal(line.filter(p => p.hecto).length, 3);
  const curve = reflectorStations([marker(0, { roadTangent: [0.98, 0.2] }), marker(1, { roadTangent: [0.98, -0.2] })]);
  assert.ok(curve.length > 3 && curve[1].z > 0);
  for (const bad of [marker(2), marker(1, { x: 135 }), marker(1, { hecto_lttr: 'a' }),
    marker(1, { pos_tv_wol: 'Li' }), marker(1, { wegnummer: 'N304' }), marker(1, { roadTangent: [-1, 0] })]) {
    assert.equal(reflectorStations([marker(0), bad]).length, 0);
  }
  assert.equal(reflectorStations([marker(0), marker(1), marker(1)]).length, 0);
});

test('the red face points at approaching right-hand traffic and shared roads get white backs', async () => {
  const { reflectorApproach, reflectorStations, placeReflectors } = await import('../js/ede-reflectors.js');
  const { createRoadFurniturePlacement } = await import('../js/ede-road-furniture-placement.js');
  const [station] = reflectorStations([marker(0), marker(1)]);
  const snap = createRoadFurniturePlacement([strip('rijbaan regionale weg', -4, 4), strip('voetpad', -7, -4)]);
  const approach = reflectorApproach(station, [edge]);
  const [right, left] = placeReflectors(station, approach, snap, () => false);
  assert.equal(right.z, 5);
  assert.equal(right.yaw, -Math.PI / 2);
  assert.equal(right.hecto, station.hecto);
  assert.equal(right.twoWay, true);
  assert.equal(left, undefined);
  const both = createRoadFurniturePlacement([strip('rijbaan regionale weg', -4, 4)]);
  const opposite = placeReflectors(station, approach, both, () => false)[1];
  assert.equal(opposite.z, -5);
  assert.equal(opposite.yaw, Math.PI / 2);
  assert.equal(opposite.hecto, null);
  const narrow = placeReflectors(station, approach, both, (x, z) => z > 4.8 || z < 0);
  assert.equal(narrow.length, 1);
  assert.equal(narrow[0].z, 4.75);
  assert.deepEqual(placeReflectors(station, approach, both, () => true), []);
  for (const change of [{ tunnel: true }, { limits: { speed: 50 } }, { ref: 'N304' }, { kind: 'primary_link' }]) {
    assert.equal(reflectorApproach(station, [{ ...edge, road: { ...road, ...change } }]), undefined);
  }
});

test('divided carriageways select the right rail at its actual deck height and leave unsupported spans clear', async () => {
  const { reflectorApproach, reflectorStations, placeReflectors } = await import('../js/ede-reflectors.js');
  const { createRoadFurniturePlacement } = await import('../js/ede-road-furniture-placement.js');
  const highway = { ref: 'A30', kind: 'motorway', oneway: true, bridge: true, limits: { speed: 100 }, layer: 1 };
  const [, station] = reflectorStations([0, 1].map(n => marker(n, { wegnummer: 'A30', pos_tv_wol: 'Li' })));
  const forward = { ...edge, road: highway };
  assert.equal(reflectorApproach(station, [forward]), undefined);
  const approach = reflectorApproach(station, [forward, { ...edge, road: { ...highway, reverse: true } }]);
  const deck = strip('rijbaan autosnelweg', -6, 6, 1);
  const rail = (level, z) => ({ feature: { level, route: 'A30' }, height: 0.8,
    points: [{ x: 0, y: 8, z }, { x: 100, y: 10, z }] });
  const get = profiles => placeReflectors(station, approach, createRoadFurniturePlacement([deck], [], profiles), () => false);
  assert.deepEqual(get([rail(0, -7), rail(1, 7)]), []);
  const placed = get([rail(0, -7), rail(1, -8)]);
  assert.equal(placed.length, 1);
  assert.equal(placed[0].railTop, 9.8);
  assert.equal(placed[0].z, -8);
  assert.equal(placed[0].twoWay, false);
});

const vendor = pathToFileURL(join(__dirname, '../vendor/three/build/'));
const hooks = registerHooks({ resolve(name, context, next) {
  if (name === 'three' || name === 'three/webgpu') name = new URL('three.webgpu.js', vendor).href;
  if (name === 'three/tsl') name = new URL('three.tsl.js', vendor).href;
  return next(name, context);
} });
test.after(() => hooks.deregister());

test('1GIS signs without a route only match nearby mainline motorway signs facing the same traffic', async () => {
  const { roadFurnitureReplacementIds } = await import('../js/road-furniture-manager.js');
  const record = marker(0, { wegnummer: 'A12', yaw: 0 });
  const sign = { type: 'hectometre', label: '41.0', source: '1gis', position: [18, 0], angle: 0 };
  const detail = [{}, { angle: Math.PI }, { angle: null }, { label: '41.1' }, { position: [25, 0] },
    { source: 'bgt' }, { route: 'A30' }].map((props, id) => ({ ...sign, ...props, id }));
  const replaced = props => roadFurnitureReplacementIds([{ records: [{ ...record, ...props }] }], detail).hectometers;
  assert.deepEqual([...replaced({})], [0]);
  assert.equal(replaced({ hecto_lttr: 'a' }).size, 0);
  assert.equal(replaced({ wegnummer: 'N224' }).size, 0);
});

test('the shipped six routes have clear verge posts, mounted reflectors and one sign per shared support', async t => {
  t.mock.method(globalThis, 'fetch', async url => new Response(readFileSync(url)));
  const THREE = await import('three/webgpu');
  const { loadEdeRoadFurniture, roadFurnitureReplacementIds } = await import('../js/road-furniture-manager.js');
  const { loadEdeRoadSurfaces } = await import('../js/ede-road-surfaces.js');
  const { createRoadFurniturePlacement } = await import('../js/ede-road-furniture-placement.js');
  const { reflectorApproach, reflectorStations, placeReflectors } = await import('../js/ede-reflectors.js');
  const { buildEdeDetail, loadEdeDetail } = await import('../js/ede-detail.js');
  const { edeRoadCells, overlapsEdeTravelPavement } = await import('../js/ede-geometry.js');
  const { containsPlayablePoint, waterAtExact } = await import('../js/city-config.js');
  await (await import('../js/terrain.js')).loadTerrain({ expanded: true });
  await (await import('../js/ede-grade.js')).loadEdeGrade();
  const cells = await loadEdeRoadFurniture();
  const { surfaces } = await loadEdeRoadSurfaces({ north: true, fringe: true });
  const { features } = await loadEdeDetail({ directional: false, municipal: false });
  const rails = features.filter(f => f.type === 'guardrail');
  const { railProfiles } = buildEdeDetail(new THREE.Scene(), rails);
  const snap = createRoadFurniturePlacement(surfaces, rails, railProfiles);
  const replaced = roadFurnitureReplacementIds(cells, features).hectometers;
  const signs = features.filter(f => f.type === 'hectometre' && !replaced.has(f.id));
  const routes = new Set(), shared = new Set(), locations = new Set();
  let free = 0, mounted = 0;
  for (const station of reflectorStations([...cells.values()].flatMap(cell => cell.records))) {
    const { x, z } = station;
    const roads = edeRoadCells({ minX: x, maxX: x, minZ: z, maxZ: z }, 12);
    const approach = reflectorApproach(station, new Set([...roads.values()].flat()));
    if (!approach) continue;
    const blocked = (x, z, layer, rail) => !containsPlayablePoint(x, z) || !rail && waterAtExact(x, z)
      || overlapsEdeTravelPavement(x, z, layer, rail ? 0.06 : 0.22);
    for (const post of placeReflectors(station, approach, snap, blocked)) {
      routes.add(station.route);
      const key = [Math.round(post.x), Math.round(post.z)].join('/');
      assert.ok(!locations.has(key));
      locations.add(key);
      assert.ok(!blocked(post.x, post.z, approach.road.layer, post.guardrail));
      if (post.guardrail) {
        assert.ok(Number.isFinite(post.railTop));
        mounted++;
      } else free++;
      if (post.hecto) {
        assert.ok(Math.cos(post.yaw - post.hecto.yaw) > 0.9);
        assert.ok(!shared.has(post.hecto));
        shared.add(post.hecto);
        assert.ok(!signs.some(f => Math.hypot(f.position[0] - post.x, f.position[1] - post.z) < 2));
      }
    }
  }
  assert.deepEqual([...routes].sort(), ['A12', 'A30', 'N224', 'N304', 'N310', 'N781']);
  assert.ok(free > 1800 && mounted > 600 && shared.size > 900);
  t.diagnostic(JSON.stringify({ free, mounted, shared: shared.size }));
});
