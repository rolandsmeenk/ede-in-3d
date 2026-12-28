const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { gunzipSync } = require('node:zlib');

async function field(name, channels) {
  const { decodeSurfaceField } = await import('../js/ede-surface-fields.js');
  const bytes = gunzipSync(readFileSync(join(__dirname, '../assets/ede-' + name + '.bin.gz')));
  const data = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length);
  assert.throws(() => decodeSurfaceField(data, 3 - channels), /Invalid/);
  assert.throws(() => decodeSurfaceField(data.slice(0, 64), channels), /Invalid/);
  const { pages, pixels, x, z, span, cols, width } = decodeSurfaceField(data, channels);
  // Bilinear sampling at a page boundary reads a texel from either
  // side. Compare actual border pixels even when pages are far apart.
  const origin = k => (pages[k + 1] * width + pages[k]) * 34 * channels;
  let seams = 0;
  for (let k = 0; k < pages.length - 2; k += 2) {
    if ((k / 2 + 1) % cols === 0 || !origin(k) || !origin(k + 2)) continue;
    for (let row = 1; row <= 32; row++) {
      const a = origin(k) + (row * width + 32) * channels;
      const b = origin(k + 2) + row * width * channels;
      for (let c = 0; c < 2 * channels; c++) {
        if (pixels[a + c] !== pixels[b + c]) assert.fail(name + ' seam at page ' + k / 2);
      }
    }
    seams++;
  }
  assert.ok(seams > 0);
  return (east, south) => {
    const u = (east - x) / span, v = (south - z) / span;
    const page = 2 * (Math.floor(u) + Math.floor(v) * cols);
    const i = pages[page] * 34 + 1 + Math.floor(u % 1 * 32);
    const j = pages[page + 1] * 34 + 1 + Math.floor(v % 1 * 32);
    return pixels[(j * width + i) * channels];
  };
}

test('more sky is obstructed at the church than on the open heath', async () => {
  const blocked = await field('sky-view', 2);
  assert.equal(blocked(1990, 610), 0);
  assert.ok(blocked(-37, 20) > 20);
  assert.ok(blocked(0, 0) > blocked(-37, 20));
});

test('the shore field falls off on both sides of Victoriavijver and covers the outer map', async () => {
  const edge = await field('pond-edges', 1);
  assert.ok(edge(-1608, 754) > 210);
  assert.ok(edge(-1608, 751) < edge(-1608, 753));
  assert.ok(edge(-1608, 756) < edge(-1608, 754));
  assert.equal(edge(-1608, 760), 0);
  assert.ok(edge(3233, -396) > 200);
});
