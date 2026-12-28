const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { gunzipSync } = require('node:zlib');
const test = require('node:test');
const { loadModule } = require('./helpers/module.cjs');

const load = (name, imports, globals) => loadModule(readFileSync(join(__dirname, '../js', name), 'utf8'), { imports, globals, filename: name });
const activity = load('ede-wildlife-activity.js');
const routes = load('ede-wildlife-routes.js');
const warm = { date: '2026-07-12', weather: 'dry', temperature: 22, windSpeed: 9 };
const daylight = { ...warm, minute: 12 * 60, sunElevation: 45 };
const twilight = { ...warm, minute: 21 * 60, sunElevation: -4 };

test('wildlife follows the displayed date, daylight, weather and habitat', () => {
  const select = activity.wildlifeActivity;
  assert.ok(select(daylight).skylark);
  assert.ok(select(daylight).butterfly);
  assert.ok(!select(daylight).nightjar);
  assert.ok(select(twilight).nightjar);
  assert.ok(!select(twilight).skylark);
  assert.ok(!select({ ...twilight, minute: 4 * 60 }).nightjar);
  assert.ok(!select({ ...twilight, date: '2026-02-12' }).nightjar);
  assert.ok(!select({ ...daylight, weather: 'rain' }).butterfly);
  assert.ok(!select({ ...daylight, temperature: 12 }).butterfly);
  assert.ok(!select({ ...daylight, windSpeed: 28 }).butterfly);

  const ginkel = { x: 4285, z: 1200 };
  const wambuis = { x: 7500, z: 120 };
  const seed = select(daylight).seed;
  assert.ok(activity.findWildlifeSite('skylark', ginkel, () => ({ heath: true }), seed));
  assert.equal(activity.findWildlifeSite('skylark', ginkel, () => ({ heath: true, edge: true }), seed), null);
  assert.equal(activity.findWildlifeSite('butterfly', ginkel, () => ({ heath: true }), seed), null);
  assert.ok(activity.findWildlifeSite('butterfly', ginkel, (x) => ({ heath: x < 4285, sand: x >= 4285 }), seed));
  assert.ok(activity.findWildlifeSite('nightjar', ginkel, () => ({ edge: true }), seed));
  assert.ok(activity.findWildlifeSite('mammal', wambuis, () => ({ edge: true }), seed));
  assert.equal(activity.findWildlifeSite('mammal', ginkel, () => ({ edge: true }), seed), null);

  const outcomes = new Set(Array.from({ length: 30 }, (_, i) => select({
    ...twilight, date: `2026-07-${String(i + 1).padStart(2, '0')}`,
  }).mammal));
  assert.ok(outcomes.has(null) && outcomes.has('red-deer') && outcomes.has('wild-boar') && outcomes.has('wolf'));
  assert.equal(select({ ...twilight, date: '2026-07-02', weather: 'snow' }).mammal, null);
  assert.equal(activity.findWildlifeSite('wolf', ginkel, () => ({ grass: true, pavement: true }), seed), null);
  assert.equal(activity.findWildlifeSite('wolf', { x: 0, z: 0 }, () => ({ heath: true }), seed), null);
  assert.equal(select({ ...daylight, weather: 'rain' }).peregrine, false);
});

test('local encounters respect morning, evening, season and weather windows', () => {
  const select = activity.wildlifeActivity;
  const dawn = select({ ...warm, minute: 390, sunElevation: 6 });
  assert.ok(dawn.fox && dawn['roe-deer'] && !dawn.badger);
  assert.ok(select(twilight).badger && select(twilight).fox && !select(twilight)['roe-deer']);
  assert.ok(!select({ ...twilight, weather: 'rain' }).badger);
  for (const id of ['water-bat', 'long-eared-bat']) {
    assert.ok(select(twilight)[id]);
    for (const change of [{ temperature: 7 }, { windSpeed: 38 }, { weather: 'rain' }, { date: '2026-01-02' }]) {
      assert.ok(!select({ ...twilight, ...change })[id], id);
    }
  }
  assert.ok(select(daylight)['sand-lizard']);
  assert.ok(!select({ ...daylight, temperature: 11 })['sand-lizard']);
  assert.ok(!select({ ...daylight, date: '2026-12-01' }).stonechat);
  const rain = select({ ...daylight, weather: 'rain' });
  assert.ok(rain.heron && rain.gadwall && rain.coot);
  assert.ok(!rain.kestrel && !rain.buzzard && !rain['lesser-spotted-woodpecker']);
  const wambuis = { x: 7500, z: 120 };
  const edge = () => ({ edge: true });
  const fox = activity.findWildlifeSite('fox', wambuis, edge, dawn.seed);
  const roe = activity.findWildlifeSite('roe-deer', wambuis, edge, dawn.seed);
  assert.ok(fox && roe && Math.hypot(fox.x - roe.x, fox.z - roe.z) > 1);
  assert.equal(activity.findWildlifeSite('badger', wambuis, edge, dawn.seed), null);
});

async function mappedHabitat() {
  const { createEdeHabitatSampler, decodeEdeNatureHabitats } = await import('../js/ede-nature-habitats.js');
  const data = gunzipSync(readFileSync(join(__dirname, '../assets/ede-nature-habitats.bin.gz')));
  const cover = createEdeHabitatSampler(decodeEdeNatureHabitats(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)));
  return (x, z) => {
    const kind = cover(x, z);
    return { heath: kind === 'dry-heath' || kind === 'damp-heath', grass: kind === 'grassland',
      sand: kind === 'sand', woodland: kind === 'woodland', edge: kind === 'woodland-edge' };
  };
}

test('mapped heath and woodland edges support encounters from public scene approaches', async () => {
  const habitatAt = await mappedHabitat();
  const ginkel = { x: 4279, z: 1009 };
  const wambuis = { x: 7519, z: 123 };
  const summer = { ...daylight, date: '2026-08-27', calendar: false, season: 'summer' };
  const { seed, butterfly, skylark } = activity.wildlifeActivity(summer);
  assert.ok(butterfly && skylark);
  assert.ok(activity.wildlifeActivity({ ...summer, minute: 1230, sunElevation: -3 }).nightjar);
  assert.ok(activity.findWildlifeSite('butterfly', ginkel, habitatAt, seed));
  assert.ok(activity.findWildlifeSite('skylark', ginkel, habitatAt, seed));
  assert.ok(activity.findWildlifeSite('nightjar', ginkel, habitatAt, seed));
  assert.ok(activity.findWildlifeSite('mammal', wambuis, habitatAt, seed));
});

test('the two flocks follow their own timed routes and return from grazing', () => {
  const [ginkel, kreel] = routes.EDE_FLOCK_ROUTES;
  const pose = {};
  for (const route of [ginkel, kreel]) {
    const first = route.path[0], last = route.path.at(-1);
    routes.sampleFlock(route, route.departure - 60, 0, 0, true, pose);
    assert.ok(!pose.walking && Math.hypot(pose.x - first[0], pose.z - first[1]) < 13);
    routes.sampleFlock(route, route.departure + 45, 0, 0, true, pose);
    assert.ok(pose.walking && Math.hypot(pose.x - first[0], pose.z - first[1]) > 15);
    routes.sampleFlock(route, 12 * 3600, 0, 0, true, pose);
    assert.ok(pose.grazing && Math.hypot(pose.x - last[0], pose.z - last[1]) < 22);
    routes.sampleFlock(route, route.arrival + 60, 0, 0, true, pose);
    assert.ok(!pose.walking && Math.hypot(pose.x - first[0], pose.z - first[1]) < 13);
  }
  assert.ok(kreel.departure > ginkel.departure);
});

async function wildlifeHarness() {
  const three = await import('../vendor/three/build/three.webgpu.js');
  const tsl = await import('../vendor/three/build/three.tsl.js');
  const civic = load('ede-civic-landmarks.js', {
    'three/webgpu': three, 'three/tsl': tsl, './terrain.js': {},
    './bag3d.js': {}, './ede-grade.js': { buildingPassageOpenings: () => [] }, './ede-geodata.js': {},
    './ede-wind-props.js': {}, './aerial-colors.js': {}, './ede-facades.js': {}, './ede-facade-material.js': {},
    './ede-roof-surface.js': {},
  });
  const sheepFleeceInfluences = [0];
  const models = load('ede-wildlife-models.js', { 'three/webgpu': three, './ede-civic-landmarks.js': civic,
    './tree-seasons.js': { sheepFleeceInfluences } });
  const local = load('ede-wildlife-local.js', {
    'three/webgpu': three, './ede-civic-landmarks.js': civic, './ede-wildlife-models.js': models,
  });
  const { createEdeWildlife } = load('ede-wildlife.js', {
    'three/webgpu': three, './ede-wildlife-models.js': models, './ede-wildlife-local.js': local,
    './ede-wildlife-activity.js': activity, './ede-wildlife-routes.js': routes,
  });
  const scene = new three.Scene();
  scene.matrixWorldAutoUpdate = false;
  return { scene, three, civic, sheepFleeceInfluences, createEdeWildlife };
}

test('guide visits produce the chosen animal with the Ede clock, terrain and mapped habitats', async (t) => {
  const { scene, three, civic, createEdeWildlife } = await wildlifeHarness();
  const { TELEPORT_LOCATIONS } = await import('../js/city-config.js');
  const { parseAmsterdamPreview } = await import('../js/ede-city-clock.js');
  const { edeSun } = await import('../js/live-sky.js');
  const { terrainHeightAt, loadTerrain } = await import('../js/terrain.js');
  t.mock.method(globalThis, 'fetch', async url => new Response(readFileSync(url)));
  await loadTerrain({ expanded: true });
  const { loadEdePondLevels } = await import('../js/ede-water-levels.js');
  const system = createEdeWildlife(scene, terrainHeightAt, await mappedHabitat(), await loadEdePondLevels());
  const survey = load('ede-ginkel-landmark-surveys.js');
  const { GINKEL_LANDMARK_FACTORIES } = load('ede-ginkel-landmarks.js', {
    'three/webgpu': three, './ede-civic-landmarks.js': civic, './terrain.js': { terrainHeightAt },
    './ede-survey-landmark.js': {}, './ede-ginkel-landmark-surveys.js': survey,
  });
  const model = GINKEL_LANDMARK_FACTORIES.valenberg(null, survey.EDE_GINKEL_LANDMARKS.find(site => site.id === 'valenberg'));
  const platform = model.userData.platforms.find(platform => platform.id === 'valenberg-deck');
  const deck = activity.valenbergViewpoint(platform);
  // A return visit on foot has 0.58 m of clearance plus half the width of the rail.
  const [, left, right] = platform.outer;
  assert.ok(Math.hypot((left.x + right.x) / 2 - deck.x, (left.z + right.z) / 2 - deck.z) > .625);
  const entries = Object.entries(activity.WILDLIFE_GUIDE);
  assert.equal(entries.length, 20);
  assert.equal(entries.filter(([, entry]) => entry.town).length, 8);
  for (const [id, { preview, landmark, heading, viewpoint }] of entries) {
    const [date, clock] = preview.split('T');
    const [hour, minute] = clock.split(':').map(Number);
    const state = { ...warm, date, minute: hour * 60 + minute, sunElevation: edeSun(parseAmsterdamPreview(preview)).elevation };
    const { x, z, y } = viewpoint ?? (landmark === 'valenberg' ? deck : TELEPORT_LOCATIONS[landmark]);
    const camera = new three.Vector3(x + Math.sin(heading) * .35, (y ?? terrainHeightAt(x, z)) + 1.68, z + Math.cos(heading) * .35);
    system.resetEncounters();
    system.update(.1, camera, state);
    if (activity.wildlifeActivity(state).mammal === id) system.update(17, camera, state);
    const target = system.targets.find(target => target.species === id);
    assert.ok(target && Number.isFinite(target.position.distanceTo(camera)), id);
    const model = scene.getObjectByName(activity.WILDLIFE_GUIDE[id].name);
    assert.ok(model.visible, id);
    model.traverse(part => {
      if (part.geometry) assert.ok(part.geometry.attributes.position.array.every(Number.isFinite), id);
      assert.ok(part.matrixWorld.elements.every(Number.isFinite), id);
    });
    if (id === 'wolf') {
      assert.ok(target.position.distanceTo(camera) > 100);
      camera.lerp(target.position, .4);
      system.update(.1, camera, state);
      assert.ok(!system.targets.includes(target) && !model.visible);
    }
  }
});

test('pond encounters follow mapped water levels and keep diving birds out of focus', async (t) => {
  const { scene, createEdeWildlife } = await wildlifeHarness();
  const { EDE_DATA, pointInPoly, waterAtExact } = await import('../js/city-config.js');
  const { loadEdePondLevels } = await import('../js/ede-water-levels.js');
  t.mock.method(globalThis, 'fetch', async url => new Response(readFileSync(url)));
  const levels = await loadEdePondLevels();
  const system = createEdeWildlife(scene, () => 0, () => ({}), levels);
  const coot = activity.WILDLIFE_GUIDE.coot;
  let submerged = false, surfaced = false;
  for (const [entry, state] of [[coot, daylight], [activity.WILDLIFE_GUIDE['water-bat'], twilight]]) {
    const camera = { ...entry.viewpoint, y: 1.68 };
    const pond = EDE_DATA.water.find(feature => feature.id === entry.site.pond);
    const level = levels.get(pond.id).y;
    for (let i = 0; i < 340; i++) {
      system.update(.1, camera, state);
      const count = id => system.targets.filter(target => target.species === id).length;
      if (entry === coot) {
        assert.equal(count('gadwall'), 2);
        assert.equal(count('heron'), 1);
        const visible = scene.getObjectByName(coot.name).visible;
        assert.equal(count('coot'), Number(visible));
        if (!visible) submerged = true;
        else if (submerged) surfaced = true;
      } else {
        assert.equal(count('water-bat'), 1);
        assert.equal(count('coot') + count('heron') + count('gadwall'), 0);
      }
      for (const { species, position: { x, y, z } } of system.targets) {
        if (!activity.WILDLIFE_GUIDE[species].site?.pond) continue;
        assert.ok(pointInPoly(pond.ring, x, z) && waterAtExact(x, z), species);
        assert.ok(y > level - .06 && y < level + .7, species);
      }
    }
  }
  assert.ok(submerged && surfaced);
  system.update(.1, { x: 0, y: 1.68, z: 0 }, daylight);
  assert.equal(system.targets.length, 0);
});

test('binocular focus requires continuous, unobstructed aim at the same individual', async () => {
  const three = await import('../vendor/three/build/three.webgpu.js');
  const { createWildlifeFocus } = load('ede-wildlife-spotting.js', {
    'three/webgpu': three, './ede-wildlife-activity.js': activity,
  });
  const camera = new three.PerspectiveCamera(16, 1.6, .35, 500);
  const target = { species: 'wolf', position: new three.Vector3(0, 0, -125) };
  let clear = true;
  const focus = createWildlifeFocus(() => clear);
  const update = () => focus.update(.2, camera, [target]);
  assert.equal(focus.update(.2, camera, [target], 'coot'), null);
  assert.ok(update().progress < 1);
  clear = false;
  assert.equal(update(), null);
  clear = true;
  assert.ok(update().progress < 1);
  assert.ok(focus.update(.2, camera, [{ ...target }]).progress < 1);
  assert.ok(update().progress < 1);
  assert.equal(update().progress, 1);
  target.position.x = 4;
  assert.equal(update().progress, 0);
  assert.equal(Math.abs(update().angle), 0);
  target.position.set(0, 0, 125);
  assert.equal(update().inside, false);
  camera.lookAt(target.position);
  assert.ok(update().inside);
  assert.equal(update().progress, 1);
  focus.reset();
  assert.ok(update().progress < 1);
  target.position.set(3, 0, 125);
  assert.ok(update().inside);
  camera.aspect = .5;
  camera.updateProjectionMatrix();
  assert.equal(update().inside, false);
});

test('the checklist pauses while hidden, logs a species once and restores only known animals', async () => {
  const three = await import('../vendor/three/build/three.webgpu.js');
  const element = () => ({
    children: [], append(...children) { this.children.push(...children); },
    addEventListener(type, cb) { this[type] = cb; }, style: {}, classList: { toggle() {} },
  });
  let saved = '["nightjar","sheep","unknown","nightjar"]', writes = 0;
  const localStorage = {
    getItem: () => saved,
    setItem(key, value) { saved = value; writes++; },
  };
  function start() {
    const nodes = {};
    const document = { createElement: element, getElementById: id => nodes[id] ??= element() };
    const { createWildlifeSpotting } = load('ede-wildlife-spotting.js', {
      'three/webgpu': three, './ede-wildlife-activity.js': activity,
    }, { document, localStorage });
    const guide = createWildlifeSpotting({ hasLineOfSight: () => true, canVisit: () => false });
    guide.setActive(true);
    return { guide, nodes, count: nodes['wildlife-count'], message: nodes['wildlife-message'] };
  }
  const { guide, nodes, count, message } = start();
  const search = nodes['wildlife-search'];
  for (const [query, expected] of [['Veldhuizerbos', 5], ["daubenton's", 1], ['shark', 0], ['', 20]]) {
    search.value = query;
    search.input();
    assert.equal(nodes['wildlife-list'].children.filter(row => !row.hidden).length, expected);
    assert.equal(nodes['wildlife-empty'].hidden, expected > 0);
  }
  const camera = new three.PerspectiveCamera(16, 1.6, .35, 500);
  const targets = [{ species: 'wolf', position: new three.Vector3(0, 0, -127) }];
  guide.update(.2, camera, targets, false);
  guide.update(.2, camera, targets, true);
  guide.update(.2, camera, targets, false);
  assert.equal(count.textContent, '1/20 spotted');
  for (let i = 0; i < 5; i++) guide.update(.2, camera, targets, false);
  assert.equal(writes, 1);
  assert.equal(message.textContent, '✓ Grey wolf · 127 m');
  assert.equal(start().count.textContent, '2/20 spotted');
  saved = 'invalid';
  localStorage.setItem = () => { throw new Error('Storage disabled'); };
  const privateSession = start();
  privateSession.guide.update(.4, camera, targets, false);
  assert.equal(privateSession.count.textContent, '1/20 spotted');
});

test('camera-local flock models reuse their geometry and update fleece and spatial sound', async () => {
  const { scene, three, sheepFleeceInfluences, createEdeWildlife } = await wildlifeHarness();
  const system = createEdeWildlife(scene, () => 5, () => ({ heath: true }));
  const root = scene.getObjectByName('Ede seasonal wildlife');
  system.update(.1, { x: 0, y: 7, z: 0 }, daylight);
  assert.equal(root.children.length, 0);
  const camera = { x: 4325, y: 7, z: 1076 };
  system.update(.1, camera, { ...daylight, minute: 8 * 60 });
  const flock = root.getObjectByName('Ginkelse Heide sheep flock');
  assert.ok(flock.visible);
  const mesh = flock.getObjectByName('Seasonal fleece');
  const matrix = new three.Matrix4();
  mesh.getMatrixAt(0, matrix);
  const shornScale = new three.Vector3().setFromMatrixScale(matrix);
  const source = system.soundSources.find(({ kind }) => kind === 'sheep');
  assert.ok(source.x > 4320 && source.x < 4333);
  sheepFleeceInfluences[0] = 1;
  system.update(.1, camera, daylight);
  mesh.getMatrixAt(0, matrix);
  assert.ok(new three.Vector3().setFromMatrixScale(matrix).y > shornScale.y * 1.5);
  assert.ok(source.x < 4300 && source.z > 1105);
  const skylark = root.getObjectByName('Skylark');
  assert.ok(skylark.visible && skylark.matrixWorld.elements[13] > 9);
  assert.ok(system.soundSources.some(({ kind }) => kind === 'skylark'));
  assert.equal(system.targets.length, 1);
  assert.equal(system.targets[0].position, skylark.position);
  system.update(.1, { x: 3323, y: 7, z: 92 }, daylight);
  assert.ok(!flock.visible && root.getObjectByName('De Kreel sheep flock').visible);
});
