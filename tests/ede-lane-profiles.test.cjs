const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { gunzipSync } = require('node:zlib');
const test = require('node:test');

const paving = import('../js/ede-path-paving.js');
const geometry = import('../js/ede-lane-geometry.js');
const profiles = import('../tools/ede-lane-profiles.mjs');
const box = (low, high, from = -1, to = 61) => [from, low, to, low, to, high, from, high];
const road = (...polygons) => ({ function: 'rijbaan lokale weg', polygons });

test('quarter-metre profiles stop at the current carriageway and ignore other levels', async () => {
  const { indexPathPaving } = await paving;
  const { measureRoad } = await profiles;
  const index = indexPathPaving([
    road([box(-2.31, 4), box(1.05, 1.16)]),
    { ...road([box(-5, 5)]), layer: 1 },
    { function: 'fietspad', polygons: [[box(-4, -2.31)]] },
    road([box(4.5, 7)])
  ], true);
  assert.deepEqual(measureRoad(index, 20, 0, 1, 0), { left: 2.5, right: 1.25 });
  assert.deepEqual(measureRoad(index, 20, 0, -1, 0), { left: 1.25, right: 2.5 });
  assert.equal(measureRoad(index, 20, -3, 1, 0), undefined);
  assert.equal(measureRoad(index, 20, 1.1, 1, 0), undefined);
});

test('a short flare cannot pull the driving line sideways, and stale pairs are discarded together', async () => {
  const { buildProfiles } = await profiles;
  const { indexPathPaving } = await paving;
  const { bindEdeFittedLanes, fittedLanePoint, profiledLanes } = await geometry;
  const { streetRoadKey } = await import('../js/ede-street-features.js');
  const from = { x: 0, z: 0, out: [] }, to = { x: 60, z: 0, out: [] };
  const make = (a, b, d, id) => ({ id, from: a, to: b, sx: a.x, sz: 0, dx: d, dz: 0, rx: 0, rz: d,
    len: 60, wayId: 'test', layer: 0, lanes: [1.5], driveLanes: [{ width: 3 }], moves: [],
    laneDefinition: { totalCount: 2, bikes: [] } });
  const e = make(from, to, 1, 0), f = make(to, from, -1, 1);
  from.out.push(e);
  to.out.push(f);
  const network = { edges: [e, f] };
  const index = indexPathPaving([road([box(-1, 5)], [box(-9, -1, 28, 32)])], true);
  const grouped = buildProfiles(network, index, () => true);
  assert.equal(grouped.length, 1);
  assert.equal(grouped[0].length, 2);
  assert.equal(profiledLanes(e, [[-200]]), undefined);
  const stale = structuredClone(grouped);
  stale[0][1][1][0]++;
  assert.equal(bindEdeFittedLanes(network, { profiles: stale }, streetRoadKey).profiled, 0);
  assert.equal(e.fittedLanes, undefined);
  assert.equal(bindEdeFittedLanes(network, { profiles: grouped }, streetRoadKey).profiled, 2);
  for (const [edge, z] of [[e, 3.5], [f, .5]]) {
    for (const s of [20, 30, 40]) assert.ok(Math.abs(fittedLanePoint(edge, 0, s, {}).z - z) < .01);
    for (const s of [0, 60]) {
      const p = fittedLanePoint(edge, 0, s, {});
      assert.equal(p.z, edge.rz * 1.5);
      assert.equal(p.dx, edge.dx);
      assert.equal(p.dz, 0);
    }
  }
});

test('municipal profiles improve BGT clearance without moving junctions or introducing centre misses', async t => {
  const { indexPathPaving } = await paving;
  const { bindEdeFittedLanes, fittedLanePoint, loadEdeFittedLanes, projectFittedLane } = await geometry;
  const { buildRoadNetwork } = await import('../js/road-network.js');
  const { streetRoadKey } = await import('../js/ede-street-features.js');
  const { setEdeMotorwayLanes } = await import('../js/ede-motorway-lanes.js');
  const { laneSections } = await import('../js/ede-lane-sections.js');
  const load = (name, packed = true) => {
    const data = readFileSync(join(__dirname, '../assets/ede-' + name + '.json' + (packed ? '.gz' : '')));
    return JSON.parse(packed ? gunzipSync(data) : data);
  };
  setEdeMotorwayLanes(load('motorway-lanes', false));
  const index = indexPathPaving(['road-surfaces', 'corridor-paving', 'north-paving', 'fringe-paving', 'terrain-paving']
    .flatMap(name => load(name).surfaces), true);
  t.mock.method(globalThis, 'fetch', async url => new Response(readFileSync(url)));
  const { profiles: groups, ...asset } = await loadEdeFittedLanes();
  // Compare just the BGT profiles. The subsequent 1GIS pass intentionally
  // realigns both sides of short joins and is checked in ede-markings.
  delete asset.markings;
  const before = buildRoadNetwork([], [], [], load('grade', false));
  const after = buildRoadNetwork([], [], [], load('grade', false));
  bindEdeFittedLanes(before, asset, streetRoadKey);
  const stats = bindEdeFittedLanes(after, { ...asset, profiles: groups }, streetRoadKey);
  const keys = new Set(groups.flat().map(([key]) => key));
  assert.equal(keys.size, groups.flat().length);
  assert.equal(stats.profiled, keys.size);
  assert.ok(keys.size > 1000);
  const counts = { directions: keys.size, lanes: 0, samples: 0, before: 0, after: 0, sidesBefore: 0, sidesAfter: 0 };
  const onRoad = (p, d = 0) => !!index.at(p.x - d * p.dz, p.z + d * p.dx, 'motor');
  for (const edge of after.edges) {
    const key = streetRoadKey(edge);
    if (!keys.delete(key)) continue;
    const old = before.edges[edge.id];
    assert.equal(streetRoadKey(old), key);
    assert.ok(!asset.edges[key] && !asset.fallbacks[key] && !asset.repairs[key] && !laneSections[key]);
    assert.ok(!edge.bridge && !edge.underpass && !edge.layer && !edge.stopBar && !edge.laneDefinition.fast);
    const reverse = edge.to.out.find(o => o.to === edge.from && o.layer === edge.layer);
    for (const lane of edge.lanes.keys()) {
      counts.lanes++;
      for (const s of [0, edge.len]) {
        const a = fittedLanePoint(old, lane, s, {}), b = fittedLanePoint(edge, lane, s, {});
        assert.ok(Math.hypot(a.x - b.x, a.z - b.z) < .01 && Math.hypot(a.dx - b.dx, a.dz - b.dz) < .001, key);
      }
      const n = Math.ceil(edge.len);
      for (let k = 0; k <= n; k++) {
        const a = fittedLanePoint(old, lane, edge.len * k / n, {});
        const b = fittedLanePoint(edge, lane, edge.len * k / n, {});
        counts.samples++;
        const was = onRoad(a), now = onRoad(b);
        assert.ok(!was || now, key);
        counts.before += !was;
        counts.after += !now;
        for (const d of [-.8, .8]) {
          counts.sidesBefore += !onRoad(a, d);
          counts.sidesAfter += !onRoad(b, d);
        }
        if (!lane && reverse) {
          const r = projectFittedLane(reverse, 0, b.x, b.z, 0, reverse.len, {});
          assert.ok((b.x - r.x) * r.dz - (b.z - r.z) * r.dx >= 1.82, key);
        }
      }
    }
  }
  assert.equal(keys.size, 0);
  assert.ok(counts.after < counts.before && counts.sidesAfter < counts.sidesBefore);
  t.diagnostic(JSON.stringify(counts));
});
