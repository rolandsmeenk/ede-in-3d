const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { gunzipSync } = require('node:zlib');
const test = require('node:test');

const load = (name, compressed) => {
  const bytes = readFileSync(join(__dirname, '../assets', `ede-${name}.json${compressed ? '.gz' : ''}`));
  return JSON.parse(compressed ? gunzipSync(bytes) : bytes);
};

// The A12 now runs through the covered sections east of the old map.
// Load the same motorway underpasses as loadEdeGrade in the game.
function roadGrade() {
  const grade = load('grade');
  grade.sites.push(...load('motorway-grades').sites);
  return grade;
}

function checkRijksweg(network, point, paving) {
  let splits = 0, merges = 0, dividers = 0;
  const reviewed = new Set();
  for (const e of network.edges) {
    if (e.roadName !== 'Rijksweg') continue;
    for (const { to: f, turn, out } of e.moves) {
      if (f.roadName !== e.roadName || turn !== 'S') continue;
      const key = e.wayId + ' to ' + f.wayId;
      if (e.lanes.length === f.lanes.length) {
        if (e.to.shape && (e.laneDefinition.totalCount !== f.laneDefinition.totalCount || e.wayId === 'w44431669')) {
          dividers++;
          for (const [i, j] of out.entries()) assert.ok(network.connector(e, i, f, j).curv < 0.05, key);
        }
        continue;
      }
      // Preserve the order of through lanes at signals as well as splits.
      const through = edge => edge.driveLanes.flatMap((lane, i) =>
        !lane.turns || lane.turns.includes('through') ? [i] : []);
      const a = through(e), b = through(f);
      if (a.length === b.length) assert.deepEqual(a.map(i => out[i]), b, key);
      if (!e.to.shape) continue;
      const opening = e.lanes.length < f.lanes.length;
      const wide = opening ? f : e;
      if (opening) splits++;
      else merges++;
      assert.ok(wide.sharedApproach, key);
      assert.equal(new Set(out).size, Math.min(e.lanes.length, f.lanes.length), key);
      for (const [i, j] of out.entries()) {
        assert.ok(j >= 0, key);
        const p = point(e, i, e.len, {}), q = point(f, j, 0, {});
        const side = (q.z - p.z) * p.dx - (q.x - p.x) * p.dz;
        assert.ok(Math.abs(side) < 0.1 && network.connector(e, i, f, j).curv < 0.05, key);
      }
      // An added lane must start on a continuing lane, even though the
      // incoming move can only name one destination per vehicle.
      if (opening) for (const j of f.lanes.keys()) {
        const p = point(f, j, 0, {});
        assert.ok(out.some(i => {
          const q = point(f, i, 0, {});
          return Math.hypot(p.x - q.x, p.z - q.z) < 0.01;
        }), key);
      }
      if (reviewed.has(wide)) continue;
      reviewed.add(wide);
      const n = Math.ceil(wide.len);
      for (let k = 0; k <= n; k++) {
        let last;
        for (const i of wide.lanes.keys()) {
          const p = point(wide, i, wide.len * k / n, {});
          if (paving) assert.ok(paving.at(p.x, p.z, 'motor'), key);
          if (last) assert.ok((p.x - last.x) * wide.rx + (p.z - last.z) * wide.rz >= -0.001, key);
          last = p;
        }
      }
    }
  }
  assert.deepEqual([splits, merges, dividers], [19, 5, 16]);
}

function checkStraightLagewoud(network, point) {
  const straight = network.edges.filter(e => e.roadName === 'Lagewoud' &&
    Math.min(e.from.z, e.to.z) >= -653 && Math.max(e.from.z, e.to.z) <= -193.8);
  let joins = 0;
  for (const e of straight) {
    // Each direction follows one parallel through all the junction mouths.
    const check = p => assert.ok(Math.abs(p.x + 2877.6 + 0.17 * (p.z + 313.4) + Math.sign(e.dz) * 1.12) < 0.01, e.wayId);
    for (let k = 0; k <= 32; k++) check(point(e, 0, e.len * k / 32, {}));
    for (const { to, out } of e.moves) if (straight.includes(to)) {
      assert.deepEqual(out, [0]);
      const c = network.connector(e, 0, to, 0);
      for (let k = 0; k <= 32; k++) check(network.curvePoint(c, c.len * k / 32, {}));
      joins++;
    }
  }
  assert.deepEqual([straight.length, joins], [24, 22]);
}

function checkVeningMeineszstraat(network, point, paving) {
  const approach = network.edges.find(e => e.wayId === 'w25710947' && e.dz > 0);
  const link = approach.ambientMoves.find(m => m.to.wayId === 'w768088867').to;
  const stop = link.ambientMoves.find(m => m.to.wayId === link.wayId).to;
  const feeder = stop.from.in.find(e => e.wayId === 'w107692456');
  assert.ok(link.sharedApproach && stop.stopBar);
  const left = point(link, 0, 0, {}), through = point(link, 1, 0, {});
  assert.ok(Math.hypot(left.x - through.x, left.z - through.z) < 0.01);
  for (const [e, f, lanes] of [[approach, link, [1, 2]], [link, stop, [0, 1, 2]], [feeder, stop, [2]]]) {
    assert.deepEqual(e.ambientMoves.find(m => m.to === f).out, lanes, e.wayId);
    for (const [i, j] of lanes.entries()) {
      const curve = network.connector(e, i, f, j);
      assert.ok(curve.curv < 0.065, e.wayId);
      for (let k = 0; k <= 60; k++) {
        const p = network.curvePoint(curve, curve.len * k / 60, {});
        assert.ok(paving.at(p.x, p.z, 'motor') && p.dz > 0.85, e.wayId);
      }
    }
  }
  assert.deepEqual(stop.ambientMoves.find(m => m.turn === 'S').out, [-1, 0, 1]);
  // A pruned side branch must not take away the remaining through lanes.
  for (const e of network.edges) {
    if (e.turnTagsAtEnd || e.lanes.length < 2 || e.moves.length !== 1) continue;
    const [{ turn, to, out }] = e.moves;
    if (turn === 'S' && to.wayId === e.wayId && to.lanes.length === e.lanes.length) {
      assert.deepEqual(out, e.lanes.map((_, i) => i), e.wayId);
    }
  }
}

function checkPairedLanes(network, point, project) {
  const minimum = new Map([
    ['w6953229', 2.45], ['w6953224', 2.45], ['w6953149', 2.24], ['w1545647987', 2.24],
    ['w574109583', 2.5], ['Kade', 2], ['Binnenweg', 2.15], ['Meikade', 2.05],
    ['Krommesteeg', 1.82], ['Voerakker', 2.25],
  ]);
  const tested = new Set();
  for (const e of network.edges) {
    const name = minimum.has(e.wayId) ? e.wayId : e.roadName;
    if (!minimum.has(name) || !e.ambientLanes.length) continue;
    const back = e.to.out.find(o => o.to === e.from && o.wayId === e.wayId && o.ambientLanes.length);
    if (!back || e.id > back.id) continue;
    tested.add(name);
    const n = Math.ceil(e.len);
    for (let k = 0; k <= n; k++) {
      const p = point(e, 0, e.len * k / n, {});
      const q = project(back, 0, p.x, p.z, 0, back.len, {});
      const gap = (p.x - q.x) * q.dz - (p.z - q.z) * q.dx;
      assert.ok(gap >= minimum.get(name), e.wayId + ' gap ' + gap);
      if (e.wayId === 'w421594664' && p.z < 1211) assert.ok(p.x < -1720);
    }
  }
  assert.deepEqual(tested, new Set(minimum.keys()));
}

function checkMapContinuity(edges) {
  const roads = name => edges.filter(e => e.roadName === name && e.ambientLanes.length);
  assert.equal(roads('Kade').length, 22);
  assert.equal(roads('Binnenweg').length, 2);
  for (const name of ['Kade', 'Pakhuisweg']) {
    assert.ok(roads('Binnenweg').some(e => e.ambientMoves.some(m => m.to.roadName === name)));
  }
  const motorway = edges.filter(e => e.motorway);
  assert.ok(motorway.every(e => e.ambientLanes.length));
  assert.equal(motorway.filter(e => e.motorwayExit).length, 3);
  assert.ok(motorway.every(e => !e.motorwayExit || Math.abs(e.to.x) > 7000));
  const maanderbroek = motorway.filter(e => e.wayId === 'w199420019');
  assert.equal(maanderbroek.length, 2);
  for (const e of maanderbroek) {
    assert.deepEqual(e.ambientLanes, [0, 1, 2]);
    assert.deepEqual(e.ambientMoves.find(m => m.to.roadRef === 'A12').out, [0, 1, 2]);
  }
}

function checkRampTapers(network, point, paving) {
  let tapers = 0, merges = 0;
  for (const e of network.edges) {
    if (!e.motorwayLink || !e.to.shape || e.moves.length !== 1) continue;
    const { to: f, out } = e.moves[0];
    if (!f.motorwayLink || e.lanes.length === f.lanes.length) continue;
    for (const [i, j] of out.entries()) assert.ok(network.connector(e, i, f, j).curv < 0.04, e.wayId);
    if (e.turnTagsAtEnd && e.driveLanes[0].turns?.includes('merge_to_right')) {
      merges++;
      continue;
    }
    tapers++;
    const wide = e.lanes.length > f.lanes.length ? e : f;
    assert.ok(wide.sharedApproach, wide.wayId);
    for (const [i, j] of out.entries()) {
      const a = point(e, i, e.len, {}), b = point(f, j, 0, {});
      assert.ok(Math.abs((b.z - a.z) * a.dx - (b.x - a.x) * a.dz) < 0.01, e.wayId);
    }
    for (let k = 0; k <= Math.ceil(wide.len); k++) {
      let prev;
      for (const i of wide.lanes.keys()) {
        const p = point(wide, i, Math.min(k, wide.len), {});
        if (paving) assert.ok(paving.at(p.x, p.z, 'motor'), wide.wayId);
        if (prev) assert.ok((p.z - prev.z) * wide.dx - (p.x - prev.x) * wide.dz >= -0.001, wide.wayId);
        prev = p;
      }
    }
  }
  assert.deepEqual([tapers, merges], [16, 3]);
  // The axis moves across the 1GIS block marking before the final
  // A12 turn pockets. Check even the lanes outside the traffic pool.
  const east = network.edges.find(e => e.wayId === 'w712374669' && e.to.signal);
  for (const [t, divider] of [[0, -2.1], [0.25, -1.2], [0.5, -0.4]]) {
    for (const i of east.lanes.keys()) {
      const p = point(east, i, t * east.len, {});
      const offset = (p.x - east.sx) * east.rx + (p.z - east.sz) * east.rz;
      assert.ok(Math.abs(offset - divider - (i ? 1.75 : -1.75)) < 0.3, east.wayId);
    }
  }
  for (const [from, to, lanes] of [
    ['w6921153', 'w659395223', [2]], ['w1223228147', 'w1223228149', [1, 2]],
    ['w805585482', 'w805585481', [0, 1]], ['w805585481', 'w1121900830', [1, 2, 3]],
  ]) {
    const e = network.edges.find(e => e.wayId === from && e.moves.some(m => m.to.wayId === to));
    assert.deepEqual(e.moves.find(m => m.to.wayId === to).out, lanes, from);
    assert.ok(e.ambientMoves.some(m => m.to.wayId === to), from);
  }
  if (paving) {
    const west = network.edges.find(e => e.wayId === 'w762546874' && e.moves.some(m => m.to.wayId === 'w762546877'));
    for (const { to, out } of west.moves) for (const [i, j] of out.entries()) if (j >= 0) {
      const c = network.connector(west, i, to, j);
      for (let k = 0; k <= 60; k++) {
        const p = network.curvePoint(c, c.len * k / 60, {});
        assert.ok(paving.at(p.x, p.z, 'motor'), to.wayId);
      }
    }
  }
}

function checkMotorwayJoins(network, point, paving) {
  checkRampTapers(network, point, paving);
  const { edges, connector, curvePoint } = network;
  let entries = 0, exits = 0, links = 0;
  for (const e of edges) for (const move of e.moves) {
    const f = move.to;
    const link = e.motorway && f.motorway && e.roadRef !== f.roadRef;
    if (!link && !(e.motorway && f.motorwayLink || e.motorwayLink && f.motorway)) continue;
    if (link) links++;
    const leaving = e.motorway && e.moves.some(m => m.to.motorway && m.to.roadRef === e.roadRef);
    if (leaving) exits++;
    else entries++;
    const start = Math.abs(e.lanes.length - f.lanes.length);
    assert.ok(start > 0, e.wayId);
    const main = leaving ? e : f.from.in.find(a => a.motorway && a.roadRef === f.roadRef);
    const through = main.moves.find(m => m.to.motorway && m.to.roadRef === main.roadRef);
    assert.deepEqual(through.out, main.lanes.map((_, i) => i < start ? i : -1), main.wayId);
    assert.equal(network.alternateBusMove(main, through, 0, 1), null, main.wayId);
    assert.deepEqual(move.out, e.lanes.map((_, i) => leaving ? Math.max(-1, i - start) : start + i), e.wayId);
    assert.equal(network.alternateBusMove(e, move, 0, 0), null, e.wayId);
    const paths = [];
    for (const [i, j] of move.out.entries()) if (j >= 0) {
      const c = connector(e, i, f, j);
      assert.ok(c.curv < 0.01, e.wayId);
      const axis = leaving ? point(e, i, e.len, {}) : point(f, j, 0, {});
      const lane = [];
      for (let k = 0; k <= 100; k++) {
        const p = k <= 50 ? curvePoint(c, c.len * k / 50, {}) : leaving ?
          point(f, j, f.len * (k - 50) / 50, {}) : point(e, i, e.len * (k - 50) / 50, {});
        if (paving) assert.ok(paving.at(p.x, p.z, 'motor'), e.wayId);
        const d = (p.z - axis.z) * axis.dx - (p.x - axis.x) * axis.dz;
        assert.ok(d >= (leaving ? -0.001 : -1), e.wayId);
        if (leaving) assert.ok(p.dz * axis.dx - p.dx * axis.dz >= -0.001, e.wayId);
        const prev = paths.at(-1)?.[k];
        if (prev) assert.ok((p.z - prev.z) * prev.dx - (p.x - prev.x) * prev.dz > 3, e.wayId);
        lane.push(p);
      }
      paths.push(lane);
    }
  }
  // The restored A12 continuation across the former western boundary also restores the joining lane.
  assert.deepEqual([entries, exits, links], [22, 21, 2]);
  const west = edges.find(e => e.wayId === 'w70490955' && e.moves.some(m => m.to.wayId === 'w373106551'));
  assert.deepEqual(west.ambientMoves[0].out, [2]);
  assert.deepEqual(west.vanMoves[0].out, [2]);
  const entry = west.ambientMoves[0].to, target = point(entry, 2, 0, {});
  const join = connector(west, 0, entry, 2);
  let previous = Infinity;
  for (let k = 0; k <= 50; k++) {
    const p = curvePoint(join, join.len * k / 50, {});
    const offset = (p.z - target.z) * target.dx - (p.x - target.x) * target.dz;
    assert.ok(offset > -0.01 && offset <= previous + 0.001, 'Ede-West stays right until the merge');
    previous = offset;
  }

  const exit = edges.find(e => e.wayId === 'w497268315');
  const approach = exit.from.in.find(e => e.wayId === 'w366343570');
  assert.deepEqual(approach.ambientMoves.find(m => m.to === exit).out, [0, 1, 2, 4]);
  const fork = exit.ambientMoves.find(m => m.to.wayId === 'w6960114');
  assert.deepEqual(fork.out, [-1, -1, -1, 0, 1]);
  const curves = [0, 1].map(i => connector(exit, i + 3, fork.to, i));
  for (let k = 0; k <= 100; k++) {
    const [a, b] = curves.map((c, i) => k <= 40 ? curvePoint(c, c.len * k / 40, {}) :
      point(fork.to, i, fork.to.len * (k - 40) / 60, {}));
    for (const p of [a, b]) assert.ok(exit.dx * p.dz - exit.dz * p.dx >= -0.001, 'Maanderbroek turns right');
    assert.ok((b.z - a.z) * a.dx - (b.x - a.x) * a.dz > 3, 'separate exit lanes');
  }
}

function checkWeerdestein(network, point, paving) {
  for (const [way, right, straight, left] of [
    ['w6955197', 'w6954182', 'w6954697', 'w6954714'],
    ['w23298752', 'w6954697', 'w6954714', 'w6954705'],
  ]) {
    const e = network.edges.find(edge => edge.wayId === way && edge.stopBar);
    assert.deepEqual(e.ambientLanes, [0, 1, 2], way);
    assert.deepEqual(e.ambientMoves.find(m => m.to.wayId === right).out, [-1, -1, way === 'w6955197' ? 0 : 1]);
    const across = e.ambientMoves.find(m => m.to.wayId === straight);
    assert.deepEqual(across.out, [0, 1, -1], way);
    const turns = across.to.ambientMoves;
    assert.deepEqual(turns.find(m => m.to.wayId === left).out, [1, -1], way);
    assert.deepEqual(turns.find(m => m.to.wayId === straight).out, [-1, 0], way);
    for (const edge of [e, across.to]) for (const m of edge.ambientMoves) {
      for (const [i, j] of m.out.entries()) {
        if (j < 0) continue;
        const curve = network.connector(edge, i, m.to, j);
        assert.ok(curve.curv < 0.35, way);
        for (let k = 0; k <= 40; k++) {
          const p = network.curvePoint(curve, curve.len * k / 40, {});
          assert.ok(paving.at(p.x, p.z, 'motor'), way);
        }
      }
    }
    for (const i of e.lanes.keys()) for (let k = 0; k <= Math.ceil(e.len); k++) {
      const p = point(e, i, Math.min(k, e.len), {});
      assert.ok(paving.at(p.x, p.z, 'motor'), way);
    }
  }
}

test('shipped lane paths and junction connectors bind to the unchanged street and bus routes', async () => {
  const { bindEdeFittedLanes, fittedLanePoint, projectFittedLane } = await import('../js/ede-lane-geometry.js');
  const { buildRoadNetwork } = await import('../js/road-network.js');
  const { streetRoadKey } = await import('../js/ede-street-features.js');
  const { setEdeMotorwayLanes } = await import('../js/ede-motorway-lanes.js');
  const { prepareEdeBusPaths } = await import('../js/ede-bus-traffic.js');
  setEdeMotorwayLanes(load('motorway-lanes'));
  const network = buildRoadNetwork([], [], [], roadGrade());
  const asset = load('fitted-lanes', true);
  Object.assign(asset, load('lane-fallbacks', true));
  const schedule = load('bus-routes');
  const count = prepareEdeBusPaths(schedule, network.edges, network.alternateBusMove).size;
  const bound = bindEdeFittedLanes(network, asset, streetRoadKey);
  assert.equal(bound.edges, Object.keys(asset.edges).length);
  assert.ok(bound.connectors > 0);
  assert.equal(bound.rejectedEdges + bound.rejectedConnectors, 0);
  assert.equal(prepareEdeBusPaths(schedule, network.edges, network.alternateBusMove).size, count);
  const { laneSections } = await import('../js/ede-lane-sections.js');
  const { indexPathPaving } = await import('../js/ede-path-paving.js');
  const paving = indexPathPaving(['road-surfaces', 'corridor-paving', 'north-paving', 'fringe-paving', 'terrain-paving']
    .flatMap(name => load(name, true).surfaces), true);
  const corrections = new Set(Object.keys(asset.fallbacks));
  checkMapContinuity(network.edges);
  checkPairedLanes(network, fittedLanePoint, projectFittedLane);
  checkVeningMeineszstraat(network, fittedLanePoint, paving);
  checkRijksweg(network, fittedLanePoint, paving);
  checkMotorwayJoins(network, fittedLanePoint, paving);
  checkStraightLagewoud(network, fittedLanePoint);
  checkWeerdestein(network, fittedLanePoint, paving);
  for (const [from, to, lanes] of [
    ['w768088869', 'w6954993', [1, 2, 3]], ['w768088870', 'w768088865', [1, 2]],
    ['w768088865', 'w1055535551', [1, 2, 3]], ['w1055535551', 'w1055535551', [0, 1, 2, 3]],
    ['w6954990', 'w768088868', [1, 2]],
  ]) {
    const e = network.edges.find(e => e.wayId === from && e.moves.some(m => m.to.wayId === to));
    const m = e.moves.find(m => m.to.wayId === to);
    assert.deepEqual(m.out, lanes, from);
    for (const [i, j] of lanes.entries()) {
      const p = fittedLanePoint(e, i, e.len, {}), q = fittedLanePoint(m.to, j, 0, {});
      assert.ok(Math.abs((q.z - p.z) * p.dx - (q.x - p.x) * p.dz) < 0.1, from);
      assert.ok(network.connector(e, i, m.to, j).curv < 0.08, from);
    }
  }
  const repairs = new Set(Object.keys(asset.repairs));
  // A full fit supersedes any compact-mode cross sections for that road.
  const reviewed = new Set(Object.keys(laneSections).filter(key => !asset.edges[key] || laneSections[key].replaceFit));
  assert.ok(corrections.size > 2000);
  assert.ok(repairs.size > 1000);
  for (const e of network.edges) {
    const key = streetRoadKey(e);
    const automatic = corrections.delete(key);
    const repaired = repairs.delete(key);
    if (!automatic && !repaired && !reviewed.delete(key)) continue;
    if (repaired) assert.ok(!automatic && !reviewed.has(key), key);
    assert.ok(e.fittedLanes.every(path => path.mapped), key);
    assert.ok((!asset.edges[key] || laneSections[key]?.replaceFit) && !e.bridge && !e.underpass && !e.layer, key);
    if (e.stopBar) assert.ok(laneSections[key] && !automatic && !repaired, key);
    const n = Math.ceil(e.len);
    const opposite = repaired && e.to.out.find(o => o.to === e.from && o.layer === e.layer);
    const driveway = !automatic && !repaired && ['w6959721', 'w430396518'].includes(e.wayId);
    let misses = 0;
    for (let k = 0; k <= n; k++) {
      let previous;
      for (const lane of e.lanes.keys()) {
        const p = fittedLanePoint(e, lane, e.len * k / n, {});
        if (automatic || e.roadName === 'Lagewoud' || e.roadName === 'Keesomstraat' || e.stopBar) {
          assert.ok(paving.at(p.x, p.z, 'motor'), key);
        }
        if (driveway && !paving.at(p.x, p.z, 'access') && !paving.at(p.x, p.z, 'motor')) misses++;
        if (repaired && !paving.at(p.x, p.z, 'motor')) misses++;
        if (opposite) {
          const q = projectFittedLane(opposite, 0, p.x, p.z, 0, opposite.len, {});
          assert.ok((p.x - q.x) * q.dz - (p.z - q.z) * q.dx >= 1.82, key);
        }
        // A shared approach may split into several turns, always in order.
        if (previous) assert.ok((p.x - previous.x) * e.rx + (p.z - previous.z) * e.rz >= -0.001, key);
        previous = p;
      }
    }
    assert.ok(misses <= (driveway ? 2 : Math.max(3, e.len * 0.16)), key);
  }
  assert.equal(corrections.size + repairs.size + reviewed.size, 0);
  for (const key of [
    '-2023.10,3245.90,-1974.70,3095.80|w6920940|0', // Adenauersingel
    '-1517.60,2685.00,-1521.10,2655.70|w6954809|0', // Avercampstraat
    '212.80,1038.70,303.50,1048.50|w380267481|0', // Bivak
    '-1593.40,2572.00,-1596.91,2555.00|w1055535553|0', // hospital approach
  ]) {
    const e = network.edges.find(edge => streetRoadKey(edge) === key);
    const [{ to, out }] = e.moves;
    for (const [i, j] of out.entries()) {
      const curve = network.connector(e, i, to, j);
      assert.ok(curve.curv < (e.lanes.length === 1 ? 0.6 : 0.15), key);
      const a = network.curvePoint(curve, 0, {}), b = network.curvePoint(curve, curve.len, {});
      for (const p of [a, b]) assert.ok((b.x - a.x) * p.dx + (b.z - a.z) * p.dz > 1, key);
    }
  }
  const lagewoud = network.edges.find(e => streetRoadKey(e) === '-2890.30,-237.80,-2892.20,-193.84|w144959104|0');
  for (const way of ['w455066787', 'w455066788']) {
    const { to } = lagewoud.moves.find(m => m.to.wayId === way);
    const turn = network.connector(lagewoud, 0, to, 0);
    const crossed = new Set();
    for (let k = 0; k <= 60; k++) {
      const p = network.curvePoint(turn, turn.len * k / 60, {});
      crossed.add(paving.at(p.x, p.z));
    }
    assert.deepEqual(crossed, new Set(['motor', 'access']), way);
  }
  for (const name of ['Lagewoud', 'Doctor W. Dreeslaan', 'Jan Th. Tooroplaan', 'Van der Hagenstraat',
    'Dick Ketstraat', 'Veenderweg', 'Molenstraat', 'Raadhuisstraat']) {
    let hits = 0, total = 0;
    for (const e of network.edges) {
      if (e.roadName !== name || e.layer || e.bridge || e.underpass) continue;
      for (const lane of e.ambientLanes) {
        const n = Math.ceil(e.len);
        for (let k = 0; k <= n; k++) {
          const p = fittedLanePoint(e, lane, e.len * k / n, {});
          if (paving.at(p.x, p.z, 'motor')) hits++;
          total++;
        }
      }
    }
    // At crossings the transverse cycleway sometimes continues through the road.
    assert.ok(hits > total * 0.98, `${name} ${hits}/${total}`);
  }
  for (const edge of network.edges.filter(e => e.stopBar)) {
    for (const [lane, offset] of edge.lanes.entries()) {
      const { x, z } = fittedLanePoint(edge, lane, edge.len, {});
      assert.ok(Math.hypot(x - edge.stopBar.x - edge.rx * offset, z - edge.stopBar.z - edge.rz * offset) < 0.01, edge.wayId);
    }
  }
  const edge = network.edges.find(e => e.wayId === 'w1156964960');
  const lane = 2;
  assert.ok(edge.fittedLanes[lane]);
  const station = edge.len * 0.4;
  const p = fittedLanePoint(edge, lane, station, {});
  const recovered = projectFittedLane(edge, lane, p.x, p.z, 0, edge.len, {});
  assert.ok(Math.abs(recovered.station - station) < 0.001);
  assert.ok(Math.abs(Math.hypot(p.dx, p.dz) - 1) < 1e-6);
  assert.ok(p.width > 2 && p.stationScale > 0);

  const { createCoverageIndex } = await import('../js/ede-coverage.js');
  const rembrandt = network.edges.filter(e => ['w6954805', 'w6954837'].includes(e.wayId));
  assert.equal(rembrandt.length, 2);
  const pavement = createCoverageIndex(load('road-surfaces', true).surfaces
    .filter(s => !s.layer && (s.function.startsWith('rijbaan ') || s.function === 'verkeersdrempel'))
    .flatMap(s => s.polygons.filter(([outer]) => outer.some((x, i) =>
      i % 2 === 0 && Math.abs(x + 1298) < 120 && Math.abs(outer[i + 1] - 2628) < 120))));
  for (const t of [0.1, 0.25, 0.5, 0.75, 0.9]) {
    const [a, b] = rembrandt.map((edge, i) => fittedLanePoint(edge, 0, edge.len * (i ? 1 - t : t), {}));
    assert.ok(pavement.contains(a.x, a.z) && pavement.contains(b.x, b.z), 'Rembrandtlaan motor lanes');
    assert.ok(Math.hypot(a.x - b.x, a.z - b.z) > 5, 'Rembrandtlaan median');
  }
  for (const way of ['w404986519', 'w6954027', 'w6954904']) {
    const e = network.edges.filter(e => e.wayId === way).sort((a, b) => b.len - a.len)[0];
    const reverse = e.to.out.find(f => f.to === e.from);
    for (const t of [0.2, 0.35, 0.5, 0.65, 0.8]) {
      const p = fittedLanePoint(e, 0, t * e.len, {});
      const q = projectFittedLane(reverse, 0, p.x, p.z, 0, reverse.len, {});
      assert.ok((p.x - q.x) * q.dz - (p.z - q.z) * q.dx > 1, e.roadName);
    }
  }
  // Check both transitions between surveyed and fallback geometry, including
  // the joins that the network cached before any geometry was bound.
  for (const e of network.edges) for (const { to, out } of e.moves) {
    for (const [i, j] of out.entries()) {
      if (j < 0) continue;
      const join = network.connector(e, i, to, j);
      for (const [edge, lane, station, distance] of [[e, i, e.len, 0], [to, j, 0, join.len]]) {
        const p = fittedLanePoint(edge, lane, station, {});
        const q = network.curvePoint(join, distance, {});
        assert.ok(Math.hypot(p.x - q.x, p.z - q.z) < 0.01, edge.wayId);
      }
    }
  }

  const pavedRoads = load('north-paving', true).surfaces.filter(surface =>
    surface.layer === 0 && surface.function.startsWith('rijbaan '));
  for (const [way, x, z] of [['w6850526', 4945, -10720], ['w299229745', 10065, 1202]]) {
    const motorPavement = createCoverageIndex(pavedRoads.flatMap(surface =>
      surface.polygons.filter(([outer]) => outer.some((coordinate, i) => i % 2 === 0
        && Math.abs(coordinate - x) < 250 && Math.abs(outer[i + 1] - z) < 250))));
    const approaches = network.edges.filter(e => e.wayId === way && e.len > 250 &&
      Math.abs(e.sx + e.dx * e.len / 2 - x) < 150 && Math.abs(e.sz + e.dz * e.len / 2 - z) < 150);
    assert.equal(approaches.length, 2, way);
    for (const approach of approaches) {
      for (const portion of [0.3, 0.4, 0.5, 0.6, 0.7]) {
        const { x, z, dx, dz } = fittedLanePoint(approach, 0, approach.len * portion, {});
        assert.ok(motorPavement.contains(x - dz, z + dx) && motorPavement.contains(x + dz, z - dx), way);
      }
    }
  }

  const kolkakkerweg = network.edges.find(e => streetRoadKey(e) === '-859.20,857.60,-959.50,874.30|w6953286|0');
  assert.ok(kolkakkerweg?.fittedLanes?.[0]);
  assert.equal(kolkakkerweg.sourceRoadKey, '-859.20,857.60,-978.80,873.80|w6953286|0');

  for (const [way, lanes, width] of [['w1055535553', 5, 15.3], ['w1055535551', 5, 15.8],
    ['w1055715727', 5, 16.2], ['w1055535552', 4, 12.6]]) {
    const stop = network.edges.find(e => e.wayId === way && e.turnTagsAtEnd);
    assert.ok(stop?.to.signal, way);
    assert.equal(stop.lanes.length, lanes, way);
    assert.equal(stop.laneDefinition.width, width, way);
    assert.ok(stop.driveLanes.every(lane => lane.width >= 3), way);
    assert.ok(network.edges.some(e => e.wayId === way && e.to.shape && e.lanes.length < stop.lanes.length), way);
  }
  const westbound = network.edges.find(e => e.wayId === 'w1055715727' && e.turnTagsAtEnd);
  assert.ok(westbound.driveLanes[2].busOnly && !westbound.ambientLanes.includes(2));
});

test('without the fitted asset, mapped bends retain bus references and Apeldoornseweg junction endpoints', async () => {
  const { bindEdeFittedLanes, bindApeldoornsewegCurves, fittedLanePoint } = await import('../js/ede-lane-geometry.js');
  const { buildRoadNetwork } = await import('../js/road-network.js');
  const { streetRoadKey } = await import('../js/ede-street-features.js');
  const { setEdeMotorwayLanes } = await import('../js/ede-motorway-lanes.js');
  const { prepareEdeBusPaths } = await import('../js/ede-bus-traffic.js');
  const { EDE_DATA } = await import('../js/ede-geodata.js');
  setEdeMotorwayLanes(load('motorway-lanes'));
  const network = buildRoadNetwork([], [], [], roadGrade());
  const schedule = load('bus-routes');
  const before = prepareEdeBusPaths(schedule, network.edges, network.alternateBusMove);
  assert.ok([...before.values()].some(path => path.legs.some(leg => leg.road.roadName === 'Apeldoornseweg')));
  bindEdeFittedLanes(network, null, streetRoadKey);
  checkStraightLagewoud(network, fittedLanePoint);
  checkMotorwayJoins(network, fittedLanePoint);
  checkRijksweg(network, fittedLanePoint);
  const [a, b] = network.edges.filter(e => ['w6954805', 'w6954837'].includes(e.wayId))
    .map(e => fittedLanePoint(e, 0, e.len / 2, {}));
  assert.ok(Math.hypot(a.x - b.x, a.z - b.z) > 5, 'Rembrandtlaan in compact mode');
  const roads = new Map(EDE_DATA.roads.map(road => [road.id, road]));
  const approaches = ['w118547825', 'w160287247', 'w6952730', 'w32824992'].map(id =>
    network.edges.filter(edge => edge.wayId === id).sort((a, b) => b.len - a.len)[0]);
  const stops = approaches.map(edge => [fittedLanePoint(edge, 0, 0, {}), fittedLanePoint(edge, 0, edge.len, {})]);
  const distance = ({ x, z }, edge) => {
    const { pts } = roads.get(edge.wayId);
    let nearest = Infinity;
    for (let i = 0; i + 2 < pts.length; i += 2) {
      const a = pts[i], b = pts[i + 1], dx = pts[i + 2] - a, dz = pts[i + 3] - b;
      const t = Math.max(0, Math.min(1, ((x - a) * dx + (z - b) * dz) / (dx * dx + dz * dz)));
      nearest = Math.min(nearest, Math.hypot(x - a - dx * t, z - b - dz * t));
    }
    return nearest;
  };
  const stations = [0.2, 0.35, 0.5, 0.65, 0.8];
  assert.ok(approaches.every(edge => Math.max(...stations.map(t =>
    distance(fittedLanePoint(edge, 0, edge.len * t, {}), edge))) > 12));
  bindApeldoornsewegCurves(network, streetRoadKey);
  for (const [i, edge] of approaches.entries()) {
    assert.ok(edge.fittedLanes?.[0], edge.wayId);
    for (const t of stations) {
      const p = fittedLanePoint(edge, 0, edge.len * t, {});
      assert.ok(distance(p, edge) < 3.5, edge.wayId);
    }
    for (const [end, station] of [0, edge.len].entries()) {
      const p = fittedLanePoint(edge, 0, station, {});
      assert.ok(Math.hypot(stops[i][end].x - p.x, stops[i][end].z - p.z) < 0.002, edge.wayId);
    }
  }
  const after = prepareEdeBusPaths(schedule, network.edges, network.alternateBusMove);
  assert.deepEqual([...after.keys()], [...before.keys()]);
});

test('through lanes at A12 exit 24, Maanderbroek and Ede-Noord taper before merging', async () => {
  const { bindEdeFittedLanes, fittedLanePoint } = await import('../js/ede-lane-geometry.js');
  const { buildRoadNetwork } = await import('../js/road-network.js');
  const { streetRoadKey } = await import('../js/ede-street-features.js');
  const { setEdeMotorwayLanes } = await import('../js/ede-motorway-lanes.js');
  setEdeMotorwayLanes(load('motorway-lanes'));
  const network = buildRoadNetwork([], [], [], roadGrade());
  bindEdeFittedLanes(network, load('fitted-lanes', true), streetRoadKey);
  checkMotorwayJoins(network, fittedLanePoint);

  // 1GIS edge, dashed and block lines in metres to the right of the
  // directed axis at the midpoint of each run.
  for (const [way, startX, marks] of [
    ['w373094912', -3956, [-3.07, 0.61, 4.46, 8.27]],
    ['w1094512030', -4341, [-3.73, -0.03, 3.81, 7.55]],
    ['w509484013', 5125, [-4.58, -1.2, 2.32, 5.96, 9.64]],
    ['w1094513582', 5869, [-5.6, -2.13, 1.36, 4.94, 8.58]],
    ['w367690520', -1626, [-0.45, 3.15]],
  ]) {
    const e = network.edges.find(e => e.wayId === way && Math.round(e.from.x) === startX);
    assert.equal(e.lanes.length, marks.length - 1, way);
    for (const i of e.lanes.keys()) {
      const p = fittedLanePoint(e, i, e.len / 2, {});
      const lateral = (p.x - e.sx) * e.rx + (p.z - e.sz) * e.rz;
      assert.ok(Math.abs(lateral - (marks[i] + marks[i + 1]) / 2) < 0.2, way);
    }
  }

  for (const [approach, continuation, minKmh] of [
    ['w1085149039', 'w1034188526', 65],
    ['w723962247', 'w723962248', 40],
    ['w750476158', 'w380485855', 65],
    ['w321166475', 'w1223228154', 40],
    ['w1079444469', 'w367690520', 45],
  ]) {
    const edge = network.edges.find(e => e.wayId === approach && e.ambientMoves.some(m => m.to.wayId === continuation));
    assert.ok(edge && !edge.to.signal, approach);
    const move = edge.ambientMoves.find(m => m.to.wayId === continuation);
    const driven = edge.ambientLanes.filter(lane => move.out[lane] >= 0);
    assert.ok(driven.length > 0, approach);
    for (const lane of driven) {
      const curve = network.connector(edge, lane, move.to, move.out[lane]);
      const cap = 3.6 * Math.sqrt(3.5 / Math.max(curve.curv, 0.001));
      assert.ok(cap >= minKmh, [approach, lane, cap.toFixed(1)].join(' '));
    }
  }
});

test('reviewed roundabouts keep one-way circuits, island clearance and entry priority', async () => {
  const { bindEdeFittedLanes, fittedLanePoint } = await import('../js/ede-lane-geometry.js');
  const { streetRoadKey, indexStreetFeatures } = await import('../js/ede-street-features.js');
  const { buildRoadNetwork } = await import('../js/road-network.js');
  const { createEdeDrivingControls } = await import('../js/ede-driving-controls.js');
  const { EDE_DRIVING_CONTROL_EVIDENCE } = await import('../js/ede-driving-control-evidence.js');
  const { CAR } = await import('../js/road-access.js');
  const { setEdeMotorwayLanes } = await import('../js/ede-motorway-lanes.js');
  setEdeMotorwayLanes(load('motorway-lanes'));
  const network = buildRoadNetwork([], [], [], roadGrade());
  bindEdeFittedLanes(network, load('fitted-lanes', true), streetRoadKey);
  const { edges, connector, curvePoint } = network;
  const controls = createEdeDrivingControls(indexStreetFeatures(load('street-features', true)), network);
  const southbound = edges.filter(edge => edge.wayId === 'w6954705' && edge.from.z < -68.8);
  assert.ok(southbound.length > 1);
  assert.ok(southbound.every(edge => edge.ambientLanes.length === 2));
  assert.ok(edges.some(edge => edge.wayId === 'w6954705' && edge.from.z >= -68.8 && edge.ambientLanes.length === 3));

  const ringWays = new Set(EDE_DRIVING_CONTROL_EVIDENCE.roundabouts);
  // The simplified graph has only four edges around this island.
  const fransHals = edges.filter(e => ['w24831851', 'w860901182'].includes(e.wayId));
  assert.equal(fransHals.length, 4);
  for (const edge of fransHals) {
    const move = edge.ambientMoves.find(m => fransHals.includes(m.to));
    const curve = connector(edge, 0, move.to, move.out[0]);
    for (const t of [0, 0.25, 0.5, 0.75, 1]) {
      for (const p of [fittedLanePoint(edge, 0, t * edge.len, {}), curvePoint(curve, t * curve.len, {})]) {
        assert.ok(Math.abs(Math.hypot(p.x + 1301.3, p.z - 3225.3) - 13.4) < 0.45, edge.wayId);
      }
    }
  }
  for (const [name, x, z, margin] of [
    ['Proosdijerveldweg', -1152.7, 620.1, 10],
    ['Kernhemseweg', -1551.2, -941.8, 9],
    ['Schaapsweg', -707.3, 335.5, 8],
    ['Bovenbuurtweg', -784, 2366.1, 8],
    ['Schutterweg', -4656.2, 1354.2, 10],
    ['Raadhuisstraat', 216.1, -140.1, 6],
    ['Klinkenbergerweg', -32.6, 878.9, 9],
    ['Van Steenbergenweg', -1910.5, 2473.3, 7],
    ['Polar Bearsplein', 183.4, 2306.1, 6],
    ['Klaphekweg', -1487.9, 801.8, 8],
    ['Klaphekweg / Hakselseweg', -1124, 1400.9, 7],
    ['Slotlaan / Hofbeeklaan', -2391.6, 440.2, 10],
  ]) {
    const radius = p => Math.hypot(p.x - x, p.z - z);
    const ring = new Set(edges.filter(edge => ringWays.has(edge.wayId) && radius(edge.from) < 22 && radius(edge.to) < 22));
    assert.ok(ring.size >= 10, name);
    const visited = new Set();
    const first = ring.values().next().value;
    let edge = first;
    while (!visited.has(edge)) {
      visited.add(edge);
      assert.equal(edge.ambientLanes.length, 1, name);
      const moves = edge.ambientMoves.filter(move => ring.has(move.to));
      assert.equal(moves.length, 1, name);
      const [move] = moves, [lane] = edge.ambientLanes;
      const curve = connector(edge, lane, move.to, move.out[lane]);
      for (const t of [0, 0.25, 0.5, 0.75, 1]) {
        assert.ok(radius(fittedLanePoint(edge, lane, edge.len * t, {})) > margin, name);
        assert.ok(radius(curvePoint(curve, curve.len * t, {})) > margin, name);
      }
      edge = move.to;
    }
    assert.equal(edge, first, name);
    assert.equal(visited.size, ring.size, name);
    const entrances = edges.filter(edge => !ring.has(edge) && edge.ambientMoves.some(move => ring.has(move.to)));
    assert.ok(entrances.length >= 2, name);
    assert.ok(entrances.every(edge => controls.conflicts(edge, CAR)?.some(incoming => ring.has(incoming))), name);
  }
});

test('a stale junction and a pruned street do not discard unrelated lane geometry', async () => {
  const { bindEdeFittedLanes } = await import('../js/ede-lane-geometry.js');
  const first = { id: 0, wayId: 'a', sx: 0, sz: 0, len: 10, dx: 1, dz: 0, rx: 0, rz: 1, lanes: [0] };
  const next = { ...first, id: 1, wayId: 'b', sx: 15 };
  first.moves = [{ to: next, out: [0] }];
  const connector = () => ({ len: 5 });
  const other = { ...first, id: 2, wayId: 'c', moves: [] };
  const network = { edges: [first, next, other], connector };
  const lane = [0,0,0,0,3, 10,10,1,10.05,3];
  const badConnector = [0,10,0,0,3, 5,15,0,5,3];
  const asset = { edges: { a: { start: [0,0], lanes: [lane] } }, connectors: { a: { b: { '0:0': badConnector } } } };
  asset.edges.c = asset.edges.a;
  asset.edges.pruned = asset.edges.a;
  const bound = bindEdeFittedLanes(network, asset, edge => edge.wayId);
  assert.equal(bound.rejectedConnectors, 1);
  assert.equal(bound.rejectedEdges, 2);
  assert.equal(bound.edges, 1);
  assert.ok(other.fittedLanes[0]);
  assert.equal(first.fittedLanes, undefined);
  assert.equal(network.connector, connector);
});
