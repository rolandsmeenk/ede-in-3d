// The first 32 bytes describe an RG page table and a tightly packed atlas.
// Each 32 × 32 tile includes one texel of its neighbour on every side.
export function decodeSurfaceField(buffer, channels) {
  const [version, cm, x, z, cols, rows, width, count] = new Int32Array(buffer, 0, 8);
  const offset = 32 + cols * rows * 2;
  if (version !== 1 || count !== channels || cm <= 0 || cols <= 0 || rows <= 0 ||
      width <= 0 || width > 8192 || width % 34 || offset + width * width * channels !== buffer.byteLength) {
    throw new Error('Invalid Ede surface field');
  }
  const span = cm * 32 / 100;
  return { span, x: x * span, z: z * span, cols, rows, width, channels,
    pages: new Uint8Array(buffer, 32, offset - 32), pixels: new Uint8Array(buffer, offset) };
}

export async function loadSurfaceField(name, channels) {
  try {
    const response = await fetch(new URL('../assets/ede-' + name + '.bin.gz', import.meta.url));
    if (!response.ok) throw new Error('HTTP ' + response.status);
    let data = await response.arrayBuffer();
    if (new DataView(data).getUint16(0) === 0x1f8b) {
      data = await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    }
    return decodeSurfaceField(data, channels);
  } catch (error) {
    console.warn('[Ede] ' + name + ' unavailable, using plain surfaces', error);
    return null;
  }
}
