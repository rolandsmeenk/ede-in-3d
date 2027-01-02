const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { gunzipSync } = require('node:zlib');
const path = require('node:path');
const test = require('node:test');

const read = file => readFileSync(path.join(__dirname, '../assets', file));
const buffer = file => Uint8Array.from(gunzipSync(read('ede-tree-ai/' + file + '.bin.gz'))).buffer;
const report = JSON.parse(read('ede-tree-ai/report.json'));

test('atlas shows the registered species, origin and independent proposal separately', async t => {
  const { createTreeInspector } = await import('../js/ede-tree-inspector.js');
  const { decodeTreeInventoryAI } = await import('../js/ede-tree-ai.js');
  const { decodeEdeTreeTypes } = await import('../js/ede-tree-data.js');
  const inventory = decodeTreeInventoryAI(buffer('inventory'));
  const types = decodeEdeTreeTypes(JSON.parse(gunzipSync(read('ede-tree-types.json.gz'))));
  const panel = { replaceChildren(...rows) { this.lines = rows.map(r => r.textContent); } };
  const previous = globalThis.document;
  t.after(() => { if (previous) globalThis.document = previous; else delete globalThis.document; });
  globalThis.document = { getElementById: id => id === 'tree-detail' ? panel : {}, createElement: () => ({}) };
  const atlas = createTreeInspector({ viewZoom: 3 }, { inventory }, types);
  const ctx = new Proxy({}, { get: () => () => {} });
  function select(x, z) {
    atlas.draw(ctx, { s: 3, world() {}, minX: x - .1, maxX: x + .1, minZ: z - .1, maxZ: z + .1 });
    atlas.select({ x, z });
    return panel.lines;
  }
  const [name, score, detail, source] = select(115.6, -25);
  assert.equal(name, 'zomereik');
  assert.match(score, /AI-voorstel · Eik · score \d+\/100/);
  assert.match(detail, /Quercus robur.*1970.*0,5 tot 1 m/);
  assert.match(source, /GeoVisia.*3D-groep Eik/);
  assert.match(select(935.4, 4347.4)[3], /nieuwe stam.*MOR #37430/);
  assert.match(select(-1651.6, -725.6)[3], /via MOR #38.*2,14 m/);
  for (let i = 0; i < inventory.count; i++) {
    const { x, z } = inventory.record(i);
    const key = x + '/' + z;
    if (types.hasGeoVisia(key) && !types.has(key)) {
      assert.match(select(x, z)[1], /Geen eigen 3D-profiel/);
      return;
    }
  }
  assert.fail('No named tree without a matching model');
});

test('reviewed stems are append-only and MOR links are unique, traceable and conflict-free', async () => {
  const { decodeEdeTrees, decodeEdeTreeTypes, treeDisplayPosition } = await import('../js/ede-tree-data.js');
  const raw = read('ede-trees-expanded.bin');
  const inventory = decodeEdeTrees(new Uint8Array(raw).buffer);
  const registry = JSON.parse(gunzipSync(read('ede-tree-types.json.gz')));
  const { placed, mor, morConflicts, source } = registry.geovisia;
  const db = decodeEdeTreeTypes(registry);
  const review = JSON.parse(gunzipSync(read('../tools/data/ede-mor-links.json.gz')));
  const prefix = Buffer.from(raw.subarray(0, -14 * placed.length));
  prefix.writeUInt32LE(inventory.length - placed.length, 4);
  assert.equal(require('node:crypto').createHash('sha256').update(prefix).digest('hex'), review.inventory);
  assert.equal(placed.length, 11);
  assert.equal(review.decisions.length, 4860);
  assert.equal(mor.length, source.morRecovered);
  assert.equal(source.matched, source.strict + placed.length + mor.length);
  const ids = new Set();
  for (const [id, a, b] of [...mor, ...placed]) {
    const key = a / 5 + '/' + b / 5;
    assert.ok(!ids.has(id) && !db.isDisputed(key) && db.geoVisiaAt(key).latin);
    ids.add(id);
    assert.equal(db.registrationAt(key).id, id);
  }
  for (let i = 0; i < morConflicts.length; i += 2) {
    const key = morConflicts[i] / 5 + '/' + morConflicts[i+1] / 5;
    assert.ok(db.isDisputed(key) && !db.hasGeoVisia(key));
  }
  for (const [i, tree] of inventory.slice(-placed.length).entries()) {
    assert.equal(tree.sources, 81);
    assert.deepEqual([tree.x*5, tree.z*5], placed[i].slice(1, 3));
    const [x,z] = treeDisplayPosition(tree) ?? [tree.x,tree.z];
    assert.ok(inventory.every(t => t === tree || Math.hypot(x-t.x,z-t.z) > 5));
  }
  assert.deepEqual(treeDisplayPosition({x:935.4,z:4347.4}), [936.6,4347.4]);
  assert.equal(report.mor.paired.added.n, report.mor.mor + report.mor.placed);
  assert.equal(report.mor.paired.all.n, report.geovisia.paired.all.n);
});

test('inventory scores include all named trees and reproduce the spatial validation metrics', async () => {
  const { decodeTreeInventoryAI } = await import('../js/ede-tree-ai.js');
  const { decodeEdeTreeTypes } = await import('../js/ede-tree-data.js');
  const db = decodeTreeInventoryAI(buffer('inventory'));
  const types = decodeEdeTreeTypes(JSON.parse(gunzipSync(read('ede-tree-types.json.gz'))));
  assert.equal(db.count, report.sources.inventory + report.sources.north + report.sources.samples);
  assert.equal(db.at(50000, 50000), undefined);
  const hits = [], accepted = [], perClass = new Map();
  for (const [pos, name] of types) {
    const row = db.at(...pos.split('/').map(Number));
    assert.equal(row.source, 'inventory');
    hits.push(row.model === name);
    if (row.confidence >= db.threshold) accepted.push(row.model === name);
    const stats = perClass.get(row.model) ?? { n: 0, correct: 0, high: 0, highCorrect: 0 };
    stats.n++;
    stats.correct += Number(row.model === name);
    if (row.confidence >= db.threshold) {
      stats.high++;
      stats.highCorrect += Number(row.model === name);
    }
    perClass.set(row.model, stats);
  }
  for (const [name, s] of Object.entries(report.validation.perClass)) {
    assert.deepEqual(perClass.get(name) ?? { n: 0, correct: 0, high: 0, highCorrect: 0 }, {
      n: s.predicted.n, correct: s.predicted.correct, high: s.accepted.n, highCorrect: s.accepted.correct
    });
  }
  for (const [key, values] of [['all', hits], ['accepted', accepted]]) {
    assert.equal(values.length, report.validation[key].n);
    assert.ok(Math.abs(values.filter(Boolean).length / values.length - report.validation[key].accuracy) < .00001);
  }
  let high;
  for (let i = 0; i < db.count; i++) {
    const row = db.record(i);
    assert.ok(row.confidence >= 0 && row.confidence <= 99);
    if (row.confidence < db.threshold) continue;
    // Independent scores on registered trees use the fold's eligibility decision.
    // A group missing from the final allowlist must never affect a displayed model.
    if (!report.validated.includes(row.model)) {
      assert.equal(row.source, 'inventory');
      assert.ok(types.has(`${row.x}/${row.z}`));
      assert.equal(db.modelAt(row.x, row.z), undefined);
    } else if (db.at(row.x, row.z).source === row.source) {
      assert.equal(db.modelAt(row.x, row.z), row.model);
      if (!types.has(`${row.x}/${row.z}`)) high ??= row;
    } else {
      // Some secondary northern records coincide with the primary inventory.
      assert.equal(db.at(row.x, row.z).source, 'inventory');
      assert.notEqual(row.source, 'inventory');
    }
  }
  assert.ok(high, 'an unregistered tree qualifies for automatic use');
  assert.equal(db.modelAt(high.x, high.z), high.model);
  for (const cover of [2, 4]) assert.equal(db.modelAt(high.x, high.z, cover), undefined);
  const bad = buffer('inventory');
  assert.throws(() => decodeTreeInventoryAI(bad.slice(0, -1)), /Invalid/);
  new Uint8Array(bad)[bad.byteLength - 1] = 255;
  assert.throws(() => decodeTreeInventoryAI(bad), /Invalid/);
});

test('GeoVisia retains earlier identities, real names and diameter classes independently of AI scores', async () => {
  const { decodeEdeTreeTypes } = await import('../js/ede-tree-data.js');
  const bytes = read('ede-tree-types.json.gz');
  const registry = JSON.parse(gunzipSync(bytes));
  const db = decodeEdeTreeTypes(registry);
  const { source, rows, conflicts } = registry.geovisia;
  const hash = data => require('node:crypto').createHash('sha256').update(data).digest('hex');
  assert.equal(hash(bytes), report.labelsSha256);
  const baseline = readFileSync(path.join(__dirname, '../tools/data/ede-tree-types-base.json.gz'));
  assert.equal(hash(baseline), source.baseSha256);
  for (const [pos, name] of decodeEdeTreeTypes(JSON.parse(gunzipSync(baseline)))) assert.equal(db.get(pos), name);
  assert.equal(source.downloaded - source.outside - source.repeated, source.records);
  assert.equal(source.original + source.added, db.size);
  assert.equal(source.matched, rows.length / 5 + source.unnamed + conflicts.length / 2);
  assert.equal(source.labelled, report.validation.all.n);
  assert.equal(report.geovisia.paired.all.n, Object.values(report.trainingEligible).reduce((a,b) => a+b));
  assert.equal(db.get('115.6/-25'), 'oak');
  assert.deepEqual(db.geoVisiaAt('115.6/-25'), { latin: 'Quercus robur', dutch: 'zomereik',
    year: 1970, diameterClass: '0,5 tot 1 m.' });
  assert.equal(db.estimatedDiameter('115.6/-25'), .75);
  assert.throws(() => decodeEdeTreeTypes({ ...registry, geovisia: { ...registry.geovisia, rows: [0] } }), /Invalid/);
  for (const name of report.validated) {
    const high = report.validation.perClass[name].accepted;
    assert.ok(high.n >= report.minimumValidation && high.correct * 100 >= high.n * report.threshold);
  }
});

test('all model variants compare the same Ede references and only apply approved labels', () => {
  assert.equal(report.mode, 'combined');
  const { layers, minDistanceEdeMeters } = report.registers;
  assert.ok(minDistanceEdeMeters >= report.validation.exclusionMeters);
  for (const layer of ['arnhem', 'utrecht-park', 'utrecht-bos']) {
    const data = layers[layer];
    assert.ok(data.records >= data.candidates && data.candidates >= data.eligible);
    assert.ok(data.eligible >= data.used && data.used > 0);
    assert.equal(Object.values(data.perClass).reduce((a, n) => a+n, 0), data.used);
  }
  for (const stats of [report.comparison.ede, report.comparison.pooled, report.validation]) {
    assert.equal(stats.all.n, report.records - report.unlabelled);
    assert.deepEqual(stats.folds.map(f => [f.training, f.test]), report.validation.folds.map(f => [f.training, f.test]));
    for (const [k, item] of Object.entries(stats.perClass)) {
      assert.equal(item.trained, report.validation.perClass[k].trained);
      if (!report.validated.includes(k)) assert.equal(report.predictions[k].aboveThreshold, 0);
    }
  }
  const rows = read('ede-tree-ai/vergelijking.csv').toString().trim().split(/\r?\n/);
  assert.equal(rows.length, 1 + Object.keys(report.validation.perClass).length * 3);
  assert.match(read('ede-tree-ai/vergelijking.html').toString(), /href="vergelijking.csv"/);
});

test('each AHN6 tree has a label and score bound to the exact source tile', async () => {
  const { decodeTreeLidarAI } = await import('../js/ede-tree-ai.js');
  const db = decodeTreeLidarAI(buffer('lidar'));
  const manifest = JSON.parse(read('ede-lidar-trees/manifest.json'));
  let n = 0, accepted = 0;
  for (const [tx, tz, count] of manifest.tiles) {
    const raw = read(`ede-lidar-trees/${tx}_${tz}.bin`);
    const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
    const scores = db.scores(tx, tz, view);
    assert.equal(scores.length, count * 2);
    for (let i = 0; i < scores.length; i += 2) {
      assert.ok(db.labels[scores[i]] && scores[i+1] <= 99);
      if (scores[i+1] >= db.threshold) {
        assert.ok(db.accepted[scores[i]]);
        accepted++;
      }
    }
    view.setUint8(12, view.getUint8(12) ^ 1);
    assert.equal(db.scores(tx, tz, view), undefined, 'stale labels cannot follow a reordered tile');
    n += count;
  }
  assert.ok(accepted > 0);
  assert.equal(n, db.count);
  assert.equal(n, report.sources.lidar);
  assert.throws(() => decodeTreeLidarAI(buffer('lidar').slice(0, -2)), /Invalid/);
});

test('AHN6 stream uses high-scoring predictions and respects conifer woodland', async () => {
  const { createLidarStream } = await import('../js/ede-lidar-trees.js');
  const bytes = Buffer.alloc(24);
  bytes.write('ELT1');
  bytes.writeUInt32LE(2, 8);
  bytes.set([30, 0, 0, 0, 60, 70, 60, 0, 0, 0, 65, 75], 12);
  const source = {
    manifest: { count: 2, tiles: [[0, 0, 2]], audit: { enriched: 0 } },
    sizes: Uint8Array.from(Buffer.from('ELS1')).buffer,
    predictions: { threshold: 75, scores: () => [0, 75, 0, 74], accepted: ['oak'] }
  };
  let woodland = 1;
  const stream = createLidarStream(source, [], () => 1, () => woodland,
    async () => ({ arrayBuffer: () => Uint8Array.from(bytes).buffer }));
  stream.update(0, 0);
  await new Promise(resolve => setImmediate(resolve));
  function models() {
    const values = [];
    stream.visit({ x: 0, y: 1, z: 0 }, null, 0, 1, () => true, (...args) => values.push(args[7]));
    return values;
  }
  assert.deepEqual(models(), ['oak', undefined]);
  assert.equal(stream.stats.aiVisible, 1);
  woodland = 4;
  assert.deepEqual(models(), [undefined, undefined]);
  assert.equal(stream.stats.aiVisible, 0);
});
