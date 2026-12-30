// Sparse display overrides. Original coordinates are part of each key so a new survey automatically wins.
export function decodeStreetClearance(asset) {
  const invalid = () => new Error('Invalid Ede street clearance');
  if (asset?.version !== 1 || !asset.corrections || !Array.isArray(asset.hedges)
      || !asset.hedges.every(id => typeof id === 'string')) throw invalid();
  const trees = new Map(), lamps = new Map(), furniture = new Map();
  const hedges = new Set(asset.hedges);
  for (const [kind, rows] of Object.entries(asset.corrections)) {
    const index = kind === 'tree' ? trees : kind === 'lamp' ? lamps : furniture;
    const start = index === furniture ? 1 : 0;
    for (const row of rows) {
      if (!Array.isArray(row) || start && typeof row[0] !== 'string'
          || ![start + 2, start + 4].includes(row.length) || !row.slice(start).every(Number.isFinite)) throw invalid();
      const [x, z, toX, toZ] = row.slice(start);
      const key = start ? `${kind}/${row[0]}/${x}/${z}` : `${x}/${z}`;
      if (index.has(key) || toX !== undefined && Math.hypot(toX - x, toZ - z) > 2) throw invalid();
      index.set(key, toX === undefined ? null : [toX, toZ]);
    }
  }

  const stats = { moved: {}, hidden: {}, isolatedHedges: hedges.size };
  function destination(index, key, kind) {
    const point = index.get(key);
    if (point !== undefined) {
      const counts = point ? stats.moved : stats.hidden;
      counts[kind] = (counts[kind] ?? 0) + 1;
    }
    return point;
  }
  return {
    stats,
    tree(tree) {
      if (!(tree.sources & 8)) return destination(trees, `${tree.x}/${tree.z}`, 'tree');
    },
    lamps(records, groundAt) {
      const placed = [];
      for (const [sourceIndex, lamp] of records.entries()) {
        const to = lamp.surveyed || lamp.fitted || lamp.layer || lamp.doubleArm ? undefined
          : destination(lamps, `${lamp.x}/${lamp.z}`, 'lamp');
        if (to === null) continue;
        // Keep the source identity for posters and the original street-name sign sampling.
        const site = placed.length === sourceIndex && !to ? lamp : { ...lamp, sourceIndex };
        if (to) Object.assign(site, { sourceLamp: lamp, x: to[0], z: to[1], baseY: groundAt(...to) });
        placed.push(site);
      }
      return placed;
    },
    keepHedge(row) {
      return row.type !== 'hedge' || row.status !== 'inferred' || !hedges.has(row.id);
    },
    features(records) {
      const placed = [];
      for (const row of records) {
        if (!this.keepHedge(row)) continue;
        const to = !row.position || row.level || row.profileId || row.surveyY != null || row.topY != null
          || !Object.hasOwn(asset.corrections, row.type) ? undefined
          : destination(furniture, `${row.type}/${row.id}/${row.position[0]}/${row.position[1]}`, row.type);
        if (to !== null) placed.push(to ? { ...row, position: to } : row);
      }
      return placed;
    }
  };
}

export async function loadStreetClearance() {
  const response = await fetch(new URL('../assets/ede-street-clearance.json.gz?v=1', import.meta.url));
  if (!response.ok) throw new Error(`Ede street clearance request failed: ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  const body = new Response(bytes);
  const json = bytes[0] === 31 && bytes[1] === 139
    ? new Response(body.body.pipeThrough(new DecompressionStream('gzip'))) : body;
  return decodeStreetClearance(await json.json());
}
