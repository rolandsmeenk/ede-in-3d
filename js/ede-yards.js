// The same reviewed role controls missing façade detail on both representations.
// Never replace a mesh, change a roof profile, or decide from a neighbouring pand.
export function indexYards(data, buildings, landmarkIds, replacements) {
  if (data.version !== 1 || !Array.isArray(data.active)) throw new Error('Unsupported yard asset');
  const byOsm = new Map(), byBag = new Map();
  const wanted = new Set([...Object.keys(data.protected), ...data.active.map(row => row[0])]);
  const sources = new Map();
  for (const b of buildings) if (wanted.has(b.id)) sources.set(b.id, b);
  const protectedIds = [];
  for (const [osm, bag] of Object.entries(data.protected)) {
    if (landmarkIds.has(osm) && sources.has(osm) && /^\d{16}$/.test(bag)) protectedIds.push(bag);
  }
  for (const [osm, bag, role] of data.active) {
    if (!/^[wr]\d+$/.test(osm) || !/^\d{16}$/.test(bag) || byOsm.has(osm) || byBag.has(bag))
      throw new Error('Invalid or ambiguous farm building');
    const source = sources.get(osm);
    if (!source || role !== 'stal' || source.part || source.houseUnits?.length ||
        ['home', 'mixed'].includes(source.bagUse) || landmarkIds.has(osm) ||
        replacements.osm.has(osm) || replacements.bag.has(bag)) continue;
    byOsm.set(osm, role);
    byBag.set(bag, role);
  }
  // Complement incomplete historical registrations only for landmarks actually built.
  for (const bag of protectedIds) replacements.bag.add(bag);
  return { byOsm, byBag };
}

export function loadEdeYards(buildings, landmarks, replacements) {
  return fetch(new URL('../assets/ede-yards-v1.json', import.meta.url))
    .then(r => {
      if (!r.ok) throw new Error(r.statusText);
      return r.json();
    })
    .then(data => indexYards(data, buildings, landmarks, replacements))
    .catch(error => {
      console.warn('[erven] Bestaande gevels behouden', error.message);
      return null;
    });
}
