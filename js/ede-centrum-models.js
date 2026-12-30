import * as THREE from 'three/webgpu';
import { CivicBatch } from './ede-civic-landmarks.js';
import { block, stallModel } from './ede-market.js';

const iron = 0x353a38, oak = 0xae7849, brass = 0xdfa457, ivory = 0xffedc4, red = 0x88222b;
const tau = Math.PI * 2;
export const TABLES = [-2.46, 0, 2.46];
export const SEAT = 0.69;

function disc(b, r, h, x, y, z, color, sides = 12) {
  b.solid(new THREE.CylinderGeometry(r, r, h, sides).translate(x, y, z), color);
}

function fascia(text, color, w, h, y, z) {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = Math.round(canvas.width * h / w);
  const c = canvas.getContext('2d');
  c.fillStyle = color;
  c.fillRect(0, 0, canvas.width, canvas.height);
  c.strokeStyle = '#ffc66a';
  c.lineWidth = 4;
  c.strokeRect(7, 7, 1010, canvas.height - 14);
  c.font = 'bold ' + Math.floor(canvas.height * 0.76) + 'px Georgia, serif';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillStyle = '#fff3ce';
  c.fillText(text, 512, canvas.height * 0.545, 900);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({
    map, emissiveMap: map, emissive: 0xffffff, emissiveIntensity: 0.18,
  }));
  mesh.position.set(0, y, z);
  return mesh;
}

const wares = {
  flowers: { label: 'BLOEMEN', color: '#264c42', canvas: 0x39634f, boards: 0x4c713c, items: [0xd03161, 0xffc539, 0xffebe4], flowers: true },
  fruit: { label: 'VERS FRUIT', color: '#a03325', canvas: 0xb83c2e, boards: oak, items: [0xcc3926, 0x90b843, 0xed8a1b], round: true },
  cheese: { label: 'BOERENKAAS', color: '#283e56', canvas: 0x304c70, boards: oak, items: [0xf8b328, 0xffcd48, 0xe99316] },
};

export function salesStand(kind) {
  const goods = wares[kind], mesh = stallModel(goods);
  mesh.add(fascia(goods.label, goods.color, 2.28, 0.34, 2.25, 1.35));
  if (kind === 'cheese') {
    const b = new CivicBatch();
    for (const x of [-1.22, -0.61, 0.61, 1.22]) {
      for (let i = 0; i < 2; i++) disc(b, 0.17, 0.10, x, 1.34 + 0.1 * i, 0.59, i ? 0xf7b02f : 0xbc4929);
    }
    mesh.add(b.mesh());
  }
  mesh.scale.set(0.78, 1, 0.84);
  return mesh;
}

// All counters face local +Z. The trailer, shutter and illuminated service hatch
// have independent visibility so the van can remain in the square overnight.
export function pastryTrailer() {
  const body = new CivicBatch(), display = new CivicBatch(), lamps = new CivicBatch();
  const shutter = new CivicBatch();
  block(body, 4.38, 0.91, 2.10, 0, 0.55, 0, red);
  block(body, 4.43, 0.16, 2.15, 0, 0.15, 0, iron);
  block(body, 4.35, 1.51, 0.09, 0, 1.73, -1.01, ivory);
  for (const side of [-1, 1]) {
    block(body, 0.09, 1.48, 2.05, side * 2.13, 1.74, 0, ivory);
    for (const z of [-1, 1]) {
      block(body, 0.13, 2.45, 0.14, side * 2.14, 1.19, z, red);
      block(body, 0.06, 0.29, 0.06, side * 2.06, 0.08, z, iron);
    }
    for (const x of [-1.43, 1.43]) {
      body.solid(new THREE.CylinderGeometry(0.29, 0.29, 0.14, 14).rotateX(Math.PI / 2)
        .translate(x, 0.29, 1.035 * side), iron);
      body.solid(new THREE.CylinderGeometry(0.15, 0.15, 0.04, 12).rotateX(Math.PI / 2)
        .translate(x, 0.29, 1.11 * side), 0xafa79c);
    }
    block(display, 0.8, 0.09, 0.50, side * 1.57, 1.49, -0.76, oak);
    for (let i = 0; i < 5; i++) block(display, 0.11, 0.23 + i * 0.02, 0.12,
      side * (1.29 + i * 0.143), 1.65 + i * 0.01, -0.7, 0xdcb687);
  }
  block(body, 4.64, 0.47, 2.34, 0, 2.58, 0, red);
  for (const y of [0.20, 0.90, 2.34, 2.83]) block(body, 4.68, 0.052, 2.38, 0, y, 0, brass);
  for (let i = -10; i <= 10; i++) {
    block(body, 0.22, 0.11, 0.69, i * 0.22, 2.28, 1.45, i % 2 ? ivory : red);
    lamps.solid(new THREE.IcosahedronGeometry(0.043, 1).translate(i * 0.22, 2.20, 1.72), ivory);
  }
  block(body, 4.49, 0.085, 0.78, 0, 1.01, 1, ivory);
  block(display, 4.06, 0.045, 0.9, 0, 1.47, 0.82, 0xacc4c4);
  for (const x of [-2, -0.7, 0.7, 2]) block(display, 0.034, 0.45, 0.034, x, 1.26, 1.21, brass);
  for (let tray = 0; tray < 6; tray++) {
    const x = (tray - 2.5) * 0.65;
    block(display, 0.62, 0.055, 0.49, x, 1.08, 0.92, 0x776659);
    for (let i = 0; i < 18; i++) {
      const row = i < 12 ? 4 : 3, n = i < 12 ? i : i - 12;
      const u = x + (n % row - (row - 1) / 2) * 0.14;
      const v = (i < 12 ? 0.77 : 0.84) + Math.floor(n / row) * 0.14;
      const y = i < 12 ? 1.17 : 1.28;
      display.solid(new THREE.IcosahedronGeometry(0.078).scale(1, 0.92, 1).translate(u, y, v),
        [0xb4561c, 0xc07b36, 0xd68b36][(i + tray) % 3]);
      if (tray % 2) disc(display, 0.052, 0.013, u, y + 0.054, v, ivory, 7);
    }
  }
  block(shutter, 4.19, 1.32, 0.08, 0, 1.71, 1.075, 0xc6b7a3);
  for (let i = 0; i < 12; i++) block(shutter, 4.19, 0.017, 0.02, 0, 1.09 + i * 0.1, 1.12, 0x897d6d);
  const root = body.mesh(), goods = display.mesh(), closed = shutter.mesh(), bulbs = lamps.mesh();
  bulbs.material = new THREE.MeshBasicMaterial({ color: 0xffda88, toneMapped: false });
  const sign = fascia('OLIEBOLLEN', '#86222b', 4.48, 0.43, 2.59, 1.18);
  const rear = sign.clone();
  rear.rotation.y = Math.PI;
  rear.position.z = -1.18;
  root.add(goods, closed, bulbs, sign, rear);
  root.setOpen = open => {
    goods.visible = bulbs.visible = open;
    closed.visible = !open;
    sign.material.emissiveIntensity = open ? 0.75 : 0;
  };
  return root;
}

export function terrace(color, heights) {
  const tables = new CivicBatch(), spread = new CivicBatch(), folded = new CivicBatch();
  for (const [i, x] of TABLES.entries()) {
    const y = heights[i];
    disc(tables, 0.29, 0.065, x, y + 0.01, 0, iron);
    disc(tables, 0.042, 0.74, x, y + 0.37, 0, iron);
    disc(tables, 0.43, 0.065, x, y + 0.75, 0, oak, 18);
    disc(tables, 0.025, 2.60, x, y + 1.3, 0, iron);
    disc(tables, 0.05, 0.082, x, y + 2.62, 0, brass);
    for (const side of [-1, 1]) {
      const u = x + side * SEAT;
      block(tables, 0.40, 0.065, 0.42, u, y + 0.43, 0, color);
      for (const v of [-0.168, 0.168]) {
        block(tables, 0.038, 0.96, 0.038, u + side * 0.19, y + 0.42, v, iron);
        block(tables, 0.038, 0.52, 0.038, u - side * 0.16, y + 0.18, v, iron);
      }
      for (const h of [0.69, 0.815]) block(tables, 0.045, 0.10, 0.41, u + side * 0.19, y + h, 0, color);
    }
    const edge = (j, h) => [x + 1.16 * Math.cos(j * tau / 8), y + h, 1.16 * Math.sin(j * tau / 8)];
    for (let j = 0; j < 8; j++) {
      const a = edge(j, 2.19), b = edge(j + 1, 2.19), fabric = j % 2 ? color : ivory;
      spread.triangle([x, y + 2.58, 0], b, a, fabric);
      spread.quad(a, b, edge(j + 1, 2.07), edge(j, 2.07), fabric);
    }
    folded.solid(new THREE.CylinderGeometry(0.04, 0.17, 1.18, 8).translate(x, y + 1.99, 0), color);
    disc(folded, 0.128, 0.07, x, y + 1.86, 0, ivory);
  }
  const mesh = tables.mesh(), open = spread.mesh(), closed = folded.mesh();
  open.material.side = THREE.DoubleSide;
  mesh.add(open, closed);
  mesh.setOpen = sunny => { open.visible = sunny; closed.visible = !sunny; };
  return mesh;
}

export function drinks() {
  const b = new CivicBatch();
  for (const side of [-1, 1]) {
    const x = 0.26 * side;
    disc(b, 0.085, 0.013, x, 0.79, 0.02, ivory);
    disc(b, 0.054, 0.096, x, 0.84, 0.02, ivory);
    disc(b, 0.045, 0.005, x, 0.89, 0.02, 0x512d1b);
    b.solid(new THREE.TorusGeometry(0.028, 0.009, 4, 9).rotateY(Math.PI / 2).translate(x, 0.845, 0.08), ivory);
  }
  disc(b, 0.05, 0.14, 0, 0.85, 0.2, 0x69824d);
  disc(b, 0.064, 0.035, 0, 0.80, -0.17, brass);
  disc(b, 0.05, 0.13, 0, 0.88, -0.17, ivory);
  for (const x of [-0.046, 0, 0.046]) b.solid(new THREE.IcosahedronGeometry(0.045).translate(x, 0.96, 0.2), red);
  return b.mesh();
}

export function performer(guitar) {
  const b = new CivicBatch();
  // Tip hat and coins.
  disc(b, 0.22, 0.025, 0.1, 0.025, 0.88, iron);
  disc(b, 0.14, 0.115, 0.1, 0.085, 0.88, 0x694634);
  disc(b, 0.12, 0.01, 0.1, 0.145, 0.88, iron);
  for (let i = 0; i < 5; i++) disc(b, 0.015, 0.003, 0.1 + 0.075 * Math.cos(i * 3.8),
    0.154, 0.88 + 0.065 * Math.sin(i * 3.8), brass, 7);
  if (guitar) {
    disc(b, 0.10, 0.11, -0.49, 0.055, 0.95, iron);
    disc(b, 0.085, 0.06, -0.49, 0.14, 0.95, ivory);
    for (const [x, y, r] of [[-0.18, 1.02, 0.204], [0.04, 1.075, 0.155]]) {
      for (const [z, d, c] of [[0.232, 0.112, 0x76361a], [0.292, 0.013, 0xf0af59]]) {
        b.solid(new THREE.CylinderGeometry(r, r, d, 24).rotateX(Math.PI / 2).translate(x, y, z), c);
      }
    }
    b.solid(new THREE.CylinderGeometry(0.063, 0.063, 0.01, 16).rotateX(Math.PI / 2).translate(-0.02, 1.06, 0.30), iron);
    const neck = (w, h, d, x, z, tint) => b.solid(new THREE.BoxGeometry(w, h, d)
      .rotateZ(0.25).translate(x, 1.065 + x * 0.255, z), tint);
    neck(0.56, 0.065, 0.05, 0.37, 0.272, 0x4b3224);
    neck(0.16, 0.095, 0.05, 0.695, 0.268, oak);
    neck(0.03, 0.095, 0.018, -0.22, 0.30, iron);
    for (let i = 0; i < 11; i++) neck(0.005, 0.064, 0.004, 0.15 + i * 0.042, 0.30, brass);
    for (const h of [-0.014, 0, 0.014]) b.solid(new THREE.BoxGeometry(0.89, 0.002, 0.002)
      .rotateZ(0.25).translate(0.21, 1.12 + h, 0.311), ivory);
  }
  return b.mesh();
}
