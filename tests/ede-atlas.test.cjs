const assert = require('node:assert/strict');
const { readFileSync, existsSync } = require('node:fs');
const { gunzipSync } = require('node:zlib');
const path = require('node:path');
const test = require('node:test');

const fromRoot = name => path.join(__dirname, '..', name);
const packed = name => JSON.parse(gunzipSync(readFileSync(fromRoot(name))));
const layer = key => packed('assets/ede-atlas/' + key + '.json.gz');
const manifest = require('../assets/ede-atlas/bronnen.json');

test('each selectable Ede layer has unique, readable objects and reconciles with the source audit', async () => {
  const { atlasLayers, decodeAtlas } = await import('../js/ede-atlas.js');
  const picker = Object.values(atlasLayers).flatMap(Object.keys);
  const keys = [];
  for (const [source, meta] of Object.entries(manifest)) {
    const ids = new Set();
    assert.equal(Object.keys(meta.hashes).length, meta.tiles);
    for (const [key, count] of Object.entries(meta.layers)) {
      keys.push(key);
      const data = layer(key);
      assert.equal(data.source, source);
      assert.deepEqual(data.fields, meta.fields);
      const rows = decodeAtlas(data);
      assert.equal(rows.length, count);
      for (const row of rows) {
        assert.ok(!ids.has(row.id));
        ids.add(row.id);
        assert.ok(row.x0 <= row.x1 && row.z0 <= row.z1);
      }
    }
    const { rows, other = 0, noLocation = 0, outside = 0, overlap = 0 } = meta.counts;
    assert.equal(ids.size + other + noLocation + outside + overlap, rows);
  }
  assert.deepEqual(keys.sort(), picker.sort());
});

test('pick points and nearby paths in metres and respect holes in terraces', async () => {
  const { atlasDistance } = await import('../js/ede-atlas.js');
  const ring = [0,0,10,0,10,10,0,10,0,0];
  const hole = [2,2,8,2,8,8,2,8,2,2];
  const polygon = { type: 2, paths: [ring, hole] };
  assert.equal(atlasDistance(polygon, 1, 1), 0);
  assert.equal(atlasDistance(polygon, 4, 4), 2);
  assert.equal(atlasDistance({ type: 0, paths: [[3,4]] }, 0, 0), 5);
  assert.equal(atlasDistance({ type: 1, paths: [ring] }, 8, 8), 2);
});

test('ACV groups only agree at the original MOR position and never add a new placement', () => {
  const asset = packed('assets/ede-municipal-detail.json.gz');
  const audit = packed('tools/data/ede-municipal-detail.review.json.gz').records.container;
  const old = new Map(audit.filter(x => x.status === 'placed').map(x => [x.id, x]));
  const bins = asset.features.filter(x => x.type === 'container');
  assert.equal(bins.length, old.size);
  const acv = layer('acv');
  const map = new Map(acv.rows.map(([id,,,v]) => [id, v[acv.fields.indexOf('onder_bovengronds')]]));
  const types = { 'semi-underground': 'semi ondergronds', surface: 'bovengronds', underground: 'ondergronds' };
  let changed = 0;
  for (const item of bins) {
    const prior = old.get(item.id);
    assert.deepEqual(item.position, prior.renderPosition);
    if (!item.atlasIds) {
      assert.equal(item.model, prior.model);
      continue;
    }
    assert.equal(prior.model, 'generic');
    assert.ok(item.atlasIds.length);
    for (const id of item.atlasIds) assert.equal(map.get(id), types[item.model]);
    if (item.atlasStreams) assert.ok(!item.streams?.length);
    changed++;
  }
  assert.equal(changed, 321);
  assert.equal(bins.filter(x => x.atlasOpening).length, 275);
  assert.equal(bins.filter(x => x.atlasStreams).length, 132);
  assert.equal(bins.filter(x => x.model === 'generic').length, 6);
});

test('charging plans remain distinct, parking polygons carry measured capacity', () => {
  for (const key of ['laadpalen', 'laadplannen']) {
    const { fields, rows } = layer(key);
    for (const row of rows) assert.equal(row[3][fields.indexOf('status')] === 'Gerealiseerd', key === 'laadpalen');
  }
  const { fields, rows } = layer('fietsparkeren');
  assert.equal(rows.length, 17);
  assert.equal(rows.reduce((n, r) => n + r[3][fields.indexOf('capaciteit')], 0), 1682);
});

test('every source is linked to a topic and the atlas has all nine source links', () => {
  const html = readFileSync(fromRoot('docs/bronnen.html'), 'utf8');
  const { refs, topics } = JSON.parse(html.split('id="catalog">')[1].split('</script>')[0]);
  const all = Object.values(topics).flatMap(row => Object.keys(row[2]));
  assert.deepEqual([...new Set(all)].sort(), Object.keys(refs).sort());
  assert.equal(Object.keys(topics.kaartlagen[2]).length, 10); // nine sources and municipal boundary
  for (const file of [...topics.kaartlagen[3], ...topics.kaartlagen[4], topics.kaartlagen[5]]) {
    assert.ok(existsSync(fromRoot(file)), file);
  }
});
