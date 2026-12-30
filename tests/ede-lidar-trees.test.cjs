const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { setImmediate: settle } = require('node:timers/promises');
const api = import('../js/ede-lidar-trees.js');

function tile(x, z, col = 5, row = 10) {
  const b = Buffer.alloc(18);
  b.write('ELT1');
  b.writeInt16LE(x, 4);
  b.writeInt16LE(z, 6);
  b.writeUInt32LE(1, 8);
  b.writeUInt16LE(col, 12);
  b.writeUInt16LE(row, 14);
  b[16] = 90;
  b[17] = 62;
  return Uint8Array.from(b).buffer;
}

function source(tiles) {
  return { manifest: { count: tiles.length, tiles, audit: { enriched: 0 } },
    sizes: Uint8Array.from(Buffer.from('ELS1')).buffer };
}

test('AHN6 rejects wrong, truncated and out-of-cell records', async () => {
  const { decodeLidarTile } = await api;
  assert.throws(() => decodeLidarTile(tile(-1, 1), 0, 1, 1), /tile/);
  assert.throws(() => decodeLidarTile(tile(-1, 1).slice(0, -1), -1, 1, 1), /tile/);
  assert.throws(() => decodeLidarTile(tile(-1, 1, 5120), -1, 1, 1), /record/);
  const corrupt = tile(-1, 1);
  new DataView(corrupt).setUint8(17, 200);
  assert.throws(() => decodeLidarTile(corrupt, -1, 1, 1), /record/);
  assert.equal(decodeLidarTile(tile(-1, 1, 5119), -1, 1, 1).byteLength, 18);
});

test('measurements are keyed to the trunk and leave known or surveyed dimensions intact', async () => {
  const { enrichTreeSizes } = await api;
  const raw = Buffer.alloc(14);
  raw.write('ELS1');
  raw.writeInt32LE(-4, 4);
  raw.writeInt32LE(6, 8);
  raw[12] = 87;
  raw[13] = 93;
  const stem = { x: -0.8, z: 1.2, height: 0, sources: 1, species: 2 };
  const rows = [{ ...stem, sources: 8 }, { ...stem, height: 16 }, { ...stem, x: -1 }, { ...stem }, { ...stem }];
  assert.equal(enrichTreeSizes(rows, raw.buffer, 1), 1);
  assert.deepEqual(rows.map(t => t.height), [0, 16, 0, 17.4, 0]);
  assert.deepEqual(rows[3], { ...stem, height: 17.4, crownWidth: 9.3, sources: 65 });
  assert.throws(() => enrichTreeSizes(rows, raw.buffer, 2), /measurements/);
});

test('stream evicts on jumps, ignores stale replies and only replaces ready woodland', async () => {
  const { createLidarStream } = await api;
  const pending = new Map();
  const stream = createLidarStream(source([[-1, 0, 1], [6, 1, 1]]), [], () => 4, () => 4,
    (name, signal) => new Promise(resolve => pending.set(name, { resolve, signal })));
  stream.update(-1, 0);
  assert.equal(stream.covers(-1, 0), false);
  stream.update(3072, 512);
  assert.ok(pending.get('-1_0.bin').signal.aborted);
  pending.get('-1_0.bin').resolve({ arrayBuffer: () => tile(-1, 0) });
  pending.get('6_1.bin').resolve({ arrayBuffer: () => tile(6, 1) });
  await settle();
  assert.equal(stream.covers(-1, 0), false);
  assert.equal(stream.covers(3072, 512), true);
  assert.equal(stream.stats.resident, 1);
  assert.equal(stream.stats.pending, 0);
  let sample;
  stream.visit({ x: 3072, y: 1, z: 512 }, null, 0, 1, () => true, (...tree) => {
    sample = tree;
    return true;
  });
  assert.deepEqual(sample.slice(0, 6), [3072.5, 4, 513, 18, 6.2, 4]);
  assert.equal(stream.stats.visible, 1);
  stream.update(16000, 7000);
  assert.equal(stream.stats.resident, 0);
});

test('bounded downloads and resident set even when crossing a grid corner', async () => {
  const { createLidarStream } = await api;
  const cells = [];
  for (let x = -6; x <= 6; x++) for (let z = -6; z <= 6; z++) cells.push([x, z, 1]);
  const stream = createLidarStream(source(cells), [], () => 2, null, async name => ({
    arrayBuffer: () => tile(...name.split('.')[0].split('_').map(Number))
  }));
  for (const x of [0, 20, -618, 821, 2047, -2200]) {
    for (let i = 0; i < 10; i++) {
      stream.update(x, x);
      assert.ok(stream.stats.pending <= 3);
      await settle();
      assert.ok(stream.stats.resident <= 16);
    }
    assert.ok(stream.covers(x, x));
    stream.visit({ x, z: x, y: 0 }, null, 0, 1, () => false, () => assert.fail('blocked stem'));
  }
});

test('a failed download keeps fallback woodland until a successful retry', async t => {
  const { createLidarStream } = await api;
  let now = 100, requests = 0;
  t.mock.method(performance, 'now', () => now);
  const warning = t.mock.method(console, 'warn', () => {});
  const stream = createLidarStream(source([[0, 0, 1]]), [], () => 1, null, async () => {
    if (++requests === 1) throw new Error('test network failure');
    return { arrayBuffer: () => tile(0, 0) };
  });
  stream.update(100, 100);
  await settle();
  assert.equal(stream.covers(100, 100), false);
  assert.equal(warning.mock.callCount(), 1);
  now += 14999;
  stream.update(100, 100);
  assert.equal(requests, 1);
  now++;
  stream.update(100, 100);
  await settle();
  assert.equal(requests, 2);
  assert.equal(stream.covers(100, 100), true);
  assert.equal(stream.stats.pending, 0);
});

test('complete municipality manifest reconciles every tile and source sheet', async () => {
  const { decodeLidarTile, enrichTreeSizes } = await api;
  const { decodeEdeTrees } = await import('../js/ede-tree-data.js');
  const dir = join(__dirname, '../assets/ede-lidar-trees');
  const buffer = path => Uint8Array.from(readFileSync(join(dir, path))).buffer;
  const { version, tileMeters, tiles, audit, count } = JSON.parse(readFileSync(join(dir, 'manifest.json')));
  assert.equal(version, 1);
  assert.equal(tileMeters, 512);
  assert.equal(audit.sheets, 372);
  const sources = readFileSync(join(dir, 'sources.sha256'), 'utf8').trim().split('\n');
  for (const row of sources) assert.match(row, /^[0-9a-f]{64}  AHN6_2025_C_\d{6}_\d{6}\.COPC\.LAZ$/);
  assert.equal(new Set(sources.map(row => row.slice(66))).size, audit.sheets);
  assert.equal(audit.inside - audit.nearInventory - audit.obstructed, count);
  assert.equal(tiles.reduce((sum, row) => sum + row[2], 0), count);
  assert.equal(new Set(tiles.map(([x, z]) => x + '/' + z)).size, tiles.length);
  for (const [x, z, n] of tiles) decodeLidarTile(buffer(x + '_' + z + '.bin'), x, z, n);
  const records = decodeEdeTrees(buffer('../ede-trees-expanded.bin'));
  assert.equal(enrichTreeSizes(records, buffer('sizes.bin'), audit.enriched), audit.enriched);
});
