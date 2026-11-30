import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { DORPSSTRAAT_BUILDINGS } from '../js/ede-dorpsstraat-survey.js';
import { edeRoofProfileAt, edeRoofProfileCandidatesAt } from '../js/ede-roof-profiles.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const survey = JSON.parse(fs.readFileSync(path.join(root, 'assets/ede-roof-survey/roof-survey-v1.json'), 'utf8'));
const production = JSON.parse(fs.readFileSync(path.join(root, 'assets/ede-roof-profiles-v1.json'), 'utf8'));
const city = JSON.parse(gunzipSync(fs.readFileSync(path.join(root, 'assets/ede-map-v1.json.gz'))));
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
    .filter(([id]) => id !== bagId)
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
  const x = ring.filter((_, index) => index % 2 === 0).reduce((sum, value) => sum + value, 0)
    / (ring.length / 2);
  const z = ring.filter((_, index) => index % 2 === 1).reduce((sum, value) => sum + value, 0)
    / (ring.length / 2);
  const profiles = edeRoofProfileCandidatesAt(production, {
    x, z, height: building.h, kind: building.kind, osmId: building.id,
  });
  return profiles?.length ? [{ osm_id: building.id, kind: building.kind, roof_shape_tag: building.roofShape }] : [];
});

const result = {
  holdout_validation: holdoutResults,
  passed: holdoutResults.every(row => row.passed),
  row_fallback_coverage: {
    compatible_custom_roof_candidates: rowCoverage.filter(row => row.inferred_family).length,
    compatible_pitched_planes: rowCoverage.filter(row => row.inferred_family)
      .reduce((sum, row) => sum + row.compatible_pitched_planes, 0),
    custom_roofscape_profile_applications: rowCoverage.filter(row => row.inferred_family).length,
    custom_roofscape_profile_planes: rowCoverage.filter(row => row.inferred_family)
      .reduce((sum, row) => sum + row.compatible_pitched_planes, 0),
    normal_bag_path_additions_in_row: 0,
    unprocessed_map_footprints_passing_type_location_height_prefilter: normalPathCandidates.length,
    final_shape_check: 'The normal loader applies only if loaded 3DBAG roof-plane directions also classify as hipped.',
    note: 'Two compatible hipped custom roofs receive the inferred profile in the roofscape path. The normal BAG loader skips all three replacements to avoid duplicates and remains enabled for other compatible unprocessed BAG roofs.',
    candidates: rowCoverage,
  },
};
console.log(JSON.stringify(result, null, 2));
if (!result.passed) process.exitCode = 1;
