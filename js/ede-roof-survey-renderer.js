import * as THREE from 'three/webgpu';

let surveyRequest;

export function loadEdeRoofSurvey() {
  surveyRequest ??= fetch(new URL('../assets/ede-roof-survey/roof-survey-v1.json?v=20261201-frankeneng-roofs', import.meta.url))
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
  const color = new THREE.Color();
  for (const feature of arrays ?? []) {
    const outline = feature.outline_scene_xz_m;
    if (!Array.isArray(outline) || outline.length < 3 || (feature.confidence ?? 0) < 0.6) continue;
    color.setHex(feature.colour_hex ?? (feature.type === 'rooflight' ? 0xb7c5c6 : tint));
    const points = outline.map(([x, z]) => new THREE.Vector2(x, z));
    for (const triangle of THREE.ShapeUtils.triangulateShape(points, [])) {
      const [a, c, b] = triangle;
      for (const index of [a, b, c]) {
        const point = points[index];
        positions.push(point.x, feature.fitted_y_m?.[index] ?? roofHeight, point.y);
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

export function industrialRoofFeatures(record) {
  return record?.planes?.flatMap(plane => [...(plane.roof_windows ?? []), ...(plane.solar_panels ?? [])]) ?? [];
}

// Seat decorations on the loaded roof, including any height adjustment made by the stream.
export function fitSurveyedRoofFeatures(features, triangles, positions) {
  if (!features.length) return [];
  function heightAt(x, z) {
    let highest = null;
    for (const { a, b, c } of triangles) {
      const dx = x - positions[a], dz = z - positions[a + 2];
      const ux = positions[b] - positions[a], uz = positions[b + 2] - positions[a + 2];
      const vx = positions[c] - positions[a], vz = positions[c + 2] - positions[a + 2];
      const determinant = ux * vz - uz * vx;
      if (Math.abs(determinant) < 1e-5) continue;
      const u = (dx * vz - dz * vx) / determinant, v = (ux * dz - uz * dx) / determinant;
      if (u < -1e-5 || v < -1e-5 || u + v > 1.00001) continue;
      const y = (1 - u - v) * positions[a + 1] + u * positions[b + 1] + v * positions[c + 1];
      if (highest === null || y > highest) highest = y;
    }
    return highest;
  }
  const fitted = [];
  for (const feature of features) {
    const outline = feature.outline_scene_xz_m;
    if (!Array.isArray(outline) || outline.length < 3 || (feature.confidence ?? 0) < 0.6) continue;
    const levels = outline.map(([x, z]) => heightAt(x, z));
    if (levels.some(y => y === null)) continue;
    const centre = outline.reduce(([x, z], [a, b]) => [x + a / outline.length, z + b / outline.length], [0, 0]);
    const centreHeight = heightAt(...centre);
    if (centreHeight === null || Math.abs(centreHeight - levels.reduce((a, b) => a + b) / levels.length) > 0.12) continue;
    const onOnePlane = outline.every(([x, z], i) => {
      const j = (i + 1) % outline.length;
      const midpointHeight = heightAt((x + outline[j][0]) / 2, (z + outline[j][1]) / 2);
      return midpointHeight !== null && Math.abs(midpointHeight - (levels[i] + levels[j]) / 2) <= 0.12;
    });
    if (onOnePlane) fitted.push({ ...feature, fitted_y_m: levels.map(y => y + 0.055) });
  }
  return fitted;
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
  const [a] = ring;
  let nx = 0, ny = 0, nz = 0;
  for (let i = 1; i + 1 < ring.length; i++) {
    const b = ring[i], c = ring[i + 1];
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    nx += uy * vz - uz * vy;
    ny += uz * vx - ux * vz;
    nz += ux * vy - uy * vx;
  }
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
  solar_array: 0x304550,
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

export function addSurveyedRoofPlaneDetails(batch, building, plane) {
  const ring = planeRing(building, plane.face_index);
  if (!ring) return 0;
  const features = [...(plane.surface_zones ?? []), ...(plane.solar_panels ?? []), ...(plane.roof_windows ?? [])];
  const supported = features.filter(feature =>
    feature.outline_scene_xz_m?.every(([x, z]) => insideXZ(ring, x, z)));
  return addRoofSurfaceOverlays(batch, { heightAt: planeHeight(ring) }, {
    surfaceZones: supported,
    markings: plane.markings,
  });
}

export function withSurveyedRoof(building, survey) {
  if (!survey?.planes?.length) return building;
  const roofColors = { ...building.roofColors };
  const roofSurfaceStyles = { ...building.roofSurfaceStyles };
  for (const { face_index: face, material, corrugation } of survey.planes) {
    if (!building.faces[face]?.[0]) continue;
    if (Number.isInteger(material?.colour_hex)) roofColors[face] = material.colour_hex;
    if (material?.type === 'corrugated_sheet' && corrugation?.direction_scene_xz) {
      roofSurfaceStyles[face] = { corrugation: {
        directionXZ: corrugation.direction_scene_xz, spacing: corrugation.spacing_m, strength: 0.6,
      } };
    }
  }
  return { ...building, roofColors, roofSurfaceStyles, addRoofDetails(batch) {
    for (const plane of survey.planes) addSurveyedRoofPlaneDetails(batch, building, plane);
  } };
}
