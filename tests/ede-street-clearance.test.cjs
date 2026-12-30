const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { gunzipSync } = require('node:zlib');

const packed = name => JSON.parse(gunzipSync(readFileSync(join(__dirname, '../assets/' + name + '.json.gz'))));

test('display corrections are local, source-keyed and leave protected objects untouched', async () => {
  const { decodeStreetClearance } = await import('../js/ede-street-clearance.js');
  const layer = decodeStreetClearance({ version: 1, hedges: ['stub'], corrections: {
    tree: [[1, 2, 1.45, 2], [4, 5]], lamp: [[4, 1], [6, 8, 6, 9]],
    bench: [['bench1', 4, 5, 5, 6]], bikeRack: [['rack', 4, 5]]
  } });
  assert.deepEqual(layer.tree({ x: 1, z: 2 }), [1.45, 2]);
  assert.equal(layer.tree({ x: 4, z: 5 }), null);
  assert.equal(layer.tree({ x: 4, z: 5, sources: 8 }), undefined);
  const original = Object.freeze({ x: 6, z: 8, baseY: 3, height: 7 });
  const lamps = layer.lamps([{ x: 4, z: 1 }, original, ...['surveyed', 'fitted', 'doubleArm', 'layer']
    .map(key => ({ x: 4, z: 1, [key]: true }))], (x, z) => x + z);
  assert.equal(lamps.length, 5);
  assert.deepEqual(lamps[0], { ...original, sourceIndex: 1, sourceLamp: original, z: 9, baseY: 15 });
  const bench = Object.freeze({ type: 'bench', id: 'bench1', position: [4, 5], angle: .7 });
  const surveyed = { ...bench, surveyY: 7 }, bridge = { ...bench, level: 1 };
  const stale = { ...bench, position: [4, 5.2] }, other = { ...bench, id: 'bench2' };
  const observed = { type: 'hedge', status: 'observed', id: 'stub' };
  assert.deepEqual(layer.features([bench, surveyed, bridge, stale, other,
    { type: 'bikeRack', id: 'rack', position: [4, 5] }, observed, { ...observed, status: 'inferred' }]),
  [{ ...bench, position: [5, 6] }, surveyed, bridge, stale, other, observed]);
  assert.deepEqual(layer.stats.hidden, { tree: 1, lamp: 1, bikeRack: 1 });
  for (const tree of [[[1, 2, 1]], [[0, 0, 3, 0]], [[0, 0], [0, 0]], [[1, NaN]]]) {
    assert.throws(() => decodeStreetClearance({ version: 1, hedges: [], corrections: { tree } }), /Invalid/);
  }
});

test('both overlays address original EDT4 stems and the real EDL3 lamp inventory', async () => {
  const { decodeStreetClearance } = await import('../js/ede-street-clearance.js');
  const { decodeEdeTreeTypes, decodeEdeTrees } = await import('../js/ede-tree-data.js');
  const { decodeEdeLamps } = await import('../js/ede-lamp-data.js');
  const layer = decodeStreetClearance(packed('ede-street-clearance'));
  const trees = decodeEdeTrees(readFileSync(join(__dirname, '../assets/ede-trees-expanded.bin')).buffer);
  const lamps = decodeEdeLamps(gunzipSync(readFileSync(join(__dirname, '../assets/ede-lamps.bin.gz'))).buffer);
  const names = decodeEdeTreeTypes(packed('ede-tree-types'));
  assert.ok(names.size > 13000);
  assert.ok(new Set(names.values()).size >= 22);
  for (const tree of trees) {
    names.delete(`${tree.x}/${tree.z}`);
    layer.tree(tree);
  }
  assert.equal(names.size, 0);
  assert.ok(layer.stats.moved.tree > 1000);
  const placed = layer.lamps(lamps, () => 0);
  assert.equal(placed.length + layer.stats.hidden.lamp, lamps.length);
  assert.ok(layer.stats.moved.lamp > 1000);
  assert.throws(() => decodeEdeTreeTypes({ version: 1, groups: { oak: [1, 2], elm: [1, 2] } }), /Invalid/);
  assert.throws(() => decodeEdeTreeTypes({ version: 1, groups: { oak: [1] } }), /Invalid/);
});
