const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { gunzipSync } = require('node:zlib');
const test = require('node:test');

const strip = (name, lo, hi, start = -1, end = 41) => ({
  function: name, layer: 0,
  polygons: [[[start, lo, end, lo, end, hi, start, hi, start, lo]]],
});

async function paths(surfaces, { extra = [], walkable, modes, layer = 0, oneway = false } = {}) {
  const { buildEdeActiveTravel } = await import('../js/ede-active-travel.js');
  const { FOOT, BICYCLE } = await import('../js/road-access.js');
  const road = { id: 'w101', kind: 'cycleway', pts: [0, 0, 20, 0, 40, 0], layer, width: 3,
    modes: modes ?? [FOOT | BICYCLE, FOOT | (oneway ? 0 : BICYCLE)],
    cycle: [{ offset: 0, width: 3, allowed: [true, !oneway], kind: 'path' }] };
  const activeGraph = { nodes: road.pts, links: [0, 1].map(a => [a, a + 1, 0, 3, 1, 0, [], 0, [0]]) };
  const graph = buildEdeActiveTravel({ activeGraph, roads: [road, ...extra] }, null, { surfaces, walkable });
  const foot = [], bikes = [];
  graph.foot(20, 0, 50, foot);
  graph.bikes(20, 0, 50, bikes);
  return { foot, bikes };
}

function checkContinuity(tracks) {
  for (const t of tracks) for (const [end, paths] of t.links.entries()) {
    for (const path of paths) {
      const { track: to, dir } = path[0];
      assert.ok(to.allowed[dir < 0 ? 1 : 0]);
      const gap = Math.hypot(t.ax + t.ux * t.len * end - to.ax - to.ux * to.len * (dir < 0),
        t.az + t.uz * t.len * end - to.az - to.uz * to.len * (dir < 0));
      assert.ok(gap < 0.051, 'linked ends coincide');
    }
  }
}

test('one shared route follows separate surveyed strips and retains directional permissions', async () => {
  const surfaces = [strip('voetpad', -3, -1), strip('fietspad', -1, 3)];
  const { foot, bikes } = await paths(surfaces, { oneway: true });
  assert.equal(foot.length, 2);
  assert.equal(bikes.length, 2);
  assert.ok(foot.every(t => t.az === -2 && t.uz === 0 && t.allowed.every(Boolean)));
  assert.ok(bikes.every(t => t.az === 1 && t.uz === 0 && !t.allowed[1] && !t.links[0].length));
  assert.equal(bikes[0].links[1][0][0].track, bikes[1]);
  checkContinuity(foot);
  checkContinuity(bikes);
  const { BICYCLE } = await import('../js/road-access.js');
  assert.equal((await paths(surfaces, { modes: [BICYCLE, BICYCLE] })).foot.length, 0);
});

test('the fit preserves connectivity in both directions around bends', async () => {
  const surface = strip('voetpad', 1, 3);
  surface.polygons[0][0] = [-1, 1, 10, 2.5, 20, 1, 41, 1, 41, 3, 20, 3, 10, 4.5, -1, 3, -1, 1];
  const { foot } = await paths([surface]);
  assert.ok(foot.length > 2);
  assert.ok(foot.some(t => t.az > 3));
  checkContinuity(foot);
  for (const dir of [1, -1]) {
    let t = foot.find(t => !t.links[dir > 0 ? 0 : 1].length);
    const seen = new Set();
    while (t) {
      assert.ok(!seen.has(t));
      seen.add(t);
      t = t.links[dir > 0 ? 1 : 0][0]?.[0].track;
    }
    assert.equal(seen.size, foot.length);
  }
});

test('fitted approaches meet the original crossing and leave missing foot connections alone', async () => {
  const { CAR } = await import('../js/road-access.js');
  const extra = [{ id: 'w102', pts: [10, -12, 10, 12], modes: [CAR, CAR], layer: 0, width: 4 }];
  const { foot, bikes } = await paths([strip('voetpad', -3, -1), strip('fietspad', -1, 3)], { extra });
  assert.ok(foot.every(t => !t.crossing));
  assert.ok(foot.every(t => t.ax > 10 || t.ax + t.len * t.ux < 10));
  const crossings = bikes.filter(t => t.crossing);
  assert.equal(crossings.length, 1);
  assert.equal(crossings[0].az, 0);
  assert.equal(crossings[0].uz, 0);
  assert.equal(crossings[0].crossing.x, 10);
  assert.ok(bikes.some(t => t.az > 0.9));
  checkContinuity(bikes);
});

test('missing, ambiguous, obstructed, elevated and opposite-side paving cannot pull a path off its route', async () => {
  const { CAR } = await import('../js/road-access.js');
  const road = { id: 'w102', pts: [-1, 1, 41, 1], modes: [CAR, CAR], layer: 0, width: 2 };
  const target = strip('voetpad', 1, 3);
  for (const [surfaces, options] of [
    [[], {}], [[target, strip('voetpad', -3, -1)], {}], [[{ ...target, layer: -1 }], {}],
    [[target], { layer: 1 }], [[target], { extra: [road] }], [[target], { walkable: (x, xx, z, zz) => zz < 1 }],
    [[strip('voetpad', -30, 30, 9, 11)], {}],
  ]) {
    const { foot } = await paths(surfaces, options);
    assert.equal(foot.length, 2);
    assert.ok(foot.every(t => t.az === 0 && t.uz === 0));
  }
});

test('the Frans Halslaan roundabout gains aligned paths without adding crossings or broken links', async () => {
  const { EDE_DATA } = await import('../js/ede-geodata.js');
  const { buildEdeActiveTravel } = await import('../js/ede-active-travel.js');
  const { indexPathPaving } = await import('../js/ede-path-paving.js');
  const asset = name => readFileSync(join(__dirname, '../assets/ede-' + name));
  const grade = JSON.parse(asset('grade.json'));
  const surfaces = JSON.parse(gunzipSync(asset('road-surfaces.json.gz'))).surfaces;
  const paving = indexPathPaving(surfaces);
  const x = -1301.3, z = 3225.3;
  function measure(graph, mode) {
    const tracks = [];
    graph[mode](x, z, 50, tracks);
    checkContinuity(tracks);
    let hits = 0, samples = 0;
    for (const t of tracks) if (!t.crossing) {
      for (let s = 0.5; s < t.len; s++) {
        const px = t.ax + t.ux * s, pz = t.az + t.uz * s;
        if (Math.hypot(px - x, pz - z) > 50) continue;
        samples++;
        if (paving.at(px, pz, mode)) hits++;
      }
    }
    return { ratio: hits / samples, crossings: tracks.filter(t => t.crossing).length,
      deadEnds: tracks.flatMap(t => t.links.filter((paths, i) => t.allowed[1 - i] && !paths.length)).length };
  }
  const raw = buildEdeActiveTravel(EDE_DATA, grade, { surfaces: [] });
  const aligned = buildEdeActiveTravel(EDE_DATA, grade, { surfaces });
  for (const mode of ['foot', 'bikes']) {
    const before = measure(raw, mode), after = measure(aligned, mode);
    assert.ok(after.ratio > before.ratio);
    assert.ok(after.ratio > (mode === 'foot' ? 0.5 : 0.96));
    assert.equal(after.crossings, before.crossings);
    assert.equal(after.deadEnds, before.deadEnds);
  }
});
