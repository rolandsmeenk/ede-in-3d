const assert = require('node:assert/strict');
const test = require('node:test');
const { readFileSync } = require('node:fs');
const { registerHooks } = require('node:module');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const { gunzipSync } = require('node:zlib');

// Exercise the real landmark materials with the same Three.js modules as the browser.
const vendor = pathToFileURL(join(__dirname, '../vendor/three/'));
const hooks = registerHooks({
  resolve(name, context, next) {
    if (name === 'three' || name === 'three/webgpu') name = new URL('build/three.webgpu.js', vendor).href;
    if (name === 'three/tsl') name = new URL('build/three.tsl.js', vendor).href;
    if (name.startsWith('three/addons/')) name = new URL(name.replace('three/addons/', 'examples/jsm/'), vendor).href;
    return next(name, context);
  },
});
test.after(() => hooks.deregister());

test('the four civic landmarks match their replacement footprints and public approaches', async () => {
  const { EDE_DATA, TELEPORT_LOCATIONS, toPts, pointInPoly } = await import('../js/city-config.js');
  const { EDE_MODELED_LANDMARKS, landmarkBagExclusions, modeledLandmarkFootprints } =
    await import('../js/ede-landmark-sites.js');
  for (const [id, bag] of Object.entries({
    westhoffhuis: '0228100000075047',
    'marnix-college': '0228100000004719',
    'brandweerkazerne-lunteren': '0228100000009538',
    'kulturhus-wekerom': '0228100000075900',
  })) {
    const site = EDE_MODELED_LANDMARKS.find(row => row.id === id);
    assert.ok(site, id);
    assert.deepEqual(site.bagIds, [bag]);
    assert.ok(EDE_DATA.buildings.some(building => building.id === site.osmId), id);
    const arrival = TELEPORT_LOCATIONS[id];
    assert.equal(arrival.x, site.approach.x);
    assert.equal(arrival.z, site.approach.z);
    const { outer } = modeledLandmarkFootprints(site)[0];
    assert.equal(pointInPoly(outer, arrival.x, arrival.z), false);
    const ids = landmarkBagExclusions({
      min: { x: Math.min(...outer.map(p => p.x)), z: Math.min(...outer.map(p => p.z)) },
      max: { x: Math.max(...outer.map(p => p.x)), z: Math.max(...outer.map(p => p.z)) },
    });
    assert.ok(ids.has(bag), id);
  }

  const paving = JSON.parse(gunzipSync(readFileSync(join(__dirname, '../assets/ede-north-paving.json.gz'))));
  const { x, z } = TELEPORT_LOCATIONS['kulturhus-wekerom'];
  assert.ok(paving.surfaces.some(({ function: use, layer, polygons }) => layer === 0 && use === 'voetpad'
    && polygons.some(([outer, ...holes]) => pointInPoly(toPts(outer), x, z)
      && !holes.some(hole => pointInPoly(toPts(hole), x, z)))));
  assert.ok(paving.covered.w1446864183?.length);
});

test('civic batches allocate roof patterns only for styled surfaces and preserve window data', async () => {
  const { CivicBatch } = await import('../js/ede-civic-landmarks.js');
  const triangle = [[0, 0, 0], [1, 0, 0], [0, 1, 1]];
  const plain = new CivicBatch();
  plain.polygon([triangle], 0xffffff);
  plain.polygon([triangle], 0xffffff, { corrugation: { strength: 0 } });
  const plainMesh = plain.mesh();
  assert.equal(plainMesh.geometry.hasAttribute('roofSurfaceStyle'), false);
  assert.equal(plainMesh.material.colorNode.getAttributeName(), 'color');

  const mixed = new CivicBatch();
  mixed.triangle(...triangle, 0xffffff);
  mixed.polygon([triangle], 0xffffff, { material: 'tile' });
  mixed.polygon([triangle], 0xffffff, { corrugation: {} });
  mixed.window([0, 0, 0], [1, 0, 0], [1, 2, 0], [0, 2, 0],
    { color: 0xffffff, frame: 0xff0000, border: [0.25, 0.5] });
  const { position, roofSurfaceStyle, civicWindow, civicWindowFrame } = mixed.mesh().geometry.attributes;
  assert.equal(roofSurfaceStyle.count, position.count);
  assert.deepEqual(Array.from({ length: 15 }, (_, i) => roofSurfaceStyle.getX(i)),
    [0, 0, 0, 1, 1, 1, 2, 2, 2, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual([civicWindow.getX(11), civicWindow.getY(11), civicWindow.getZ(11), civicWindow.getW(11)],
    [1, 1, 0.25, 0.25]);
  assert.equal(civicWindowFrame.getX(11), 1);
});

test('landmark masonry, windows and distant silhouettes apply the building colour once', async () => {
  const { createHartogshof } = await import('../js/ede-hartogshof.js');
  const { createNieuweKerk } = await import('../js/ede-church-landmarks.js');
  const { createKopParkweg } = await import('../js/ede-kop-parkweg.js');
  const { createUluCamii } = await import('../js/ede-ulu-camii.js');
  const { PUBLIC_LANDMARK_FACTORIES } = await import('../js/ede-public-landmarks.js');
  const models = [
    createHartogshof(), createNieuweKerk(),
    createKopParkweg([], { name: 'Kop Parkweg' }), createUluCamii([], { name: 'Ulu Camii' }),
    ...Object.entries(PUBLIC_LANDMARK_FACTORIES).map(([id, build]) => build([], { id, name: id })),
  ];
  for (const model of models) {
    let checked = 0;
    model.traverse(mesh => {
      if (!mesh.geometry?.hasAttribute('civicGloss')) return;
      const attributes = [];
      mesh.material.colorNode.traverse(node => {
        if (node.getAttributeName) attributes.push(node.getAttributeName());
      });
      // Three.js multiplies the shader output by the vertex colour again when this flag is set.
      assert.equal(mesh.material.vertexColors, false, model.name);
      assert.equal(attributes.filter(name => name === 'color').length, 1, model.name);
      assert.equal(attributes.includes('civicWindowFrame'), mesh.geometry.hasAttribute('civicWindow'), model.name);
      checked++;
    });
    assert.ok(checked, model.name);
  }
});
