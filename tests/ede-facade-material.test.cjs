const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { loadModule } = require('./helpers/module.cjs');

class DataTexture {
  constructor(data, width, height) { this.image = { data, width, height }; }
}
let turns = 0;
const facadeSource = readFileSync(join(__dirname, '../js/ede-facades.js'), 'utf8');
const facade = loadModule(facadeSource.replace(/let facadeIndex;[\s\S]*?\nconst scalarSize/, 'const scalarSize')
  .replaceAll('export async function', 'async function'));
const atlasBake = loadModule(readFileSync(join(__dirname, '../js/ede-facade-atlas.js'), 'utf8'),
  { imports: { './ede-facades.js': facade } });
const { buildFacadeMaskAtlas, buildFacadeMaskAtlasIncrementally, projectFacadeUv } = loadModule(
  readFileSync(join(__dirname, '../js/ede-facade-material.js'), 'utf8').replaceAll('import.meta.url', 'moduleUrl'),
  { imports: { 'three/webgpu': { DataTexture }, 'three/tsl': { Fn: body => body }, './tsl-materials.js': {}, './ede-facades.js': facade,
    './ede-facade-atlas.js': atlasBake, './ede-snow.js': {}, './ede-roof-surface.js': {} },
    globals: { performance: { now: () => ++turns * 6 }, setTimeout } }
);

test('diagonal building walls keep openings in wall-local positions with blank shared walls', () => {
  const wall = { a: [-11, 8], b: [-8, 12], minY: 17, height: 4, wallType: 'street',
    openings: [
      { kind: 'window', x: 0.6, y: 2, width: 1.4, height: 1.15, frame: 0.10, sill: 0.15 },
      { kind: 'door', x: 3, y: 0.1, width: 0.9, height: 2 }
    ] };
  const shared = { ...wall, wallType: 'shared' };
  const colourOnly = { ...wall, openings: [], layoutMeasured: false };
  const atlas = buildFacadeMaskAtlas([wall, shared, colourOnly]);
  const { data, width, height } = atlas.texture.image;
  const pixel = (target, u, v) => {
    const x = wall.a[0] + 0.6 * u, y = 30 + v, z = wall.a[1] + 0.8 * u;
    const [s, t, enabled] = projectFacadeUv(target, atlas.rects.get(target), x, y, z, 30);
    assert.equal(enabled, 1);
    const i = 4 * (Math.floor(s * width) + width * Math.floor(t * height));
    return [...data.subarray(i, i + 4)];
  };
  assert.deepEqual(pixel(wall, 1.25, 2.6), [255, 0, 0, 0], 'glazing');
  assert.deepEqual(pixel(wall, 3.4, 1), [0, 255, 0, 0], 'door');
  assert.deepEqual(pixel(wall, 0.65, 2.6), [0, 0, 255, 0], 'frame');
  assert.deepEqual(pixel(wall, 1.25, 1.89), [0, 0, 0, 255], 'sill');
  assert.deepEqual(pixel(wall, 1.25, 0.7), [0, 0, 0, 0], 'masonry');
  assert.deepEqual(pixel(shared, 1.25, 2.6), [0, 0, 0, 0], 'blank wall');
  assert.equal(projectFacadeUv(colourOnly, atlas.rects.get(colourOnly), -10.25, 19.6, 9)[2], 0, 'colour-only fallback');
  assert.equal(atlas.texture.generateMipmaps, true);
  assert.ok(atlas.byteLength > data.length);
});

test('the display mask follows tall storefronts and leaves other glass, mullions and doors alone', async () => {
  const wall = { a: [0, 0], b: [8, 0], minY: 0, height: 7, wallType: 'street', openings: [
    { kind: 'storefront', x: 0.2, y: 0.2, width: 4, height: 4.5, frame: 0.12, panes: 2 },
    { kind: 'door', x: 5, y: 0, width: 1, height: 2.2 },
    { kind: 'window', x: 0.2, y: 5, width: 4, height: 1.5 },
  ] };
  const atlas = buildFacadeMaskAtlas([wall]);
  const { data, width, height } = atlas.displays.image;
  const sample = (x, y) => {
    const [u, v] = projectFacadeUv(wall, atlas.rects.get(wall), x, y, 0);
    return data[Math.floor(u * width) + width * Math.floor(v * height)];
  };
  assert.equal(sample(1.2, 1), 255);
  assert.equal(sample(1.2, 4), 255);
  assert.equal(sample(2.2, 2), 0);
  assert.equal(sample(5.5, 1), 0);
  assert.equal(sample(1.2, 6), 0);
  const streamed = await buildFacadeMaskAtlasIncrementally([wall], () => true);
  assert.deepEqual(Buffer.from(streamed.displays.image.data), Buffer.from(data));
  assert.equal(buildFacadeMaskAtlas([{ ...wall, openings: wall.openings.slice(1) }]).displays, undefined);
});

test('a measured window has one switch across panes and a separate one from its neighbours', async () => {
  const wall = { a: [0, 0], b: [9, 0], height: 7.3, minY: 0, wallType: 'street', openings: [
    { kind: 'window', x: .2, y: .8, width: 4, height: 2.5, panes: 3 },
    { kind: 'window', x: 5, y: .8, width: 2, height: 1.8 },
    { kind: 'window', x: .2, y: 4, width: 4, height: 1.5 },
  ] };
  const atlas = buildFacadeMaskAtlas([wall]);
  const { data, width, height } = atlas.rooms.image;
  const sample = (x, y) => {
    const [u, v] = projectFacadeUv(wall, atlas.rects.get(wall), x, y, 0);
    return data[Math.floor(u * width) + width * Math.floor(v * height)];
  };
  assert.ok(sample(1, 1) > 0 && sample(1, 1) < 128);
  assert.equal(sample(1, 1), sample(3.9, 3.1));
  assert.notEqual(sample(1, 1), sample(6, 1));
  assert.ok(sample(1, 5) >= 128);
  const streamed = await buildFacadeMaskAtlasIncrementally([wall], () => true);
  assert.deepEqual(streamed.rooms.image.data, data);
});

test('streamed wall masks retain the eager texture bytes and stop on cancellation', async () => {
  const wall = { a: [0, 0], b: [4, 0], minY: 0, height: 3.2, wallType: 'street', openings: [
    { kind: 'window', x: 1, y: 1.1, width: 2, height: 1.4 },
    { kind: 'door', x: 0.1, y: 0, width: 0.8, height: 2 }
  ] };
  const eager = buildFacadeMaskAtlas([wall]);
  const streamed = await buildFacadeMaskAtlasIncrementally([wall], () => true);
  assert.equal(streamed.byteLength, eager.byteLength);
  assert.deepEqual(streamed.rects.get(wall), eager.rects.get(wall));
  assert.deepEqual(Buffer.from(streamed.texture.image.data), Buffer.from(eager.texture.image.data));
  assert.equal(await buildFacadeMaskAtlasIncrementally([wall], () => false), null);
});

test('the mask keeps an arched window corner blank and shows measured panes and transom', () => {
  const wall = { a: [0, 0], b: [5, 0], minY: 0, height: 4, status: 'observed',
    wallType: 'street', wallMaterial: 'stone', frameColor: '#252628',
    openings: [{ kind: 'window', x: 1, y: 0.8, width: 3, height: 2.8, frame: 0.16, panes: 2,
      transom: 0.5, arch: 'pointed' }] };
  const atlas = buildFacadeMaskAtlas([wall]);
  const { data, width, height } = atlas.texture.image;
  const sample = (x, y) => {
    const [u, v] = projectFacadeUv(wall, atlas.rects.get(wall), x, y, 0);
    return Array.from(data.subarray(4 * (Math.floor(u * width) + width * Math.floor(v * height)),
      4 * (Math.floor(u * width) + width * Math.floor(v * height)) + 4));
  };
  assert.deepEqual(sample(1.1, 3.5), [0, 0, 0, 0], 'above the arched corner');
  assert.ok(sample(1.65, 1.28)[0] > 230, 'glazing between bars');
  assert.ok(sample(2.48, 1.28)[2] > 180, 'vertical pane division');
  assert.ok(sample(1.65, 2.20)[2] > 180, 'horizontal transom');
  assert.equal(atlas.palette.image.data[3], 2, 'stone finish slot');
});

test('dense square tiles keep measured layouts within the existing mask budget', () => {
  const walls = Array.from({ length: 18 }, (_, i) => ({
    a: [i * 16, 0], b: [i * 16 + 15, 0], height: 8, minY: 0,
    status: 'observed', confidence: 0.8, wallType: 'street',
    openings: [{ kind: 'window', x: 3, y: 2, width: 1.2, height: 1.8 }],
  }));
  const atlas = buildFacadeMaskAtlas(walls);
  assert.ok(atlas.texture.image.width * atlas.texture.image.height <= 512 * 512);
  assert.ok(walls.every(wall => atlas.rects.get(wall)[2] > 0));
});

test('the motorway showrooms keep glazing in a densely packed tile', () => {
  const wall = { a: [0, 0], b: [142, 0], height: 18, minY: 0, motorway: 'A30',
    status: 'observed', confidence: 0.86, wallType: 'side', wallMaterial: 'corten',
    openings: [{ kind: 'storefront', x: 16, y: 3, width: 40, height: 8 }],
  };
  const nearby = Array.from({ length: 31 }, (_, i) => ({
    ...wall, a: [0, i + 1], b: [126, i + 1], confidence: 0.85,
  }));
  const atlas = buildFacadeMaskAtlas([...nearby, wall]);
  const { data, width, height } = atlas.texture.image;
  const [u, v] = projectFacadeUv(wall, atlas.rects.get(wall), 35, 6, 0);
  assert.ok(width * height <= 512 * 512);
  assert.ok(atlas.rects.get(wall)[2] > 0);
  assert.ok(data[(Math.floor(u * width) + Math.floor(v * height) * width) * 4] > 230);
});

test('residential materials share both textures and enable them only when both images load', async () => {
  const three = await import('../vendor/three/build/three.webgpu.js');
  const tsl = await import('../vendor/three/build/three.tsl.js');
  const source = readFileSync(join(__dirname, '../js/ede-facade-material.js'), 'utf8')
    .replaceAll('import.meta.url', 'moduleUrl');
  function renderer() {
    const requests = [], uniforms = [];
    class TextureLoader {
      load(url, accept, progress, reject) {
        const image = new three.Texture();
        requests.push({ url, image, accept, reject });
        return image;
      }
    }
    const api = loadModule(source, { globals: { URL, moduleUrl: 'https://example.test/ede/js/ede-facade-material.js',
      console: { warn() {} } }, imports: {
      'three/webgpu': { ...three, TextureLoader },
      'three/tsl': { ...tsl, uniform: value => { const node = tsl.uniform(value); uniforms.push(node); return node; } },
      './tsl-materials.js': { filteredPulse: () => tsl.float(1), WALL_KINDS: { rear: 2, entry: 1 } },
      './ede-facades.js': facade, './ede-facade-atlas.js': atlasBake,
      './ede-roof-surface.js': { roofSurfaceColor: node => node }, './ede-snow.js': { applySnowMaterial: mat => mat },
    } });
    return { api, requests, uniforms };
  }
  const { api, requests, uniforms } = renderer();
  api.createBagFacadeMaterial(null, null, false);
  api.createEdeFacadeBoxMaterial({ layout: [3, 3, 0, 0], motorway: true });
  assert.equal(requests.length, 0);
  api.createBagFacadeMaterial();
  api.createEdeFacadeBoxMaterial({});
  api.createBagFacadeMaterial();
  assert.deepEqual(requests.map(r => new URL(r.url).pathname), [
    '/ede/assets/ede-residential-facades/color.webp', '/ede/assets/ede-residential-facades/glass.png']);
  assert.deepEqual(requests.map(r => r.image.colorSpace), [three.SRGBColorSpace, three.NoColorSpace]);
  assert.equal(uniforms[0].value, 0);
  requests[1].accept();
  assert.equal(uniforms[0].value, 0);
  requests[0].accept();
  assert.equal(uniforms[0].value, 1);
  const failed = renderer();
  failed.api.createBagFacadeMaterial();
  failed.requests[0].reject();
  failed.requests[1].accept();
  assert.equal(failed.uniforms[0].value, 0);
});
