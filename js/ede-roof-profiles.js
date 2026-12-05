const RESIDENTIAL_KINDS = new Set([
  'apartments', 'detached', 'house', 'residential', 'semidetached_house', 'terrace',
]);

let pending;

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
      return data;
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

// Only reviewed members can supply geometry where OpenStreetMap lacks a measured roof.
export function edeGableLayoutAt(data, footprint, outline) {
  if (outline.length !== 4) return null;
  const layout = edeRoofProfileCandidatesAt(data, footprint)?.find(profile =>
    profile.layout?.shape === 'gabled' && profile.layout.osm_ids.includes(footprint.osmId))?.layout;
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
  return rise > 0.6 ? { ...layout, edge, rise } : null;
}

export function edeRoofProfileAt(data, { x, z, height, kind, roofShape, osmId }) {
  const normalizedShape = typeof roofShape === 'string' ? roofShape.toLowerCase() : null;
  if (!normalizedShape) return null;
  return edeRoofProfileCandidatesAt(data, { x, z, height, kind, osmId })
    ?.find(profile => !profile.scope.roof_shapes.length || profile.scope.roof_shapes.includes(normalizedShape)) ?? null;
}
