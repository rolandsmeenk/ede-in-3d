import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EDE_DATA as city } from '../js/ede-geodata.js';
import { DORPSSTRAAT_BUILDINGS } from '../js/ede-dorpsstraat-survey.js';
import { edeGableLayoutAt, edeRoofProfileAt, edeRoofProfileCandidatesAt, indexTownRoofs } from '../js/ede-roof-profiles.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const survey = JSON.parse(fs.readFileSync(path.join(root, 'assets/ede-roof-survey/roof-survey-v1.json'), 'utf8'));
const production = JSON.parse(fs.readFileSync(path.join(root, 'assets/ede-roof-profiles-v1.json'), 'utf8'));
const sourceOsmIds = {
  '0228100000047411': 'w271720923',
  '0228100000022501': 'w271717668',
  '0228100000086666': 'w1051455535',
};
const heldOut = [
  { bagId: '0228100000047411', point: [-3550, -4413], height: 11.7, kind: 'house' },
  { bagId: '0228100000022501', point: [-3521, -4440], height: 9.3, kind: 'house' },
];

function familyOf(plane) {
  if (plane.material.family) return plane.material.family;
  return ['clay_tile', 'concrete_tile'].includes(plane.material.type) ? 'tile' : plane.material.type;
}

function crossPitch(points) {
  const [a, b, c] = points;
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  return Math.atan2(Math.hypot(nx, nz), Math.abs(ny)) * 180 / Math.PI;
}

function roofShapeOf(building) {
  const directions = [];
  for (const [isRoof, ...rings] of building.faces) {
    if (!isRoof) continue;
    const points = rings[0].map(index => building.points[index]);
    let normal;
    for (let i = 1; i + 1 < points.length && !normal; i++) {
      const [a, b, c] = [points[0], points[i], points[i + 1]];
      const u = b.map((value, axis) => value - a[axis]);
      const v = c.map((value, axis) => value - a[axis]);
      const candidate = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      if (Math.hypot(...candidate) > 1e-5) normal = candidate;
    }
    const pitch = normal && Math.atan2(Math.hypot(normal[0], normal[2]), Math.abs(normal[1])) * 180 / Math.PI;
    if (!normal || pitch < 18 || pitch > 80) continue;
    if (normal[1] < 0) normal = normal.map(value => -value);
    const angle = Math.atan2(normal[2], normal[0]);
    if (!directions.some(existing => Math.abs(Math.atan2(Math.sin(existing - angle), Math.cos(existing - angle))) < 0.25)) {
      directions.push(angle);
    }
  }
  if (directions.length === 2) return 'gabled';
  if (directions.length >= 3 && directions.length <= 5) return 'hipped';
  return null;
}

const holdoutResults = heldOut.map(({ bagId, point, height, kind }) => {
  const roofShape = survey.records[bagId].geometry.roof_shape;
  const training = Object.entries(survey.records)
    .filter(([id]) => id !== bagId && heldOut.some(roof => roof.bagId === id))
    .flatMap(([id, record]) => record.planes.map(plane => ({
      bagId: id, family: familyOf(plane), confidence: plane.material.confidence,
    })))
    .filter(sample => sample.family === 'tile' && sample.confidence >= 0.62);
  const base = production.profiles[0];
  const confidence = training.length
    ? Math.min(0.9, training.reduce((sum, sample) => sum + sample.confidence, 0) / training.length * 0.92)
    : 0;
  const profile = base && confidence >= base.minimum_confidence
    ? { ...base, confidence: Math.round(confidence * 100) / 100 }
    : null;
  const excludedOsmIds = production.excludedOsmIds.filter(id => id !== sourceOsmIds[bagId]);
  const candidateData = { ...production, excludedOsmIds, profiles: profile ? [profile] : [] };
  const inferred = edeRoofProfileAt(candidateData, {
    x: point[0], z: point[1], height, kind, roofShape, osmId: sourceOsmIds[bagId],
  });
  const expected = familyOf(survey.records[bagId].planes[0]);
  return {
    held_out_bag_id: bagId,
    roof_shape: roofShape,
    training_bag_ids: [...new Set(training.map(sample => sample.bagId))],
    expected_family: expected,
    inferred_family: inferred?.material_family ?? null,
    confidence: inferred?.confidence ?? null,
    passed: inferred?.material_family === expected && inferred.confidence >= inferred.minimum_confidence,
  };
});

const candidateIds = new Set(production.coverage.compatible_row_candidates);
const rowCoverage = DORPSSTRAAT_BUILDINGS.filter(building => candidateIds.has(building.bagId)).map(building => {
  const profile = production.profiles[0];
  const ring = building.outline[0];
  const x = ring.reduce((sum, point) => sum + point[0], 0) / ring.length;
  const z = ring.reduce((sum, point) => sum + point[1], 0) / ring.length;
  const roof = Math.max(...building.points.map(point => point[1]));
  const height = roof - building.ground;
  const roofShape = roofShapeOf(building);
  const selected = edeRoofProfileAt(production, {
    x, z, height, kind: 'house', roofShape, osmId: building.osmIds[0],
  });
  const pitchedPlanes = building.faces.filter(([isRoof, ...rings]) =>
    isRoof && crossPitch(rings[0].map(index => building.points[index])) >= profile.scope.minimum_pitch_degrees
      && crossPitch(rings[0].map(index => building.points[index])) <= profile.scope.maximum_pitch_degrees).length;
  return {
    bag_id: building.bagId,
    roof_shape_from_3dbag_planes: roofShape,
    inferred_family: selected?.material_family ?? null,
    compatible_pitched_planes: pitchedPlanes,
    handled_by_existing_custom_roofscape: true,
  };
});

const normalPathCandidates = city.buildings.flatMap(building => {
  const ring = building.ring ?? [];
  if (!ring.length) return [];
  const xs = ring.filter((_, index) => index % 2 === 0), zs = ring.filter((_, index) => index % 2 === 1);
  const x = (Math.min(...xs) + Math.max(...xs)) / 2, z = (Math.min(...zs) + Math.max(...zs)) / 2;
  const profiles = edeRoofProfileCandidatesAt(production, {
    x, z, height: building.h, kind: building.kind, osmId: building.id,
  });
  return profiles?.length ? [{ ...building, x, z, profiles }] : [];
});

const districtProfiles = production.profiles.filter(profile => profile.inferred).map(profile => {
  const matches = normalPathCandidates.filter(building => building.profiles.includes(profile));
  const simpleGables = matches.filter(b => b.ring.length === 8 && !b.holes?.length && !b.roofHeight
    && ['flat', 'gabled'].includes(b.roofShape) && edeGableLayoutAt(production, {
      x: b.x, z: b.z, height: b.h, kind: b.kind, osmId: b.id,
    }, Array.from({ length: 4 }, (_, i) => ({ x: b.ring[i * 2], z: b.ring[i * 2 + 1] }))));
  const holdouts = profile.holdouts.map(sample => {
    const b = matches.find(building => building.id === sample.osm_id);
    const record = survey.records[sample.bag_id];
    const planes = record.planes.filter(plane => plane.material.confidence > 0);
    const predicted = b && edeRoofProfileAt(production, {
      x: b.x, z: b.z, height: b.h, kind: b.kind, osmId: b.id, roofShape: record.geometry.roof_shape,
    });
    const passed = predicted === profile && planes.length > 0 && planes.every(plane =>
      familyOf(plane) === profile.material_family) && (sample.pitch_error_degrees ?? 0) <= 3;
    return { bag_id: sample.bag_id, pitch_error_degrees: sample.pitch_error_degrees, passed };
  });
  return { id: profile.id, area_type: profile.area_type ?? 'district', candidate_footprints: matches.length,
    simple_gable_candidates: simpleGables.length, holdouts };
});

const town = JSON.parse(fs.readFileSync(path.join(root, 'assets/ede-town-roofs-v1.json'), 'utf8'));
const fittings = JSON.parse(fs.readFileSync(path.join(root, 'assets/ede-roof-fittings-v1.json'), 'utf8'));
const villages = JSON.parse(fs.readFileSync(path.join(root, 'assets/ede-village-fittings-v1.json'), 'utf8'));
const indexed = indexTownRoofs({ ...production }, town, fittings, villages);
const fittingCoverage = { buildings: Object.keys(fittings.records).length, solar_array: 0, rooflight: 0, simpleCandidates: 0 };
const villageCoverage = {};
for (const dataset of [fittings, villages]) for (const [id, record] of Object.entries(dataset.records)) {
  const counts = dataset === fittings ? fittingCoverage : villageCoverage[record.area] ??=
    { buildings: 0, solar_array: 0, rooflight: 0, simpleCandidates: 0 };
  if (dataset === villages) {
    if (!record.area || fittings.records[id]) throw Error('Invalid village assignment ' + id);
    counts.buildings++;
  }
  const features = indexed.fittingsByBag.get(id);
  if (survey.records[id] || features?.length !== record.features.length) throw Error('Survey conflict ' + id);
  const osmId = record.osm_id;
  if (osmId) {
    const targets = indexed.fittingsByOsm.get(osmId);
    if (!record.fallback_indices.length || record.fallback_indices.some(i => {
      const outline = record.fallback_outlines?.[i] ?? features[i]?.outline_scene_xz_m;
      return !features[i] || !targets?.some(f => f.outline_scene_xz_m === outline);
    })) throw Error('Fallback mismatch ' + id);
    counts.simpleCandidates += record.fallback_indices.length;
  }
  for (const [type,plane,pitch,,confidence,points,first,crop] of record.features) {
    const [bounds] = dataset.detail_crops[crop];
    if (!['solar_array','rooflight'].includes(type) || !Number.isInteger(plane) || plane < 0 ||
        confidence < .6 || points.length < 3 || ![bounds,first].every(([x,z,e,s]) =>
          points.every(([u,v]) => u >= x && u <= e && v >= z && v <= s))) throw Error('Bad fitting ' + id);
    counts[type]++;
  }
}
const townCoverage = { colours: indexed.byBag.size, simpleGables: 0, inferredTiles: 0, reviewedTiles: 0 };
const footprints = new Map(city.buildings.map(b => [b.id, b]));
// Use the renderer on both flat and gabled fallback meshes, including partial banks.
const { registerHooks } = await import('node:module');
const hooks = registerHooks({ resolve(name, context, next) {
  if (name === 'three/webgpu') return { shortCircuit: true,
    url: new URL('../vendor/three/build/three.webgpu.js', import.meta.url).href };
  return next(name, context);
} });
const THREE = await import('../vendor/three/build/three.webgpu.js');
const { fitSurveyedRoofFeatures, createSurveyedSolarGeometry } = await import('../js/ede-roof-survey-renderer.js');
hooks.deregister();
const ringPoints = ring => Array.from({ length: ring.length / 2 },
  (_, i) => new THREE.Vector2(ring[2*i], ring[2*i+1]));
for (const [osmId, list] of indexed.fittingsByOsm) {
  const b = footprints.get(osmId);
  const points = ringPoints(b.ring), holes = b.holes.map(ringPoints);
  if (THREE.ShapeUtils.isClockWise(points)) points.reverse();
  const layout = !b.roofHeight && !holes.length && edeGableLayoutAt(indexed,
    { osmId, x: points[0].x, z: points[0].y, height: b.h, kind: b.kind },
    points.map(p => ({ x: p.x, z: p.y })));
  let vertices, indices;
  if (layout) {
    const p = points.map((_, i) => points[(i + layout.edge) % 4]);
    vertices = p.map(v => [v.x, 0, v.y]);
    for (const [i,j] of [[0,3],[1,2]]) {
      vertices.push([(p[i].x+p[j].x)/2, layout.rise, (p[i].y+p[j].y)/2]);
    }
    indices = [[0,4,5],[0,5,1],[3,2,5],[3,5,4]];
  } else {
    indices = THREE.ShapeUtils.triangulateShape(points, holes);
    vertices = [...points, ...holes.flat()].map(p => [p.x, 0, p.y]);
  }
  const triangles = indices.map(([a,b,c]) => ({ a: a*3, b: b*3, c: c*3 }));
  const fitted = fitSurveyedRoofFeatures(list, triangles, new Float32Array(vertices.flat()));
  const geometry = createSurveyedSolarGeometry(fitted);
  if (fitted.length !== list.length || !geometry || geometry.attributes.normal.array.some((v,i) =>
    !Number.isFinite(v) || (i%3 === 1 && v <= 0))) throw Error('Unsupported fitting on ' + osmId);
  geometry.dispose();
}
const reserved = new Set(production.profiles.flatMap(p => p.scope.osm_ids ?? []));
for (const [id, [osmId, tint, crop, pitch, ridge, height, simple, source]] of Object.entries(town.records)) {
  const b = footprints.get(osmId), profile = indexed.byOsm.get(osmId);
  if (!b || !profile || survey.records[id] || reserved.has(osmId) || !town.crops_m[crop] ||
      (tint && indexed.byBag.get(id) !== profile)) throw Error('Invalid town roof ' + id);
  if (source) {
    if (town.checks[source]?.material !== 'tile' || profile.pattern !== 'tile_courses') throw Error(id);
    townCoverage[profile.inferred ? 'inferredTiles' : 'reviewedTiles']++;
  }
  if (!simple || b.roofHeight || !['flat','gabled'].includes(b.roofShape)) continue;
  const outline = Array.from({length: 4}, (_, i) => ({x:b.ring[2*i], z:b.ring[2*i+1]}));
  const layout = edeGableLayoutAt(indexed, { ...outline[0], height:b.h, kind:b.kind, osmId }, outline);
  if (!layout) continue;
  const a = outline[layout.edge], end = outline[(layout.edge+1)%4];
  if (Math.abs(Math.sin(Math.atan2(end.z-a.z, end.x-a.x)-ridge*Math.PI/180)) > .35 ||
      layout.pitch_degrees !== pitch || height-layout.rise < 2.3) throw Error('Invalid gable ' + id);
  townCoverage.simpleGables++;
}
if (!townCoverage.simpleGables || !townCoverage.inferredTiles) throw Error('Missing town roof coverage');

const result = {
  fittingCoverage,
  villageCoverage,
  townCoverage,
  holdout_validation: holdoutResults,
  district_profiles: districtProfiles,
  passed: holdoutResults.every(row => row.passed) && districtProfiles.every(p => p.holdouts.every(row => row.passed)),
  row_fallback_coverage: {
    compatible_custom_roof_candidates: rowCoverage.filter(row => row.inferred_family).length,
    compatible_pitched_planes: rowCoverage.filter(row => row.inferred_family)
      .reduce((sum, row) => sum + row.compatible_pitched_planes, 0),
    custom_roofscape_profile_applications: rowCoverage.filter(row => row.inferred_family).length,
    custom_roofscape_profile_planes: rowCoverage.filter(row => row.inferred_family)
      .reduce((sum, row) => sum + row.compatible_pitched_planes, 0),
    normal_bag_path_additions_in_row: 0,
    unprocessed_map_footprints_passing_type_location_height_prefilter: normalPathCandidates
      .filter(building => building.profiles.includes(production.profiles[0])).length,
    final_shape_check: 'The normal loader applies only if loaded 3DBAG roof-plane directions also classify as hipped.',
    note: 'Two compatible hipped custom roofs receive the inferred profile in the roofscape path. The normal BAG loader skips all three replacements to avoid duplicates and remains enabled for other compatible unprocessed BAG roofs.',
    candidates: rowCoverage,
  },
};
console.log(JSON.stringify(result, null, 2));
if (!result.passed) process.exitCode = 1;
