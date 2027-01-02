import * as THREE from 'three/webgpu';
import { CivicBatch } from './ede-civic-landmarks.js';

const tau = Math.PI * 2;
const steel = 0x879591,
  stone = 0xc3bca9,
  dark = 0x414a49;

// Model coordinates are local to the same frame used by the water emitters.
export function fountainModel(site, group, colliders) {
  const b = new CivicBatch(),
    { x, z, yaw = 0 } = site,
    y = group.position.y;
  const cs = Math.cos(yaw),
    sn = Math.sin(yaw);
  const corners = (u, v) => ({ x: x + cs * u + sn * v, z: z - sn * u + cs * v });
  function barrier(outline, height) {
    const outer = outline.map(([u, v]) => corners(u, v));
    const xs = outer.map(p => p.x),
      zs = outer.map(p => p.z);
    colliders.push({
      minX: Math.min(...xs),
      maxX: Math.max(...xs),
      minZ: Math.min(...zs),
      maxZ: Math.max(...zs),
      minY: y - 0.22,
      maxY: y + height,
      polygon: { outer, holes: [] },
    });
  }
  function box(u, h, v, w, a, d, tint, angle = 0) {
    b.solid(new THREE.BoxGeometry(w, a, d).rotateY(angle).translate(u, h, v), tint);
  }
  function oval(u, h, v, w, a, d, tint, tilt = 0, detail = 1) {
    b.solid(new THREE.IcosahedronGeometry(1, detail).scale(w, a, d).rotateZ(tilt).translate(u, h, v), tint, detail > 1);
  }
  function cylinder(u, h, v, radius, height, tint, sides = 16) {
    b.solid(new THREE.CylinderGeometry(radius, radius, height, sides).translate(u, h, v), tint, true);
  }
  const jets = [],
    sheets = [],
    mist = [];
  const jet = (from, to, rise, radius, pulse = 0) => jets.push({ from, to, rise, radius, pulse });
  const sheet = (from, to, width, angle) => sheets.push({ from, to, width, angle });

  if (site.id === 'maanderwaterbed') {
    // The tapered granite slab is quilted along the diagonals. Six recesses hold nozzles.
    const point = (s, t) => {
      const relief = Math.sin((t * 6 + s * 2) * Math.PI) ** 2 * Math.sin((t * 6 - s * 2) * Math.PI) ** 2;
      return [
        (s - 0.5) * (2.34 + 3.42 * t) + 0.48 - t,
        0.39 + 0.15 * relief * Math.min(1, s * 14, (1 - s) * 14, t * 32, (1 - t) * 32),
        10.1 * (t - 0.5),
      ];
    };
    const grid = Array.from({ length: 61 }, (_, j) => Array.from({ length: 25 }, (_, i) => point(i / 24, j / 60)));
    for (let j = 0; j < 60; j++)
      for (let i = 0; i < 24; i++) {
        const pad = (grid[j][i][1] + grid[j + 1][i + 1][1] + grid[j + 1][i][1] + grid[j][i + 1][1]) / 4;
        const tint = pad < 0.398 ? 0x918e87 : pad < 0.415 ? 0xaaa79e : 0xbebbb2;
        b.quad(grid[j][i], grid[j + 1][i], grid[j + 1][i + 1], grid[j][i + 1], tint, 0.23);
      }
    const edge = [point(0, 0), point(0, 1), point(1, 1), point(1, 0)];
    edge.forEach(([u, h, v], i) => {
      const [a, , c] = edge[(i + 1) % 4];
      b.quad([u, h, v], [u, -0.16, v], [a, -0.16, c], [a, h, c], 0x9b988e);
    });
    barrier(
      edge.map(([u, , v]) => [u, v]),
      0.5
    );
    for (const t of [1 / 6, 1 / 2, 5 / 6])
      for (const s of [0.25, 0.75]) {
        const [u, , v] = point(s, t);
        cylinder(u, 0.48, v, 0.082, 0.15, steel);
        cylinder(u, 0.558, v, 0.038, 0.01, dark);
        jet([u, 0.56, v], [u + (s - 0.5) * 1.18, 0.445, v + 0.14], 0.94, 0.026, 0.48);
      }
  } else if (site.id === 'museumplein-water') {
    // Water travels down the long, exposed edge of the polygonal tree planter.
    const edge = [
      [0, -7.65],
      [0, 7.65],
      [-4.7, 8.35],
      [-7.2, 2.4],
      [-8.7, 2],
      [-8.1, -7],
      [-6.6, -12.9],
      [-1.4, -14.5],
    ];
    barrier(edge, 0.53);
    const soil = edge.map(([u, v]) => new THREE.Vector2(u, v));
    for (const [a, c, d] of THREE.ShapeUtils.triangulateShape(soil, [])) {
      const pt = i => [soil[i].x, 0.35, soil[i].y];
      b.triangle(pt(a), pt(d), pt(c), 0x554634);
    }
    for (let i = 1; i < edge.length; i++) {
      const [a, c] = edge[i],
        [d, e] = edge[(i + 1) % edge.length];
      box((a + d) / 2, 0.14, (c + e) / 2, Math.hypot(d - a, e - c) + 0.16, 0.7, 0.4, stone, Math.atan2(c - e, d - a));
    }
    for (let i = 0; i < 10; i++) {
      const v = (i - 4.5) * 1.53;
      box(0, 0.09, v, 0.73, 0.65, 1.525, stone);
      for (const side of [-1, 1]) box(side * 0.298, 0.456, v, 0.134, 0.116, 1.525, 0xbeb6a7);
      box(0, 0.425, v, 0.462, 0.02, 1.53, 0x304341);
    }
    box(0, 0.55, -7.52, 0.72, 0.28, 0.28, stone);
    box(0, 0.55, -7.37, 0.19, 0.055, 0.04, steel);
    for (let i = 0; i < 12; i++) box(0, 0.446, 7.12 + i * 0.04, 0.46, 0.022, 0.019, dark);
    sheet([0, 0.505, -7.38], [0, 0.484, 7.12], 0.46, 0);
    jet([0, 0.55, -7.32], [0, 0.48, -7.06], 0.025, 0.045);
    for (let i = 0; i < 94; i++) {
      const v = -9.6 + i * 0.18,
        u = -1.04 - (0.5 + 0.5 * Math.sin(i * 5.2)) * (v > 3 ? 3.13 : 5.1);
      oval(
        u,
        0.369,
        v,
        0.55,
        0.19 + 0.14 * Math.cos(i),
        0.56,
        [0x465338, 0x5b7143, 0x34472d][i % 3],
        0.25 * Math.sin(i * 3),
        0
      );
      if (i % 3 === 0)
        for (let j = -2; j <= 2; j++) {
          oval(u + j * 0.08, 0.52 + 0.1 * Math.cos(i + j), v, 0.046, 0.22, 0.066, 0x819051, -j * 0.29, 0);
        }
    }
  } else if (site.id === 'waterkunstwerk') {
    // Long lower trough, orange spray rail and steel deflector.
    box(0, 0.19, 0, 0.8, 0.47, 17.1, 0x9a9287);
    box(-0.25, 0.45, 0, 0.21, 0.12, 16.9, 0xe15d23);
    box(0.26, 0.95, 0, 0.15, 0.43, 16.95, steel);
    for (let i = -8; i <= 8; i += 4) box(0.26, 0.57, i, 0.1, 0.39, 0.13, dark);
    for (let i = -13; i <= 13; i++) {
      const v = 0.61 * i;
      jet([-0.25, 0.5, v], [0.2, 0.92, v], 0.05, 0.027);
      if (i % 3 === 0) mist.push([0.11, 0.87, v, 0.84]);
    }
    sheet([0.2, 0.92, 0], [0.59, 0.01, 0], 16.7, Math.PI / 2);
    barrier(
      [
        [-0.4, -8.55],
        [-0.4, 8.55],
        [0.4, 8.55],
        [0.4, -8.55],
      ],
      1.2
    );
    // Upper stainless steel wall is on the adjacent terrace, offset from the trough.
    const u = -10.6,
      v = -10.45;
    box(u, 0.27, v, 8.45, 0.54, 1.9, stone);
    box(u, 0.55, v, 8.1, 0.04, 1.6, 0x415853);
    box(u, 1.62, v, 7.7, 2.16, 0.2, steel);
    for (const side of [-1, 1]) sheet([u, 2.72, v + side * 0.115], [u, 0.56, v + side * 0.17], 7.7, 0);
    barrier(
      [
        [u - 4.2, v - 0.94],
        [u - 4.2, v + 0.94],
        [u + 4.2, v + 0.94],
        [u + 4.2, v - 0.94],
      ],
      2.72
    );
  } else if (site.id === 'enka-fontein') {
    // Existing ceramic pedestal and pool are part of finishEnka().
    jet([0, 2.09, 0], [0.16, 1.88, 0], 0.64, 0.025, 0.14);
    for (const u of [-1, 1])
      for (const v of [-1, 1]) {
        cylinder(u * 1.52, 0.17, v * 1.47, 0.076, 0.105, steel);
        jet([u * 1.52, 0.227, v * 1.47], [u * 0.58, 0.152, v * 0.63], 0.74, 0.021);
      }
  } else if (site.id === 'day-and-night') {
    const sand = 0xc7ab83;
    box(0, 0.31, 0, 1.01, 0.86, 1.01, 0x938e82);
    box(0, 0.77, 0, 1.13, 0.1, 1.13, sand);
    // Two seated sandstone figures, back to back with the dove between their shoulders.
    for (const s of [-1, 1]) {
      const u = s * 0.195,
        v = s * 0.062;
      // Continuous contours of the garment, shoulders, neck and head.
      const contours = [
        [0.815, 0.24, 0.21, 0.23],
        [0.91, 0.24, 0.33, 0.307],
        [1.1, 0.25, 0.32, 0.314],
        [1.24, 0.194, 0.251, 0.28],
        [1.44, 0.158, 0.19, 0.237],
        [1.69, 0.197, 0.218, 0.281],
        [1.8, 0.198, 0.207, 0.34],
        [1.9, 0.185, 0.176, 0.307],
        [1.98, 0.2, 0.116, 0.14],
        [2.043, 0.211, 0.119, 0.12],
        [2.09, 0.257, 0.158, 0.145],
        [2.219, 0.235, 0.183, 0.169],
        [2.333, 0.219, 0.152, 0.143],
        [2.4, 0.216, 0.089, 0.087],
        [2.421, 0.213, 0.009, 0.009],
      ].map(([h, c, r, d]) =>
        Array.from({ length: 18 }, (_, i) => {
          const a = (i * tau) / 18,
            fold = h < 1.46 ? 1 + 0.053 * Math.cos(8 * a) : 1;
          return [s * c + r * Math.cos(a) * fold, h, v + d * Math.sin(a) * fold];
        })
      );
      for (let j = 1; j < contours.length; j++)
        for (let i = 0; i < 18; i++) {
          const lo = contours[j - 1],
            hi = contours[j],
            k = (i + 1) % 18;
          b.quad(lo[i], hi[i], hi[k], lo[k], sand);
        }
      oval(s * 0.143, 2.244, v, 0.138, 0.194, 0.183, 0xb89c76, -s * 0.25, 2);
      oval(s * 0.107, 2.055, v, 0.095, 0.214, 0.174, 0xb89c76, s * 0.06, 2);
      oval(u * 2.12, 2.195, v, 0.04, 0.067, 0.032, sand, s * 0.3);
      for (const side of [-1, 1]) oval(s * 0.401, 2.237, v + side * 0.064, 0.015, 0.009, 0.033, 0x907658);
      for (const side of [-1, 1]) {
        const a = v + 0.135 * side;
        oval(0.435 * s, 1.027, a, 0.334, 0.167, 0.165, sand, -s * 0.12, 2);
        oval(0.677 * s, 0.795, a, 0.12, 0.315, 0.128, sand, s * 0.19, 2);
        oval(0.79 * s, 0.52, a, 0.154, 0.074, 0.093, sand);
        oval(0.315 * s, 1.57, v + side * 0.265, 0.116, 0.348, 0.123, sand, s * 0.45, 2);
        oval(0.474 * s, 1.266, v + side * 0.217, 0.099, 0.238, 0.094, sand, s * 0.24, 2);
      }
    }
    oval(0, 1.99, 0.24, 0.17, 0.093, 0.12, 0xdfd5bd);
    oval(-0.12, 2.09, 0.25, 0.063, 0.074, 0.065, 0xdfd5bd);
    oval(-0.19, 2.085, 0.26, 0.052, 0.024, 0.022, sand);
    oval(0.143, 2.052, 0.275, 0.163, 0.051, 0.06, 0xd4c19e, 0.47);
    oval(0.022, 2.028, 0.32, 0.114, 0.052, 0.043, 0xcbba9b, 0.18);
    // O, Z, W, N engraved above the four outlets (+x is east, +z south).
    const letters = [
      [
        [-1, -1],
        [-1, 1],
        [1, 1],
        [1, -1],
        [-1, -1],
      ],
      [
        [-1, 1],
        [1, 1],
        [-1, -1],
        [1, -1],
      ],
      [
        [-1, 1],
        [-0.55, -1],
        [0, 0.2],
        [0.55, -1],
        [1, 1],
      ],
      [
        [-1, -1],
        [-1, 1],
        [1, -1],
        [1, 1],
      ],
    ];
    for (let i = 0; i < 4; i++) {
      const u = Math.cos((i * Math.PI) / 2),
        v = Math.sin((i * Math.PI) / 2);
      const letter = letters[i];
      for (let j = 1; j < letter.length; j++) {
        const [a, c] = letter[j - 1],
          [d, e] = letter[j];
        const dx = (d - a) * 0.051,
          dy = (e - c) * 0.074;
        const stroke = new THREE.BoxGeometry(Math.hypot(dx, dy) + 0.01, 0.016, 0.005);
        stroke.rotateZ(Math.atan2(dy, dx)).translate((a + d) * 0.0255, 0.527 + (c + e) * 0.037, 0.506);
        b.solid(stroke.rotateY(Math.atan2(u, v)), 0x514b43);
      }
      box(u * 0.525, 0.32, v * 0.525, 0.078, 0.078, 0.078, dark);
      jet([u * 0.56, 0.32, v * 0.56], [u * 1.16, 0.012, v * 1.16], 0.026, 0.027);
    }
    barrier(
      [
        [-0.8, -0.58],
        [-0.8, 0.58],
        [0.8, 0.58],
        [0.8, -0.58],
      ],
      2.42
    );
  } else if (site.id === 'nevelstenen') {
    const rock = [0x7d746a, 0x9f9586, 0xb6aea1, 0x64635e, 0x987b6a];
    for (let i = 0; i < 33; i++) {
      const a = 1.91 + i * 0.151,
        r = 5.8 + 0.33 * Math.cos(i * 13.4);
      const u = r * Math.cos(a),
        v = r * 0.91 * Math.sin(a),
        h = 0.34 + 0.28 * Math.sin(i * 3.1 + 1.6);
      oval(u, h * 0.24, v, 0.43 + 0.14 * Math.sin(i * 7), 0.38 + h * 0.34, 0.51, rock[i % 5], Math.cos(i) * 0.43);
      barrier(
        [
          [u - 0.38, v - 0.4],
          [u - 0.38, v + 0.4],
          [u + 0.38, v + 0.4],
          [u + 0.38, v - 0.4],
        ],
        h + 0.3
      );
    }
    for (let i = 0; i < 4; i++) {
      const a = 0.54 + (i * Math.PI) / 2,
        u = Math.cos(a) * 1.13,
        v = Math.sin(a) * 1.13;
      box(u, -0.096, v, 0.83, 0.502, 0.83, dark, a);
      for (let j = -3; j <= 3; j++)
        box(u + 0.09 * j * Math.cos(a), 0.16, v - 0.09 * j * Math.sin(a), 0.027, 0.018, 0.77, steel, a);
      mist.push([u, 0.16, v, 2.35]);
    }
  } else if (site.basin) {
    cylinder(0, 0.095, 0, 1.68, 0.49, stone, 36);
    cylinder(0, 0.35, 0, 1.49, 0.036, 0x38625e, 36);
    b.solid(new THREE.TorusGeometry(1.59, 0.115, 8, 36).rotateX(-Math.PI / 2).translate(0, 0.37, 0), 0xa19782);
    barrier(
      Array.from({ length: 16 }, (_, i) => [1.64 * Math.cos((i * tau) / 16), 1.64 * Math.sin((i * tau) / 16)]),
      0.47
    );
  }
  if (site.plume) {
    const h = site.plume,
      level = site.basin ? 0.38 : 0.018;
    cylinder(0, level, 0, Math.min(0.38, h * 0.075), 0.136, dark);
    jet([0, level + 0.06, 0], [0.08 * h, level, 0], h, 0.021 + h * 0.013, 0.05);
    const n = h > 3 ? 14 : 8;
    for (let i = 0; i < n; i++) {
      const a = (i * tau) / n,
        u = Math.cos(a),
        v = Math.sin(a),
        distance = h * (i % 2 ? 0.51 : 0.39);
      jet(
        [u * h * 0.025, level, v * h * 0.025],
        [u * distance, level, v * distance],
        h * (i % 2 ? 0.28 : 0.46),
        0.014 + h * 0.006,
        0.06
      );
    }
    mist.push([0, level + h * 0.62, 0, h * 0.33]);
    if (h > 3) {
      for (let i = 0; i < 4; i++) {
        const a = (i * tau) / 4;
        jet([0, level, 0], [Math.cos(a) * h * 0.18, level, Math.sin(a) * h * 0.18], h * 0.87, 0.009 * h, 0.065);
      }
      mist.push([0, level, 0, h * 0.42]);
    }
  }
  if (b.vertices.length) {
    const mesh = b.mesh();
    mesh.name = site.name;
    group.add(mesh);
  }
  return { jets, sheets, mist };
}
