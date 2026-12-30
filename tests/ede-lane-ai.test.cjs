const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const review = require('../tools/data/ede-lane-ai.review.json');

test('a stale or newly protected opposing lane cancels the aerial move', async () => {
  const { bindEdeFittedLanes, profileAnchor } = await import('../js/ede-lane-geometry.js');
  const make = (name, x, d) => ({ name, wayId: 'way', from: {}, to: {}, sx: x, sz: 0, len: 30,
    dx: d, dz: 0, rx: 0, rz: d, lanes: [1.5], driveLanes: [{ width: 3 }], moves: [],
    laneDefinition: { totalCount: 2, bikes: [] } });
  const a = make('a', 0, 1), b = make('b', 30, -1);
  const group = [['a', profileAnchor(a), [Array(11).fill(50)]], ['b', profileAnchor(b), null]];
  const bind = () => bindEdeFittedLanes({ edges: [a, b] }, { profiles: [], aiProfiles: [group] }, e => e.name);
  b.sx++;
  assert.equal(bind().aerial, 0);
  b.sx--;
  b.stopBar = {};
  assert.equal(bind().aerial, 0);
  assert.equal(a.fittedLanes, undefined);
  delete b.stopBar;
  assert.equal(bind().aerial, 1);
  assert.equal(b.fittedLanes, undefined);
});

test('each original flag has one scored decision even where the categories overlap', () => {
  const { counts, metadata, audit } = review;
  const rows = review.review;
  assert.equal(rows.length, 516);
  assert.equal(new Set(rows.map(r => r.key + '/' + r.lane)).size, rows.length);
  assert.equal(rows.filter(r => r.flags.length === 2).length, 7);
  assert.equal(rows.filter(r => r.reason === 'corrected').length, counts.corrected);
  assert.ok(audit.after.unique < audit.before.unique);
  assert.ok(metadata.test.controlSections > 0 && metadata.test.bands.at(-1).actual >= .9);
  for (const r of rows) {
    const { before, after } = r;
    for (const state of [before, after]) {
      assert.ok(state.score >= 0 && state.score <= 1 && state.support >= 0 && state.support <= 1);
      assert.ok(state.samples >= state.motor && state.samples >= state.photo);
    }
    if (r.reason !== 'corrected') {
      assert.deepEqual(after, before);
      continue;
    }
    assert.ok(after.maxShift >= .2 && after.maxShift <= 4 && after.score >= .5);
    assert.ok(after.support > before.support && after.score >= before.score);
    assert.ok(after.motor >= before.motor && after.side >= before.side && after.photo >= before.photo);
    if (after.evidence === 'photo+bgt') {
      assert.ok(after.motor >= before.motor+3 && after.localSupport >= .8);
      if (after.score < .75) assert.ok(after.localSupport >= .9 && after.motor >= .6*after.samples);
    } else {
      assert.ok(after.score >= .75 && after.localSupport >= .9);
      if (after.score < .9) assert.ok(after.maxShift <= 1.25 && r.flags.some(f => f.surface === 'OSM fallback'));
    }
  }
});

test('the loader binds only accepted lanes, preserves joins, spacing and every known centre', async t => {
  const { baseline } = await import('../tools/ede-lane-ai-input.mjs');
  const { loadEdeFittedLanes, bindEdeFittedLanes, fittedLanePoint, projectFittedLane } =
    await import('../js/ede-lane-geometry.js');
  const { streetRoadKey: key } = await import('../js/ede-street-features.js');
  const { buildRoadNetwork } = await import('../js/road-network.js');
  const { network: before, paving, protectedRoad } = baseline();
  t.mock.method(globalThis, 'fetch', async url => new Response(readFileSync(url)));
  const asset = await loadEdeFittedLanes();
  const after = buildRoadNetwork([], [], [], JSON.parse(readFileSync(join(__dirname, '../assets/ede-grade.json'))));
  const stats = bindEdeFittedLanes(after, asset, key);
  const rows = new Map(review.review.filter(r => r.reason === 'corrected').map(r => [r.key, r]));
  assert.equal(stats.aerial, rows.size);
  assert.equal(stats.rejectedEdges + stats.rejectedConnectors, 0);
  const edges = new Map(after.edges.map(e => [key(e), e]));
  for (const [k, , shifts] of asset.aiProfiles.flat()) {
    const e = edges.get(k), old = before.edges[e.id];
    assert.equal(key(old), k);
    assert.ok(!protectedRoad(e));
    const reverse = e.to.out.find(o => o.to === e.from && o.layer === e.layer);
    const n = Math.ceil(e.len);
    let known = 0, max = 0;
    for (let i = 0; i <= n; i++) {
      const p = fittedLanePoint(old, 0, old.len*i/n, {}), q = fittedLanePoint(e, 0, e.len*i/n, {});
      const distance = Math.hypot(p.x-q.x, p.z-q.z);
      max = Math.max(max, distance);
      if (!shifts || i === 0 || i === n) {
        assert.ok(distance < .002 && Math.hypot(p.dx-q.dx, p.dz-q.dz) < .001, k);
      }
      const on = !!paving.at(q.x, q.z, 'motor');
      if (on) known++;
      if (paving.at(p.x, p.z, 'motor')) assert.ok(on, k);
      if (reverse) {
        const r = projectFittedLane(reverse, 0, q.x, q.z, 0, reverse.len, {});
        assert.ok((q.x-r.x)*r.dz - (q.z-r.z)*r.dx >= 1.82, k);
      }
    }
    if (!shifts) continue;
    assert.equal(rows.get(k).after.motor, known);
    assert.equal(rows.get(k).after.samples, n+1);
    assert.ok(Math.abs(rows.get(k).after.maxShift-max) < .002, k);
    assert.ok(rows.delete(k));
  }
  assert.equal(rows.size, 0);
});
