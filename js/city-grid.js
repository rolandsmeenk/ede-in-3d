import * as THREE from 'three/webgpu';
import { SCHAARSBERGEN_RACK_PAD } from './ede-white-bike-sites.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ISLAND_BOUNDS, blockAt, containsPlayablePoint, EDE_DATA, nearestRoads, pointInPoly, waterAt } from './city-config.js';
import {
  createRoadSurfaceMaterial,
  createEdePavingMaterial,
  createSidewalkMaterial,
  createCurbMaterial,
  createWaterMaterial,
  createParkLawnMaterial,
  createEdeGroundMaterial,
  createParkPavingMaterial,
  createEdeRailBallastMaterial
} from './tsl-materials.js';
import { LANDMARK_EXCLUSIONS, BERGHAIN_TREE_SITES } from './landmarks.js';
import { edePoints, edeBounds, edePolygonGeometry, edeStrip, edeRailStrip, edeRoadSegments, edeRoadCells, edeGeometryGroups, edeTerrainGeometries, edeWaterBanks, edeSurfaceCuts, indexEdeSurfaceCuts, drapeEdeSurface, drapeEdeVertices } from './ede-geometry.js';
import { captureTerrainContext, getExpansionTerrain, getTerrain, terrainHeightAt } from './terrain.js';
import { weirInMap, weirBasins } from './ede-fountain-sites.js';
import { FRANKENENG_GAUGES, frankenengInlet, resolveFrankenengLevels } from './ede-water-levels.js';
import { SCENE_NAP_ORIGIN } from './ede-scene-coordinates.js';
import { getRailCorridors, gradeCuts, gradeSections, gradeWayAt, localGradeSurface, nearbyRailHeightAt, railBedHeightAt, railHeightAt, RAIL_BALLAST_WIDTH, RAIL_TOP } from './ede-grade.js';
import { buildRailBallastGeometry, indexBallastFootprints } from './ede-rail-ballast.js';
import { edeTreeSite, registeredTreeSite, treeDisplayPosition, woodlandSampleSite, woodlandTreeSpecies } from './ede-tree-data.js?v=20261122-safari-cache';
import { REEMST_TREES } from './ede-reemst-landmark-survey.js';
import { LUNTEREN_STRUCTURES } from './ede-lunteren-survey.js';
import { getAerialColors, sampleGroundColor, sampleRoadColor } from './aerial-colors.js';
import { addAsphaltLanes, describePavingLane } from './ede-asphalt-lanes.js';
import { createPavingTiles } from './ede-paving-tiles.js';
import { createPavingWorker } from './ede-paving-client.js';
import { captureGroundColor } from './ede-aerial-sampling.js';
import { curbGeometryFor, curbTactileFor } from './ede-curbs.js';
import { curbBoxGeometry, curbFaceGeometry, curbTopGeometry } from './ede-curb-geometry.js';
import { EDE_PAVING_STYLE, getEdeRoadSurfaces, hasEdeMappedSurface, isEdeTrafficPavement, osmRoadMaterial } from './ede-road-surfaces.js';
import { EDE_MTB_WAYS } from './ede-active-travel.js';

// The fitted Hessenhut stairs and deck replace these surfaces. Their routes still use OSM.
const HESSENHUT_SURFACES = new Set(['w571480170', 'w571480171', 'w572392681', 'w571480172']);

// Live construction data consumed by the building and street-detail builders after buildCityGrid().
let centralParkClearings;
let parkTreeSites;
let parkLampSites;
let pavedPlazaRects;
let sidewalkBlocks;
let edeStreetSites = [];

function setAerialSurfaceColors(geometry, segment, asphalt, sampleGround = true) {
  const position = geometry.getAttribute('position');
  const colors = new Uint8Array(position.count * 4);
  const sample = [0, 0, 0];
  const hasRoadColor = segment && sampleRoadColor(segment.road.id, segment.segmentIndex, sample);
  for (let i = 0; i < position.count; i++) {
    if (!hasRoadColor && !(sampleGround && sampleGroundColor(position.getX(i), position.getZ(i), sample))) continue;
    // Suppress green reflected from trees while retaining red cycleway paving.
    if (asphalt) sample[1] = Math.min(sample[1], Math.max(sample[0], sample[2]) * 1.2);
    const offset = i * 4;
    colors[offset] = Math.round(sample[0] * 255);
    colors[offset + 1] = Math.round(sample[1] * 255);
    colors[offset + 2] = Math.round(sample[2] * 255);
    colors[offset + 3] = 255;
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 4, true));
}

async function buildCityGrid(scene, treeInventory, landCover, canopyDensity, replacedPitches, forestCells, northernTreeSamples = [], heath, pondLevels = new Map(),
  { compact = false, woodlandComposition, yieldTask, streetClearance, treeTypes, treeAI, weirs = [] } = {}) {
  const spacing = compact ? 36 : 12;
  const group = new THREE.Group();
  group.name = 'EdeCityGrid';
  const terrain = getTerrain();
  const { baseBounds, baseRoadCount, baseParkCount, corridorDetail, northStart } = EDE_DATA.meta;
  const baseRoads = baseRoadCount === undefined ? null :
    new Set(EDE_DATA.roads.slice(0, baseRoadCount).map(road => road.id));
  const detailCells = new Set();
  const detailStep = 60;
  const detailKey = (x, z) => x * 65536 + z;
  const markDetail = (ax, az, bx, bz, radius) => {
    for (let x = Math.floor((Math.min(ax, bx) - radius) / detailStep);
      x <= Math.floor((Math.max(ax, bx) + radius) / detailStep); x++) {
      for (let z = Math.floor((Math.min(az, bz) - radius) / detailStep);
        z <= Math.floor((Math.max(az, bz) + radius) / detailStep); z++) {
        const dx = bx - ax, dz = bz - az;
        const cx = (x + 0.5) * detailStep, cz = (z + 0.5) * detailStep;
        const t = Math.min(1, Math.max(0, ((cx - ax) * dx + (cz - az) * dz) / (dx * dx + dz * dz || 1)));
        if (Math.hypot(cx - ax - dx * t, cz - az - dz * t) <= radius + detailStep * Math.SQRT1_2) {
          detailCells.add(detailKey(x, z));
        }
      }
    }
  };
  for (const [x, z] of corridorDetail?.arrivals ?? []) markDetail(x, z, x, z, 500);
  for (const [left, top, right, bottom] of corridorDetail?.zones ?? []) {
    for (let x = Math.floor(left / detailStep); x <= Math.floor(right / detailStep); x++) {
      for (let z = Math.floor(top / detailStep); z <= Math.floor(bottom / detailStep); z++) detailCells.add(detailKey(x, z));
    }
  }
  for (const route of corridorDetail?.routes ?? []) for (let i = 1; i < route.length; i++) {
    markDetail(...route[i - 1], ...route[i], 150);
  }
  const nearExpansionDetail = (x, z) => detailCells.has(detailKey(Math.floor(x / detailStep), Math.floor(z / detailStep)));
  const aerial = !!getAerialColors();
  const roadMat = createRoadSurfaceMaterial(aerial, false, true);
  roadMat.name = 'Ede asphalt';
  const sidewalkMat = createSidewalkMaterial(aerial ? 0.4 : 0);
  const terrainMat = terrain && (landCover || heath) ? createEdeGroundMaterial(aerial, landCover, heath)
    : aerial && terrain ? createSidewalkMaterial(0.85) : sidewalkMat;
  const curbMat = createCurbMaterial();
  const waterMat = createWaterMaterial();
  const lawnMat = createParkLawnMaterial(false, aerial, landCover, heath);
  const pavingMat = createParkPavingMaterial(aerial);
  const mappedPavingMat = createEdePavingMaterial(aerial);
  const aerialMaterials = new Set([roadMat, terrainMat, sidewalkMat, lawnMat, pavingMat, mappedPavingMat]);
  const polygon = (ring, holes, y, wayId) => drapeEdeSurface(edePolygonGeometry(ring, holes, y), true, wayId);
  const strip = (a, b, half, y, offset, wayId) => drapeEdeSurface(edeStrip(a, b, half, y, offset), true, wayId);
  const collections = new Map();
  const pavingMaterials = { asphalt: roadMat, mapped: mappedPavingMat, path: pavingMat, sidewalk: sidewalkMat, curb: curbMat };
  function buildPavingJob(data, target) {
    if (data.outer) {
      addSurveyedPaving({ ...data, material: data.material === 'mapped' ? data.style : data.material }, target);
      return;
    }
    const { pieces, rise, wayId, material, style, angle, segment, smoothGround } = data;
    const geometries = pieces.map(piece => edePolygonGeometry(typeof piece[0] === 'number' ? edePoints(piece) : piece, [], rise));
    const joined = geometries.length === 1 ? geometries[0] : mergeGeometries(geometries);
    if (geometries.length > 1) geometries.forEach(geometry => geometry.dispose());
    const geometry = drapeEdeSurface(joined, true, wayId, false, undefined, undefined, false, smoothGround);
    if (material === 'mapped') {
      const position = geometry.getAttribute('position'), uv = geometry.getAttribute('uv');
      const styles = new Float32Array(position.count).fill(style);
      const cs = Math.cos(angle), sn = Math.sin(angle);
      for (let i = 0; i < position.count; i++) {
        const x = position.getX(i), z = position.getZ(i);
        uv.setXY(i, x * cs + z * sn, z * cs - x * sn);
      }
      geometry.setAttribute('pavingStyle', new THREE.BufferAttribute(styles, 1));
      collect(geometry, mappedPavingMat, segment, undefined, target);
    } else if (material === 'asphalt') {
      collect(geometry, roadMat, segment, undefined, target);
    } else if (material === 'sidewalk') {
      collect(geometry, sidewalkMat, undefined, undefined, target);
    } else {
      setPavingStyle(geometry, style);
      collect(geometry, pavingMat, segment, undefined, target);
    }
  }
  const pavingTiles = createPavingTiles(scene, mergeCityBatches, compact ? 12 * 1024 ** 2 : undefined,
    createPavingWorker(preparePavingTile), pavingMaterials, buildPavingJob);

  function preparePavingTile(tile) {
    const bounds = { minX: tile.minX - 0.01, minZ: tile.minZ - 0.01, maxX: tile.maxX + 0.01, maxZ: tile.maxZ + 0.01 };
    const smoothGround = tile.jobs.some(({ data }) => data.smoothGround);
    const context = captureTerrainContext([bounds.minX, bounds.minZ, bounds.maxX, bounds.maxZ], smoothGround);
    const aerialColors = getAerialColors();
    const ground = [captureGroundColor(aerialColors?.ground, bounds), captureGroundColor(aerialColors?.expansion, bounds)];
    const sections = new Map();
    function describe(segment) {
      if (!sections.has(segment)) sections.set(segment, describePavingLane(segment));
      return sections.get(segment);
    }
    const roads = new Map();
    if (tile.jobs.some(({ data }) => data.layer !== undefined)) {
      for (const [key, segments] of edeRoadCells(bounds, 13)) roads.set(key, segments.map(describe));
    }
    const jobs = tile.jobs.map(({ data: { bounds: jobBounds, segment, ...data } }) => {
      const local = data.wayId ? localGradeSurface(data.wayId) : localGradeSurface(null, jobBounds);
      const cuts = gradeCuts(jobBounds, data.wayId).map(({ minX, minZ, maxX, maxZ, planes }) => ({ minX, minZ, maxX, maxZ, planes }));
      const sample = [0, 0, 0];
      const roadColor = segment && sampleRoadColor(segment.road.id, segment.segmentIndex, sample) ? sample : null;
      return { ...data, cuts, local: local && {
        minX: local.minX, minZ: local.minZ, maxX: local.maxX, maxZ: local.maxZ, planes: local.planes, spans: local.spans,
      }, segment: segment && data.material === 'asphalt' ? describe(segment) : null, roadColor,
      groundColor: !segment || (baseRoads && !baseRoads.has(segment.road.id)) };
    });
    const fields = [context.terrain, ...context.patches, context.expansion?.field, context.expansion?.detail, context.expansion?.overviewField];
    const transfers = [...fields.map(field => field?.heights.buffer), ...ground.map(field => field?.data.buffer)].filter(Boolean);
    return { input: { context, jobs, roads, ground }, transfers };
  }

  const collect = (geometry, material, segment, trackLayer, target = collections) => {
    if (!geometry?.getAttribute('position')?.count) return;
    if (material === roadMat) geometry = addAsphaltLanes(geometry, segment, trackLayer);
    if (aerial && aerialMaterials.has(material)) {
      const ground = !segment || (baseRoads && !baseRoads.has(segment.road.id));
      setAerialSurfaceColors(geometry, segment, material === roadMat, !!ground);
    }
    if (!target.has(material)) target.set(material, []);
    target.get(material).push(geometry);
  };
  function collectPaving(geometry, material, angle, segment, trackLayer, target) {
    if (material === 'asphalt') {
      collect(geometry, roadMat, segment, trackLayer, target);
      return;
    }
    const position = geometry.getAttribute('position'), uv = geometry.getAttribute('uv');
    const styles = new Float32Array(position.count).fill(typeof material === 'number' ? material : EDE_PAVING_STYLE[material]);
    const cs = Math.cos(angle), sn = Math.sin(angle);
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i), z = position.getZ(i);
      uv.setXY(i, x * cs + z * sn, z * cs - x * sn);
    }
    geometry.setAttribute('pavingStyle', new THREE.BufferAttribute(styles, 1));
    collect(geometry, mappedPavingMat, segment, undefined, target);
  }
  const footprints = [], sidewalks = [], colliders = [];
  parkTreeSites = []; parkLampSites = []; pavedPlazaRects = []; sidewalkBlocks = [];
  centralParkClearings = null; edeStreetSites = [];

  const water = (EDE_DATA.water || []).filter(w => w.ring?.length >= 6);
  const frankenengMeshes = new Map(), waterCuts = [];
  let waterLevels = [], flatPonds = 0, shorelineCuts;
  if (terrain) {
    const expanded = getExpansionTerrain();
    const gates = Array.isArray(weirs) ? weirs.filter(w => weirInMap(w, EDE_DATA.meta)) : [];
    const frankenengGate = gates.find(w => w.code === 'KST-1106');
    if (FRANKENENG_GAUGES.every(({ waterId }) => water.some(({ id }) => id === waterId))) {
      waterLevels = resolveFrankenengLevels();
      function reach(level, ring, holes) {
        const geometry = edePolygonGeometry(ring, holes);
        const mesh = new THREE.Mesh(geometry, waterMat);
        mesh.name = `Frankeneng water · ${level.code}`;
        mesh.position.y = level.y;
        mesh.userData.keepInAerial = true;
        group.add(mesh);
        if (!frankenengMeshes.has(level.waterId)) frankenengMeshes.set(level.waterId, []);
        frankenengMeshes.get(level.waterId).push(mesh);
        waterCuts.push(...edeSurfaceCuts(geometry));
      }
      for (const [i, level] of waterLevels.entries()) {
        const feature = water.find(({ id }) => id === level.waterId);
        const ring = edePoints(feature.ring), holes = feature.holes.map(edePoints);
        const inlet = i === 0 && frankenengInlet(ring, frankenengGate);
        reach(level, inlet?.upstream ?? ring, holes);
        if (inlet) reach(waterLevels[1], inlet.pool, []);
        const bottom = FRANKENENG_GAUGES[inlet ? 1 : i].minNap - SCENE_NAP_ORIGIN - 0.05;
        collect(edeWaterBanks([inlet?.banks ?? ring, ...holes], bottom), terrainMat);
      }
    }
    const draped = [];
    for (const feature of water) {
      if (frankenengMeshes.has(feature.id)) continue;
      const outer = edePoints(feature.ring), holes = (feature.holes || []).map(edePoints);
      const level = pondLevels.get(feature.id);
      const covered = expanded || outer.every(({ x, z }) =>
        x >= terrain.minX && x <= terrain.maxX && z >= terrain.minZ && z <= terrain.maxZ);
      if (!level || !covered) {
        draped.push([outer, holes]);
        continue;
      }
      const mesh = edePolygonGeometry(outer, holes, level.y);
      waterCuts.push(...edeSurfaceCuts(mesh));
      collect(mesh, waterMat);
      const slope = !compact && ['water', 'lake', 'pond'].includes(feature.kind);
      collect(edeWaterBanks([outer, ...holes], level.y - 0.08, slope), terrainMat);
      flatPonds++;
    }
    for (const w of gates) {
      for (const { ring, y } of weirBasins(w, terrainHeightAt, waterAt)) {
        const surface = edePolygonGeometry(ring, [], y);
        waterCuts.push(...edeSurfaceCuts(surface));
        collect(surface, waterMat);
        collect(edeWaterBanks([ring], y), terrainMat);
      }
    }
    shorelineCuts = indexEdeSurfaceCuts(waterCuts);
    for (const geometry of edeTerrainGeometries(-0.025, shorelineCuts)) {
      collect(geometry, terrainMat);
      if (yieldTask) await yieldTask();
    }
    for (const [outer, holes] of draped) {
      collect(drapeEdeSurface(edePolygonGeometry(outer, holes, 0.005), true, undefined, false, undefined, shorelineCuts), waterMat);
    }
  } else {
    const waterY = ISLAND_BOUNDS.waterLevel;
    const bankTop = 0.19, bankBottom = waterY - 0.03;
    const land = [{ x: -16000, z: -16000 }, { x: 16000, z: -16000 }, { x: 16000, z: 16000 }, { x: -16000, z: 16000 }];
    collect(edePolygonGeometry(land, water.map(w => edePoints(w.ring)), -0.025), sidewalkMat);
    for (const feature of water) {
      const ring = edePoints(feature.ring), holes = (feature.holes || []).map(edePoints);
      collect(edePolygonGeometry(ring, holes, waterY), waterMat);
      for (const hole of holes) collect(edePolygonGeometry(hole, [], -0.025), sidewalkMat);
      for (const edge of [ring, ...holes]) for (let i = 0; i < edge.length; i++) {
        const a = edge[i], b = edge[(i + 1) % edge.length];
        const len = Math.hypot(b.x - a.x, b.z - a.z);
        if (len < 0.4) continue;
        const wall = curbBoxGeometry(THREE, len + 0.05, bankTop - bankBottom, 0.38);
        wall.rotateY(-Math.atan2(b.z - a.z, b.x - a.x));
        wall.translate((a.x + b.x) / 2, (bankTop + bankBottom) / 2, (a.z + b.z) / 2);
        collect(wall, curbMat);
      }
    }
  }
  const baseParks = baseParkCount ?? EDE_DATA.parks?.length ?? 0;
  const scenery = [...(EDE_DATA.parks || []), ...(EDE_DATA.squares || [])];
  if (EDE_DATA.meta.fullMunicipality) scenery.push({ kind: 'square', ring: SCHAARSBERGEN_RACK_PAD });
  for (const [index, park] of scenery.entries()) {
    // Aerial terrain supplies the natural ground in the expansion.
    if (index >= baseParks && index < EDE_DATA.parks.length
        && !['pitch', 'square', 'pedestrian', 'plaza'].includes(park.kind)) continue;
    if (!park.ring || park.ring.length < 6 || park.kind === 'pitch' && replacedPitches?.has(park.id)) continue;
    const paved = ['square', 'pedestrian', 'plaza'].includes(park.kind);
    const sand = park.id === 'w572342371';
    // The aerial terrain already shows grass and woodland. Draping them again duplicates the ground mesh.
    if (compact && terrain && aerial && !paved && !sand && park.kind !== 'pitch') continue;
    const ring = edePoints(park.ring), holes = (park.holes || []).map(edePoints);
    const geometry = drapeEdeSurface(edePolygonGeometry(ring, holes, paved ? 0.05 : 0.045),
      true, undefined, false, undefined, shorelineCuts, false, !paved);
    if (sand) collectPaving(geometry, 'sand', 0);
    else {
      if (paved) setPavingStyle(geometry, 2);
      collect(geometry, paved ? pavingMat : lawnMat);
    }
    if (paved) pavedPlazaRects.push(edeBounds(ring));
  }

  // Tempelhofer Feld retains the former airport's mapped runway and apron
  // surfaces. These are park ground geometry, not new traffic corridors.
  for (const feature of EDE_DATA.aeroways || []) {
    if (feature.ring?.length >= 6) {
      collect(polygon(edePoints(feature.ring), (feature.holes || []).map(edePoints), 0.065), roadMat);
    } else if (feature.pts?.length >= 4) {
      const points = edePoints(feature.pts);
      const halfWidth = Math.max(2, feature.width || (feature.kind === 'runway' ? 45 : 15)) / 2;
      for (let i = 1; i < points.length; i++) collect(strip(points[i - 1], points[i], halfWidth, 0.065), roadMat);
    }
  }

  let mappedPavingCount = 0;
  const surveyedPaving = getEdeRoadSurfaces();
  const fringeSurfaces = new Set(surveyedPaving.fringeSurfaces);
  function addSurveyedPaving({ outer, holes, material, angle, motor, top, tactile, smoothGround }, target) {
    const ramp = Array.isArray(top);
    const flat = ramp ? curbTopGeometry(THREE, top) : edePolygonGeometry(edePoints(outer), holes.map(edePoints), top ?? 0.065);
    const geometry = drapeEdeSurface(flat, true, undefined, true, undefined, undefined, ramp, smoothGround);
    if (top) {
      const local = localGradeSurface(null, edeBounds(edePoints(outer)));
      collect(curbFaceGeometry(THREE, geometry, outer, holes,
        (x, z) => (local?.heightAt(x, z) ?? terrainHeightAt(x, z)) + 0.065), curbMat, undefined, undefined, target);
    }
    if (tactile) {
      collect(drapeEdeSurface(curbTopGeometry(THREE, tactile), true, undefined, true), curbMat, undefined, undefined, target);
    }
    collectPaving(geometry, material, angle, undefined, motor ? 0 : undefined, target);
  }
  for (const surface of surveyedPaving.surfaces) {
    const { layer, material, angle, polygons, function: use } = surface;
    if (layer !== 0) continue;
    const motor = use.startsWith('rijbaan ') || ['ov-baan', 'verbindingsweg', 'overweg', 'verkeersdrempel', 'woonerf'].includes(use);
    const smoothGround = material === 'sand' || material === 'gravel';
    for (const [index, [outer, ...holes]] of polygons.entries()) {
      const top = curbGeometryFor(surface.id, index);
      const tactile = index === 0 ? curbTactileFor(surface.id) : undefined;
      const entry = { outer, holes, material, angle, motor, top, tactile, smoothGround };
      if (compact || EDE_DATA.meta.fullMunicipality || fringeSurfaces.has(surface)) {
        const bounds = { minX: Infinity, minZ: Infinity, maxX: -Infinity, maxZ: -Infinity };
        for (let i = 0; i < outer.length; i += 2) {
          bounds.minX = Math.min(bounds.minX, outer[i]);
          bounds.maxX = Math.max(bounds.maxX, outer[i]);
          bounds.minZ = Math.min(bounds.minZ, outer[i + 1]);
          bounds.maxZ = Math.max(bounds.maxZ, outer[i + 1]);
        }
        pavingTiles.add(bounds, null, {
          ...entry, bounds, rise: 0.065, style: EDE_PAVING_STYLE[material],
          material: material === 'asphalt' ? 'asphalt' : 'mapped',
          layer: material === 'asphalt' && motor ? 0 : undefined,
        });
      } else addSurveyedPaving(entry);
      mappedPavingCount++;
    }
  }

  // Mapped cycleway surfaces keep the riding routes visible between the detailed corridors.
  const mappedRoadSegments = edeRoadSegments();
  const roadsToDraw = EDE_DATA.meta.north
    ? mappedRoadSegments.filter(({ road }) => !HESSENHUT_SURFACES.has(road.id)) : mappedRoadSegments;
  const roadSegments = !EDE_DATA.meta.fullMunicipality && baseRoads && detailCells.size ? roadsToDraw.filter(({ road, a, b }) =>
    baseRoads.has(road.id) || /^(motorway|trunk|primary|secondary)/.test(road.kind)
    || (EDE_MTB_WAYS.has(road.id) && /^(path|track|cycleway)$/.test(road.kind))
    || (road.kind === 'cycleway' && osmRoadMaterial(road))
    || nearExpansionDetail(a.x, a.z) || nearExpansionDetail(b.x, b.z)) : roadsToDraw;
  const carriagewayKinds = new Set(['motorway', 'motorway_link', 'trunk', 'trunk_link', 'primary', 'primary_link',
    'secondary', 'secondary_link', 'tertiary', 'tertiary_link', 'residential', 'unclassified', 'service', 'living_street']);
  const curbedKinds = new Set(['trunk', 'trunk_link', 'primary', 'primary_link', 'secondary', 'secondary_link',
    'tertiary', 'tertiary_link', 'residential', 'unclassified']);
  const isSharedSurface = s => s.road.kind === 'living_street' || (s.road.kind === 'service' && /platz/i.test(s.road.name || ''));
  const isCarriageway = s => carriagewayKinds.has(s.road.kind) && !isSharedSurface(s);
  const indexCell = 48;
  const pavementIndex = new Map();
  const pavementBySegment = new Map();
  const sameGrade = (a, b) => a.bridge === b.bridge && (a.road.layer ?? 0) === (b.road.layer ?? 0);
  function* pavementCells({ minX, maxX, minZ, maxZ }, pad = 0) {
    for (let x = Math.floor((minX - pad) / indexCell); x <= Math.floor((maxX + pad) / indexCell); x++) {
      for (let z = Math.floor((minZ - pad) / indexCell); z <= Math.floor((maxZ + pad) / indexCell); z++) yield `${x}/${z}`;
    }
  }

  function indexPavement(pavement) {
    for (const key of pavementCells(pavement.bounds)) {
      if (!pavementIndex.has(key)) pavementIndex.set(key, new Set());
      pavementIndex.get(key).add(pavement);
    }
  }

  // Cut partial fallback strips against the measured paving, including holes in the survey.
  for (const { polygons } of surveyedPaving.terrainSurfaces ?? []) {
    for (const [outer, ...holes] of polygons) {
      const geometry = edePolygonGeometry(edePoints(outer), holes.map(edePoints));
      for (const { planes, ...bounds } of edeSurfaceCuts(geometry)) {
        indexPavement({ kind: 'surveyed', bounds, planes });
      }
      geometry.dispose();
    }
  }

  function addPavement(segment, kind, half, offset = 0) {
    const { a, b, ux, uz, len, road } = segment;
    const nx = -uz, nz = ux;
    const ring = [
      { x: a.x + nx * (offset - half), z: a.z + nz * (offset - half) },
      { x: b.x + nx * (offset - half), z: b.z + nz * (offset - half) },
      { x: b.x + nx * (offset + half), z: b.z + nz * (offset + half) },
      { x: a.x + nx * (offset + half), z: a.z + nz * (offset + half) }
    ];
    // Four half-planes of this rectangle, with the inside on the positive side.
    const along = a.x * ux + a.z * uz, across = a.x * nx + a.z * nz + offset;
    const planes = [[ux, uz, along], [-ux, -uz, -along - len],
      [nx, nz, across - half], [-nx, -nz, -across - half]];
    const bounds = edeBounds(ring);
    const priority = kind === 'path' ? Number(road.kind === 'cycleway') : segment.width;
    const pavement = { segment, kind, ring, planes, bounds, priority };
    indexPavement(pavement);
    return pavement;
  }

  for (const [order, segment] of roadSegments.entries()) {
    const { width, road } = segment;
    const carriageway = isCarriageway(segment);
    const surfaces = [carriageway
      ? addPavement(segment, 'road', width / 2)
      : addPavement(segment, 'path', Math.max(0.75, width / 2))];
    if (!compact && carriageway && curbedKinds.has(road.kind)) {
      for (const side of [-1, 1]) surfaces.push(addPavement(segment, 'sidewalk', 1.4, side * (width / 2 + 1.4)));
    }
    for (const surface of surfaces) surface.order = order;
    pavementBySegment.set(segment, surfaces);
  }

  function nearbyPavement(bounds, pad = 0) {
    const found = new Set();
    for (const key of pavementCells(bounds, pad)) {
      for (const surface of pavementIndex.get(key) || []) {
        const b = surface.bounds;
        if (b.maxX + pad < bounds.minX || b.minX - pad > bounds.maxX
            || b.maxZ + pad < bounds.minZ || b.minZ - pad > bounds.maxZ) continue;
        found.add(surface);
      }
    }
    return found;
  }

  const polygonArea = pts => Math.abs(pts.reduce((sum, a, i) => {
    const b = pts[(i + 1) % pts.length];
    return sum + a.x * b.z - b.x * a.z;
  }, 0)) * 0.5;

  function visiblePavement(surface) {
    let fragments = [surface.ring];
    for (const other of nearbyPavement(surface.bounds, 0.03)) {
      const surveyed = other.kind === 'surveyed';
      if (surveyed ? (surface.segment.bridge || surface.segment.road.layer)
        : (other.segment === surface.segment || !sameGrade(surface.segment, other.segment))) continue;
      const roadAbove = surface.kind !== 'road' && other.kind === 'road';
      // Prefer wider roads and cycle paths at junctions. Input order breaks ties.
      const overlapsPeer = surface.kind === other.kind && (other.priority > surface.priority
        || (other.priority === surface.priority && other.order < surface.order));
      if (!surveyed && !roadAbove && !overlapsPeer) continue;
      const pad = roadAbove ? 0.03 : 0;
      const minArea = roadAbove ? 0.015 : 0.00001;
      const outside = [];
      for (let fragment of fragments) {
        let intersection = fragment;
        for (const [nx, nz, c] of other.planes) {
          intersection = clipPolygonHalfPlane(intersection, nx, nz, c - pad);
          if (intersection.length < 3) break;
        }
        // An unrelated rectangle's infinite planes should never split another surface.
        if (intersection.length < 3 || polygonArea(intersection) < minArea) { outside.push(fragment); continue; }
        for (const [nx, nz, c] of other.planes) {
          const piece = clipPolygonHalfPlane(fragment, -nx, -nz, pad - c);
          if (piece.length >= 3 && polygonArea(piece) > minArea) outside.push(piece);
          fragment = clipPolygonHalfPlane(fragment, nx, nz, c - pad);
          if (fragment.length < 3) break;
        }
      }
      fragments = outside;
      if (!fragments.length) break;
    }
    return fragments;
  }

  // Clip a curb's centreline out of every other carriageway. Unlike a fixed
  // inset per OSM segment, this opens actual junctions and preserves continuous
  // curb runs along simple bends and arbitrarily split street centre lines.
  const curbIntervals = (a, b, source, roads) => {
    let intervals = [[0, 1]];
    const dx = b.x - a.x, dz = b.z - a.z;
    for (const { segment, kind, planes } of roads) {
      if (kind !== 'road' || segment === source || !sameGrade(segment, source)) continue;
      let lo = 0, hi = 1;
      for (const [nx, nz, c] of planes) {
        const start = nx * a.x + nz * a.z - c + 0.24, rate = nx * dx + nz * dz;
        if (Math.abs(rate) < 1e-9) { if (start < 0) { lo = 1; hi = 0; break; } }
        else if (rate > 0) lo = Math.max(lo, -start / rate);
        else hi = Math.min(hi, -start / rate);
      }
      if (lo >= hi || hi <= 0 || lo >= 1) continue;
      const next = [];
      for (const [start, end] of intervals) {
        if (hi <= start || lo >= end) next.push([start, end]);
        else {
          if (lo > start) next.push([start, Math.min(end, lo)]);
          if (hi < end) next.push([Math.max(start, hi), end]);
        }
      }
      intervals = next;
      if (!intervals.length) break;
    }
    return intervals;
  };
  let clippedPedestrianPieces = 0, clippedSidewalkPieces = 0, curbRuns = 0;
  const pavementHeight = { road: 0.06, path: 0.055, sidewalk: 0.025 };
  const streetSiteKeys = new Set();
  for (const [index, s] of roadSegments.entries()) {
    if (yieldTask && index % 512 === 0) await yieldTask();
    const width = s.width;
    const mapped = hasEdeMappedSurface(s);
    for (const surface of mapped ? [] : pavementBySegment.get(s)) {
      const pieces = visiblePavement(surface);
      if (!pieces.length) continue;
      const naturalTrail = surface.kind === 'path' && s.a.z < northStart
        && ['track', 'bridleway', 'path'].includes(s.road.kind)
        && !corridorDetail.zones.some(([left, top, right, bottom]) =>
          s.a.x >= left && s.a.x <= right && s.a.z >= top && s.a.z <= bottom);
      const signedTrail = EDE_MTB_WAYS.has(s.road.id) && /^(path|track)$/.test(s.road.kind);
      const { kind } = surface;
      const material = kind === 'sidewalk' ? 'tile' : osmRoadMaterial(s.road) ?? (naturalTrail || signedTrail ? 'sand' : undefined);
      const smoothGround = material === 'sand' || material === 'gravel' || (!material && kind === 'path');
      const tintSource = kind === 'sidewalk' ? undefined : s;
      const build = target => {
        const geometries = pieces.map(piece => edePolygonGeometry(piece, [], pavementHeight[kind]));
        // Keep each segment batched even when clipping splits it into several fragments.
        const joined = geometries.length === 1 ? geometries[0] : mergeGeometries(geometries);
        if (geometries.length > 1) geometries.forEach(geometry => geometry.dispose());
        const geometry = drapeEdeSurface(joined, true, s.road.id, false, undefined, undefined, false, smoothGround);
        if (material) collectPaving(geometry, material, Math.atan2(s.uz, s.ux), tintSource, undefined, target);
        else if (kind === 'road') collect(geometry, roadMat, s, undefined, target);
        else {
          const cycleway = s.road.kind === 'cycleway';
          setPavingStyle(geometry, cycleway ? 0 : 2);
          collect(geometry, pavingMat, cycleway ? s : null, undefined, target);
        }
      };
      if (kind === 'sidewalk') clippedSidewalkPieces += pieces.length;
      if (!material && kind === 'path') clippedPedestrianPieces += pieces.length;
      if (compact || EDE_DATA.meta.fullMunicipality) {
        const bounds = edeBounds(pieces.flat());
        const cycleway = s.road.kind === 'cycleway';
        const batch = material ? material === 'asphalt' ? 'asphalt' : 'mapped' : kind === 'road' ? 'asphalt' : kind;
        const packedPieces = pieces.map(piece => {
          const flat = new Float32Array(piece.length * 2);
          for (let i = 0; i < piece.length; i++) {
            flat[i * 2] = piece[i].x;
            flat[i * 2 + 1] = piece[i].z;
          }
          return flat;
        });
        pavingTiles.add(bounds, null, { bounds, pieces: packedPieces, rise: pavementHeight[kind], wayId: s.road.id,
          material: batch, style: material ? EDE_PAVING_STYLE[material] : cycleway ? 0 : 2, smoothGround,
          angle: Math.atan2(s.uz, s.ux), segment: material || kind === 'road' || kind === 'path' && cycleway ? tintSource : null });
      } else build(collections);
    }
    if (!isCarriageway(s)) continue;
    const nx = -s.uz, nz = s.ux;
    if (!compact && !mapped && curbedKinds.has(s.road.kind)) for (const side of [-1, 1]) {
      const offset = side * (width / 2 + 0.08);
      const a = { x: s.a.x + nx * offset, z: s.a.z + nz * offset };
      const b = { x: s.b.x + nx * offset, z: s.b.z + nz * offset };
      for (const [start, end] of curbIntervals(a, b, s, nearbyPavement(edeBounds([a, b]), 0.24))) {
        const length = s.len * (end - start);
        if (length < 2.5) continue;
        const mid = (start + end) / 2;
        const x = a.x + (b.x - a.x) * mid, z = a.z + (b.z - a.z) * mid;
        if (gradeWayAt(s.road.id, x, z, 2) || gradeCuts({ minX: x - 0.12, maxX: x + 0.12, minZ: z - 0.12, maxZ: z + 0.12 }).length) continue;
        const geometry = curbBoxGeometry(THREE, length, 0.18, 0.16, terrain ? Math.ceil(length / terrain.step) : 1);
        geometry.rotateY(-Math.atan2(s.uz, s.ux));
        geometry.translate(x, 0.08, z);
        collect(drapeEdeVertices(geometry), curbMat);
        curbRuns++;
      }
    }
    if (s.len >= 12 && s.road.kind !== 'service') {
      const count = Math.max(1, Math.floor(s.len / 34));
      for (let k = 0; k < count; k++) for (const side of [-1, 1]) {
        const t = (k + 0.5) / count, x = s.a.x + s.ux * s.len * t + nx * side * (width / 2 + 1.3),
          z = s.a.z + s.uz * s.len * t + nz * side * (width / 2 + 1.3);
        const key = `${Math.round(x / 14)}/${Math.round(z / 14)}`;
        if (streetSiteKeys.has(key)) continue;
        streetSiteKeys.add(key);
        edeStreetSites.push({ x, z, nx: -nx * side, nz: -nz * side, ux: s.ux, uz: s.uz, name: s.road.name || '', road: s.road });
      }
    }
  }
  pavementIndex.clear();
  pavementBySegment.clear();
  const ballastMat = createEdeRailBallastMaterial(RAIL_BALLAST_WIDTH);
  const footprintAt = indexBallastFootprints(surveyedPaving.railFootprints ?? []);
  const railMat = new THREE.MeshStandardNodeMaterial({ color: 0xb5ada0, metalness: 0.35, roughness: 0.47 });
  let railWays = 0, mappedBallastSections = 0;
  const railCorridors = getRailCorridors();
  for (const railway of EDE_DATA.railways || []) {
    if (railway.tunnel || railway.pts.length < 4) continue;
    const fitted = railCorridors.get(railway.id);
    const points = fitted ? null : edePoints(railway.pts);
    const sections = fitted?.sections ?? gradeSections({
      width: RAIL_BALLAST_WIDTH,
      points: points.map(({ x, z }) => [x, z, railHeightAt(railway.id, x, z) ?? terrainHeightAt(x, z)])
    });
    for (let i = 0; i < sections.length; i += 48) {
      const chunk = sections.slice(i, i + 48);
      const bed = buildRailBallastGeometry(chunk, railway.layer ?? 0,
        railway.bridge, footprintAt, railBedHeightAt, isEdeTrafficPavement);
      mappedBallastSections += bed.userData.mappedSections;
      collect(bed, ballastMat);
      if (fitted) {
        for (const side of [-1, 1]) collect(edeRailStrip(chunk, 0.045, RAIL_TOP, side * 1.435 / 2), railMat);
      }
    }
    if (fitted) {
      railWays++;
      continue;
    }
    let distance = 0;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      if (length < 0.1) continue;
      const ux = (b.x - a.x) / length, uz = (b.z - a.z) / length;
      // shortcut: bridge approach heights define an estimated profile until surveyed decks are available.
      const startY = railway.bridge ? terrainHeightAt(a.x, a.z) : 0;
      const rise = railway.bridge ? terrainHeightAt(b.x, b.z) - startY : 0;
      const trackStrip = (halfWidth, y, offset = 0) => {
        const geometry = railway.bridge
          ? edeStrip(a, b, halfWidth, y, offset) : drapeEdeSurface(edeStrip(a, b, halfWidth, y, offset));
        const position = geometry.getAttribute('position');
        let changed = false;
        for (let j = 0; j < position.count; j++) {
          const x = position.getX(j), z = position.getZ(j);
          const along = (x - a.x) * ux + (z - a.z) * uz;
          const fitted = railHeightAt(railway.id, a.x + ux * along, a.z + uz * along);
          if (fitted === undefined && !railway.bridge) continue;
          position.setY(j, y + (fitted ?? startY + rise * along / length));
          changed = true;
        }
        if (changed) geometry.computeVertexNormals();
        return geometry;
      };

      for (const side of [-1, 1]) collect(trackStrip(0.045, RAIL_TOP, side * 1.435 / 2), railMat);
      distance += length;
    }
    if (distance > 0) railWays++;
  }

  if (treeInventory) {
    for (const source of [treeInventory, EDE_DATA.northTrees ?? []]) for (const tree of source) {
      const verge = treeDisplayPosition(tree, streetClearance);
      if (verge === null) continue;
      const x = verge?.[0] ?? tree.x, z = verge?.[1] ?? tree.z;
      if (!containsPlayablePoint(x, z) || waterAt(x, z)) continue;
      const block = blockAt(x, z);
      if (block && !block.park && !block.sidewalk) continue;
      // Seed the phenotype at the source stem, then ground the tree at the corrected position.
      const record = source === treeInventory ? tree : { x: tree.x, z: tree.z, height: tree.h, species: 255 };
      const site = registeredTreeSite(record, terrainHeightAt(x, z), treeTypes, treeAI, woodlandComposition?.coverAt);
      if (verge) [site.x, site.z] = verge;
      parkTreeSites.push(site);
    }
  } else {
    for (const tree of EDE_DATA.trees || []) {
      if (waterAt(tree.x, tree.z)) continue;
      const h = Math.abs(Math.sin(tree.x * 1.9 + tree.z * 8.1));
      parkTreeSites.push({ x: tree.x, z: tree.z, y: terrainHeightAt(tree.x, tree.z) + 0.09, scale: tree.h ? Math.max(0.45, Math.min(1.8, tree.h / 13)) : 0.66 + h * 0.62,
        species: h < 0.42 ? 0 : h < 0.65 ? 1 : 2, yaw: h * Math.PI * 2 });
    }
  }
  const [courtX, courtZ] = LUNTEREN_STRUCTURES.middelpuntRing;
  const inMiddelpunt = (x, z) => EDE_DATA.meta.north && (x - courtX) ** 2 + (z - courtZ) ** 2 < 12.6 ** 2;
  if (EDE_DATA.meta.north) {
    const [x, z] = LUNTEREN_STRUCTURES.middelpuntLime;
    const lime = edeTreeSite({ x, z, height: 12.0, species: 0, crownWidth: 7, seasonGroup: 0, sources: 8 }, terrainHeightAt(x, z));
    const mapped = parkTreeSites.find(tree => Math.hypot(tree.x - x, tree.z - z) < 0.25);
    if (mapped) Object.assign(mapped, lime);
    else parkTreeSites.push(lime);
  }
  // OSM often maps a wooded area without mapping each individual tree. Fill
  // those patches procedurally, preserving mapped trees and clear paths.
  const mappedTreeCount = parkTreeSites.length;
  const treeCells = new Map();
  const indexTree = tree => {
    const key = `${Math.floor(tree.x / 8)}/${Math.floor(tree.z / 8)}`;
    if (!treeCells.has(key)) treeCells.set(key, []);
    treeCells.get(key).push(tree);
  };
  parkTreeSites.forEach(indexTree);
  const nearbyTree = (x, z, radius = 7) => {
    const ix = Math.floor(x / 8), iz = Math.floor(z / 8);
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      if ((treeCells.get(`${ix + dx}/${iz + dz}`) || []).some(t => Math.hypot(t.x - x, t.z - z) < radius)) return true;
    }
    return false;
  };
  // Site surveys share the ordinary terrain grounding, instancing and canopy LOD.
  const surveyedTrees = REEMST_TREES.map(tree => edeTreeSite(tree, terrainHeightAt(tree.x, tree.z)));
  for (const tree of [...BERGHAIN_TREE_SITES, ...surveyedTrees]) {
    if (waterAt(tree.x, tree.z) || nearbyTree(tree.x, tree.z, tree.isShrub ? 1.25 : 5)) continue;
    parkTreeSites.push(tree); indexTree(tree);
  }
  const landmarkTrees = parkTreeSites.length - mappedTreeCount;
  const hash = (x, z, seed) => { const n = Math.sin(x * 12.9898 + z * 78.233 + seed) * 43758.5453; return n - Math.floor(n); };
  const measuredForest = new Set((forestCells || []).filter(cell => cell.step === 10)
    .map(({ bounds }) => detailKey(Math.floor(bounds[0] / 500), Math.floor(bounds[1] / 500))));
  const outsideTown = (x, z) => baseBounds &&
    (x < baseBounds[0] || x > baseBounds[2] || z < baseBounds[1] || z > baseBounds[3]);
  const woodlandCover = woodlandComposition?.coverAt;
  const plantWoodlandTree = (x, z, gx, gz, extra, clearance = 7) => {
    if (inMiddelpunt(x, z) || nearbyTree(x, z, clearance) || waterAt(x, z) || !containsPlayablePoint(x, z)) return;
    const fill = canopyDensity?.get(`${Math.floor(x / 200)}/${Math.floor(z / 200)}`);
    if (fill !== undefined && hash(gx, gz, extra ? 8 : 4) > fill) return;
    if (LANDMARK_EXCLUSIONS.some(b => x > b.minX - 4 && x < b.maxX + 4 && z > b.minZ - 4 && z < b.maxZ + 4)) return;
    if (nearestRoads(x, z, 20).some(q => q.dist < q.road.w / 2 + 3)) return;
    if (nearbyRailHeightAt(x, z, 5) !== undefined) return;
    const block = blockAt(x, z);
    if (block && !block.park && !block.sidewalk) return;
    const h = hash(gx, gz, extra ? 7 : 3);
    const species = woodlandTreeSpecies(woodlandCover?.(x, z), x, z, h < 0.5 ? 0 : h < 0.8 ? 1 : 2);
    const tree = { x, z, y: terrainHeightAt(x, z) + 0.09, scale: 0.7 + h * 0.5,
      species, yaw: h * Math.PI * 2, generatedWoodland: true };
    parkTreeSites.push(tree);
    indexTree(tree);
  };

  const beforeNorthernWoodland = parkTreeSites.length;
  for (const [x, z, height] of northernTreeSamples) {
    if (!Number.isFinite(x + z + height) || height < 4 || height > 40 ||
        inMiddelpunt(x, z) || nearbyTree(x, z) || waterAt(x, z) || nearbyRailHeightAt(x, z, 6) !== undefined
        || !containsPlayablePoint(x, z)) continue;
    if (nearestRoads(x, z, 20).some(q => q.dist < q.road.w / 2 + 3)) continue;
    const block = blockAt(x, z);
    if (block && !block.park && !block.sidewalk) continue;
    const tree = woodlandSampleSite(x, z, height, terrainHeightAt(x, z), treeAI, woodlandCover);
    parkTreeSites.push(tree);
    indexTree(tree);
  }

  const northernWoodlandTrees = parkTreeSites.length - beforeNorthernWoodland;
  const woodland = [];
  for (const [i, park] of (EDE_DATA.parks || []).entries()) {
    if (!['wood', 'forest'].includes(park.kind)) continue;
    const ring = edePoints(park.ring), holes = (park.holes || []).map(edePoints), bounds = edeBounds(ring);
    const [left, top, right, bottom] = baseBounds && i < baseParks ? baseBounds :
      [ISLAND_BOUNDS.minX, ISLAND_BOUNDS.minZ, ISLAND_BOUNDS.maxX, ISLAND_BOUNDS.maxZ];
    woodland.push({ ring, holes, west: Math.max(bounds.minX, left), north: Math.max(bounds.minZ, top),
      east: Math.min(bounds.maxX, right), south: Math.min(bounds.maxZ, bottom) });
  }
  const land = landCover?.texture.image;
  const coverAt = (x, z) => {
    if (!land) return 0;
    const col = Math.floor((x - landCover.minX) * land.width / landCover.sizeX);
    const row = Math.floor((z - landCover.minZ) * land.height / landCover.sizeZ);
    return col >= 0 && col < land.width && row >= 0 && row < land.height ? land.data[row * land.width + col] : 0;
  };
  // Keep the original trunks, then fill the spaces between their grid points.
  for (const offset of [0, spacing / 2]) {
    const extra = offset !== 0;
    const jitter = extra ? 7 : 10;
    for (const { ring, holes, west, north, east, south } of woodland) {
      for (let gx = Math.ceil((west - offset) / spacing); gx <= Math.floor((east - offset) / spacing); gx++) {
        for (let gz = Math.ceil((north - offset) / spacing); gz <= Math.floor((south - offset) / spacing); gz++) {
          const x = gx * spacing + offset + (hash(gx, gz, extra ? 5 : 1) - 0.5) * jitter;
          const z = gz * spacing + offset + (hash(gx, gz, extra ? 6 : 2) - 0.5) * jitter;
          if (outsideTown(x, z) && !nearExpansionDetail(x, z)) {
            const measured = measuredForest.has(detailKey(Math.floor(x / 500), Math.floor(z / 500)));
            const stride = !extra && measured ? 8 : 4;
            if (gx % stride || gz % stride) continue;
          }
          const cover = extra && coverAt(x, z);
          if (cover && cover !== 1) continue;
          if (!pointInPoly(ring, x, z) || holes.some(h => pointInPoly(h, x, z))) continue;
          plantWoodlandTree(x, z, gx, gz, extra);
        }
      }
    }
  }
  if (land) {
    // BGT also marks wooded patches missing from OSM. Sample beyond the trunk so that narrow hedges stay clear.
    for (let gx = Math.ceil(landCover.minX / spacing); gx * spacing < landCover.minX + landCover.sizeX; gx++) {
      for (let gz = Math.ceil(landCover.minZ / spacing); gz * spacing < landCover.minZ + landCover.sizeZ; gz++) {
        const x = gx * spacing + (hash(gx, gz, 1) - 0.5) * 10;
        const z = gz * spacing + (hash(gx, gz, 2) - 0.5) * 10;
        if (coverAt(x, z) !== 1 || coverAt(x - 2.5, z) !== 1 || coverAt(x + 2.5, z) !== 1 ||
            coverAt(x, z - 2.5) !== 1 || coverAt(x, z + 2.5) !== 1) continue;
        if (x < ISLAND_BOUNDS.minX || x > ISLAND_BOUNDS.maxX || z < ISLAND_BOUNDS.minZ || z > ISLAND_BOUNDS.maxZ) continue;
        plantWoodlandTree(x, z, gx, gz, true);
      }
    }
  }
  // Infill mapped Scots pine stands after the other placement passes have claimed their sites.
  if (woodlandComposition && !compact) {
    const { pineCells, step } = woodlandComposition;
    for (const [cx, cz] of pineCells) {
      const gx = cx / step, gz = cz / step;
      const x = cx + (hash(gx, gz, 21) - 0.5) * step * 0.5;
      const z = cz + (hash(gx, gz, 22) - 0.5) * step * 0.5;
      if (coverAt(x, z) > 1) continue;
      plantWoodlandTree(x, z, gx, gz, true, 5);
    }
  }
  // Merge in spatially modest batches, retaining the original TSL node materials
  // including wet asphalt and animated water.
  function mergeCityBatches(source, destination) {
    for (const [material, geometries] of source) {
      let firstMesh;
      for (const cell of edeGeometryGroups(geometries)) {
        const indexed = [], nonIndexed = [];
        for (const g of cell) (g.index ? indexed : nonIndexed).push(g);
        for (const groupList of [indexed, nonIndexed]) {
          for (let i = 0; i < groupList.length; i += 300) {
            const chunk = groupList.slice(i, i + 300);
            const merged = chunk.length === 1 ? chunk[0] : mergeGeometries(chunk, false);
            if (chunk.length > 1) chunk.forEach(g => g.dispose());
            if (!merged) continue;
            const mesh = new THREE.Mesh(merged, material);
            mesh.receiveShadow = material !== waterMat; mesh.castShadow = material === curbMat;
            if (terrain && material === terrainMat) mesh.name = 'Ede legacy terrain';
            if (material === railMat) mesh.name = 'Ede rails';
            if (material === ballastMat) mesh.name = 'Ede rail ballast';
            if (material === waterMat) mesh.userData.keepInAerial = true;
            if (firstMesh) mesh.userData.sharesPipelineWith = firstMesh;
            else firstMesh = mesh;
            destination.add(mesh);
          }
        }
      }
    }
  }
  mergeCityBatches(collections, group);
  collections.clear();
  woodland.length = 0;
  treeCells.clear();
  detailCells.clear();
  streetSiteKeys.clear();
  fringeSurfaces.clear();

  group.userData = { city: 'Ede', source: 'OpenStreetMap', terrain: terrain ? 'PDOK AHN' : null, roads: roadSegments.length, railways: railWays, mappedBallastSections, treeInventory: treeInventory?.length || 0, mappedTrees: mappedTreeCount, landmarkTrees, northernWoodlandTrees, proceduralWoodlandTrees: parkTreeSites.length - mappedTreeCount - landmarkTrees,
    mappedPavingCount, clippedPedestrianPieces, clippedSidewalkPieces, curbRuns, flatPonds, junctionClippedCurbs: true, junctionClippedSidewalks: true };
  scene.add(group);
  return { group, sidewalks, footprints, highwayLanes: [], colliders, pavingTiles, shorelineCuts,
    get waterLevels() { return waterLevels; },
    setWaterLevels(levels) {
      for (const level of levels) {
        for (const mesh of frankenengMeshes.get(level.waterId)) {
          mesh.position.y = level.y;
          // The static city scene skips automatic world-matrix updates.
          mesh.updateMatrixWorld();
        }
      }
      waterLevels = levels;
    },
  };
}

/**
 * Sutherland-Hodgman clip of polygon [{x, z}] to the half-plane nx * x + nz * z >= c.
 */
function clipPolygonHalfPlane(pts, nx, nz, c) {
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const da = nx * a.x + nz * a.z - c;
    const db = nx * b.x + nz * b.z - c;
    if (da >= 0) out.push(a);
    if ((da >= 0) !== (db >= 0)) {
      const t = da / (da - db);
      out.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
    }
  }
  return out;
}

function setPavingStyle(geo, style) {
  const uvAttr = geo.attributes.uv;
  for (let i = 0; i < uvAttr.count; i++) uvAttr.setXY(i, style, 0);
  uvAttr.needsUpdate = true;
  return geo;
}

export {
  buildCityGrid,
  centralParkClearings,
  parkTreeSites,
  parkLampSites,
  pavedPlazaRects,
  sidewalkBlocks,
  edeStreetSites
};
