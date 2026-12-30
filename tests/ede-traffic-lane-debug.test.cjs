const assert = require('node:assert/strict');
const test = require('node:test');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { loadModule } = require('./helpers/module.cjs');

async function loadOverlays() {
  const THREE = await import('../vendor/three/build/three.webgpu.js');
  const overlays = loadModule(readFileSync(join(__dirname, '../js/ede-traffic-lane-debug.js'), 'utf8'), {
    imports: { 'three/webgpu': THREE, './ede-lane-geometry.js': await import('../js/ede-lane-geometry.js'),
      './traffic-area.js': await import('../js/traffic-area.js') },
  });
  return { THREE, ...overlays };
}

test('the opt-in lane overlay samples the simulation lanes and legal connectors', async () => {
  const { THREE, createTrafficLaneDebug } = await loadOverlays();
  const edge = (id, x) => ({ id, sx: x, sz: 0, dx: 1, dz: 0, rx: 0, rz: 1, len: 12, lanes: [1, -1],
    ambientLanes: [], ambientMoves: [], vanLanes: [], vanMoves: [], refuseLanes: [], refuseMoves: [],
    to: { x: x + 12, z: 0 } });
  const first = edge(0, 0), second = edge(1, 16);
  first.ambientLanes.push(0);
  first.fittedLanes = [{ samples: [0, 0, 4, 0, 3.4, 12, 12, 4, 12, 3.4], tangent: [1, 0, 1, 0], len: 12 }];
  first.ambientMoves.push({ to: second, out: [0, -1] });
  second.ambientLanes.push(0);
  const calls = [];
  const scene = new THREE.Scene();
  const overlay = createTrafficLaneDebug(scene, { busPaths: new Map(), roadGround: () => 3,
    network: { edges: [first, second], connector: (...move) => { calls.push(move); return { len: 4 }; },
      curvePoint: (_curve, s, out) => Object.assign(out, { x: 12 + s, z: 4 - s * .75, dx: .8, dz: -.6 }) } });
  const mesh = scene.getObjectByName('Traffic lane debug');
  overlay.update({ x: 0, z: 0 });
  assert.equal(mesh.visible, false);
  assert.equal(mesh.geometry.getAttribute('position'), undefined);
  overlay.setEnabled(true);
  overlay.update({ x: 0, z: 0 });
  assert.equal(mesh.visible, true);
  assert.deepEqual(calls, [[first, 0, second, 0]]);
  const vertices = mesh.geometry.getAttribute('position');
  assert.ok(Math.abs(vertices.getY(0) - 3.28) < 1e-5);
  assert.ok(Math.abs(vertices.getZ(0) - 3.905) < 1e-5);
  assert.ok(mesh.geometry.drawRange.count > 0);
  const straightCount = mesh.geometry.drawRange.count;
  const colors = mesh.geometry.getAttribute('color');
  assert.ok(colors.getZ(0) > colors.getX(0));
  overlay.update({ x: 5, z: 0 });
  assert.equal(calls.length, 1);
  Object.assign(first.fittedLanes[0], { mapped: true, curv: 0.1 });
  overlay.update({ x: 65, z: 0 });
  assert.ok(mesh.geometry.drawRange.count > straightCount);
  assert.ok(colors.getX(0) > colors.getZ(0), 'mapped fallback remains amber');
  overlay.update({ x: 500, z: 0 });
  assert.equal(mesh.visible, false);
  assert.equal(mesh.geometry.drawRange.count, 0);
  overlay.setEnabled(false);
  overlay.update({ x: 0, z: 0 });
  assert.equal(mesh.visible, false);
});

const track = (ax, len, allowed = [true, true]) => ({
  ax, az: 0, ux: 1, uz: 0, len, allowed, links: [[], []], mapped: true,
});

function vertices(mesh, THREE, tint) {
  const { attributes: { position, color }, drawRange } = mesh.geometry;
  const result = [], target = new THREE.Color(tint);
  for (let i = 0; i < drawRange.count; i++) {
    if (Math.abs(color.getX(i) - target.r) + Math.abs(color.getY(i) - target.g) +
        Math.abs(color.getZ(i) - target.b) < 0.0001) {
      result.push([position.getX(i), position.getY(i), position.getZ(i)]);
    }
  }
  return result;
}

test('walking paths include intermediate crossings and corners without marking them as dead ends', async () => {
  const { THREE, createActiveTravelDebug } = await loadOverlays();
  const scene = new THREE.Scene();
  const a = track(0, 10), b = track(16, 8);
  const crossing = { ...track(10, 4), kind: 'crossing', crossing: { control: 'signal' }, noSpawn: true };
  const corner = { ...track(14, 2), kind: 'connector', noSpawn: true };
  a.links[1].push([crossing, corner, b].map(track => ({ track, dir: 1 })));
  b.links[0].push([corner, crossing, a].map(track => ({ track, dir: -1 })));
  let queries = 0;
  const foot = (x, z, radius, out) => {
    queries++;
    out.length = 0;
    if (x < radius) out.push(a, crossing, b);
  };
  const coverage = [];
  const debug = createActiveTravelDebug(scene, {
    network: { activeTravel: { foot } }, footGround: () => 6, roadGround: () => -1,
  }, 'foot', nearby => coverage.push(nearby));
  const [mesh] = scene.children;
  debug.update({ x: 0, z: 0 });
  assert.equal(queries, 0);
  assert.equal(mesh.geometry.attributes.position, undefined);
  debug.setEnabled(true);
  debug.update({ x: 0, z: 0 });
  debug.update({ x: 5, z: 4 });
  assert.equal(queries, 1);
  assert.equal(mesh.visible, true);
  assert.equal(vertices(mesh, THREE, 0xdb94ff).length, 6, 'unindexed corner drawn once');
  assert.ok(vertices(mesh, THREE, 0xffbf5b).length > 0);
  const tips = vertices(mesh, THREE, 0x48e2c1).filter(([, , z]) => z === 0);
  assert.equal(tips.length, 4, 'opposing arrows on each two-way footpath');
  const ends = vertices(mesh, THREE, 0xff364b);
  assert.equal(ends.length, 12);
  assert.ok(ends.every(([x, y]) => (x < 1 || x > 23) && Math.abs(y - 6.31) < 0.001));
  debug.update({ x: 500, z: 0 });
  assert.deepEqual(coverage, [true, false]);
  assert.equal(mesh.visible, false);
  assert.equal(mesh.geometry.drawRange.count, 0);
});

test('BGT fills follow terrain, respect holes and highlight only mismatched route sections while enabled', async () => {
  const { THREE, createActiveTravelDebug } = await loadOverlays();
  const { createBgtDebug } = loadModule(readFileSync(join(__dirname, '../js/ede-bgt-debug.js'), 'utf8'), {
    imports: { 'three/webgpu': THREE, './ede-path-paving.js': await import('../js/ede-path-paving.js') },
  });
  const scene = new THREE.Scene();
  const rectangle = (a, b, d) => [a, -d, b, -d, b, d, a, d, a, -d];
  const surfaces = [
    { function: 'voetpad', polygons: [[rectangle(0, 10, 2), rectangle(3, 5, 1)]] },
    { function: 'fietspad', polygons: [[rectangle(10, 20, 2)]] },
    { function: 'rijbaan lokale weg', polygons: [[rectangle(20, 30, 2)]] },
    { function: 'voetpad', layer: 1, polygons: [[rectangle(10, 20, 2)]] },
  ];
  const debug = createBgtDebug(scene, surfaces, x => 7 + x / 10);
  const path = { ...track(0, 20), kind: 'footway' };
  const walking = createActiveTravelDebug(scene, {
    network: { activeTravel: { foot: (x, z, r, out) => out.push(path) } }, footGround: () => 7,
  }, 'foot', null, debug);
  const [mesh, line] = scene.children;
  const camera = { x: 0, z: 0 };
  debug.update(camera);
  assert.equal(mesh.geometry.attributes.position, undefined);
  debug.setEnabled(true);
  debug.update(camera);
  const pos = mesh.geometry.attributes.position;
  let area = 0;
  for (let i = 0; i < pos.count; i += 3) {
    const a = new THREE.Vector3().fromBufferAttribute(pos, i);
    const b = new THREE.Vector3().fromBufferAttribute(pos, i + 1);
    const c = new THREE.Vector3().fromBufferAttribute(pos, i + 2);
    assert.ok(Math.abs(a.y - (7.23 + a.x / 10)) < 1e-5);
    area += Math.abs(b.sub(a).cross(c.sub(a)).y) / 2;
  }
  assert.ok(Math.abs(area - 116) < 1e-5, 'the inner hole remains open');
  assert.equal(debug.conflicts('bikes', path, 4, 0), false);
  assert.equal(debug.conflicts('foot', path, 14, 0), true);
  assert.equal(debug.conflicts('foot', { ...path, crossing: {} }, 14, 0), false);
  assert.equal(debug.conflicts('bikes', { ...path, kind: 'lane' }, 24, 0), false);
  walking.setEnabled(true);
  walking.update(camera);
  assert.ok(vertices(line, THREE, 0xff43bb).length > 0);
  debug.setEnabled(false);
  walking.invalidate();
  walking.update(camera);
  assert.equal(vertices(line, THREE, 0xff43bb).length, 0);
  assert.equal(mesh.visible, false);
  debug.setEnabled(true);
  debug.update({ x: 700, z: 0 });
  assert.equal(mesh.visible, false);
});

test('cycling overlays toggle independently and only mark reachable ends inside the view', async () => {
  const { THREE, createActiveTravelDebug } = await loadOverlays();
  const scene = new THREE.Scene();
  const network = { activeTravel: {
    bikes: (x, z, radius, out) => out.push(track(0, 12, [true, false])),
    mountainBikes: (x, z, radius, out) => out.push(track(-500, 510, [false, true])),
  } };
  const layers = ['bikes', 'mountainBikes'].map(mode =>
    createActiveTravelDebug(scene, { network, roadGround: () => 2 }, mode));
  for (const layer of layers) {
    layer.setEnabled(true);
    layer.update({ x: 0, z: 0 });
  }
  const [bike, mtb] = scene.children;
  const ends = vertices(bike, THREE, 0xff364b);
  assert.equal(ends.length, 6);
  assert.ok(ends.every(([x]) => x > 11), 'the one-way entrance is not a dead end');
  assert.equal(vertices(mtb, THREE, 0xff364b).length, 0, 'clipped trail continues beyond the view');
  for (const [mesh, color, sign] of [[bike, 0x499aff, 1], [mtb, 0xc3ff47, -1]]) {
    const [tip, base] = vertices(mesh, THREE, color).slice(-3);
    assert.ok((tip[0] - base[0]) * sign > 0 && tip[2] === 0);
    assert.ok(Math.abs(tip[1] - 2.29) < 0.001);
  }
  layers[0].setEnabled(false);
  assert.equal(bike.visible, false);
  assert.equal(mtb.visible, true);
});
