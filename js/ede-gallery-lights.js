import * as THREE from 'three/webgpu';
import { attribute, color, float, length, mix, positionView, smoothstep, vec2 } from 'three/tsl';
import { cityUniforms, transparentEffectMRT } from './tsl-materials.js';
import { surveyOpeningFits } from './ede-survey-landmark.js';

// One additive mesh per block. The wash follows the actual wall and deck,
// so hundreds of small fittings do not compete for street-light slots.
export class GalleryLights {
  positions = [];
  coordinates = [];
  indices = [];
  count = 0;

  quad(a, b, c, d, type) {
    const first = this.positions.length / 3;
    this.positions.push(...a, ...b, ...c, ...d);
    const power = 0.84 + ((this.count * 37) % 17) * 0.016;
    this.coordinates.push(-1, 0, type, power, 1, 0, type, power, 1, 1, type, power, -1, 1, type, power);
    this.indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
  }

  // Use bulkheads above entrances on shallow façades. A covered deck
  // can instead carry a fitting under the slab, in front of the glazing.
  add(wall, u, floor, ceiling, { back = 0, depth = 0, span = 3.8, covered = false } = {}) {
    const half = Math.min(span / 2, u - 0.06, wall.width - u - 0.06);
    if (half < 0.45 || ceiling - floor < 1.8 ||
        (wall.rings && !surveyOpeningFits(wall, u - half, u + half, floor + 0.04, ceiling - 0.02))) return;
    const { point, trim } = wall;
    const y = ceiling - (covered ? 0.065 : 0.15);
    const front = back + (covered ? depth * 0.58 : 0.16);
    const at = (x, height, offset) => point(u + x, height, offset);
    const corners = (w, low, high, offset) => [at(-w, low, offset), at(w, low, offset),
      at(w, high, offset), at(-w, high, offset)];
    const housing = corners(0.26, y - 0.067, y + 0.065, front);
    const rear = corners(0.26, y - 0.067, y + 0.065, covered ? front - 0.18 : back);
    trim.quad(...housing, 0x585856);
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      trim.quad(housing[i], rear[i], rear[j], housing[j], i ? 0x666560 : 0xd8d5c7);
    }
    trim.quad(...corners(0.225, y - 0.067, y + 0.032, front + 0.006), 0xe7e5d8);
    this.quad(...corners(0.23, y - 0.078, y + 0.037, front + 0.024), 2);
    this.quad(at(-0.23, y - 0.078, front + 0.024), at(0.23, y - 0.078, front + 0.024),
      at(0.23, y - 0.078, front - 0.13), at(-0.23, y - 0.078, front - 0.13), 2);
    const surface = back + 0.06;
    this.quad(...corners(half, floor, ceiling, surface), 0);
    if (depth > 0) {
      this.quad(at(-half, floor, surface), at(half, floor, surface),
        at(half, floor, back + depth), at(-half, floor, back + depth), 1);
    }
    this.count++;
  }

  attach(model) {
    if (!this.count) return;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('galleryLight', new THREE.Float32BufferAttribute(this.coordinates, 4));
    geometry.setIndex(this.indices);
    const material = new THREE.MeshBasicNodeMaterial({ transparent: true, blending: THREE.AdditiveBlending,
      depthWrite: false, fog: false, side: THREE.DoubleSide });
    material.forceSinglePass = true;
    material.mrtNode = transparentEffectMRT;
    const p = attribute('galleryLight', 'vec4');
    const down = p.y.oneMinus();
    const edge = smoothstep(0, 1, p.x.abs()).oneMinus();
    const beam = smoothstep(0, mix(0.45, 1, down), p.x.abs()).oneMinus();
    const halo = smoothstep(0, 0.29, length(vec2(p.x, down.sub(0.06)))).oneMinus();
    const wall = beam.mul(p.y.mul(0.092).add(0.032)).add(halo.mul(halo).mul(0.29));
    const deck = edge.mul(0.10);
    const emission = p.z.greaterThan(1.5).select(float(2.6), p.z.greaterThan(0.5).select(deck, wall));
    const fade = smoothstep(150, 220, positionView.z.negate()).oneMinus();
    material.colorNode = color(0xffebce).mul(emission).mul(p.w).mul(cityUniforms.uFacadeLights.y).mul(fade);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = 'Gallery lamps';
    mesh.userData.lampCount = this.count;
    mesh.userData.nearDetail = 220;
    mesh.userData.snow = false;
    model.add(mesh);
  }
}
