const assert = require('node:assert/strict');
const test = require('node:test');
const { registerHooks } = require('node:module');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');

const modules = Promise.all([import('../js/ede-centrum-schedule.js'), import('../js/ede-city-clock.js')]);
let schedule, at;
test.before(async () => {
  const [{ centrumSchedule }, { createEdeCityActivity }] = await modules;
  schedule = centrumSchedule;
  at = (date, minute, overrides = {}) => ({
    ...createEdeCityActivity({ date, seconds: minute * 60 },
      { calendar: true, weather: 'dry', season: 'summer', daylight: minute >= 360 && minute < 1260 }),
    temperature: 21, ...overrides,
  });
});

test('all ten municipal locations get a turn, with the market, exits and competing events respected', async () => {
  const [{ CENTRUM_SITES }] = await modules;
  const days = ['2026-07-06', '2026-07-07', '2026-07-10', '2026-07-11'];
  const samples = days.flatMap(date => [660, 780, 840, 930].map(minute => schedule(at(date, minute))));
  assert.equal(new Set(CENTRUM_SITES.map(s => s.id)).size, 10);
  for (const { id } of CENTRUM_SITES) assert.ok(samples.some(s => s[id]), id);
  for (const day of [days[0], days[3]]) {
    assert.equal(schedule(at(day, 720)).W1, undefined);
    assert.equal(schedule(at(day, 880)).W1, undefined);
  }
  assert.equal(schedule(at(days[1], 720)).W1.kind, 'cheese');
  assert.equal(schedule(at(days[3], 930)).W5.kind, 'juggler');
  assert.equal(schedule(at(days[1], 720, { events: [{ zone: 'centrum' }] })).W1, undefined);
  const event = schedule(at(days[3], 780, { events: [{ location: 'Oude Kerkplein' }] }));
  assert.ok(!event.W3 && !event.W4 && !event.oscar.open && event.museum.open);
  const beforeMarket = schedule(at('2027-05-05', 690));
  assert.ok(!beforeMarket.W1 && beforeMarket.W3);
  const afterFestival = schedule(at('2027-06-26', 930));
  assert.ok(!afterFestival.W3 && !afterFestival.W4 && afterFestival.oscar.open);
  assert.equal(schedule(at('2027-06-26', 930, { calendar: false })).W3.kind, 'guitar');
});

test('performances follow local shopping hours and stop in unsuitable weather', () => {
  const playing = (date, minute, options) => Boolean(schedule(at(date, minute, options)).W3);
  assert.equal(playing('2026-07-11', 659), false);
  assert.equal(playing('2026-07-11', 660), true);
  assert.equal(playing('2026-07-11', 960), false);
  assert.equal(playing('2026-07-10', 1199), true);
  assert.equal(playing('2026-07-10', 1200), false);
  assert.equal(playing('2026-07-12', 810), false);
  assert.equal(playing('2026-07-26', 779), false);
  assert.equal(playing('2026-07-26', 780), true);
  for (const options of [{ weather: 'snow' }, { weather: 'rain' }, { windGusts: 58 }, { storm: true }]) {
    const state = schedule(at('2026-07-11', 780, options));
    assert.ok(!state.W3 && !state.W8 && !state.F1);
  }
  const shower = schedule(at('2026-07-11', 780, { weather: 'rain' }));
  assert.equal(shower.W4.guests, 1);
  assert.equal(schedule(at('2026-07-11', 780, { heavyRain: true })).W4, undefined);
});

test('seasonal pastry trailer replaces the flower stall and closes its shutter overnight', () => {
  for (const [date, kind] of [['2026-09-30', 'flowers'], ['2026-10-01', 'oliebollen'],
    ['2027-01-30', 'oliebollen'], ['2027-02-01', 'flowers']]) {
    assert.equal(schedule(at(date, 740)).W4.kind, kind);
  }
  const winter = options => schedule(at('2026-12-12', 780, { temperature: -4, ...options })).W4;
  assert.equal(winter().guests, 5);
  assert.equal(winter({ heavyRain: true }).guests, 1);
  assert.equal(winter({ storm: true }).open, false);
  assert.deepEqual(schedule(at('2026-12-12', 1080)).W4, { kind: 'oliebollen', open: false, guests: 0 });
  assert.equal(schedule(at('2026-12-25', 740)).W4.open, false);
  assert.equal(schedule(at('2026-07-11', 1080)).W4, undefined);
});

test('café hours, warm-weather shade, patio occupancy and overnight Museumplein limits', () => {
  const lunch = options => schedule(at('2026-07-11', 780, options));
  assert.equal(lunch().oscar.guests, 6);
  assert.equal(lunch().oscar.parasols, true);
  assert.equal(lunch({ cloudCover: 85 }).oscar.parasols, false);
  assert.ok(lunch({ temperature: 11 }).oscar.guests < lunch().oscar.guests);
  for (const options of [{ weather: 'snow' }, { weather: 'rain' }, { temperature: 0 }, { windSpeed: 38 }]) {
    assert.equal(lunch(options).oscar.guests, 0);
    assert.equal(lunch(options).oscar.parasols, false);
  }
  assert.equal(schedule(at('2026-07-06', 540))['30ml'].open, true);
  assert.equal(schedule(at('2026-07-06', 720)).oscar.open, false);
  assert.equal(schedule(at('2026-07-11', 119)).museum.open, true);
  assert.equal(schedule(at('2026-07-11', 120)).museum.open, false);
  assert.equal(schedule(at('2026-07-07', 10)).museum.open, false);
  assert.equal(schedule(at('2026-12-12', 60)).museum.open, false);
  assert.equal(schedule(at('2026-11-01', 90)).museum.open, true);
});

test('rendering reuses the site, clears performers and sound, and keeps only active colliders', async t => {
  const vendor = pathToFileURL(join(__dirname, '../vendor/three/'));
  const hooks = registerHooks({
    resolve(name, context, next) {
      if (name === 'three' || name === 'three/webgpu') name = new URL('build/three.webgpu.js', vendor).href;
      if (name === 'three/tsl') name = new URL('build/three.tsl.js', vendor).href;
      if (name.startsWith('three/addons/')) name = new URL(name.replace('three/addons/', 'examples/jsm/'), vendor).href;
      return next(name, context);
    },
  });
  t.after(() => hooks.deregister());
  const { Scene } = await import('three/webgpu');
  const { buildEdeCentrum, CENTRUM_LIGHT_CAPACITY } = await import('../js/ede-centrum.js');
  const scene = new Scene();
  const context = { fillRect() {}, strokeRect() {}, fillText() {}, createRadialGradient: () => ({ addColorStop() {} }) };
  global.document = { createElement: () => ({ getContext: () => context }) };
  t.after(() => { delete global.document; });
  const city = buildEdeCentrum(scene);
  scene.updateMatrixWorld(true);
  scene.matrixWorldAutoUpdate = false;
  const near = { x: -27, y: 1.6, z: 3 };
  const update = (day, minute, options, camera = near) => city.update(0.06, camera, at(day, minute, options));
  const active = () => city.colliders.filter(c => Math.abs(c.obb.cx + 30) < 3 && c.isRoofVisible());
  update('2026-07-11', 780);
  const flowers = scene.getObjectByName('Grotestraat · Oude Kerk · flowers');
  assert.ok(flowers.visible && city.guitar && city.audioSource);
  assert.equal(active().length, 1);
  assert.ok(Math.abs(flowers.matrixWorld.elements[12] + 29.75) < 0.01);
  const square = { x: 30, y: 1.6, z: 110 };
  update('2026-07-11', 780, {}, square);
  const juggler = scene.getObjectByName('Doelenplein · juggler');
  const ball = juggler.children[0], height = ball.matrixWorld.elements[13];
  update('2026-07-11', 780, {}, square);
  assert.notEqual(ball.matrixWorld.elements[13], height);
  update('2026-07-11', 780, { heavyRain: true });
  assert.ok(!juggler.visible && !flowers.visible && !city.guitar && !city.audioSource);
  assert.equal(active().length, 0);
  update('2026-12-12', 780, { temperature: -4 });
  const cart = scene.getObjectByName('Grotestraat · Oude Kerk · oliebollen');
  const lights = cart.parent.children.filter(c => c.isPointLight);
  assert.equal(lights.length, CENTRUM_LIGHT_CAPACITY);
  assert.ok(cart.visible && !flowers.visible && lights.some(l => l.intensity > 0));
  assert.equal(active().length, 1);
  update('2026-12-12', 1120);
  assert.ok(cart.visible && lights.every(l => l.intensity === 0));
  update('2026-07-11', 119);
  assert.equal(lights.filter(l => l.intensity > 0).length, Math.ceil(city.schedule.museum.guests / 2));
  update('2026-07-11', 120);
  assert.ok(lights.every(l => l.intensity === 0));
  update('2026-07-11', 780);
  assert.ok(!cart.visible && flowers.visible);
  update('2026-07-11', 780, {}, { x: 2000, y: 0, z: 500 });
  assert.ok(!flowers.visible && !city.guitar && !city.audioSource);
  assert.equal(active().length, 1);
});
