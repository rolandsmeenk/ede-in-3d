const assert = require('node:assert/strict');
const test = require('node:test');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { gunzipSync } = require('node:zlib');
const { loadModule } = require('./helpers/module.cjs');
const { loadCivicLandmarks } = require('./helpers/civic-landmarks.cjs');

const asset = name => JSON.parse(gunzipSync(readFileSync(join(__dirname, '../assets', name))));
const { weirs } = asset('ede-water-works.json.gz');
const gate = weirs.find(w => w.code === 'KST-1106');
const day = { minute: 840, weather: 'dry', season: 'summer' };
const load = (filename, imports) =>
  loadModule(readFileSync(join(__dirname, '../js', filename), 'utf8'), { imports, filename });
let THREE, config, map, flow, levels, camera;

test.before(async () => {
  THREE = await import('../vendor/three/build/three.webgpu.js');
  const tsl = await import('../vendor/three/build/three.tsl.js');
  config = await import('../js/ede-fountain-sites.js');
  map = await import('../js/city-config.js');
  levels = await import('../js/ede-water-levels.js');
  camera = new THREE.PerspectiveCamera();
  const imports = {
    'three/webgpu': THREE,
    'three/tsl': tsl,
    './ede-grade.js': { buildingPassageOpenings: () => [] },
    './terrain.js': { terrainHeightAt: () => 0 },
  };
  imports['./ede-civic-landmarks.js'] = loadCivicLandmarks(imports);
  imports['./ede-fountain-sites.js'] = config;
  imports['./ede-fountain-models.js'] = load('ede-fountain-models.js', imports);
  imports['./tsl-materials.js'] = {
    transparentEffectMRT: null,
    cityUniforms: {
      uSkySunDir: tsl.uniform(new THREE.Vector3(0, 1, 0)),
    },
  };
  flow = load('ede-fountains.js', imports);
});

test('each water location has a map arrival facing the work and every pond nozzle sits in water', () => {
  const { FOUNTAINS, FRANKENENG_SITE } = config;
  assert.equal(FOUNTAINS.length, 13);
  assert.equal(FOUNTAINS.filter(site => site.plume).length, 7);
  for (const site of [...FOUNTAINS, FRANKENENG_SITE]) {
    const { x, z, focus } = map.TELEPORT_LOCATIONS[site.id];
    assert.equal(focus.x, site.x);
    assert.equal(focus.z, site.z);
    assert.ok(!map.waterAtExact(x, z), site.id);
    if (site.plume && site.water) {
      const pond = map.EDE_DATA.water.find(f => f.id === site.water);
      assert.ok(map.pointInPoly(map.toPts(pond.ring), site.x, site.z), site.id);
    }
  }
});

function checkBuffers(world) {
  const pools = world.root.children.filter(c => c.isInstancedMesh);
  assert.equal(pools.length, 5);
  for (const mesh of pools) {
    assert.equal(mesh.visible, mesh.count > 0, mesh.name);
    const used = mesh.instanceMatrix.array.subarray(0, mesh.count * 16);
    assert.ok(used.every(Number.isFinite), mesh.name);
    assert.ok(mesh.count < mesh.instanceMatrix.count, mesh.name);
  }
  return pools;
}

test('estimated pump hours use local calendar dates, season presets and frost protection', () => {
  const running = (date, minute) => config.pumpsOn({ ...day, calendar: true, date, minute });
  assert.equal(running('2026-03-31', 840), false);
  assert.equal(running('2026-04-01', 480), true);
  assert.equal(running('2026-10-31', 1319), true);
  assert.equal(running('2026-11-01', 840), false);
  assert.equal(running('2026-06-02', 1320), false);
  assert.equal(config.pumpsOn({ ...day, calendar: false, date: '2026-12-30' }), true);
  assert.equal(config.pumpsOn(day, 0.1), false);
});

test('the 13 sites reuse bounded geometry, choose the nearest sound and move the spray', () => {
  const pondLevels = new Map([['water26', { y: -10.54 }]]);
  const world = flow.buildEdeFountains(new THREE.Scene(), map.EDE_DATA.meta, pondLevels);
  assert.equal(world.counts.fountains, 13);
  const model = id => world.sites.find(s => s.id === id);
  assert.equal(model('maanderwaterbed').jets.length, 6);
  assert.equal(model('museumplein-water').sheets.length, 1);
  assert.equal(model('waterkunstwerk').sheets.length, 3);
  assert.equal(model('day-and-night').jets.length, 4);
  assert.equal(model('enka-fontein').jets.length, 5);
  assert.equal(model('nevelstenen').mist.length, 4);
  assert.equal(model('proosdij-fontein').y, -10.54);
  const tick = (activity = day, ice = 0) =>
    world.update(0.1, camera, activity, { waterIce: ice, windX: 3, windZ: -2 }, []);
  for (const s of world.sites) {
    camera.position.set(s.x, s.y + 1.6, s.z + 3);
    tick();
    assert.equal(world.audioSource.id, s.group, s.id);
    const pools = checkBuffers(world);
    const spray = pools.find(
      m => m.name === (s.id === 'nevelstenen' ? 'Wind-blown water mist' : 'Spray and turbulence')
    );
    const before = spray.instanceMatrix.array.slice(0, 16);
    tick();
    assert.notDeepEqual(spray.instanceMatrix.array.slice(0, 16), before, s.id);
    assert.ok(s.group.visible);
    assert.ok(s.group.children[0].geometry.attributes.position.array.every(Number.isFinite));
  }
  for (const off of [
    { minute: 479 },
    { minute: 1320 },
    { weather: 'frost' },
    { weather: 'snow' },
    { season: 'winter' },
  ]) {
    tick({ ...day, ...off });
    assert.equal(world.counts.running, 0);
    assert.equal(world.audioSource, null);
    assert.ok(checkBuffers(world).every(mesh => !mesh.visible));
  }
  tick(day, 1);
  assert.equal(world.counts.running, 0);
  camera.position.set(0, 1000, 0);
  tick();
  assert.equal(world.audioSource, null);
  assert.ok(checkBuffers(world).every(mesh => !mesh.visible));
  assert.ok(world.sites.every(s => !s.group.visible));
});

test('mist stops between bursts and resumes with its sound', () => {
  const world = flow.buildEdeFountains(new THREE.Scene(), map.EDE_DATA.meta, new Map());
  const stones = world.sites.find(s => s.id === 'nevelstenen');
  camera.position.copy(stones.group.position);
  const tick = n => {
    for (let i = 0; i < n; i++) world.update(0.1, camera, day, {}, []);
  };
  tick(220);
  assert.equal(world.audioSource, null);
  tick(90);
  assert.equal(world.audioSource.id, stones.group);
});

test('weir meshes and sound follow the local crest and stop for ice or lack of head', () => {
  const world = flow.buildEdeFountains(new THREE.Scene(), map.EDE_DATA.meta, new Map(), weirs);
  assert.equal(world.counts.weirs, 52);
  const fallback = levels.resolveFrankenengLevels();
  const tick = (water = fallback, waterIce = 0) =>
    world.update(0.08, camera, { ...day, minute: 12 }, { waterIce }, water);
  for (const w of weirs) {
    camera.position.set(w.x, w.y + 2, w.z);
    tick();
    assert.equal(world.audioSource.id.code, w.code);
    assert.equal(world.audioSource.kind, 'weir');
    assert.ok(checkBuffers(world).find(m => m.name === 'Running water').count >= 6);
  }
  camera.position.set(gate.x, gate.y + 2, gate.z);
  const flowAt = water => config.spillProfile(gate, water, 0);
  const [upper, lower] = fallback;
  assert.equal(flowAt(fallback).lip, upper.y);
  assert.equal(flowAt(fallback).drop, upper.y - lower.y);
  for (const water of [
    [upper, upper],
    [{ y: gate.y }, lower],
    [lower, upper],
  ]) {
    tick(water);
    assert.equal(world.audioSource, null);
    assert.equal(world.counts.spills, 0);
    assert.ok(checkBuffers(world).every(mesh => !mesh.visible));
  }
  tick(fallback, 1);
  assert.equal(world.audioSource, null);
  assert.equal(world.counts.spills, 0);
});

test('modeled ditch surfaces meet the spray and avoid mapped water and the covered link', () => {
  const w = weirs.find(w => w.match === 'ahn-ditch');
  const terrain = () => w.y - 0.32;
  const [up, down] = config.weirBasins(w, terrain, () => false);
  const { lip, drop } = config.spillProfile(w, [], terrain());
  assert.equal(up.y, lip);
  assert.equal(down.y, lip - drop);
  assert.equal(config.weirBasins(w, terrain, () => true).length, 0);
  assert.equal(config.weirBasins(gate, terrain, () => false).length, 0);
});

test('only the exposed Frankeneng inlet is cut from the render copy of the upstream reach', () => {
  const ring = map.toPts(map.EDE_DATA.water.find(w => w.id === 'water91').ring);
  const original = structuredClone(ring);
  const { upstream, banks, pool } = levels.frankenengInlet(ring, gate);
  assert.deepEqual(original, ring);
  assert.equal(levels.frankenengInlet(ring, null), undefined);
  assert.equal(pool.length, 4);
  const inside = (r, d) => map.pointInPoly(r, gate.x + d * Math.sin(gate.heading), gate.z + d * Math.cos(gate.heading));
  assert.ok(inside(upstream, -0.5) && !inside(pool, -0.5));
  assert.ok(!inside(upstream, 0.65) && inside(pool, 0.65));
  assert.ok(inside(banks, 0.65) && !inside(banks, 2));
});

test('weir sound layers two staggered water samples and releases them on exit', async () => {
  const { playEvent } = await import('../js/audio-events.js');
  const played = [];
  const node = () => ({
    connect(to) {
      return to;
    },
    disconnect() {},
    gain: { cancelScheduledValues() {}, setTargetAtTime() {} },
  });
  const ctx = {
    currentTime: 3,
    state: 'running',
    createGain: node,
    createBufferSource() {
      const sample = {
        ...node(),
        playbackRate: {},
        start(t) {
          this.startTime = t;
        },
        stop(t) {
          this.endTime = t;
        },
      };
      played.push(sample);
      return sample;
    },
  };
  const water = { duration: 2 };
  const event = playEvent(ctx, { fountain: water }, 'weir', node(), { seed: 21 });
  assert.equal(played.length, 2);
  assert.ok(played.every(s => s.buffer === water));
  assert.ok(played[0].startTime < played[1].startTime);
  assert.ok(played[0].playbackRate.value < played[1].playbackRate.value);
  event.dispose();
  assert.ok(played.every(s => s.endTime === 3.04));
});

test('compact mode keeps the in-bounds fountains and weirs only', () => {
  const meta = asset('ede-map-v1.json.gz').meta;
  const world = flow.buildEdeFountains(new THREE.Scene(), { ...meta, compact: true }, new Map(), weirs, true);
  assert.equal(world.counts.fountains, 8);
  assert.equal(world.counts.weirs, 6);
  for (const site of world.sites) {
    camera.position.copy(site.group.position);
    world.update(0.1, camera, day, {}, []);
    checkBuffers(world);
  }
});
