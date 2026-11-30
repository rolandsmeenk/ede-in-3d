import * as THREE from 'three/webgpu';

let surveyRequest;

export function loadEdeRoofSurvey() {
  surveyRequest ??= fetch(new URL('../assets/ede-roof-survey/roof-survey-v1.json?v=20261128-brocacef', import.meta.url))
    .then(response => {
      if (!response.ok) throw new Error('HTTP ' + response.status);
      return response.json();
    })
    .then(data => {
      if (data.schema !== 'ede-roof-survey-v1' || !data.records || typeof data.records !== 'object') {
        throw new Error('Invalid Ede roof-survey data');
      }
      return data;
    })
    .catch(error => {
      surveyRequest = null;
      throw error;
    });
  return surveyRequest;
}

export function createSurveyedSolarGeometry(arrays, roofHeight, tint = 0x203943) {
  const positions = [], colors = [], uvs = [];
  const color = new THREE.Color(tint);
  for (const feature of arrays ?? []) {
    const outline = feature.outline_scene_xz_m;
    if (!Array.isArray(outline) || outline.length < 3 || (feature.confidence ?? 0) < 0.6) continue;
    const points = outline.map(([x, z]) => new THREE.Vector2(x, z));
    for (const triangle of THREE.ShapeUtils.triangulateShape(points, [])) {
      const [a, c, b] = triangle;
      for (const index of [a, b, c]) {
        const point = points[index];
        positions.push(point.x, roofHeight, point.y);
        uvs.push(point.x, -point.y);
        colors.push(color.r, color.g, color.b);
      }
    }
  }
  if (!positions.length) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('roofSurfaceStyle', new THREE.Float32BufferAttribute(new Float32Array(positions.length / 3 * 4), 4));
  geometry.computeVertexNormals();
  return geometry;
}

const RIDGE_TINTS = {
  'dark terracotta': 0x995840,
  'orange-red': 0xa95f40,
};

function planeRing(building, faceIndex) {
  const [roof, ...rings] = building.faces[faceIndex] ?? [];
  if (!roof) return null;
  return rings[0].map(index => building.points[index]);
}

function planeHeight(ring) {
  const [a, b, c] = ring;
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  if (Math.abs(ny) < 1e-4) return () => a[1];
  return (x, z) => a[1] - ((x - a[0]) * nx + (z - a[2]) * nz) / ny;
}

function insideXZ(ring, x, z) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, , az] = ring[i], [bx, , bz] = ring[j];
    if ((az > z) !== (bz > z) && x < (bx - ax) * (z - az) / (bz - az) + ax) inside = !inside;
  }
  return inside;
}

export function addRidgeCapStrips(batch, building, ridgeLines, { width = 0.16, minConfidence = 0.55 } = {}) {
  let count = 0;
  for (const ridge of ridgeLines ?? []) {
    const cap = ridge.cap_strip ?? ridge.capStrip;
    const tint = RIDGE_TINTS[cap?.tint];
    if (!tint || (cap.confidence ?? 0) < minConfidence) continue;
    const [a, b] = [ridge.start_xyz_m ?? ridge.start, ridge.end_xyz_m ?? ridge.end];
    const rings = (ridge.supporting_faces ?? ridge.supportingFaces).map(face => planeRing(building, face)).filter(Boolean);
    if (rings.length < 2 || !a || !b) continue;
    const dx = b[0] - a[0], dz = b[2] - a[2], length = Math.hypot(dx, dz);
    if (length < 0.15) continue;
    const px = -dz / length, pz = dx / length, half = width / 2;
    const point = (base, side) => {
      const x = base[0] + px * half * side, z = base[2] + pz * half * side;
      const ring = rings.find(candidate => insideXZ(candidate, x, z)) ?? rings[side < 0 ? 0 : 1];
      return [x, planeHeight(ring)(x, z) + 0.024, z];
    };
    batch.polygon([[point(a, -1), point(a, 1), point(b, 1), point(b, -1)]], tint,
      { material: 'tile', spacing: 0.24, strength: 0.5 });
    count++;
  }
  return count;
}

const ZONE_TINTS = {
  vegetation: 0x697955,
  gravel: 0x918d82,
  membrane: 0x5f5d58,
  paved_terrace: 0x9d9990,
  helipad: 0xc9c4b6,
};

export function addRoofSurfaceOverlays(batch, plane, { surfaceZones = [], markings = [] } = {}) {
  if (!plane || typeof plane.heightAt !== 'function') return 0;
  let count = 0;
  for (const feature of [...surfaceZones, ...markings]) {
    const outline = feature.outline_scene_xz_m ?? feature.outline;
    if (!Array.isArray(outline) || outline.length < 3 || (feature.confidence ?? 0) < 0.5) continue;
    const color = Number.isInteger(feature.colour_hex) ? feature.colour_hex
      : ZONE_TINTS[feature.type];
    if (!color) continue;
    const ring = outline.map(([x, z]) => [x, plane.heightAt(x, z) + 0.035, z]);
    batch.polygon([ring], color);
    count++;
  }
  return count;
}
