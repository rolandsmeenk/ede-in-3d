// Shop fascia signs at the real locations of Ede's named shops, cafés and restaurants (OpenStreetMap, see
// tools/build-ede-shops.mjs). Each sign is a quad on the nearest building wall, all sharing one name atlas.
import * as THREE from 'three/webgpu';
import { EDE_SHOPS } from './ede-shops.js';
import { waterAt } from './city-config.js';
import { terrainHeightAt } from './terrain.js';
import { windowLightKey } from './ede-window-lights.js';

const CELL_W = 256, CELL_H = 40, COLS = 16, MAX_NAMES = 1400;
const MAX_WALL_DISTANCE = 25, MIN_WALL_LENGTH = 3, SIGN_Y = 3.4, MIN_SPACING = 2.5;
const GRID_CELL = 100;

// These landmark models supply their own shopfronts.
const CUSTOM_STOREFRONTS = new Set([
  'Lammert van de Bospoort', 'Het Pomphuis', "Dixie's", 'Da Aldo', 'Bistro Twaalf 14',
  'De Koffiekamer', 'Pannenkoekenhuis De Langenberg', 'Villa Brutus',
  'Toes herenmode', 'Kapsalon Re-Style',
]);
const CUSTOM_STOREFRONT_BUILDINGS = new Set(['w374720957', 'w374720967']);

// Chain palettes are the fallback when a branch has no photographed sign.
const BRANDS = {
  'Albert Heijn': ['#00a0e2', '#ffffff'], 'Albert Heijn to go': ['#00a0e2', '#ffffff'], 'HEMA': ['#d5112b', '#ffffff'],
  'Etos': ['#00843d', '#ffffff'], 'Kruidvat': ['#e3001b', '#ffffff'], 'Jumbo': ['#f6c200', '#111111'],
  'Blokker': ['#c8102e', '#ffffff'], 'Bruna': ['#1f3c88', '#ffffff'], 'Rituals': ['#1b1b1b', '#e8d9b8'],
  'Starbucks': ['#00704a', '#ffffff'], "McDonald's": ['#da291c', '#ffc72c'], 'KFC': ['#e4002b', '#ffffff'],
  "Domino's": ['#006491', '#ffffff'], 'Gall & Gall': ['#7a1f2b', '#ffffff'], 'Foot Locker': ['#111111', '#ffffff'],
  'Søstrene Grene': ['#ffffff', '#1b1b1b'], 'Holland & Barrett': ['#006a4e', '#ffffff'], 'SPAR city': ['#007a3d', '#ffffff'],
  'Bever': ['#e2001a', '#ffffff'], 'Snipes': ['#111111', '#ffe600'], 'Manfield': ['#111111', '#ffffff'],
  'Lidl': ['#0050aa', '#fff000'], 'ALDI': ['#00205b', '#ffffff'], 'PLUS': ['#008c45', '#ffffff'],
  'SPAR': ['#007a3d', '#ffffff'], 'DA': ['#1a1a1a', '#ffffff'], 'Primera': ['#0072bc', '#ffffff'],
  'Action': ['#003399', '#ffffff'], 'Trekpleister': ['#e3001b', '#ffffff'], 'Zeeman': ['#ffcf00', '#008acb'],
  'Wibra': ['#003893', '#ffed00'], 'Welkoop': ['#006837', '#ffffff'], 'Praxis': ['#ffd100', '#111111'],
  'Gamma': ['#003d7c', '#ffffff'], 'Karwei': ['#111111', '#ffffff'], 'Ekoplaza': ['#2e6b34', '#ffffff'],
  'Kwalitaria': ['#1a1a1a', '#f39200'], 'New York Pizza': ['#006a38', '#ffffff'], 'Subway': ['#008c15', '#ffc600'],
  'C&A': ['#003087', '#ffffff'], 'Albert Heijn XL': ['#00a0e2', '#ffffff']
};
// Branch coordinates keep a photographed palette local even when a chain has several signs.
const LOCAL_SIGN_COLORS = {
  'HEMA': [-61, 78.9, '#f1f0ee', '#e43327'],
  'H&M': [-97.2, 139.8, '#f4f0ed', '#bd263a'],
  'Intertoys': [-95.1, 130.8, '#252421', '#fff7d8'],
  'Bij de Toren': [-12.6, -45, '#80614a', '#f3ede5'],
  'Zeeman': [-29, -99.1, '#ffcf00', '#008acb']
};
const MUTED = [['#1c2b3a', '#f2e8cf'], ['#2d3a2e', '#f4f1de'], ['#3b2a2a', '#f6e8d0'], ['#26323f', '#ffffff'],
  ['#4a3b2a', '#fff3d6'], ['#222222', '#e8e8e8'], ['#33262e', '#ffe9ef'], ['#1f3d3d', '#e5fffa']];
const hashName = (s) => { let h = 7; for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0; return Math.abs(h); };

function buildRingGrid(rings) {
  const grid = new Map();
  for (const r of rings) {
    const gx0 = Math.floor((r.minX - MAX_WALL_DISTANCE) / GRID_CELL);
    const gx1 = Math.floor((r.maxX + MAX_WALL_DISTANCE) / GRID_CELL);
    const gz0 = Math.floor((r.minZ - MAX_WALL_DISTANCE) / GRID_CELL);
    const gz1 = Math.floor((r.maxZ + MAX_WALL_DISTANCE) / GRID_CELL);
    for (let gx = gx0; gx <= gx1; gx++) {
      for (let gz = gz0; gz <= gz1; gz++) {
        const key = `${gx},${gz}`;
        let list = grid.get(key);
        if (!list) grid.set(key, list = []);
        list.push(r);
      }
    }
  }
  return grid;
}

function nearestWall(grid, x, z) {
  const candidates = grid.get(`${Math.floor(x / GRID_CELL)},${Math.floor(z / GRID_CELL)}`);
  if (!candidates) return null;
  let best = null;
  for (const r of candidates) {
    if (x < r.minX - MAX_WALL_DISTANCE || x > r.maxX + MAX_WALL_DISTANCE || z < r.minZ - MAX_WALL_DISTANCE || z > r.maxZ + MAX_WALL_DISTANCE) continue;
    const p = r.pts;
    for (let i = 0; i < p.length; i += 2) {
      const j = (i + 2) % p.length;
      const ax = p[i], az = p[i + 1], dx = p[j] - ax, dz = p[j + 1] - az, len = Math.hypot(dx, dz);
      if (len < MIN_WALL_LENGTH) continue;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (len * len)));
      const d = Math.hypot(x - (ax + dx * t), z - (az + dz * t));
      if (d < MAX_WALL_DISTANCE && (!best || d < best.d)) best = { d, ax, az, dx, dz, len, t, dir: r.dir, ground: r.ground, custom: r.custom, source: r.source };
    }
  }
  return best;
}

function drawAtlas(labels) {
  const rows = Math.ceil(labels.length / COLS);
  const canvas = document.createElement('canvas');
  canvas.width = COLS * CELL_W;
  canvas.height = rows * CELL_H;
  const ctx = canvas.getContext('2d');
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  labels.forEach(({ name, bg, fg }, i) => {
    const x0 = (i % COLS) * CELL_W, y0 = Math.floor(i / COLS) * CELL_H;
    ctx.fillStyle = bg;
    ctx.fillRect(x0, y0, CELL_W, CELL_H);
    ctx.fillStyle = fg;
    let size = 26;
    ctx.font = `800 ${size}px Inter, Arial, sans-serif`;
    const width = ctx.measureText(name).width;
    if (width > CELL_W - 16) {
      size = Math.max(10, Math.floor(size * (CELL_W - 16) / width));
      ctx.font = `800 ${size}px Inter, Arial, sans-serif`;
    }
    ctx.fillText(name, x0 + CELL_W / 2, y0 + CELL_H / 2 + 1);
  });
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return { tex, rows };
}

export function createShopSigns(buildings, buildingGrounds, hasCustomFront = () => false) {
  const rings = [];
  for (const b of buildings) {
    if (!b.ring || b.ring.length < 6 || b.part) continue;
    const r = b.ring;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, area = 0;
    for (let i = 0; i < r.length; i += 2) {
      const j = (i + 2) % r.length;
      area += r[i] * r[j + 1] - r[j] * r[i + 1];
      minX = Math.min(minX, r[i]); maxX = Math.max(maxX, r[i]);
      minZ = Math.min(minZ, r[i + 1]); maxZ = Math.max(maxZ, r[i + 1]);
    }
    rings.push({ pts: r, minX, maxX, minZ, maxZ, dir: Math.sign(area) || 1, ground: buildingGrounds?.get(b), custom: CUSTOM_STOREFRONT_BUILDINGS.has(b.id), source: b });
  }

  // Reuse one atlas cell for identical text and colours, including repeated branches.
  const labels = new Map();
  const sites = EDE_SHOPS.filter(([name, x, z]) => !CUSTOM_STOREFRONTS.has(name) && !hasCustomFront(name, x, z))
    .map(([name, x, z, kind]) => {
      const local = Object.hasOwn(LOCAL_SIGN_COLORS, name) ? LOCAL_SIGN_COLORS[name] : null;
      const useLocal = local && Math.hypot(x - local[0], z - local[1]) < 20;
      const [bg, fg] = useLocal ? local.slice(2)
        : Object.hasOwn(BRANDS, name) ? BRANDS[name] : MUTED[hashName(name) % MUTED.length];
      const key = `${name}/${bg}/${fg}`;
      if (!labels.has(key)) labels.set(key, { name, bg, fg, count: 0 });
      labels.get(key).count++;
      return { name, x, z, key, kind };
    });
  const keys = [...labels.keys()].sort((a, b) => labels.get(b).count - labels.get(a).count).slice(0, MAX_NAMES);
  if (!keys.length) return null;
  const cellOf = new Map(keys.map((key, i) => [key, i]));
  const { tex, rows } = drawAtlas(keys.map(key => labels.get(key)));

  const ringGrid = buildRingGrid(rings);
  const positions = [], uvs = [], indices = [], placed = [], ranks = [], lights = [];
  for (const { name, x: sx, z: sz, key, kind } of sites) {
    const cell = cellOf.get(key);
    if (cell === undefined) continue;
    const wall = nearestWall(ringGrid, sx, sz);
    if (!wall || wall.custom) continue;
    // Outward wall normal, same convention as the building walls in buildings.js.
    const nx = wall.dz / wall.len * wall.dir, nz = -wall.dx / wall.len * wall.dir;
    const w = Math.max(0.8, Math.min(5.5, wall.len - 0.8, 1.6 + name.length * 0.32));
    const h = w * CELL_H / CELL_W;
    const half = w / 2 / wall.len;
    const t = Math.max(half, Math.min(1 - half, wall.t));
    const cx = wall.ax + wall.dx * t + nx * 0.06, cz = wall.az + wall.dz * t + nz * 0.06;
    if (placed.some((p) => Math.hypot(p[0] - cx, p[1] - cz) < MIN_SPACING)) continue;
    if (waterAt(cx, cz) || waterAt(cx + nx * 1.5, cz + nz * 1.5)) continue;
    placed.push([cx, cz]);
    const y = (wall.ground ?? terrainHeightAt(cx, cz)) + SIGN_Y;
    const tx = nz, tz = -nx; // along the wall, so that tangent x up = outward normal
    const u0 = (cell % COLS) / COLS, u1 = u0 + 1 / COLS;
    const v1 = 1 - Math.floor(cell / COLS) / rows, v0 = v1 - 1 / rows;
    const base = positions.length / 3;
    const lightKey = kind === 'shop' || kind === 'pharmacy' ? windowLightKey(wall.source, cx, cz) : 0;
    const rank = lightKey ? lightKey % 1 : -1;
    ranks.push(rank, rank, rank, rank);
    // A sign can be matched from 25 m away. Require a closer retail wall
    // before lighting the pavement below it.
    const use = Math.floor(lightKey) % 8;
    if (wall.d < 8 && (use === 3 || use >= 6)) {
      lights.push({ x: cx + nx * 0.39, y: y - 0.65, z: cz + nz * 0.39,
        tx: cx + nx * 1.65, ty: y - SIGN_Y, tz: cz + nz * 1.65, rank, intensity: Math.min(10, w * 2.4) });
    }
    for (const [s, up] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      positions.push(cx + tx * s * w / 2, y + up * h / 2, cz + tz * s * w / 2);
    }
    uvs.push(u0, v0, u1, v0, u1, v1, u0, v1);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  if (!positions.length) return null;

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('shopRank', new THREE.Float32BufferAttribute(ranks, 1));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicNodeMaterial({ map: tex }));
  mesh.name = 'EdeShopSigns';
  mesh.userData.signCount = placed.length;
  mesh.userData.displayLights = lights;
  return mesh;
}
