const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { gunzipSync } = require('node:zlib');
const test = require('node:test');

const read = name => readFileSync(join(__dirname, '../assets/ede-' + name));
const packed = name => JSON.parse(gunzipSync(read(name + '.json.gz')));

test('Rembrandtlaan forms a walking circuit and all surveyed roundabout zebras bind to vehicle controls', async () => {
  const { EDE_DATA } = await import('../js/ede-geodata.js');
  const { roundaboutSites } = await import('../js/ede-roundabout-crossings.js');
  const { reviewedWalks } = await import('../js/ede-reviewed-zebras.js');
  const { indexPathPaving } = await import('../js/ede-path-paving.js');
  const { getEdeRoadSurfaces } = await import('../js/ede-road-surfaces.js');
  const { setEdeMotorwayLanes } = await import('../js/ede-motorway-lanes.js');
  const { indexStreetFeatures } = await import('../js/ede-street-features.js');
  const { createEdeDrivingControls } = await import('../js/ede-driving-controls.js');
  const { buildRoadNetwork } = await import('../js/road-network.js');
  const features = indexStreetFeatures(packed('street-features'));
  setEdeMotorwayLanes(JSON.parse(read('motorway-lanes.json')));
  const packs = ['road-surfaces', 'corridor-paving', 'north-paving', 'fringe-paving', 'terrain-paving'];
  getEdeRoadSurfaces().surfaces = packs.flatMap(name => packed(name).surfaces);
  const network = buildRoadNetwork([], [], [], JSON.parse(read('grade.json')), features.signs, features.crossings);
  const controls = createEdeDrivingControls(features, network);
  const tracks = [];
  network.activeTravel.foot(-1301.3, 3225.3, 50, tracks);
  const expected = new Set(['ndw-vop-22711', 'ndw-vop-32113', 'osm-crossing-n12516134849', 'osm-crossing-n12516134850']);
  const crossings = tracks.filter(t => t.crossing);
  assert.equal(crossings.length, 4);
  assert.deepEqual(new Set(crossings.flatMap(t => t.crossing.featureIds)), expected);
  for (const t of crossings) {
    const zebra = features.byId(t.crossing.featureIds[0]);
    assert.ok(t.noSpawn && t.node && t.crossing.control === 'yield');
    for (const [x, z] of zebra.ends) {
      const s = (x - t.ax) * t.ux + (z - t.az) * t.uz;
      assert.ok(s > 0 && s < t.len);
      assert.ok(Math.abs((x - t.ax) * t.uz - (z - t.az) * t.ux) < 0.01);
    }
    const approaches = tracks.filter(a => a.links.flat(2).some(leg => leg.track === t));
    assert.equal(approaches.length, 2);
    for (const start of approaches) {
      const visited = new Set([start]), reached = new Set();
      for (const track of visited) for (const leg of track.links.flat(2)) {
        if (leg.track.crossing) reached.add(leg.track.crossing.featureIds[0]);
        if (tracks.includes(leg.track)) visited.add(leg.track);
      }
      assert.deepEqual(reached, expected);
    }
  }

  network.activeTravel.foot(0, 0, 32000, tracks);
  const repaired = tracks.filter(t => t.crossing?.featureIds);
  const reviewedIds = new Set(reviewedWalks.flat(1).flatMap(p => p.ids ?? []));
  const paving = indexPathPaving(getEdeRoadSurfaces().surfaces, true);
  const motorWays = new Map();
  for (const edge of network.edges) for (const { id } of controls.crossings(edge)) {
    if (!motorWays.has(id)) motorWays.set(id, new Set());
    motorWays.get(id).add(edge.wayId);
  }
  const ids = new Set();
  for (const t of repaired) {
    if (t.crossing.reviewed) {
      for (const s of [0, t.len]) assert.ok(['foot', 'island'].includes(paving.at(t.ax + s * t.ux, t.az + s * t.uz)));
    }
    for (const id of t.crossing.featureIds) {
      assert.ok(!ids.has(id), 'each surveyed zebra is used once');
      ids.add(id);
      const feature = features.byId(id);
      if (t.crossing.reviewed) {
        assert.ok(reviewedIds.has(id) && feature.marked && feature.markings.startsWith('zebra'));
        assert.equal(feature.control, 'uncontrolled');
        const dx = feature.x - t.ax, dz = feature.z - t.az;
        assert.ok(Math.abs(dx * t.uz - dz * t.ux) < 1.5, id);
        assert.ok(motorWays.get(id)?.size, id);
        for (const way of motorWays.get(id)) assert.ok(t.crossing.wayIds.includes(way), id);
      } else assert.equal(feature.match, 'matched');
      for (const dir of [-1, 1]) assert.ok(controls.pathCrossings(t, dir).includes(id), id);
    }
  }
  const sites = roundaboutSites(EDE_DATA.roads, features.crossings);
  const inventory = sites.flatMap(site => site.crossings.map(c => c.id));
  assert.equal(inventory.length, 81);
  assert.equal(repaired.length, 48);
  assert.equal(ids.size, 77);
  const prior = tracks.filter(t => t.crossing && !t.crossing.featureIds);
  for (const dir of [1, -1]) {
    const existing = new Set(prior.flatMap(t => controls.pathCrossings(t, dir)));
    for (const id of inventory) assert.notEqual(ids.has(id), existing.has(id), id);
  }
  assert.deepEqual(motorWays.get('osm-crossing-n12516134852'), new Set(['w1316015295', 'w45514429']));
  assert.deepEqual(motorWays.get('osm-crossing-n12516134854'), new Set(['w1054198063']));
  assert.equal(network.edges.filter(e => controls.crossings(e).some(c => c.id === 'ndw-vop-23201')).length, 2);

  // Reach both circuits via the surveyed sidewalk, respecting the direction
  // in which each path arrives at the next track.
  const parks = [];
  network.activeTravel.foot(-2178, 2500, 130, parks);
  const local = new Set(parks), reached = new Set(), visited = [new Set(), new Set()];
  const queue = parks.filter(t => t.links.flat(2).some(l => l.track.crossing?.featureIds?.includes('ndw-vop-33512')))
    .map(t => ({ track: t, dir: t.links[1].some(p => p.some(l => l.track.crossing)) ? 1 : -1 }));
  for (const { track, dir } of queue) {
    const end = dir > 0 ? 1 : 0;
    if (!local.has(track) || visited[end].has(track)) continue;
    visited[end].add(track);
    for (const path of track.links[end]) {
      for (const leg of path) if (leg.track.crossing) reached.add(leg.track);
      queue.push(path.at(-1));
    }
  }
  assert.equal(reached.size, 8);
  assert.ok(ids.has('ndw-vop-1874'), 'the revised Proosdijerveldweg approach yields');
  assert.ok(repaired.some(t => t.crossing.featureIds.length === 2), 'divided approaches share a traversal');
  assert.ok(!ids.has('ndw-vop-19569'), 'the existing Molenstraat crossing remains in place');
  const directions = new Map(repaired.map(t => [t, new Set()]));
  for (const t of tracks) for (const [end, links] of t.links.entries()) for (const path of links) {
    if (!path.some(leg => directions.has(leg.track))) continue;
    let x = t.ax + t.ux * t.len * end, z = t.az + t.uz * t.len * end;
    for (const { track, dir } of path) {
      directions.get(track)?.add(dir);
      const dx = track.len * track.ux, dz = track.len * track.uz;
      assert.ok(Math.hypot(x - track.ax - (dir < 0 ? dx : 0), z - track.az - (dir < 0 ? dz : 0)) <= 0.051);
      x = track.ax + (dir > 0 ? dx : 0);
      z = track.az + (dir > 0 ? dz : 0);
    }
  }
  for (const dirs of directions.values()) assert.deepEqual(dirs, new Set([1, -1]));

  // A review is tied to live markings, geometry and clearance. A changed
  // half of a split crossing invalidates that entire reviewed traversal.
  const { buildEdeActiveTravel } = await import('../js/ede-active-travel.js');
  const changes = new Map([
    ['ndw-vop-19051', { control: 'signal' }],
    ['ndw-vop-38251', { marked: false }],
    ['ndw-vop-23201', { layer: 1 }],
    ['ndw-vop-14970', { z: 475 }],
  ]);
  const altered = buildEdeActiveTravel(EDE_DATA, JSON.parse(read('grade.json')), {
    streetCrossings: features.crossings.map(c => changes.has(c.id) ? { ...c, ...changes.get(c.id) } : c),
    walkable: (left, right, top, bottom) => left > -1590 || right < -1590 || top > 3236.1 || bottom < 3236.1
  });
  altered.foot(0, 0, 32000, tracks);
  const retained = new Set(tracks.flatMap(t => t.crossing?.featureIds ?? []));
  for (const id of [...changes.keys(), 'ndw-vop-38252', 'ndw-vop-5834', 'osm-crossing-n12516134855']) {
    assert.ok(!retained.has(id), id);
  }
  assert.ok(retained.has('ndw-vop-48750'));
});

test('unverified, separated, obstructed and signal-controlled strips cannot create a shortcut', async () => {
  const { buildEdeActiveTravel } = await import('../js/ede-active-travel.js');
  const { CAR, FOOT } = await import('../js/road-access.js');
  const roads = [
    { id: 'w24831851', nodeIds: [1, 2], pts: [-5, -12, 5, -12], layer: 0 },
    { id: 'road', pts: [0, -12, 0, 12], width: 6, modes: [CAR, CAR], layer: 0 },
    { id: 'walk', kind: 'footway', pts: [-15, 0, 15, 0], width: 2, modes: [FOOT, FOOT], layer: 0 },
  ];
  const activeGraph = { nodes: roads[2].pts, links: [[0, 1, 0, 2, 1, 0, [], 2, [0]]] };
  const zebra = { id: 'z', x: 0, z: 2, ends: [[-3, 2], [3, 2]], tangent: [0, 1],
    marked: true, markings: 'zebra', control: 'uncontrolled', match: 'matched',
    sidewalks: [{ edges: ['a'] }, { edges: ['b'] }],
    edges: [{ way: 'road', modes: CAR, confidence: 0.96 },
      ...['a', 'b'].map(key => ({ key, modes: FOOT, way: 'walk' }))] };
  function count(streetCrossings, walkable) {
    const tracks = [];
    buildEdeActiveTravel({ activeGraph, roads }, null, { surfaces: [], streetCrossings, walkable }).foot(0, 0, 20, tracks);
    return tracks.filter(t => t.crossing).length;
  }
  assert.equal(count([zebra]), 1);
  assert.equal(count([zebra, zebra]), 1);
  assert.equal(count([zebra], (minX, maxX, minZ) => minZ < 1 || minX > 0 || maxX < 0), 0);
  for (const change of [{ layer: 1 }, { bridge: true }, { control: 'signal' }, { marked: false },
    { match: 'uncertain' }, { sidewalks: [{ edges: [] }, { edges: ['b'] }] }]) {
    assert.equal(count([{ ...zebra, ...change }]), 0);
  }
});
