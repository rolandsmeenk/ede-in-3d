const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { loadModule } = require('./helpers/module.cjs');
const { loadCivicLandmarks } = require('./helpers/civic-landmarks.cjs');

test('gallery lamps fit surveyed floors, spare other elevations and share a single draw per model', async () => {
  const three = await import('../vendor/three/build/three.webgpu.js');
  const tsl = await import('../vendor/three/build/three.tsl.js');
  const document = { createElement: () => ({ getContext: () => ({ fillRect() {} }) }) };
  const imports = {
    'three/webgpu': three, 'three/tsl': tsl,
    './tsl-materials.js': { cityUniforms: { uFacadeLights: tsl.uniform(new three.Vector2()) } },
    './terrain.js': { getTerrain: () => null, terrainHeightAt: () => 0 },
    './aerial-colors.js': { sampleRoofColor: () => false },
    './ede-facade-material.js': {
      displayEmission: glass => glass.mul(tsl.color(0xffcc88)),
      createFacadeSurfaceTexture: () => ({ texture: new three.DataTexture() }),
    },
  };
  function load(filename) {
    return loadModule(readFileSync(join(__dirname, '../js', filename), 'utf8'),
      { filename, imports, globals: { document } });
  }
  imports['./ede-civic-landmarks.js'] = loadCivicLandmarks(imports);
  imports['./ede-survey-landmark.js'] = load('ede-survey-landmark.js');
  imports['./ede-survey-panel-texture.js'] = load('ede-survey-panel-texture.js');
  imports['./ede-gallery-lights.js'] = load('ede-gallery-lights.js');
  const skyline = imports['./ede-skyline-survey.js'] = await import('../js/ede-skyline-survey.js');
  const centre = imports['./ede-centre-skyline-survey.js'] = await import('../js/ede-centre-skyline-survey.js');
  imports['./ede-rail-apartment-surveys.js'] = await import('../js/ede-rail-apartment-surveys.js');
  const { EDE_SKYLINE_LANDMARK_FACTORIES } = load('ede-skyline-landmarks.js');
  const { EDE_CENTRE_SKYLINE_LANDMARK_FACTORIES } = load('ede-centre-skyline-landmarks.js');
  const { createAkulaanApartments, createParkveste } = load('ede-rail-apartments.js');
  function check(model) {
    const meshes = model.children.filter(m => m.name === 'Gallery lamps');
    assert.equal(meshes.length, 1, model.name);
    const [lamps] = meshes;
    assert.ok(lamps.material.colorNode.isNode && !lamps.material.depthWrite);
    assert.ok(lamps.userData.lampCount > 0 && !lamps.castShadow);
    const { position, galleryLight } = lamps.geometry.attributes;
    assert.equal(position.count, galleryLight.count);
    assert.ok(position.array.every(Number.isFinite));
    const levels = new Set();
    for (let i = 0; i < position.count; i += 4) {
      if (galleryLight.getZ(i) === 0) levels.add(position.getY(i).toFixed(2));
    }
    assert.ok(levels.size > 1, model.name);
    return lamps;
  }
  const build = site => EDE_SKYLINE_LANDMARK_FACTORIES[site.id](null, site);
  for (const site of skyline.EDE_SKYLINE_LANDMARKS) {
    if (site.style === 'point') assert.equal(build(site).getObjectByName('Gallery lamps'), undefined);
    if (site.style !== 'gallery' && !['mariendaal', 'langenhorst'].includes(site.id)) continue;
    const lamps = check(build(site));
    const { position } = lamps.geometry.attributes;
    const base = skyline.SKYLINE_SHELLS[site.id][0].ground;
    for (let i = 0; i < position.count; i++) {
      assert.ok(position.getY(i) > base + 2 && position.getY(i) <= base + site.height, site.name);
      if (site.id === 'de-brugge-flat') {
        assert.ok(position.getZ(i) + (position.getX(i) - site.x) * 0.14 < site.z, 'north access side only');
      }
    }
  }
  const gelria = centre.EDE_CENTRE_SKYLINE_LANDMARKS.find(site => site.id === 'de-halte-gelria');
  const model = EDE_CENTRE_SKYLINE_LANDMARK_FACTORIES[gelria.id](null, gelria);
  check(model);
  const trim = model.children.find(mesh => mesh.geometry.attributes.shopRank);
  const ranks = trim.geometry.attributes.shopRank.array;
  assert.ok(trim.material.emissiveNode.isNode && ranks.some(rank => rank >= 0) && ranks.includes(-1));
  check(createAkulaanApartments(null, { name: 'Akulaan' }));
  assert.equal(createParkveste(null, { name: 'Parkveste' }).getObjectByName('Gallery lamps'), undefined);
});
