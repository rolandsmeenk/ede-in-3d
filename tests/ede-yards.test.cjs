const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { gunzipSync } = require('node:zlib');
const test = require('node:test');
const { loadModule } = require('./helpers/module.cjs');

const read = file => readFileSync(join(__dirname, '..', file));
const data = JSON.parse(read('assets/ede-yards-v1.json'));
const review = JSON.parse(gunzipSync(read('assets/ede-yards-review-v1.json.gz')));
const report = JSON.parse(read('docs/ede-yards-report.json'));

test('GM0228 totals distinguish source contours, parts, candidates and validated roles', () => {
  const { counts, contours } = report.sources;
  assert.equal(contours, 85394);
  assert.deepEqual([counts.yes, counts.shed, counts.farm_auxiliary, counts.barn, counts.farm, counts.part],
    [38270, 5773, 146, 11, 4, 68]);
  assert.equal(report.total.active, data.active.length);
  assert.equal(new Set(data.active.map(r => r[0])).size, data.active.length);
  assert.equal(new Set(data.active.map(r => r[1])).size, data.active.length);
  assert.equal(new Set(review.yards.map(y => y[0])).size, report.total.yards);
  assert.equal(new Set(review.rows.map(r => r[0])).size, review.rows.length);
  const records = new Map(review.rows.map(r => [r[0], r]));
  for (const [osm, bag, role] of data.active) {
    const row = records.get(bag);
    assert.deepEqual(row[1], [osm]);
    assert.ok(row[2] && row[3] === role && row[4] >= report.validation.enabled[role]);
    assert.equal(row[7].length, 0);
    assert.equal(row[23], null);
    assert.equal(report.validation.limits[role].test.errors, 0);
    assert.ok(report.validation.limits[role].test.groups >= 5);
  }
  for (const name of ['Frankeneng', 'Woonwijken']) assert.equal(report.coverage[name].active, 0);
});

test('real cross-tile yard, neighbours, reassigned farmhouse and negative controls', () => {
  const rows = new Map(review.rows.flatMap(r => r[1].map(id => [id, r])));
  const yard = rows.get('w271592286')[2];
  assert.equal(rows.get('w271592931')[2], yard);
  assert.equal(rows.get('w271592931')[3], 'woning');
  const hull = review.yards.find(r => r[0] === yard);
  assert.ok(new Set(hull[1].filter((_, i) => !(i % 2)).map(x => Math.floor(x / 512))).size > 1);
  assert.ok(hull[4].some(o => o[1] === 'voedersilo'));
  assert.notEqual(rows.get('w271591796')[2], rows.get('w271592703')[2]);
  assert.notEqual(rows.get('w271890793')[2], rows.get('w271891157')[2]);
  for (const id of ['w271860809', 'w271860835', 'w271177840', 'w271720756', 'w562784777', 'w271865723'])
    assert.ok(!rows.get(id)[5].endsWith('actief'));
  assert.equal(rows.get('w721673573')[3], 'onbekend');
  assert.equal(rows.get('w271720756')[5], 'handmatig');
});

test('both renderers suppress invented windows for a verified stable only', async () => {
  const { indexYards } = await import('../js/ede-yards.js');
  const { readBagFacadeFeatures } = await import('../js/ede-facades.js');
  const { windowLightKey } = loadModule(read('js/ede-window-lights.js').toString(), {
    imports: { './ede-transit-time.js': {} }
  });
  const { isEdeShed, edeFacadeAt } = loadModule(read('js/ede-neighbourhood-facades.js').toString(), {
    imports: { './city-config.js': { pointInPoly: () => false }, './ede-residential-regions.js': { EDE_RESIDENTIAL_REGIONS: [] },
      './ede-residential-styles.js': {}, './ede-geometry.js': { nearestEdeRoad: () => null } }
  });
  const stable = { id: 'w271592286', kind: 'yes' }, home = { id: 'w271592931', kind: 'house', bagUse: 'home' };
  const roles = indexYards(data, [stable, home], new Set(), { osm: new Set(), bag: new Set() });
  const bag = '0228100000016915';
  const values = new TextEncoder().encode(bag + '0228100000000000');
  const offsets = Uint32Array.of(0, 16, 32);
  const [tile] = await readBagFacadeFeatures({ parser: {
    json: { extensions: { EXT_structural_metadata: { propertyTables: [
      { count: 2, properties: { identificatie: { stringOffsets: 1, values: 0 } } }
    ] } } }, getDependency: (_, i) => [values.buffer, offsets.buffer][i],
  } }, roles.byBag);
  assert.equal(tile.get(0), 'stal');
  assert.equal(tile.get(0), roles.byOsm.get(stable.id));
  assert.equal(tile.get(1), undefined);
  assert.equal(roles.byOsm.has(home.id), false);
  assert.equal(isEdeShed(stable, 1016), false);
  const layout = (b, role) => edeFacadeAt(-5627, -4367, 9, 1980, b.kind, b.bagUse, role).layout;
  assert.equal(layout(stable, tile.get(0))[2], 0);
  assert.equal(windowLightKey(stable, 0, 0, tile.get(0)), 0);
  assert.ok(layout(stable, undefined)[2] > 0);
  assert.ok(layout(home, undefined)[2] > 0);
  assert.equal(Math.floor(windowLightKey(home, 0, 0)), 1);
  assert.equal(indexYards(data, [{ ...stable, bagUse: 'mixed' }], new Set(),
    { osm: new Set(), bag: new Set() }).byBag.size, 0);
});

test('handmade farm sites and landmark annexes stay out of automatic detail', async () => {
  const { indexYards } = await import('../js/ede-yards.js');
  const { FARM_SURVEYS } = await import('../js/ede-farm-building-survey.js');
  const { EDE_MODELED_LANDMARKS, landmarkBagExclusions } = await import('../js/ede-landmark-sites.js');
  assert.equal(Object.keys(FARM_SURVEYS).length, 9);
  const ids = new Set(Object.values(FARM_SURVEYS).flat().map(r => r.osmId));
  for (const id of ['boerderij-hoekelum', 'nieuw-reemst', 'de-lange-weide']) {
    const site = EDE_MODELED_LANDMARKS.find(s => s.id === id);
    for (const osm of [site.osmId, ...site.annexOsmIds]) ids.add(osm);
    const exclude = landmarkBagExclusions({ min: { x: site.x - 100, z: site.z - 100 },
      max: { x: site.x + 100, z: site.z + 100 } });
    for (const bag of site.bagIds) {
      assert.ok(exclude.has(bag), id);
      assert.ok(!data.active.some(([, key]) => key === bag), id);
    }
  }
  const replacements = { osm: new Set(), bag: new Set() };
  const roles = indexYards(data, Array.from(ids, id => ({ id })), ids, replacements);
  assert.equal(roles.byBag.size, 0);
  for (const id of ['0228100000071081', '0228100000099439', '0228100000024780']) assert.ok(replacements.bag.has(id));
  assert.ok(!replacements.bag.has('0228100000028999'), 'small annex must not remove a much larger BAG shell');
  assert.ok(!data.active.some(([id]) => ids.has(id)));
});

test('inspection separates evidence about the dwelling from evidence about the yard', async () => {
  const { describe } = await import('../js/ede-yard-inspector.js');
  const row = { key: 'w1', osm: ['w1'], label: 'woning', status: 'voorstel', score: 94,
    support: ['BAG wonen'], against: [], yard: { support: ['voedersilo'], against: [], objects: [] } };
  const lines = Object.fromEntries(describe(row, {}, null));
  assert.equal(lines.Pandkenmerken, 'BAG wonen');
  assert.equal(lines.Erfkenmerken, 'voedersilo');
  assert.match(lines.Weergave, /ongewijzigd/);
  const inactive = { ...row, label: 'stal', status: 'actief' };
  assert.match(Object.fromEntries(describe(inactive, {}, null)).Weergave, /behouden/);
});
