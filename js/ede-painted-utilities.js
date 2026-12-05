import { CivicBatch, makeGroup } from './ede-civic-landmarks.js';

export const MARKTSTEEG_TRANSFORMER = { osmId: 'w271604288', bagId: '0228100000070566' };

export const POLLENSTEIN_TRANSFORMER = {
  osmId: 'w271549671', bagId: '0228100000070096',
  footprint: [[-1716.5, 189.1], [-1715.2, 192.2], [-1710.3, 190.2], [-1711.6, 187.1]],
};

// Cabinet fronts follow the photos, PDOK aerial and the mapped edges of traffic surfaces.
const cabinets = [
  { name: 'Edese vos cabinet', front: [[-1929.60, 573.50], [-1933.83, 572.27]],
    depth: 0.44, base: -8.56, bodyTop: -7.28, color: 0x364636 },
  { name: 'Roodborstje cabinet', front: [[-1951.37, 588.17], [-1949.92, 587.56]],
    depth: 0.47, base: -8.62, bodyTop: -7.19, color: 0x6a4935 },
  { name: 'Roos cabinet', front: [[-1942.46, 606.73], [-1943.91, 607.35]],
    depth: 0.46, base: -8.39, bodyTop: -6.97, color: 0x424c3f },
];

function cabinetFootprint([a, b], depth) {
  const dx = b[0] - a[0], dz = b[1] - a[1];
  const scale = depth / Math.hypot(dx, dz);
  const back = ([x, z]) => [x + dz * scale, z - dx * scale];
  return [a, b, back(b), back(a)];
}

function enclosure(name, footprint, base, bodyTop, roof, color) {
  const batch = new CivicBatch();
  const cap = 0x383b3a;
  const at = ([x, z], y) => [x, y, z];
  for (let i = 0; i < footprint.length; i++) {
    const a = footprint[i], b = footprint[(i + 1) % footprint.length];
    batch.quad(at(a, base), at(b, base), at(b, bodyTop), at(a, bodyTop), color);
    batch.quad(at(a, bodyTop), at(b, bodyTop), at(b, roof), at(a, roof), cap);
  }
  batch.quad(...footprint.map(p => at(p, roof)), cap);
  const outer = footprint.map(([x, z]) => ({ x, z }));
  return makeGroup(name, batch, [{
    minX: Math.min(...outer.map(p => p.x)), maxX: Math.max(...outer.map(p => p.x)),
    minZ: Math.min(...outer.map(p => p.z)), maxZ: Math.max(...outer.map(p => p.z)),
    minY: base, maxY: roof, polygon: { outer, holes: [] },
  }]);
}

function marktsteegTransformer() {
  const batch = new CivicBatch();
  // The north wall seats just behind the existing Guide to Moorland decal.
  const x = -111.78, z = 71.48, ux = -0.893, uz = 0.451;
  const width = 8.44, depth = 4.72, base = -1.32, eave = 2.93, ridge = 3.48;
  const at = (u, v, y) => [x + ux * u + uz * v, y, z + uz * u - ux * v];
  const footprint = [[0, 0.064], [width, 0.064], [width, depth], [0, depth]];
  for (const [i, [u, v]] of footprint.entries()) {
    const [b, w] = footprint[(i + 1) % footprint.length];
    const quad = (low, high, color) =>
      batch.quad(at(u, v, low), at(b, w, low), at(b, w, high), at(u, v, high), color);
    quad(base, 0.53, 0x795b77);
    quad(0.53, 2.12, 0xa39e9b);
    for (let board = 0; board < 6; board++) {
      const y = 2.12 + board * 0.135;
      quad(y, y + 0.135, board % 2 ? 0x323638 : 0x282e31);
    }
    if (i % 2) batch.triangle(at(u, v, eave), at(b, w, eave), at(u, depth / 2, ridge), 0x2d3234);
  }
  const left = -0.37, right = width + 0.37, front = -0.46, back = depth + 0.46;
  const y = eave - 0.09, roof = { material: 'tile', spacing: 0.29, strength: 0.46 };
  const corners = [
    at(left, front, y), at(right, front, y), at(right, depth / 2, ridge),
    at(right, back, y), at(left, back, y), at(left, depth / 2, ridge),
  ];
  batch.polygon([[corners[0], corners[1], corners[2], corners[5]]], 0x775751, roof);
  batch.polygon([[corners[5], corners[2], corners[3], corners[4]]], 0x70514d, roof);
  for (const [i, a] of corners.entries()) {
    const b = corners[(i + 1) % corners.length];
    batch.quad(b, [b[0], b[1] - 0.14, b[2]], [a[0], a[1] - 0.14, a[2]], a, 0xa48a70);
  }
  for (const u of [0.17, 7.99]) {
    const pipe = -0.044;
    batch.quad(at(u, pipe, base + 0.10), at(u + 0.055, pipe, base + 0.10),
      at(u + 0.055, pipe, eave - 0.17), at(u, pipe, eave - 0.17), 0x67696a);
  }
  const outer = footprint.map(([u, v]) => {
    const [x, , z] = at(u, v, base);
    return { x, z };
  });
  return makeGroup('Marktsteeg transformer', batch, [{
    minX: Math.min(...outer.map(p => p.x)), maxX: Math.max(...outer.map(p => p.x)),
    minZ: Math.min(...outer.map(p => p.z)), maxZ: Math.max(...outer.map(p => p.z)),
    minY: base, maxY: ridge, polygon: { outer, holes: [] },
  }]);
}

export function buildPaintedUtilities() {
  return [
    marktsteegTransformer(),
    enclosure('Pollenstein 108B transformer', POLLENSTEIN_TRANSFORMER.footprint, -8.26, -5.58, -5.36, 0x8b867b),
    ...cabinets.map(({ name, front, depth, base, bodyTop, color }) =>
      enclosure(name, cabinetFootprint(front, depth), base, bodyTop, bodyTop + 0.065, color)),
  ];
}
