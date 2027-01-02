import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { GEO } from './nyc-geodata.js';
import { WGS84_A, projectEcefToScene, projectBagMesh } from './bag3d-projection.js';
import { createBagWorker } from './bag3d-worker-client.js';
import { matchBagCoverage } from './bag3d-coverage.js';
import { loadBagBoundaryOwnership } from './ede-bag-exterior.js';
import { playableBoundsCovered, playableBoundsOverlap } from './ede-playable-boundary.js';
import { BLOCKS } from './city-config.js';
import { polygonContains } from './building-collision.js';
import { terrainHeightAt } from './terrain.js';
import { buildingPassageCuts } from './ede-grade.js';
import { landmarkBagExclusions, landmarkBuildingCuts } from './ede-landmark-sites.js';
import { getAerialColors, sampleGroundColor, sampleRoofColor } from './aerial-colors.js';
import { applyBagFacadeChunks, loadEdeFacades, meshBagFacadeFeatures, readBagFacadeFeatures, readBagBuildYears } from './ede-facades.js';
import { buildFacadeMaskAtlasIncrementally, createFacadeMaskTextures, createBagFacadeMaterial, createFacadeSurfaceTexture, projectFacadeUv } from './ede-facade-material.js';
import { EDE_BUILDING_BASES } from './ede-building-bases.js';
import { edeFacadeAt, isEdeShed } from './ede-neighbourhood-facades.js';
import { fallbackHouseUnits, planHouseDoors } from './ede-house-doors.js';
import { nearestEdeRoad } from './ede-geometry.js';
import { windowLightKey } from './ede-window-lights.js';
import { edeRoofProfileAt, edeRoofProfileCandidatesAt, loadEdeRoofProfiles } from './ede-roof-profiles.js';
import { createSurveyedSolarGeometry, fitSurveyedRoofFeatures, industrialRoofFeatures } from './ede-roof-survey-renderer.js';

export { projectEcefToScene };

// 3D BAG (LoD 2.2) 3D Tiles: real building volumes with roof shapes for the Netherlands.
// https://3dbag.nl — LoD 2.2 tile bounds are ECEF boxes and content is glTF.
const BAG_BASE = 'https://3dbag.fsn1.your-objectstorage.com/v20250903/cesium3dtiles/lod22/';
const BASES_BY_TILE = new Map();
for (const record of EDE_BUILDING_BASES) {
  const url = BAG_BASE + record.tile;
  if (!BASES_BY_TILE.has(url)) BASES_BY_TILE.set(url, new Map());
  BASES_BY_TILE.get(url).set(record.bagId, record);
}
const AFF = GEO.ede.meta.lonLatAffine;
const [MIN_X, MIN_Z, MAX_X, MAX_Z] = GEO.ede.meta.bounds;

const projectBagVertex = point => projectEcefToScene(AFF, point);

export function gltfToEcefMatrix(tileToEcef) {
  // glTF y-up becomes 3D Tiles z-up before the tile hierarchy transform.
  const yUp = new THREE.Matrix4().set(
    1, 0, 0, 0,
    0, 0, -1, 0,
    0, 1, 0, 0,
    0, 0, 0, 1
  );
  return new THREE.Matrix4().multiplyMatrices(tileToEcef, yUp);
}

export function boxLocalBounds(box, tileToEcef) {
  const bounds = new THREE.Box3(), corner = new THREE.Vector3();
  for (const a of [-1, 1]) for (const b of [-1, 1]) for (const c of [-1, 1]) {
    corner.set(
      box[0] + a * box[3] + b * box[6] + c * box[9],
      box[1] + a * box[4] + b * box[7] + c * box[10],
      box[2] + a * box[5] + b * box[8] + c * box[11]
    ).applyMatrix4(tileToEcef);
    bounds.expandByPoint(projectBagVertex(corner));
  }
  return bounds;
}

function terrainCullingBounds(bounds) {
  const { min, max } = bounds;
  const relief = max.y - min.y;
  let groundLow = Infinity, groundHigh = -Infinity;
  for (const x of [min.x, (min.x + max.x) / 2, max.x]) {
    for (const z of [min.z, (min.z + max.z) / 2, max.z]) {
      const y = terrainHeightAt(x, z);
      groundLow = Math.min(groundLow, y);
      groundHigh = Math.max(groundHigh, y);
    }
  }
  // Culling precedes per-building seating. Leave room for unsampled slopes and corrected bases.
  min.y = groundLow - 24;
  max.y = groundHigh + relief + 24;
  return bounds;
}

// Transform accumulation crosses external tilesets, whose URIs resolve from their own catalogue.
async function selectTileRecords({ minX = MIN_X, maxX = MAX_X, minZ = MIN_Z, maxZ = MAX_Z, margin = 60, fetchJson,
  boundary = false } = {}) {
  const getJson = fetchJson || (async url => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${url}: ${response.status}`);
    return response.json();
  });
  const tiles = [], pending = [];
  const visit = (node, baseUrl, parent) => {
    if (!node.boundingVolume?.box) return;
    const transform = node.transform ? parent.clone().multiply(new THREE.Matrix4().fromArray(node.transform)) : parent;
    const bounds = boxLocalBounds(node.boundingVolume.box, transform);
    // The projection is nonlinear. Allow for bowing between corners of large parent boxes.
    const pad = ((bounds.max.x - bounds.min.x) ** 2 + (bounds.max.z - bounds.min.z) ** 2) / WGS84_A;
    if (bounds.max.x + pad < minX - margin || bounds.min.x - pad > maxX + margin
        || bounds.max.z + pad < minZ - margin || bounds.min.z - pad > maxZ + margin) return;
    if (boundary && !playableBoundsOverlap(bounds.min.x - pad, bounds.min.z - pad, bounds.max.x + pad, bounds.max.z + pad)) return;
    if (node.children?.length) {
      for (const child of node.children) visit(child, baseUrl, transform);
      return;
    }
    if (!node.content?.uri) return;
    const url = new URL(node.content.uri, baseUrl);
    if (url.pathname.endsWith('.json')) pending.push({ url: url.href, transform });
    else tiles.push({ url: url.href, bounds: terrainCullingBounds(bounds), transform });
  };
  const root = BAG_BASE + 'tileset.json';
  visit((await getJson(root)).root, root, new THREE.Matrix4());
  while (pending.length) {
    await Promise.all(pending.splice(0, 4).map(async ({ url, transform }) => {
      visit((await getJson(url)).root, url, transform);
    }));
  }
  return tiles;
}

export { selectTileRecords };

function outsidePassage(polygon, planes) {
  const fragments = [];
  let inside = polygon;
  for (const [nx, ny, nz, c] of planes) {
    const inner = [], outer = [];
    let a = inside.at(-1), da = nx * a.x + ny * a.y + nz * a.z - c;
    for (const b of inside) {
      const db = nx * b.x + ny * b.y + nz * b.z - c;
      if ((da >= 0) !== (db >= 0)) {
        const t = da / (da - db);
        const p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t,
          weights: a.weights.map((weight, i) => weight + (b.weights[i] - weight) * t) };
        inner.push(p);
        outer.push(p);
      }
      (db >= 0 ? inner : outer).push(b);
      a = b;
      da = db;
    }
    if (inner.length < 3) return [polygon];
    if (outer.length >= 3) fragments.push(outer);
    inside = inner;
  }
  return fragments;
}

export function carveBagBuildingPassages(geometry, options) {
  finishBagWork(carveBagPassageChunks(geometry, options));
}

function* carveBagPassageChunks(geometry, { removeLandmarks = true, customCuts } = {}) {
  const { position } = geometry.attributes;
  const { index, boundingBox: { min, max } } = geometry;
  const pad = 0.45;
  const bounds = { minX: min.x - pad, maxX: max.x + pad, minZ: min.z - pad, maxZ: max.z + pad };
  const cuts = customCuts ? [...customCuts] : [...buildingPassageCuts(bounds)]
    .map(cut => ({
      ...cut, planes: [
        ...cut.planes.map(([nx, nz, c]) => [nx, 0, nz, c - pad * Math.hypot(nx, nz)]),
        [cut.ux * cut.slope, -1, cut.uz * cut.slope, -cut.roofAt(0, 0)],
        ...(cut.openingBaseAt ? [[-cut.ux * cut.slope, 1, -cut.uz * cut.slope, cut.openingBaseAt(0, 0)]] : [])
      ]
    }));
  if (removeLandmarks) cuts.push(...landmarkBuildingCuts(bounds));
  if (!cuts.length) return;
  const attributes = Object.entries(geometry.attributes).map(([name, attribute]) => ({ name, attribute, extra: [] }));
  let nextVertex = position.count, edited = false;
  const indexOut = [];
  for (let i = 0; i < (index?.count ?? position.count); i += 3) {
    if (i % 768 === 0) yield;
    const vertices = index ? [index.getX(i), index.getX(i + 1), index.getX(i + 2)] : [i, i + 1, i + 2];
    const [ax, bx, cx] = vertices.map(j => position.getX(j)), [az, bz, cz] = vertices.map(j => position.getZ(j));
    const minX = Math.min(ax, bx, cx), maxX = Math.max(ax, bx, cx);
    const minZ = Math.min(az, bz, cz), maxZ = Math.max(az, bz, cz);
    const nearby = cuts.filter(cut => minX <= cut.maxX + pad && maxX >= cut.minX - pad &&
      minZ <= cut.maxZ + pad && maxZ >= cut.minZ - pad);
    if (!nearby.length) {
      indexOut.push(...vertices);
      continue;
    }
    const original = vertices.map((vertex, j) => ({
      x: position.getX(vertex), y: position.getY(vertex), z: position.getZ(vertex),
      vertex, weights: [Number(j === 0), Number(j === 1), Number(j === 2)]
    }));
    let fragments = [original];
    for (const cut of nearby) fragments = fragments.flatMap(fragment => outsidePassage(fragment, cut.planes));
    if (fragments.length !== 1 || fragments[0] !== original) edited = true;
    for (const fragment of fragments) {
      const indices = fragment.map(p => {
        if (p.vertex !== undefined) return p.vertex;
        for (const { attribute: { array, itemSize }, extra } of attributes) {
          for (let k = 0; k < itemSize; k++) {
            extra.push(p.weights.reduce((value, weight, j) => value + weight * array[vertices[j] * itemSize + k], 0));
          }
        }
        return nextVertex++;
      });
      for (let j = 1; j + 1 < indices.length; j++) indexOut.push(indices[0], indices[j], indices[j + 1]);
    }
  }
  if (!edited) return;
  geometry.setIndex(indexOut);
  for (const { name, attribute: { array, itemSize, normalized }, extra } of attributes) {
    const expanded = new array.constructor(array.length + extra.length);
    expanded.set(array);
    expanded.set(extra, array.length);
    geometry.setAttribute(name, new THREE.BufferAttribute(expanded, itemSize, normalized));
  }
}

const ROOF_CELL = 64;
let mappedRoofs;

function mappedRoofIndex() {
  const cells = new Map();
  for (const block of BLOCKS) {
    if (block.park || !block.osmId) continue;
    const footprint = { ...block, outer: block.poly };
    for (let x = Math.floor(block.minX / ROOF_CELL); x <= Math.floor(block.maxX / ROOF_CELL); x++) {
      for (let z = Math.floor(block.minZ / ROOF_CELL); z <= Math.floor(block.maxZ / ROOF_CELL); z++) {
        const key = `${x}/${z}`;
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(footprint);
      }
    }
  }
  return cells;
}

function mappedRoofAt(x, z, bounds) {
  const cell = mappedRoofs.get(`${Math.floor(x / ROOF_CELL)}/${Math.floor(z / ROOF_CELL)}`);
  let match;
  for (const roof of cell || []) {
    if (x < roof.minX || x > roof.maxX || z < roof.minZ || z > roof.maxZ) continue;
    if ((!match || roof.area < match.area) && polygonContains(roof, x, z)) match = roof;
  }
  // The centre of an L-shaped block or courtyard can miss the footprint.
  // Recover its use only when every side agrees within half a metre.
  if (!match && bounds) return cell?.find(roof =>
    Math.abs(roof.minX - bounds.minX) <= 0.5 && Math.abs(roof.maxX - bounds.maxX) <= 0.5 &&
    Math.abs(roof.minZ - bounds.minZ) <= 0.5 && Math.abs(roof.maxZ - bounds.maxZ) <= 0.5);
  return match;
}

// Index the lower outlines of the actual BAG features, including adjoining pands
// carried by the same OSM terrace outline. A ray crossing uses closed ground walls
// without assuming a rectangular footprint or a single convex ring.
function* groundWallIndex(facades, positions, heights) {
  const cells = new Map();
  if (![...facades.values()].some(facade => facade.units?.length)) return;
  let built = 0;
  for (const facade of facades.values()) {
    if ((built++ & 63) === 0) yield;
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    facade.groundWalls = [];
    for (const wall of facade.planes.values()) {
      if (wall.max - wall.min < 0.1) continue;
      const { nx, nz, offset, min, max } = wall;
      const x = facade.x + nx * offset, z = facade.z + nz * offset;
      wall.ax = x + nz * min; wall.az = z - nx * min;
      wall.bx = x + nz * max; wall.bz = z - nx * max;
      // Quantized BAG triangles can put the upper copy of a corner on the
      // adjacent plane. At a stepped façade this can be the bottom of an upper
      // storey. Recover those eaves from the same pand at the same physical corner.
      const recoverLeft = wall.leftTop <= wall.bottom + 0.15, recoverRight = wall.rightTop <= wall.bottom + 0.15;
      if (facade.upperVertices?.length && (recoverLeft || recoverRight)) {
        for (const i of facade.upperVertices) {
          const px = positions[i * 3], pz = positions[i * 3 + 2];
          if (recoverLeft && (px - wall.ax) ** 2 + (pz - wall.az) ** 2 <= 0.3 ** 2)
            wall.leftTop = Math.max(wall.leftTop, heights[i]);
          if (recoverRight && (px - wall.bx) ** 2 + (pz - wall.bz) ** 2 <= 0.3 ** 2)
            wall.rightTop = Math.max(wall.rightTop, heights[i]);
        }
      }
      if (wall.bottom > 0.3) continue;
      if (max - min >= 1.7) wall.bays = Math.max(1, Math.round((max - min) / wall.spacing));
      minX = Math.min(minX, wall.ax, wall.bx); maxX = Math.max(maxX, wall.ax, wall.bx);
      minZ = Math.min(minZ, wall.az, wall.bz); maxZ = Math.max(maxZ, wall.az, wall.bz);
      facade.groundWalls.push(wall);
    }
    facade.groundBounds = { minX, minZ, maxX, maxZ };
    for (let x = Math.floor(minX / 16); x <= Math.floor(maxX / 16); x++) {
      for (let z = Math.floor(minZ / 16); z <= Math.floor(maxZ / 16); z++) {
        const key = x + '/' + z;
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(facade);
      }
    }
  }
  return { blocked(owner, x, z) {
    for (const facade of cells.get(Math.floor(x / 16) + '/' + Math.floor(z / 16)) ?? []) {
      const { minX, minZ, maxX, maxZ } = facade.groundBounds;
      if (facade === owner || x < minX || x > maxX || z < minZ || z > maxZ) continue;
      let inside = false;
      for (const { ax, az, bx, bz } of facade.groundWalls) {
        if ((az > z) !== (bz > z) && x < (bx - ax) * (z - az) / (bz - az) + ax) inside = !inside;
      }
      if (inside) return true;
    }
    return false;
  } };
}

function protectedDoorWall(plane, surveys) {
  if (!surveys?.length) return false;
  return surveys.some(wall => {
    if (wall.baseOffset > 0.45 || !(wall.wallType === 'shared' || wall.motorway || wall.a12 || wall.rail ||
        wall.status === 'observed' && wall.layoutMeasured !== false)) return false;
    const dx = wall.b[0] - wall.a[0], dz = wall.b[1] - wall.a[1], width = Math.hypot(dx, dz);
    if (!width || (-dz * plane.nx + dx * plane.nz) / width < 0.9) return false;
    const x = wall.a[0] - plane.ax, z = wall.a[1] - plane.az;
    if (Math.abs(x * plane.nx + z * plane.nz) > 0.5) return false;
    const start = x * plane.nz - z * plane.nx;
    const end = start + dx * plane.nz - dz * plane.nx;
    return Math.min(end, plane.max - plane.min) - Math.max(start, 0) > 0.65;
  });
}

function unitsWithSurveyedDoors(units, surveys) {
  if (!surveys?.length) return units;
  const result = units.map(unit => ({ ...unit }));
  for (const wall of surveys) {
    if (wall.status !== 'observed' || wall.wallType === 'shared' || wall.baseOffset > 0.45) continue;
    const dx = wall.b[0] - wall.a[0], dz = wall.b[1] - wall.a[1], width = Math.hypot(dx, dz);
    if (!width) continue;
    const garden = wall.wallType === 'rear';
    const flag = garden ? 'hasGardenDoor' : 'hasFrontDoor';
    for (const opening of wall.openings) {
      if (opening.kind !== 'door' || opening.y > 0.45) continue;
      const along = (opening.x + opening.width / 2) / width;
      const x = wall.a[0] + dx * along, z = wall.a[1] + dz * along;
      let owner, distance = Infinity;
      for (const unit of result) {
        const d = (unit.x - x) ** 2 + (unit.z - z) ** 2;
        if (!unit[flag] && d < distance) { owner = unit; distance = d; }
      }
      if (!owner) continue;
      owner[flag] = true;
      if (!garden) owner.frontDirection = { x: -dz / width, z: dx / width };
    }
  }
  return result;
}

const ROOF_WEIGHTS = [[1 / 3, 1 / 3, 1 / 3], [0.5, 0.25, 0.25], [0.25, 0.5, 0.25], [0.25, 0.25, 0.5]];
const roofLuminance = ([r, g, b]) => r * 0.2126 + g * 0.7152 + b * 0.0722;

function estimateRoofColor(triangles, positions) {
  const votes = new Map(), points = [];
  let total = 0;
  // Larger projected triangles give cleaner interior samples than thin roof details.
  for (const { a, b, c, area } of [...triangles].sort((p, q) => q.area - p.area).slice(0, 8)) {
    const x0 = positions[a], z0 = positions[a + 2];
    const x1 = positions[b], z1 = positions[b + 2];
    const x2 = positions[c], z2 = positions[c + 2];
    total += area;
    const widestEdge = Math.max(Math.hypot(x1 - x0, z1 - z0), Math.hypot(x2 - x1, z2 - z1), Math.hypot(x0 - x2, z0 - z2));
    for (const [u, v, w] of ROOF_WEIGHTS) {
      const x = u * x0 + v * x1 + w * x2, z = u * z0 + v * z1 + w * z2;
      const id = mappedRoofAt(x, z)?.osmId;
      if (id !== undefined) votes.set(id, (votes.get(id) || 0) + area / ROOF_WEIGHTS.length);
      if (area / widestEdge >= 1.5) points.push([x, z]);
    }
  }
  const tint = [0, 0, 0];
  for (const [id, vote] of votes) {
    if (vote > total * 0.5 && sampleRoofColor(id, tint)) return tint;
  }
  const samples = [];
  for (const [x, z] of points) {
    if (sampleGroundColor(x, z, tint)) samples.push([...tint]);
  }
  if (samples.length < 3) return null;
  samples.sort((p, q) => roofLuminance(p) - roofLuminance(q));
  return samples[Math.floor((samples.length - 1) * 0.65)];
}

function linearColor(hex) {
  if (typeof hex !== 'string' || !/^#[a-f0-9]{6}$/i.test(hex)) return null;
  return new THREE.Color(hex).toArray();
}

function* colorBagRoofs(geometry, featureIds, roofColors, roofProfiles, useAerial, roofSurveys) {
  const { position, buildingHeight } = geometry.attributes;
  const positions = position.array, heights = buildingHeight.array;
  const index = geometry.index;
  const count = index?.count ?? position.count;
  const uses = index && new Uint8Array(position.count);
  const roofs = new Map();
  for (let i = 0; i + 2 < count; i += 3) {
    if (i % 1536 === 0) yield;
    const ia = index ? index.getX(i) : i, ib = index ? index.getX(i + 1) : i + 1, ic = index ? index.getX(i + 2) : i + 2;
    const a = ia * 3, b = ib * 3, c = ic * 3;
    const ux = positions[b] - positions[a], uy = heights[ib] - heights[ia], uz = positions[b + 2] - positions[a + 2];
    const vx = positions[c] - positions[a], vy = heights[ic] - heights[ia], vz = positions[c + 2] - positions[a + 2];
    const area = uz * vx - ux * vz;
    const crossX = uy * vz - uz * vy, crossZ = ux * vy - uy * vx;
    const horizontalNormal = Math.hypot(crossX, crossZ);
    const id = Math.round(featureIds.getX(ia));
    const roof = area > 0.35 * Math.hypot(horizontalNormal, area)
      && Math.max(heights[ia], heights[ib], heights[ic]) > 0.25
      && id === Math.round(featureIds.getX(ib)) && id === Math.round(featureIds.getX(ic));
    const profile = roofProfiles.get(id);
    const review = roofSurveys?.get(id)?.roof_render;
    const pitch = roof && (profile || review) ? Math.atan2(horizontalNormal, area) * 180 / Math.PI : 0;
    const surveyed = roof && review && pitch >= review.minimum_pitch_degrees && pitch <= review.maximum_pitch_degrees
      && Math.max(heights[ia], heights[ib], heights[ic]) <= (review.maximum_height_m ?? Infinity);
    const compatible = profile && pitch >= profile.scope.minimum_pitch_degrees && pitch <= profile.scope.maximum_pitch_degrees;
    const tile = roof && !compatible && !profile?.townTint && roofColors.has(id) && horizontalNormal > area * 0.25;
    const kind = surveyed ? 8 : tile ? 4 : roof ? 1 : 2;
    if (uses) {
      uses[ia] |= kind; uses[ib] |= kind; uses[ic] |= kind;
    }
    if (!roof) continue;
    if (!roofs.has(id)) roofs.set(id, []);
    let profileStyle;
    const style = surveyed ? review : compatible ? profile : null;
    if (style) {
      const normalLength = Math.hypot(horizontalNormal, area);
      const directionX = crossX * Math.sign(area) / normalLength;
      const directionZ = crossZ * Math.sign(area) / normalLength;
      const normalY = Math.abs(area) / normalLength;
      if (style.pattern === 'tile_courses' && horizontalNormal > 0) {
        const axisLength = Math.hypot(directionX, directionZ);
        const axisX = directionX / axisLength, axisZ = directionZ / axisLength;
        const slope = (directionX * axisX + directionZ * axisZ) / Math.max(normalY, 1e-4);
        const spacing = style.course_spacing_m / Math.sqrt(1 + slope * slope);
        profileStyle = [1, axisX / spacing, axisZ / spacing, style.strength];
      } else if (style.pattern === 'corrugated_sheet' && style.rib_direction_xz) {
        const [ribX, ribZ] = style.rib_direction_xz;
        const axisLength = Math.hypot(ribX, ribZ);
        const axisX = -ribZ / axisLength, axisZ = ribX / axisLength;
        const slope = (directionX * axisX + directionZ * axisZ) / Math.max(normalY, 1e-4);
        const spacing = style.rib_spacing_m / Math.sqrt(1 + slope * slope);
        profileStyle = [2, axisX / spacing, axisZ / spacing, style.strength];
      }
    }
    const profileTint = profile?.townTint ?? (compatible ? profile.fallback_colour_hex : null);
    roofs.get(id).push({ i, a, b, c, area, kind, profileStyle, profileTint });
  }
  const colors = geometry.attributes.color.array;
  const profileStyles = new Float32Array(position.count * 4);
  geometry.setAttribute('roofSurfaceStyle', new THREE.BufferAttribute(profileStyles, 4));
  const splits = new Map();
  let roofIndices;
  const appliedProfiles = new Map();
  const decorations = [];
  const fallbackColor = new THREE.Color();
  for (const [id, triangles] of roofs) {
    yield;
    const survey = roofSurveys?.get(id);
    if (survey?.townFeatures) decorations.push(...fitSurveyedRoofFeatures(survey.townFeatures, triangles, positions));
    const surveyTint = survey?.roof_render && fallbackColor.setHex(survey.roof_render.colour_hex).toArray();
    if (survey?.roof_render) decorations.push(...fitSurveyedRoofFeatures(industrialRoofFeatures(survey),
      triangles.filter(triangle => triangle.kind === 8), positions));
    const aerialTint = useAerial && !roofProfiles.get(id)?.townTint && triangles.some(triangle => triangle.kind === 1)
      ? estimateRoofColor(triangles, positions) : null;
    for (const { i, a, b, c, kind, profileStyle, profileTint } of triangles) {
      const tint = kind === 8 ? surveyTint : kind === 4 ? roofColors.get(id)
        : aerialTint ?? (profileTint ? fallbackColor.setHex(profileTint).toArray() : null);
      if (!tint && !profileStyle) continue;
      if (kind !== 8 && (profileStyle || profileTint)) appliedProfiles.set(id, (appliedProfiles.get(id) ?? 0) + 1);
      const vertices = [a / 3, b / 3, c / 3];
      for (let corner = 0; corner < 3; corner++) {
        const vertex = vertices[corner];
        if (uses && (uses[vertex] !== kind || profileStyle)) {
          roofIndices ??= Uint32Array.from(index.array);
          const styleKey = profileStyle ? profileStyle.map(value => value.toFixed(4)).join(',') : 'plain';
          const key = vertex + '/' + kind + '/' + styleKey;
          if (!splits.has(key)) splits.set(key, {
            source: vertex, vertex: position.count + splits.size, tint, profileStyle,
          });
          roofIndices[i + corner] = splits.get(key).vertex;
        } else {
          if (tint) colors.set(tint, vertex * 3);
          if (profileStyle) profileStyles.set(profileStyle, vertex * 4);
        }
      }
    }
  }
  geometry.userData.roofProfileApplications = [...appliedProfiles].map(([id, triangleCount]) => ({ id, triangleCount }));
  if (decorations.length) geometry.userData.surveyedRoofDecorations = decorations;
  if (roofIndices) {
    const vertexCount = position.count + splits.size;
    for (const [name, { array, itemSize, normalized }] of Object.entries(geometry.attributes)) {
      yield;
      const expanded = new array.constructor(vertexCount * itemSize);
      expanded.set(array);
      for (const { source, vertex, tint, profileStyle } of splits.values()) {
        const values = name === 'color' && tint ? tint
          : name === 'roofSurfaceStyle' && profileStyle ? profileStyle
            : array.subarray(source * itemSize, (source + 1) * itemSize);
        expanded.set(values, vertex * itemSize);
      }
      geometry.setAttribute(name, new THREE.BufferAttribute(expanded, itemSize, normalized));
    }
    geometry.setIndex(new THREE.BufferAttribute(vertexCount > 65536 ? roofIndices : Uint16Array.from(roofIndices), 1));
  }
  return geometry;
}

function* inferBagRoofShapes(position, featureIds, index, positions, baseByBuilding, candidates) {
  const directions = new Map();
  const triangleCount = index?.count ?? position.count;
  for (let i = 0; i + 2 < triangleCount; i += 3) {
    if (i % 1536 === 0) yield;
    const ia = index ? index.getX(i) : i;
    const ib = index ? index.getX(i + 1) : i + 1;
    const ic = index ? index.getX(i + 2) : i + 2;
    const seed = Math.round(featureIds.getX(ia));
    if (!candidates.has(seed) || Math.round(featureIds.getX(ib)) !== seed || Math.round(featureIds.getX(ic)) !== seed) continue;
    const a = ia * 3, b = ib * 3, c = ic * 3;
    const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2];
    const vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1], vz = positions[c + 2] - positions[a + 2];
    const area = uz * vx - ux * vz;
    const crossX = uy * vz - uz * vy, crossZ = ux * vy - uy * vx;
    const horizontal = Math.hypot(crossX, crossZ), normalLength = Math.hypot(horizontal, area);
    const pitch = Math.atan2(horizontal, Math.abs(area)) * 180 / Math.PI;
    const ground = baseByBuilding.get(seed);
    const high = Math.max(positions[a + 1] - ground, positions[b + 1] - ground, positions[c + 1] - ground);
    if (!(area > 0.35 * normalLength && high > 0.25)) continue;
    if (!directions.has(seed)) directions.set(seed, { angles: [], steep: false });
    const shape = directions.get(seed);
    shape.steep ||= pitch > 12;
    if (pitch < 18 || pitch > 80) continue;
    const angle = Math.atan2(crossZ, crossX);
    const known = shape.angles;
    if (!known.some(existing => Math.abs(Math.atan2(Math.sin(existing - angle), Math.cos(existing - angle))) < 0.25)) {
      known.push(angle);
    }
  }
  return new Map([...directions].map(([seed, { angles, steep }]) => {
    const opposing = angles.length === 2 && Math.cos(angles[0] - angles[1]) < -0.94;
    const shape = !steep ? 'flat' : opposing ? 'gabled' : angles.length >= 3 && angles.length <= 5 ? 'hipped' : null;
    return [seed, shape];
  }));
}

function* correctedBagBases(gltf, matrix, tables, meshes, project, prepared) {
  const byMesh = new Map(), rawById = new Map(), projected = new Map();
  const point = new THREE.Vector3();
  for (const o of meshes) {
    const matches = meshBagFacadeFeatures(gltf, o, tables);
    const { position, _feature_id_0: featureIds } = o.geometry.attributes;
    if (!matches?.size || !featureIds) continue;
    const full = new THREE.Matrix4().multiplyMatrices(matrix, o.matrixWorld);
    const found = new Map();
    const ready = prepared?.get(o)?.positions;
    const positions = ready ?? new Float32Array(position.count * 3);
    for (let i = 0; i < position.count; i++) {
      if ((i & 1023) === 0) yield;
      if (!ready) {
        point.fromBufferAttribute(position, i).applyMatrix4(full);
        if (project) project(point);
        positions[i * 3] = point.x; positions[i * 3 + 1] = point.y; positions[i * 3 + 2] = point.z;
      }
      const seed = Math.round(featureIds.getX(i));
      const record = matches.get(seed);
      if (!record) continue;
      found.set(seed, record);
      rawById.set(record.bagId, Math.min(rawById.get(record.bagId) ?? Infinity, positions[i * 3 + 1]));
    }
    projected.set(o, positions);
    if (found.size) byMesh.set(o, found);
  }
  for (const table of tables) for (const { bagId } of table.values()) {
    if (!rawById.has(bagId)) throw new Error(`Building elevation feature ${bagId} has no BAG geometry`);
  }
  return { byMesh, rawById, projected };
}

// Bakes a loaded tile into one engine-space mesh geometry with per-building colour variation.
export function bakeTile(...args) {
  return finishBagWork(bakeTileChunks(...args));
}

function* bakeTileChunks(gltf, matrix, tables, atlas, baseTables, exclusions, yearTables, roofProfileData,
  project, limitToMunicipality, ownershipTables, prepared, roofSurveyTables, houseUnitTables, yardTables, housingTables) {
  const geometries = [];
  const useAerial = getAerialColors();
  mappedRoofs ??= mappedRoofIndex();
  gltf.scene.updateMatrixWorld(true);
  const meshes = [];
  gltf.scene.traverse(object => { if (object.isMesh) meshes.push(object); });
  // Give all primitives of a BAG building a common source bottom before shifting its base.
  const bases = baseTables && (yield* correctedBagBases(gltf, matrix, baseTables, meshes, project, prepared));
  let completed = false;
  try {
    for (const o of meshes) {
      const facadeFeatures = tables && meshBagFacadeFeatures(gltf, o, tables);
      const houseUnits = houseUnitTables && meshBagFacadeFeatures(gltf, o, houseUnitTables);
      const housing = housingTables && meshBagFacadeFeatures(gltf, o, housingTables);
      const yardRoles = yardTables && meshBagFacadeFeatures(gltf, o, yardTables);
      const roofSurveys = roofSurveyTables && meshBagFacadeFeatures(gltf, o, roofSurveyTables);
      const years = yearTables?.length ? meshBagFacadeFeatures(gltf, o, yearTables) : null;
      const meshBases = bases?.byMesh.get(o);
      const src = o.geometry;
      const full = new THREE.Matrix4().multiplyMatrices(matrix, o.matrixWorld);
      const pos = src.attributes.position, nor = src.attributes.normal, fid = src.attributes._feature_id_0;
      const count = pos.count;
      const excluded = exclusions && meshBagFacadeFeatures(gltf, o, exclusions);
      const municipality = ownershipTables && meshBagFacadeFeatures(gltf, o, ownershipTables);
      const { positions, normals, colors, baseByBuilding, extents } = prepared?.get(o) ??
        (yield* projectBagMesh(pos, nor, fid, full, project, limitToMunicipality, bases?.projected.get(o)));
      const c = new THREE.Color();
      const facades = new Map(), roofColors = new Map(), roofSurfaceProfiles = new Map(), omitted = new Set();
      const profileCandidates = new Map();
      if (fid && roofProfileData) for (const [seed, { minX, maxX, minZ, maxZ, top }] of extents) {
        if (municipality?.get(seed) === -1 || excluded?.has(seed)) continue;
        const footprint = mappedRoofAt((minX + maxX) / 2, (minZ + maxZ) / 2);
        const candidates = edeRoofProfileCandidatesAt(roofProfileData, {
          x: (minX + maxX) / 2, z: (minZ + maxZ) / 2, height: top - baseByBuilding.get(seed),
          kind: footprint?.source?.kind, osmId: footprint?.osmId ?? footprint?.source?.id,
        });
        if (candidates?.length) profileCandidates.set(seed, candidates);
      }
      const profileRoofShapes = profileCandidates.size
        ? yield* inferBagRoofShapes(pos, fid, src.index, positions, baseByBuilding, profileCandidates)
        : new Map();
      for (const [seed, { minX, maxX, minZ, maxZ, top }] of extents) {
        const side = municipality?.get(seed);
        if (side === -1 || (side !== 1 && limitToMunicipality && !playableBoundsCovered(minX, minZ, maxX, maxZ))) {
          omitted.add(seed);
          continue;
        }
        if (!fid) continue;
        const x = (minX + maxX) / 2, z = (minZ + maxZ) / 2;
        // Require the whole BAG footprint to fit so an adjoining house keeps its own mesh.
        const footprint = mappedRoofAt(x, z, extents.get(seed));
        const registered = houseUnits?.get(seed);
        if (!registered && isEdeShed(footprint?.source, footprint?.area)
          && minX >= footprint.minX - 0.8 && maxX <= footprint.maxX + 0.8
          && minZ >= footprint.minZ - 0.8 && maxZ <= footprint.maxZ + 0.8) {
          omitted.add(seed);
          continue;
        }
        const year = years?.[seed] || footprint?.source?.buildYear;
        // A merged OSM terrace can span multiple BAG features. Identify the pand
        // first, then use at most one mapped house anchor if its BAG record is missing.
        const source = footprint?.source, height = top - baseByBuilding.get(seed);
        const privateUnits = registered ?? fallbackHouseUnits(source, x, z);
        const sharedAccess = registered && (!registered.length || !source && height > 12);
        const units = sharedAccess ? [{ x, z, shared: true }] : privateUnits;
        const kind = registered && (!source?.kind || source.kind === 'yes') ? 'residential' : source?.kind;
        const yardRole = !registered && yardRoles?.get(seed);
        const style = edeFacadeAt(x, z, height, year, kind, source?.bagUse ?? (registered ? 'home' : undefined),
          yardRole, housing?.get(seed));
        if (style?.layout) facades.set(seed, { x, z, layout: style.layout, pattern: style.pattern ?? 0,
          units, upperVertices: units?.length ? [] : null, surveys: facadeFeatures?.get(seed), footprint,
          road: !units?.length && style.pattern && footprint ? nearestEdeRoad(x, z, 35, undefined, 0) : null,
          windowKey: windowLightKey(source, x, z, yardRole, housing?.get(seed)),
          rgb: c.setHex(style.color).toArray(), planes: new Map() });
        if (style?.roofColor) roofColors.set(seed, c.setHex(style.roofColor).toArray());
        const roofProfile = edeRoofProfileAt(roofProfileData, {
          x, z, height: top - baseByBuilding.get(seed),
          kind: footprint?.source?.kind,
          roofShape: profileRoofShapes.has(seed) ? profileRoofShapes.get(seed) : footprint?.source?.roofShape,
          osmId: footprint?.osmId ?? footprint?.source?.id,
        });
        const town = roofSurveys?.get(seed)?.townProfile;
        if (roofProfile || town) roofSurfaceProfiles.set(seed, roofProfile ?? town);
      }
      let kept;
      if (!fid && omitted.has(0)) continue;
      if (fid && (excluded?.size || omitted.size)) {
        const omit = i => {
          const seed = Math.round(fid.getX(i));
          return excluded?.has(seed) || omitted.has(seed);
        };
        const srcCount = src.index?.count ?? count;
        kept = [];
        for (let i = 0; i < srcCount; i += 3) {
          if (i % 768 === 0) yield;
          const a = src.index?.getX(i) ?? i, b = src.index?.getX(i + 1) ?? i + 1, c = src.index?.getX(i + 2) ?? i + 2;
          if (!(omit(a) && omit(b) && omit(c))) kept.push(a, b, c);
        }
        if (!kept.length) continue;
      }
      if (meshBases) for (const [seed, { bagId }] of meshBases) baseByBuilding.set(seed, bases.rawById.get(bagId));
      // Use the low side of each footprint to seat the whole building without bending its roof.
      const relativeHeights = new Float32Array(count);
      const groundByBuilding = new Map();
      for (let i = 0; i < count; i++) {
        if ((i & 1023) === 0) yield;
        const seed = fid ? Math.round(fid.getX(i)) : 0, j = i * 3;
        const relativeHeight = positions[j + 1] - baseByBuilding.get(seed);
        relativeHeights[i] = relativeHeight;
        // The ECEF-to-local transform tilts a level building base slightly at the map edges.
        if (relativeHeight <= 0.25) {
          const ground = terrainHeightAt(positions[j], positions[j + 2]) - relativeHeight;
          groundByBuilding.set(seed, Math.min(groundByBuilding.get(seed) ?? Infinity, ground));
        }
      }
      if (meshBases) for (const [seed, { y }] of meshBases) groundByBuilding.set(seed, y);
      const facadeLayouts = new Float32Array(count * 4), facadeBays = new Float32Array(count * 4);
      const doorBays = new Float32Array(count * 4);
      const planeByVertex = facades.size ? new Array(count) : [];
      const indices = kept ?? src.index?.array;
      const wallDirections = new Float32Array(planeByVertex.length * 2);
      if (facades.size) for (let i = 0; i + 2 < (indices?.length ?? count); i += 3) {
        if (i % 768 === 0) yield;
        const a = indices?.[i] ?? i, b = indices?.[i + 1] ?? i + 1, c = indices?.[i + 2] ?? i + 2;
        if (!facades.has(Math.round(fid.getX(a)))) continue;
        const ax = positions[a * 3], az = positions[a * 3 + 2];
        const ux = positions[b * 3] - ax, uz = positions[b * 3 + 2] - az;
        const vx = positions[c * 3] - ax, vz = positions[c * 3 + 2] - az;
        const uy = relativeHeights[b] - relativeHeights[a], vy = relativeHeights[c] - relativeHeights[a];
        const nx = uy * vz - uz * vy, nz = ux * vy - uy * vx;
        const horizontal = Math.hypot(nx, nz);
        if (horizontal < 0.0001 || Math.abs(uz * vx - ux * vz) > horizontal * 0.25) continue;
        // Source lighting normals can be smoothed. Use the wall triangle's physical plane for the bay layout.
        for (const vertex of [a, b, c]) {
          wallDirections[vertex * 2] = nx / horizontal;
          wallDirections[vertex * 2 + 1] = nz / horizontal;
        }
      }
      for (let i = 0; i < count; i++) {
        if ((i & 1023) === 0) yield;
        const seed = fid ? Math.round(fid.getX(i)) : 0, j = i * 3;
        positions[j + 1] = relativeHeights[i] + groundByBuilding.get(seed);
        const facade = facades.get(seed);
        if (relativeHeights[i] >= 2) facade?.upperVertices?.push(i);
        const nx = wallDirections[i * 2], nz = wallDirections[i * 2 + 1];
        if (facade && (nx || nz)) {
          colors.set(facade.rgb, j);
          facadeLayouts.set(facade.layout, i * 4);
          const x = positions[j] - facade.x, z = positions[j + 2] - facade.z;
          const along = x * nz - z * nx;
          // Group each planar wall in feature-local space so the bays end at its corners.
          const key = [Math.round(nx * 32), Math.round(nz * 32), Math.round((x * nx + z * nz) * 5)].join('/');
          let plane = facade.planes.get(key);
          if (!plane) {
            plane = { min: Infinity, max: -Infinity, leftTop: 0, rightTop: 0, spacing: facade.layout[0],
              nx, nz, offset: x * nx + z * nz, bottom: Infinity };
            facade.planes.set(key, plane);
          }
          const height = relativeHeights[i];
          plane.bottom = Math.min(plane.bottom, height);
          // Take the roofline at the wall's ends. The gable peak is not another storey.
          const tolerance = 0.05;
          if (along <= plane.min + tolerance) {
            plane.leftTop = along < plane.min - tolerance ? height : Math.max(plane.leftTop, height);
            plane.min = Math.min(plane.min, along);
          }
          if (along >= plane.max - tolerance) {
            plane.rightTop = along > plane.max + tolerance ? height : Math.max(plane.rightTop, height);
            plane.max = Math.max(plane.max, along);
          }
          planeByVertex[i] = plane;
          facadeBays[i * 4] = along;
          facadeBays[i * 4 + 2] = facade.windowKey;
          facadeBays[i * 4 + 3] = facade.pattern;
        }
      }
      const groundWalls = yield* groundWallIndex(facades, positions, relativeHeights);
      let planned = 0;
      for (const facade of facades.values()) {
        if ((planned++ & 31) === 0) yield;
        if (!facade.units?.length || facade.layout[2] <= 0) continue;
        const walls = [...facade.planes.values()].filter(plane =>
          plane.bays && Math.min(plane.leftTop, plane.rightTop) >= 2.0 && !protectedDoorWall(plane, facade.surveys));
        const units = unitsWithSurveyedDoors(facade.units, facade.surveys);
        const plan = planHouseDoors(walls, units, {
          roadAt: (x, z) => nearestEdeRoad(x, z, 70, undefined, 0),
          blockedAt: (x, z) => {
            const mapped = mappedRoofAt(x, z);
            return Boolean(mapped && mapped !== facade.footprint) || groundWalls.blocked(facade, x, z);
          },
        });
        for (const [plane, doors] of plan) plane.doors = doors;
      }
      // Choose one ground-level wall facing a nearby mapped street. The projected
      // street point must be in front of this wall and within its span.
      for (const facade of facades.values()) {
        if (!facade.road || facade.road.bridge || facade.road.road.tunnel) continue;
        const dx = facade.road.x - facade.x, dz = facade.road.z - facade.z;
        let front, closest = facade.road.width / 2 + 13;
        for (const plane of facade.planes.values()) {
          if (plane.bottom > 0.3 || plane.max - plane.min < 3 || Math.min(plane.leftTop, plane.rightTop) < 2.5) continue;
          const across = dx * plane.nx + dz * plane.nz - plane.offset;
          const along = dx * plane.nz - dz * plane.nx;
          // Requiring a street nearly parallel to the façade avoids end walls at corners.
          if (across <= 0 || across >= closest || along < plane.min || along > plane.max ||
              Math.abs(plane.nx * facade.road.ux + plane.nz * facade.road.uz) > 0.45) continue;
          // Sample beyond the actual wall so an adjoining mapped building keeps its party wall.
          const middle = (plane.min + plane.max) / 2;
          const outsideX = facade.x + plane.nx * (plane.offset + 1) + plane.nz * middle;
          const outsideZ = facade.z + plane.nz * (plane.offset + 1) - plane.nx * middle;
          if (mappedRoofAt(outsideX, outsideZ)) continue;
          front = plane;
          closest = across;
        }
        if (front) front.entrance = true;
      }
      for (let i = 0; i < planeByVertex.length; i++) {
        if ((i & 1023) === 0) yield;
        const plane = planeByVertex[i];
        if (!plane) continue;
        const width = plane.max - plane.min;
        const bays = plane.bays ?? Math.max(1, Math.round(width / plane.spacing));
        const index = i * 4;
        if (plane.doors) doorBays.set(plane.doors, index);
        if (width < 1.7) facadeBays[index + 3] = 0;
        else if (plane.entrance) facadeBays[index + 3] *= -1;
        facadeBays[index] = width >= 1.7 ? (facadeBays[index] - plane.min) * bays / width : 0;
        facadeBays[index + 1] = Math.min(plane.leftTop, plane.rightTop);
      }
      let g = new THREE.BufferGeometry();
      geometries.push(g);
      g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
      g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      g.setAttribute('buildingHeight', new THREE.BufferAttribute(relativeHeights, 1));
      g.setAttribute('roofSurfaceStyle', new THREE.BufferAttribute(new Float32Array(count * 4), 4));
      g.setAttribute('edeFacadeLayout', new THREE.BufferAttribute(facadeLayouts, 4));
      g.setAttribute('edeFacadeBay', new THREE.BufferAttribute(facadeBays, 4));
      g.setAttribute('houseDoors', new THREE.BufferAttribute(doorBays, 4));
      if (indices) {
        const IndexArray = count > 65535 ? Uint32Array : Uint16Array;
        g.setIndex(new THREE.BufferAttribute(IndexArray.from(indices), 1));
      }
      if (fid && (useAerial || roofColors.size || roofSurfaceProfiles.size || roofSurveys?.size))
        yield* colorBagRoofs(g, fid, roofColors, roofSurfaceProfiles, useAerial, roofSurveys);
      if (fid && facadeFeatures?.size) {
        const applied = yield* applyBagFacadeChunks(g, fid, facadeFeatures, groundByBuilding, atlas, projectFacadeUv, linearColor);
        if (applied) g.userData.facades = applied;
      }
      g.computeBoundingBox();
      yield* carveBagPassageChunks(g);
      g.computeBoundingSphere();
    }
    completed = true;
    return geometries;
  } finally {
    if (!completed) for (const geometry of geometries) geometry.dispose();
  }
}

// A BAG tile's oriented bounds can enclose holes, adjacent tiles and missing buildings.
// Suppress a fallback only when its interior samples are actually covered by BAG surfaces.
export function coveredFallbackBuildings(geometries, fallback) {
  const candidates = fallbackCandidates(geometries, fallback);
  return finishBagWork(matchBagCoverage(geometries, candidates));
}

function fallbackCandidates(geometries, fallback) {
  if (!geometries.length || !fallback) return [];
  const bounds = new THREE.Box3();
  for (const geometry of geometries) bounds.union(geometry.boundingBox);
  const center = bounds.getCenter(new THREE.Vector3());
  const radius = Math.hypot(bounds.max.x - center.x, bounds.max.z - center.z);
  return fallback.quadtree.queryRange(center.x, center.z, radius).filter(b =>
    b.minX >= bounds.min.x - 2 && b.maxX <= bounds.max.x + 2 && b.minZ >= bounds.min.z - 2 && b.maxZ <= bounds.max.z + 2);
}

function finishBagWork(work) {
  let step;
  do step = work.next(); while (!step.done);
  return step.value;
}

async function finishBagWorkIncrementally(work, stillWanted, pacing) {
  const sliceTime = 2.5;
  let start = performance.now(), budget = sliceTime, completed = false;
  try {
    for (let step; stillWanted(); ) {
      step = work.next();
      if (step.done) {
        completed = true;
        pacing.longestMs = Math.max(pacing.longestMs, performance.now() - start);
        return step.value;
      }
      const spent = performance.now() - start;
      if (spent < budget) continue;
      pacing.longestMs = Math.max(pacing.longestMs, spent);
      pacing.yields++;
      budget = await new Promise(resolve => {
        if (typeof requestIdleCallback === 'function') {
          requestIdleCallback(deadline => resolve(deadline.didTimeout ? 1.25
            : Math.min(sliceTime, Math.max(0.35, deadline.timeRemaining() - 0.5))), { timeout: 32 });
        } else setTimeout(() => resolve(sliceTime), 0);
      });
      start = performance.now();
    }
    return null;
  } finally {
    if (!completed) work.return();
  }
}

function disposeFacadeAtlas(atlas) {
  atlas?.texture.dispose();
  atlas?.displays?.dispose();
  atlas?.rooms?.dispose();
  atlas?.palette.dispose();
}

async function bagGeometry(gltf, facades, roofProfileData, tile, stillWanted = () => true, pacing, replacementBagIds, worker, roofSurveyData) {
  let features, atlas;
  const excluded = landmarkBagExclusions(tile.bounds);
  for (const id of replacementBagIds ?? []) excluded.set(id, true);
  let byId = facades && await facades.forBounds(tile.bounds);
  if (excluded.size && byId?.size) {
    byId = new Map(byId);
    for (const id of excluded.keys()) byId.delete(id);
  }
  if (byId?.size && stillWanted()) {
    features = await readBagFacadeFeatures(gltf, byId).catch(error => {
      console.warn('[facades] BAG feature IDs unavailable:', error.message);
      return null;
    });
    const walls = new Set();
    for (const table of features ?? []) for (const list of table.values()) {
      for (const wall of list) walls.add(wall);
    }
    if (walls.size && stillWanted()) {
      const list = [...walls];
      const baked = await worker?.bakeAtlas(list);
      if (stillWanted()) atlas = baked === undefined ? await buildFacadeMaskAtlasIncrementally(list, stillWanted)
        : createFacadeMaskTextures(baked, list);
    }
  }
  if (!stillWanted()) {
    disposeFacadeAtlas(atlas);
    return null;
  }
  try {
    const corrections = BASES_BY_TILE.get(tile.url);
    const bases = corrections && await readBagFacadeFeatures(gltf, corrections);
    if (corrections && new Set(bases.flatMap(table => [...table.values()])).size !== corrections.size) {
      throw new Error('Surveyed BAG building identifiers are missing. Keep the corrected OSM fallback.');
    }
    const exclusions = excluded.size ? await readBagFacadeFeatures(gltf, excluded) : null;
    const [years, houseUnitTables, yardTables, housingTables] = await Promise.all([
      readBagBuildYears(gltf).catch(() => []),
      GEO.ede.houseUnitsByPand?.size ? readBagFacadeFeatures(gltf, GEO.ede.houseUnitsByPand).catch(error => {
        console.warn('[house doors] BAG residential identifiers unavailable:', error.message);
        return null;
      }) : null,
      GEO.ede.yards?.byBag.size ? readBagFacadeFeatures(gltf, GEO.ede.yards.byBag).catch(() => null) : null,
      GEO.ede.housingByPand?.size ? readBagFacadeFeatures(gltf, GEO.ede.housingByPand).catch(() => null) : null,
    ]);
    const matrix = gltfToEcefMatrix(tile.transform);
    const { min, max } = tile.bounds;
    const roofRecords = new Map();
    for (const [id, record] of Object.entries(roofSurveyData?.records ?? {})) {
      if (!record.roof_render || excluded.has(id)) continue;
      const bounds = record.imagery?.first_pass?.scene_bounds_m;
      if (!bounds || bounds[0] > max.x || bounds[2] < min.x || bounds[1] > max.z || bounds[3] < min.z) continue;
      roofRecords.set(id, record);
    }
    const town = roofProfileData?.byBag;
    const fittings = roofProfileData?.fittingsByBag;
    const roofSurveyTables = roofRecords.size || town?.size || fittings?.size ? await readBagFacadeFeatures(gltf, {
      get(id) {
        if (roofRecords.has(id)) return roofRecords.get(id);
        const profile = town?.get(id);
        const townFeatures = fittings?.get(id);
        return (profile || townFeatures) && !excluded.has(id) ? { townProfile: profile, townFeatures } : undefined;
      },
    }).catch(() => null) : null;
    const limitToMunicipality = !playableBoundsCovered(min.x, min.z, max.x, max.z);
    const ownership = limitToMunicipality ? await loadBagBoundaryOwnership().catch(error => {
      console.warn('[bag3d] using boundary bounds for building ownership:', error.message);
      return null;
    }) : null;
    const ownershipTables = ownership && await readBagFacadeFeatures(gltf, ownership);
    if (!stillWanted()) {
      disposeFacadeAtlas(atlas);
      return null;
    }
    const prepared = await worker?.project(gltf.scene, matrix, AFF, limitToMunicipality);
    if (!stillWanted()) {
      disposeFacadeAtlas(atlas);
      return null;
    }
    const work = bakeTileChunks(gltf, matrix, atlas ? features : null, atlas, bases, exclusions, years, roofProfileData,
      projectBagVertex,
      limitToMunicipality, ownershipTables, prepared, roofSurveyTables, houseUnitTables, yardTables, housingTables);
    const geometries = pacing ? await finishBagWorkIncrementally(work, stillWanted, pacing) : finishBagWork(work);
    if (!geometries) {
      disposeFacadeAtlas(atlas);
      return null;
    }
    if (atlas && !geometries.some(geometry => geometry.userData.facades)) {
      disposeFacadeAtlas(atlas);
      atlas = null;
    }
    return { geometries, atlas };
  } catch (error) {
    disposeFacadeAtlas(atlas);
    throw error;
  }
}

let roofFittingMaterial;

function addBagGeometry(group, geometries, material, detailedMaterial) {
  const matched = new Set();
  const profiledBuildings = new Set();
  let recesses = 0, profileTriangles = 0;
  for (const geometry of geometries) {
    for (const profile of geometry.userData.roofProfileApplications ?? []) {
      profiledBuildings.add(profile.id);
      profileTriangles += profile.triangleCount;
    }
    const detail = geometry.userData.facades;
    if (detail) {
      for (const wall of detail.matched) matched.add(wall);
      recesses += detail.recesses;
      delete geometry.userData.facades;
      // Keep detailed façades within WebGPU's eight vertex buffer slots.
      const { buildingHeight: height, roofSurfaceStyle: roofStyle } = geometry.attributes;
      const surfaceData = new Float32Array(height.count * 5);
      for (let i = 0; i < height.count; i++) {
        const offset = i * 5;
        surfaceData[offset] = height.getX(i);
        surfaceData.set([roofStyle.getX(i), roofStyle.getY(i), roofStyle.getZ(i), roofStyle.getW(i)], offset + 1);
      }
      const surfaceBuffer = new THREE.InterleavedBuffer(surfaceData, 5);
      geometry.setAttribute('buildingHeight', new THREE.InterleavedBufferAttribute(surfaceBuffer, 1, 0));
      geometry.setAttribute('roofSurfaceStyle', new THREE.InterleavedBufferAttribute(surfaceBuffer, 4, 1));
      const { edeFacadeLayout: layout, edeFacadeBay: bay, houseDoors } = geometry.attributes;
      const interleaved = new THREE.InterleavedBuffer(new Float32Array(layout.count * 12), 12);
      const data = interleaved.array;
      for (let i = 0; i < layout.count; i++) {
        const offset = i * 12;
        data[offset] = layout.getX(i);
        data[offset + 1] = layout.getY(i);
        data[offset + 2] = layout.getZ(i);
        data[offset + 3] = layout.getW(i);
        data[offset + 4] = bay.getX(i);
        data[offset + 5] = bay.getY(i);
        data[offset + 6] = bay.getZ(i);
        data[offset + 7] = bay.getW(i);
        if (houseDoors) {
          data[offset + 8] = houseDoors.getX(i);
          data[offset + 9] = houseDoors.getY(i);
          data[offset + 10] = houseDoors.getZ(i);
          data[offset + 11] = houseDoors.getW(i);
        }
      }
      geometry.setAttribute('edeFacadeLayout', new THREE.InterleavedBufferAttribute(interleaved, 4, 0));
      geometry.setAttribute('edeFacadeBay', new THREE.InterleavedBufferAttribute(interleaved, 4, 4));
      geometry.setAttribute('houseDoors', new THREE.InterleavedBufferAttribute(interleaved, 4, 8));
    }
    const mesh = new THREE.Mesh(geometry, detail ? detailedMaterial : material);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
    if (geometry.userData.surveyedRoofDecorations) {
      const fittings = createSurveyedSolarGeometry(geometry.userData.surveyedRoofDecorations);
      delete geometry.userData.surveyedRoofDecorations;
      if (fittings) {
        roofFittingMaterial ??= new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 });
        const roofDetails = new THREE.Mesh(fittings, roofFittingMaterial);
        roofDetails.name = 'Surveyed roof fittings';
        roofDetails.receiveShadow = true;
        group.add(roofDetails);
      }
    }
  }
  return {
    walls: matched.size,
    observed: [...matched].filter(wall => wall.status === 'observed').length,
    recesses,
    roofProfileBuildings: profiledBuildings.size,
    roofProfileTriangles: profileTriangles,
  };
}

export async function loadBagBuildings(scene, { onProgress, concurrency = 4, fetchJson, loader, replacementBagIds, roofSurveyData } = {}) {
  const [tiles, facades, roofProfileData] = await Promise.all([
    selectTileRecords({ fetchJson, boundary: true }),
    loadEdeFacades().catch(error => {
      console.warn('[facades] using procedural walls:', error.message);
      return null;
    }),
    loadEdeRoofProfiles().catch(error => {
      console.warn('[roof profiles] keeping existing roof treatment:', error.message);
      return null;
    }),
  ]);
  if (!tiles.length) throw new Error('no 3D BAG tiles overlap the city');
  const gltfLoader = loader || new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const group = new THREE.Group();
  group.name = 'bag3d-buildings';
  const material = createBagFacadeMaterial();
  const stats = {
    walls: 0, observed: 0, recesses: 0, roofProfileBuildings: 0, roofProfileTriangles: 0,
    maskTextureBytes: 0, surfaceTextureBytes: 0,
  };
  let surface, next = 0, done = 0;
  const worker = async () => {
    while (next < tiles.length) {
      const tile = tiles[next++];
      const gltf = await gltfLoader.loadAsync(tile.url);
      const { geometries, atlas } = await bagGeometry(gltf, facades, roofProfileData, tile,
        undefined, undefined, replacementBagIds, undefined, roofSurveyData);
      let detailedMaterial;
      if (atlas) {
        surface ??= createFacadeSurfaceTexture();
        detailedMaterial = createBagFacadeMaterial(atlas, surface.texture);
        stats.maskTextureBytes += atlas.byteLength;
        stats.surfaceTextureBytes = surface.byteLength;
      }
      const measured = addBagGeometry(group, geometries, material, detailedMaterial);
      for (const key of Object.keys(measured)) stats[key] += measured[key];
      onProgress?.(++done, tiles.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, tiles.length) }, worker));
  scene.add(group);
  group.userData = { city: 'Ede', source: '3D BAG LoD 2.2', tiles: tiles.length, facades: stats };
  return group;
}

const STREAM_ENTER = 650;
const STREAM_LEAVE = 1050;
const STREAM_ACTIVE = 12;
const STREAM_RESIDENT = 18;
const STREAM_FETCHES = 2;
const STREAM_BYTES = 48 * 1024 * 1024;
const STREAM_MASK_BYTES = 8 * 1024 * 1024;
let meshoptWorkerEnabled = false;
function enableMeshoptWorker() {
  if (meshoptWorkerEnabled || !MeshoptDecoder.supported || typeof Worker !== 'function') return;
  meshoptWorkerEnabled = true;
  try {
    MeshoptDecoder.useWorkers(1);
  } catch {
    // A browser can block blob workers while still allowing the main-thread decoder.
  }
}

async function fetchTile(url, signal) {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return response.arrayBuffer();
}

export function createBagBuildingStream(scene, { fallback, fetchJson, loadBuffer = fetchTile, loader, replacementBagIds, roofSurveyData } = {}) {
  const group = new THREE.Group();
  group.name = 'bag3d-buildings';
  scene.add(group);
  const stats = { catalogue: 0, requested: 0, completed: 0, evicted: 0, failed: 0, resident: 0, inFlight: 0,
    geometryBytes: 0, peakGeometryBytes: 0, sourceBytes: 0, coveredBuildings: 0, lastBuildMs: 0,
    maskTextureBytes: 0, surfaceTextureBytes: 0, facadeWalls: 0, observedWalls: 0, recesses: 0,
    roofProfileBuildings: 0, roofProfileTriangles: 0,
    lastBuildSliceMs: 0, lastBuildYields: 0 };
  const gltfLoader = loader || new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const worker = createBagWorker();
  const frustum = new THREE.Frustum(), view = new THREE.Matrix4();
  const current = new THREE.Vector3(), lastPosition = new THREE.Vector3(Infinity, Infinity, Infinity);
  const direction = new THREE.Vector3(), lastDirection = new THREE.Vector3();
  let lastDetailScale = 0;
  const material = createBagFacadeMaterial();
  const resident = new Map(), fetching = new Map(), buffered = new Map();
  let tiles, facades, roofProfileData, surface, desired = new Map(), enabled = true, disposed = false, building = false;
  let catalogueRequested = false, generation = 0, buildingTile;

  function removeTile(tile) {
    const record = resident.get(tile);
    disposeFacadeAtlas(record.atlas);
    record.detailedMaterial?.dispose();
    stats.maskTextureBytes -= record.atlas?.byteLength ?? 0;
    stats.facadeWalls -= record.measured.walls;
    stats.observedWalls -= record.measured.observed;
    stats.recesses -= record.measured.recesses;
    stats.roofProfileBuildings -= record.measured.roofProfileBuildings;
    stats.roofProfileTriangles -= record.measured.roofProfileTriangles;
    record.group.traverse(mesh => mesh.geometry?.dispose());
    record.group.removeFromParent();
    fallback?.replaceBuildings(record.covered, false);
    stats.geometryBytes -= record.bytes;
    stats.coveredBuildings -= record.covered.length;
    resident.delete(tile);
    stats.resident = resident.size;
    stats.evicted++;
  }

  function requestCatalogue() {
    if (catalogueRequested) return;
    catalogueRequested = true;
    selectTileRecords({ fetchJson, boundary: true }).then(value => {
      if (disposed) return;
      tiles = value;
      stats.catalogue = value.length;
      lastPosition.x = Infinity;
    }).catch(error => {
      stats.failed++;
      console.warn('[bag3d] using OSM buildings:', error);
    });
    facades = loadEdeFacades().catch(error => {
      console.warn('[facades] using procedural walls:', error.message);
      return null;
    });
    roofProfileData = loadEdeRoofProfiles().catch(error => {
      console.warn('[roof profiles] keeping existing roof treatment:', error.message);
      return null;
    });
  }

  function nextView(camera, detailScale) {
    if (Math.abs(detailScale - lastDetailScale) < 0.04 &&
        lastPosition.distanceToSquared(current) < 24 ** 2 && lastDirection.dot(direction) > 0.978) return;
    lastDetailScale = detailScale;
    lastPosition.copy(current);
    lastDirection.copy(direction);
    view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(view, camera.coordinateSystem, camera.reversedDepth);
    const ordered = [];
    for (const tile of tiles) {
      const distance = tile.bounds.distanceToPoint(current);
      if (distance <= STREAM_ENTER * detailScale && (distance <= 175 || frustum.intersectsBox(tile.bounds))) ordered.push([tile, distance]);
    }
    desired = new Map(ordered.sort((a, b) => a[1] - b[1] || a[0].url.localeCompare(b[0].url)).slice(0, STREAM_ACTIVE));
    if (buildingTile && !desired.has(buildingTile)) worker.cancel();
    for (const [tile, request] of fetching) if (!desired.has(tile)) request.abort();
    for (const tile of buffered.keys()) if (!desired.has(tile)) buffered.delete(tile);
    for (const tile of resident.keys()) if (tile.bounds.distanceToPoint(current) > STREAM_LEAVE * detailScale) removeTile(tile);
  }

  function failure(tile, error) {
    tile.retryAt = performance.now() + 15000;
    stats.failed++;
    console.warn('[bag3d] keeping OSM fallback for tile:', error);
  }

  function fetchNearby() {
    for (const tile of desired.keys()) {
      if (fetching.size + buffered.size >= STREAM_FETCHES) break;
      if (resident.has(tile) || tile.building || fetching.has(tile) || buffered.has(tile) || tile.retryAt > performance.now()) continue;
      const request = new AbortController();
      fetching.set(tile, request);
      stats.requested++;
      stats.inFlight = fetching.size;
      loadBuffer(tile.url, request.signal).then(buffer => {
        stats.sourceBytes += buffer.byteLength;
        if (!request.signal.aborted && enabled && desired.has(tile)) buffered.set(tile, buffer);
      }).catch(error => {
        if (!request.signal.aborted) failure(tile, error);
      }).finally(() => {
        fetching.delete(tile);
        stats.inFlight = fetching.size;
      });
    }
  }

  function makeRoom(tile, bytes, maskBytes) {
    while (resident.size >= STREAM_RESIDENT || stats.geometryBytes + bytes > STREAM_BYTES
           || stats.maskTextureBytes + maskBytes > STREAM_MASK_BYTES) {
      const candidates = [...resident.keys()].filter(other => !desired.has(other) || desired.get(other) > desired.get(tile));
      candidates.sort((a, b) => b.bounds.distanceToPoint(current) - a.bounds.distanceToPoint(current));
      if (!candidates.length) return false;
      removeTile(candidates[0]);
    }
    return true;
  }

  async function buildNearest() {
    const tile = [...desired.keys()].find(candidate => buffered.has(candidate));
    if (!tile) return;
    const buffer = buffered.get(tile);
    buffered.delete(tile);
    buildingTile = tile;
    tile.building = building = true;
    const start = performance.now();
    const requestedGeneration = generation;
    const stillWanted = () => enabled && requestedGeneration === generation && desired.has(tile);
    const pacing = { longestMs: 0, yields: 0 };
    let atlas, geometries, detailedMaterial, added = false;
    try {
      if (!loader) enableMeshoptWorker();
      const gltf = await gltfLoader.parseAsync(buffer, new URL('.', tile.url).href);
      if (!stillWanted()) return;
      const appearance = await bagGeometry(gltf, await facades, await roofProfileData,
        tile, stillWanted, pacing, replacementBagIds, worker, roofSurveyData);
      if (!appearance) return;
      ({ geometries, atlas } = appearance);
      const candidates = fallbackCandidates(geometries, fallback);
      let covered = candidates.length ? await worker.matchCoverage(geometries, candidates) : [];
      if (covered === undefined && stillWanted()) {
        covered = await finishBagWorkIncrementally(matchBagCoverage(geometries, candidates), stillWanted, pacing);
      }
      if (!covered || !stillWanted()) return;
      const bytes = geometries.reduce((sum, geometry) => sum + (geometry.index?.array.byteLength ?? 0)
        + Object.values(geometry.attributes).reduce((size, attr) => size + attr.array.byteLength, 0), 0);
      const maskBytes = atlas?.byteLength ?? 0;
      if (!stillWanted() || !makeRoom(tile, bytes, maskBytes)) {
        tile.retryAt = performance.now() + 5000;
        return;
      }
      if (atlas) {
        surface ??= createFacadeSurfaceTexture();
        detailedMaterial = createBagFacadeMaterial(atlas, surface.texture);
        stats.surfaceTextureBytes = surface.byteLength;
      }
      const tileGroup = new THREE.Group();
      const measured = addBagGeometry(tileGroup, geometries, material, detailedMaterial);
      stats.roofProfileBuildings += measured.roofProfileBuildings;
      stats.roofProfileTriangles += measured.roofProfileTriangles;
      tileGroup.updateMatrixWorld(true);
      group.add(tileGroup);
      fallback?.replaceBuildings(covered, true);
      resident.set(tile, { group: tileGroup, atlas, detailedMaterial, measured, covered, bytes });
      added = true;
      stats.resident = resident.size;
      stats.completed++;
      stats.coveredBuildings += covered.length;
      stats.facadeWalls += measured.walls;
      stats.observedWalls += measured.observed;
      stats.recesses += measured.recesses;
      stats.maskTextureBytes += maskBytes;
      stats.geometryBytes += bytes;
      stats.peakGeometryBytes = Math.max(stats.peakGeometryBytes, stats.geometryBytes);
      stats.lastBuildMs = performance.now() - start;
      stats.lastBuildSliceMs = pacing.longestMs;
      stats.lastBuildYields = pacing.yields;
    } catch (error) {
      failure(tile, error);
    } finally {
      if (!added) {
        geometries?.forEach(geometry => geometry.dispose());
        disposeFacadeAtlas(atlas);
        detailedMaterial?.dispose();
      }
      buildingTile = undefined;
      tile.building = building = false;
    }
  }

  function update(camera, detailScale = 1) {
    if (!enabled || document.hidden) return;
    requestCatalogue();
    if (!tiles) return;
    camera.getWorldPosition(current);
    camera.getWorldDirection(direction);
    nextView(camera, detailScale);
    fetchNearby();
    if (!building && buffered.size) void buildNearest();
  }

  function setEnabled(value) {
    if (disposed || enabled === value) return;
    enabled = value;
    if (value) { lastPosition.x = Infinity; return; }
    generation++;
    worker.cancel();
    for (const request of fetching.values()) request.abort();
    desired.clear();
    buffered.clear();
    for (const tile of resident.keys()) removeTile(tile);
    surface?.texture.dispose();
    surface = null;
    stats.surfaceTextureBytes = 0;
  }

  function dispose() {
    setEnabled(false);
    disposed = true;
    worker.dispose();
    material.dispose();
    group.removeFromParent();
  }
  group.userData = { city: 'Ede', source: '3D BAG LoD 2.2', update, setEnabled, stats, dispose };
  return group;
}
