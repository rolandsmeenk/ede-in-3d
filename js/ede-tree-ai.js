// ETA1 stores a model label and a conservative confidence percentage for each tree.
// Inventory entries carry their original location. Dense AHN6 entries use checked ELT1 tile order.
const invalid = () => new Error('Invalid Ede tree predictions');
const key = (x, z) => Math.round(x * 10) * 1000000 + Math.round(z * 10);
const tileKey = (tx, tz) => tx * 65536 + tz;
const crcTable = Uint32Array.from({ length: 256 }, (_, k) => {
  for (let b = 0; b < 8; b++) k = k & 1 ? 0xedb88320 ^ (k >>> 1) : k >>> 1;
  return k;
});

function checksum(view) {
  let crc = -1;
  const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
  for (let i = 0; i < bytes.length; i++) crc = crcTable[(crc ^ bytes[i]) & 255] ^ (crc >>> 8);
  return (crc ^ -1) >>> 0;
}

function unpack(buffer) {
  const view = new DataView(buffer);
  if (view.byteLength < 8 || view.getUint32(0) !== 0x45544131) throw invalid();
  const length = view.getUint32(4, true);
  if (length > buffer.byteLength - 8) throw invalid();
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 8, length)));
  const { labels, validated, threshold } = header;
  if (!Array.isArray(labels) || !labels.length || !labels.every(name => typeof name === 'string') ||
      !Array.isArray(validated) || !validated.every(name => labels.includes(name)) ||
      !Number.isInteger(threshold) || threshold < 1 || threshold > 100) throw invalid();
  const accepted = labels.map(name => validated.includes(name) ? name : undefined);
  const bytes = new Uint8Array(buffer, 8 + length);
  const validate = stride => {
    for (let i = stride - 2; i < bytes.length; i += stride) {
      if (bytes[i] >= labels.length || bytes[i + 1] > 100) throw invalid();
    }
  };
  return { header, accepted, bytes, validate };
}

export function decodeTreeInventoryAI(buffer) {
  const { header, accepted, bytes, validate } = unpack(buffer);
  const { counts, labels, threshold } = header;
  if (!Array.isArray(counts) || counts.length !== 3 || !counts.every(n => Number.isSafeInteger(n) && n >= 0)
      || counts.reduce((a, b) => a + b, 0) * 10 !== bytes.length) throw invalid();
  validate(10);
  const view = new DataView(buffer, bytes.byteOffset);
  const offsets = new Map();
  for (let i = 0; i < bytes.length; i += 10) {
    const id = key(view.getInt32(i, true) / 10, view.getInt32(i + 4, true) / 10);
    // Prefer the main inventory at coincident northern fallback positions.
    if (!offsets.has(id)) offsets.set(id, i);
  }
  function record(index) {
    if (!Number.isInteger(index) || index < 0 || index >= bytes.length / 10) return;
    const i = index * 10;
    return { x: view.getInt32(i, true) / 10, z: view.getInt32(i + 4, true) / 10,
      model: labels[bytes[i + 8]], confidence: bytes[i + 9],
      source: index < counts[0] ? 'inventory' : index < counts[0] + counts[1] ? 'north' : 'samples' };
  }
  return {
    count: bytes.length / 10, threshold, record,
    at(x, z) {
      const i = offsets.get(key(x, z));
      return i === undefined ? undefined : record(i / 10);
    },
    modelAt(x, z, cover) {
      if (cover === 2 || cover === 4) return;
      const i = offsets.get(key(x, z));
      if (i !== undefined && bytes[i + 9] >= threshold) return accepted[bytes[i + 8]];
    }
  };
}

export function decodeTreeLidarAI(buffer) {
  const { header, accepted, bytes, validate } = unpack(buffer);
  const { tiles, labels, threshold } = header;
  if (!Array.isArray(tiles)) throw invalid();
  const index = new Map();
  let total = 0;
  for (const row of tiles) {
    if (!Array.isArray(row) || row.length !== 4 || !row.every(Number.isSafeInteger) || row[2] <= 0) throw invalid();
    const [tx, tz, count, crc] = row;
    const id = tileKey(tx, tz);
    if (index.has(id)) throw invalid();
    index.set(id, { count, crc, offset: total * 2 });
    total += count;
  }
  if (2 * total !== bytes.length) throw invalid();
  validate(2);
  return {
    count: total, threshold, labels, accepted,
    tile(tx, tz) { return index.get(tileKey(tx, tz)); },
    scores(tx, tz, view) {
      const row = index.get(tileKey(tx, tz));
      if (!row || row.count * 6 + 12 !== view.byteLength || checksum(view) !== row.crc) return;
      return bytes.subarray(row.offset, row.offset + row.count * 2);
    }
  };
}

async function read(name, decode) {
  const url = new URL(`../assets/ede-tree-ai/${name}.bin.gz?v=20261230-mor`, import.meta.url);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Tree AI ${name} unavailable (${response.status})`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  const buffer = bytes[0] === 31 && bytes[1] === 139
    ? await new Response(new Response(bytes).body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
    : bytes.buffer;
  return decode(buffer);
}

export async function loadTreeAI(withLidar) {
  let pending;
  function loadTiles() {
    pending ??= read('lidar', decodeTreeLidarAI).catch(error => {
      pending = undefined;
      console.warn('[tree AI] using woodland estimates:', error);
      return null;
    });
    return pending;
  }
  const [inventory, lidar] = await Promise.all([
    read('inventory', decodeTreeInventoryAI), withLidar ? loadTiles() : null
  ]);
  return { inventory, lidar, loadTiles };
}
