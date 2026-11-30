const RESIDENTIAL_KINDS = new Set([
  'apartments', 'detached', 'house', 'residential', 'semidetached_house', 'terrace',
]);

let pending;

export function loadEdeRoofProfiles() {
  pending ??= fetch(new URL('../assets/ede-roof-profiles-v1.json?v=20261128-roof-profiles', import.meta.url))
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
    if (height < profile.scope.height_m[0] || height > profile.scope.height_m[1]) continue;
    if (profile.scope.building_kinds.length && !profile.scope.building_kinds.includes(normalizedKind)) continue;
    if (profile.confidence < profile.minimum_confidence) continue;
    matches.push(profile);
  }
  return matches;
}

export function edeRoofProfileAt(data, { x, z, height, kind, roofShape, osmId }) {
  const normalizedShape = typeof roofShape === 'string' ? roofShape.toLowerCase() : null;
  if (!normalizedShape) return null;
  return edeRoofProfileCandidatesAt(data, { x, z, height, kind, osmId })
    ?.find(profile => !profile.scope.roof_shapes.length || profile.scope.roof_shapes.includes(normalizedShape)) ?? null;
}
