const RESIDENTIAL_KINDS = new Set([
  'apartments', 'detached', 'house', 'residential', 'semidetached_house', 'terrace',
]);

let pending;

export function indexTownRoofs(data, town, fittings, villages) {
  if (town.version !== 1) throw new Error('Unsupported Ede town roofs');
  const byBag = new Map(), byOsm = new Map();
  for (const [id, [osm, tint, , pitch, ridge, height, simple, source]] of Object.entries(town.records)) {
    if (data.excludedBagIds.includes(id) || data.excludedOsmIds.includes(osm)) continue;
    const profile = {
      townTint: tint, fallback_colour_hex: tint, inferred: !!source && id !== source,
      pattern: source ? 'tile_courses' : null, strength: 0.45, course_spacing_m: 0.33,
      scope: { minimum_pitch_degrees: (pitch ?? 0) - 5, maximum_pitch_degrees: (pitch ?? 0) + 5 },
      // Town angles start at east. The row selector takes compass bearings from north.
      layout: simple ? { shape: 'gabled', ridge_degrees: (ridge + 90) % 180, pitch_degrees: pitch, height_m: height } : null,
    };
    if (tint) byBag.set(id, profile);
    byOsm.set(osm, profile);
  }
  const fittingsByBag = new Map(), fittingsByOsm = new Map();
  for (const dataset of [fittings, villages]) for (const [id, record] of Object.entries(dataset?.records ?? {})) {
    if (data.excludedBagIds.includes(id) || fittingsByBag.has(id)) continue;
    const features = record.features.map(([type, plane, pitch, aspect, confidence, outline]) => ({
      type, roof_plane_index: plane, pitch, aspect, confidence, outline_scene_xz_m: outline,
    }));
    fittingsByBag.set(id, features);
    const osm = record.osm_id;
    if (!osm || data.excludedOsmIds.includes(osm)) continue;
    if (!byOsm.has(osm) && record.gable) {
      const [pitch, ridge, height] = record.gable ?? [];
      byOsm.set(osm, { layout: pitch ? { shape: 'gabled', ridge_degrees: (ridge + 90) % 180,
        pitch_degrees: pitch, height_m: height } : null });
    }
    const selected = record.fallback_indices.map(i => {
      const outline = record.fallback_outlines?.[i];
      return outline ? { ...features[i], outline_scene_xz_m: outline } : features[i];
    });
    fittingsByOsm.set(osm, [...(fittingsByOsm.get(osm) ?? []), ...selected]);
  }
  return Object.assign(data, { byBag, byOsm, fittingsByBag, fittingsByOsm });
}

function loadFittings() {
  return Promise.all(['roof', 'village'].map(area =>
    fetch(new URL('../assets/ede-' + area + '-fittings-v1.json?v=2', import.meta.url))
      .then(r => r.json()).catch(error => console.warn(area + ' fittings unavailable', error))));
}

export async function loadCompactRoofFittings() {
  // The compact path only needs the surveyed buildings, not the town colour catalogue.
  return indexTownRoofs({ profiles: [], excludedBagIds: [], excludedOsmIds: [] },
    { version: 1, records: {} }, ...await loadFittings());
}

export function loadEdeRoofProfiles() {
  pending ??= fetch(new URL('../assets/ede-roof-profiles-v1.json?v=20261130-village-roofs', import.meta.url))
    .then(response => {
      if (!response.ok) throw new Error('HTTP ' + response.status);
      return response.json();
    })
    .then(data => {
      if (data.version !== 1 || !Array.isArray(data.profiles) || !Array.isArray(data.excludedOsmIds)) {
        throw new Error('Invalid Ede roof-profile data');
      }
      return Promise.all([
        fetch(new URL('../assets/ede-town-roofs-v1.json?v=1', import.meta.url)).then(r => r.json()),
        loadFittings(),
      ]).then(([town, fittings]) => indexTownRoofs(data, town, ...fittings))
        .catch(error => {
          console.warn('Town roof data unavailable', error);
          return data;
        });
    })
    .catch(error => {
      pending = null;
      throw error;
    });
  return pending;
}

export function edeRoofProfileCandidatesAt(data, { x, z, height, kind, osmId }) {
  if (!data || !Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(height)) return null;
  if (data.excludedOsmIds.includes(osmId)) return null;
  const normalizedKind = typeof kind === 'string' ? kind.toLowerCase() : null;
  if (!RESIDENTIAL_KINDS.has(normalizedKind)) return [];
  const matches = [];
  for (const profile of data.profiles) {
    const [minX, minZ, maxX, maxZ] = profile.scope.bounds_m;
    if (x < minX || x > maxX || z < minZ || z > maxZ) continue;
    if (profile.scope.osm_ids && !profile.scope.osm_ids.includes(osmId)) continue;
    if (height < profile.scope.height_m[0] || height > profile.scope.height_m[1]) continue;
    if (profile.scope.building_kinds.length && !profile.scope.building_kinds.includes(normalizedKind)) continue;
    if (profile.confidence < profile.minimum_confidence) continue;
    matches.push(profile);
  }
  return matches;
}

// Only reviewed rows or individually matched 3DBAG gables can supply missing geometry.
export function edeGableLayoutAt(data, footprint, outline) {
  if (outline.length !== 4) return null;
  const layout = edeRoofProfileCandidatesAt(data, footprint)?.find(profile =>
    profile.layout?.shape === 'gabled' && profile.layout.osm_ids.includes(footprint.osmId))?.layout
    ?? data?.byOsm?.get(footprint.osmId)?.layout;
  if (!layout) return null;
  const ridge = layout.ridge_degrees * Math.PI / 180;
  let signedArea = 0, edge = -1, ridgeSpan = 0, alignment = 0.94;
  for (let i = 0; i < 4; i++) {
    const a = outline[i], b = outline[(i + 1) % 4];
    signedArea += a.x * b.z - b.x * a.z;
    const dx = b.x - a.x, dz = b.z - a.z;
    const span = Math.hypot(dx, dz);
    if (span < 0.1) continue;
    const score = Math.abs(dx * Math.sin(ridge) - dz * Math.cos(ridge)) / span;
    if (score <= alignment) continue;
    edge = i;
    ridgeSpan = span;
    alignment = score;
  }
  if (edge < 0) return null;
  const rise = Math.abs(signedArea) / (4 * ridgeSpan) * Math.tan(layout.pitch_degrees * Math.PI / 180);
  return rise > 0.6 && rise <= layout.height_m - 2.3 ? { ...layout, edge, rise } : null;
}

export function edeRoofProfileAt(data, { x, z, height, kind, roofShape, osmId }) {
  const normalizedShape = typeof roofShape === 'string' ? roofShape.toLowerCase() : null;
  if (!normalizedShape) return null;
  return edeRoofProfileCandidatesAt(data, { x, z, height, kind, osmId })
    ?.find(profile => !profile.scope.roof_shapes.length || profile.scope.roof_shapes.includes(normalizedShape)) ?? null;
}
