const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { gunzipSync } = require('node:zlib');
const path = require('node:path');
const test = require('node:test');

const read = file => readFileSync(path.join(__dirname, '../assets', file));
const buffer = file => Uint8Array.from(gunzipSync(read('ede-tree-ai/' + file + '.bin.gz'))).buffer;
const report = JSON.parse(read('ede-tree-ai/report.json'));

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
    } else {
      // Some secondary northern records coincide with the primary inventory.
      assert.equal(db.at(row.x, row.z).source, 'inventory');
      assert.notEqual(row.source, 'inventory');
    }
  }
  const high = db.at(115.6, -25);
  assert.equal(db.modelAt(high.x, high.z), high.model);
  for (const cover of [2, 4]) assert.equal(db.modelAt(high.x, high.z, cover), undefined);
  const bad = buffer('inventory');
  assert.throws(() => decodeTreeInventoryAI(bad.slice(0, -1)), /Invalid/);
  new Uint8Array(bad)[bad.byteLength - 1] = 255;
  assert.throws(() => decodeTreeInventoryAI(bad), /Invalid/);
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
