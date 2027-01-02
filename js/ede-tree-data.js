import { EVERGREEN } from './ede-tree-types.js';

// EDT1 through EDT4 store tree records in the existing Oude Kerk scene frame.
// Records hold x/z in 20 cm steps, height in decimetres and trunk diameter in centimetres.
export function decodeEdeTrees(buffer) {
  const view = new DataView(buffer);
  const invalid = () => new Error('Invalid Ede tree asset');
  if (view.byteLength < 8) throw invalid();
  const magic = view.getUint32(0, true);
  const wide = magic === 0x34544445;
  const expanded = wide || magic === 0x33544445;
  const hasCrowns = expanded || magic === 0x32544445;
  if (!hasCrowns && magic !== 0x31544445) throw invalid();
  const count = view.getUint32(4, true);
  const coordinates = wide ? 8 : 4;
  const recordSize = coordinates + 5;
  const maxRecordSize = recordSize + (expanded ? 2 : Number(hasCrowns));
  if (!count || view.byteLength < 8 + count * recordSize || view.byteLength > 8 + count * maxRecordSize) throw invalid();

  const trees = new Array(count);
  let offset = 8;
  for (let i = 0; i < count; i++) {
    if (offset + recordSize > view.byteLength) throw invalid();
    const fields = offset + coordinates;
    const species = view.getUint8(fields + 3), sources = view.getUint8(fields + 4);
    if ((species > 3 && species !== 255) || sources < 1 || sources > (expanded ? 255 : hasCrowns ? 15 : 7)) throw invalid();
    const crown = Boolean(sources & (expanded ? 72 : 8));
    const group = Boolean(sources & 128);
    const next = offset + recordSize + Number(crown) + Number(group);
    if (next > view.byteLength) throw invalid();
    const seasonGroup = group ? view.getUint8(next - 1) : undefined;
    if (seasonGroup > 7) throw invalid();
    trees[i] = {
      x: (wide ? view.getInt32(offset, true) : view.getInt16(offset, true)) / 5,
      z: (wide ? view.getInt32(offset + 4, true) : view.getInt16(offset + 2, true)) / 5,
      height: view.getUint16(fields, true) / 10,
      trunkDiameter: view.getUint8(fields + 2) / 100,
      species,
      sources,
      ...(crown ? { crownWidth: view.getUint8(offset + recordSize) / 10 } : {}),
      ...(group ? { seasonGroup } : {})
    };
    offset = next;
  }
  if (offset !== view.byteLength) throw invalid();
  return trees;
}

// Only the rendered tree moves. Registration, training and GIS use the source key.
const reviewedPositions = new Map([
  // Four BGT stems inside the WVEde return go on its south verge.
  ['-2026.4/1366.6', [-2025.55, 1369.06]],
  ['-2023.2/1364.6', [-2022.38, 1368.19]],
  ['-2018.6/1365', [-2018.28, 1367.49]],
  ['-2013.2/1363.6', [-2013.03, 1367.01]],
  // Selterskampweg, Bennekom. Keep clear of the simulated traffic lane.
  ['935.4/4347.4', [936.6, 4347.4]],
]);

export function treeDisplayPosition(tree, streetClearance) {
  return reviewedPositions.get(`${tree.x}/${tree.z}`) ?? streetClearance?.tree(tree);
}

// Only bounded diameter classes have a midpoint. Existing measurements take priority.
const diameterMidpoint = new Map([
  ['0,2 tot 0,3 m.', .25], ['0,3 tot 0,5 m.', .4], ['0,5 tot 1 m.', .75], ['1 tot 1,5 m.', 1.25]
]);

// A registered botanical name can tell us more than the closest available 3D model.
// Keep EDT group numbers and distinguish foliage from the crown shape (e.g. bald cypress).
const evergreenGenera = new Map([
  ['pinus', EVERGREEN.pine], ['picea', EVERGREEN.spruce], ['abies', EVERGREEN.fir],
  ['pseudotsuga', EVERGREEN.fir], ['taxus', EVERGREEN.yew],
  ...['chamaecyparis', 'cryptomeria', 'cupressocyparis', 'cupressus', 'juniperus', 'thuja']
    .map(genus => [genus, EVERGREEN.cypress]),
  ...['araucaria', 'cedrus', 'sequoia', 'sequoiadendron'].map(genus => [genus, EVERGREEN.conifer])
]);

function botanicalSeason(latin) {
  if (!latin) return;
  const genus = latin.split(' ')[0].toLowerCase();
  if (/^(Quercus ilex|Ilex aquifolium|Elaeagnus (?:× )?ebbing(?:ei|el)|Prunus laurocerasus)\b/i.test(latin)) {
    const profile = genus === 'quercus' ? EVERGREEN.holmOak
      : genus === 'elaeagnus' ? EVERGREEN.silverberry : EVERGREEN.holly;
    return { group: 1, conifer: false, override: true, profile };
  }
  if (evergreenGenera.has(genus)) return { group: 1, conifer: true, profile: evergreenGenera.get(genus) };
  if (/^(larix|metasequoia|taxodium)$/.test(genus)) return { group: 2, conifer: true };
  if (/^(cercidiphyllum|ginkgo|pterocarya)$/.test(genus)) return { group: 2 };
  if (/^(amelanchier|liquidambar|nyssa|parrotia|pyrus|rhus)$/.test(genus)) return { group: 7 };
  return { group: 0 };
}

// Coordinates use the same 20 cm grid as EDT4. Look up before a visual verge correction.
export function decodeEdeTreeTypes(asset) {
  const invalid = () => new Error('Invalid Ede tree type inventory');
  if (asset?.version !== 1 || !asset.groups || Array.isArray(asset.groups)) throw invalid();
  const names = new Map();
  for (const [name, values] of Object.entries(asset.groups)) {
    if (!Array.isArray(values) || values.length % 2 || !values.every(Number.isSafeInteger)) throw invalid();
    for (let i = 0; i < values.length; i += 2) {
      const key = `${values[i] / 5}/${values[i + 1] / 5}`;
      if (names.has(key)) throw invalid();
      names.set(key, name);
    }
  }
  if (asset.geovisia) {
    // Keep only offsets into the compact table until a stem is selected.
    const { rows, species, classes, conflicts, mor = [], placed = [], morConflicts = [] } = asset.geovisia;
    if (![rows, species, classes, conflicts].every(Array.isArray) || rows.length % 5 || conflicts.length % 2 ||
        !rows.every(Number.isSafeInteger) || !conflicts.every(Number.isSafeInteger)) throw invalid();
    const offsets = new Map(), disputed = new Set();
    for (let i = 0; i < rows.length; i += 5) {
      const key = `${rows[i] / 5}/${rows[i + 1] / 5}`;
      if (offsets.has(key) || !Array.isArray(species[rows[i + 2]]) || classes[rows[i + 4]] === undefined) throw invalid();
      offsets.set(key, i);
    }
    for (let i = 0; i < conflicts.length; i += 2) {
      const key = `${conflicts[i] / 5}/${conflicts[i + 1] / 5}`;
      if (offsets.has(key) || !names.has(key)) throw invalid();
      disputed.add(key);
    }
    if (![mor, placed, morConflicts].every(Array.isArray) || morConflicts.length % 2 ||
        !morConflicts.every(Number.isSafeInteger)) throw invalid();
    for (let i = 0; i < morConflicts.length; i += 2) {
      const key = `${morConflicts[i] / 5}/${morConflicts[i + 1] / 5}`;
      if (offsets.has(key)) throw invalid();
      disputed.add(key);
    }
    const provenance = new Map();
    for (const list of [mor, placed]) for (const [id, x, z, value] of list) {
      const key = `${x / 5}/${z / 5}`;
      if (![id, x, z].every(Number.isSafeInteger) || !offsets.has(key) || provenance.has(key) ||
          (list === mor ? !(value > .75 && value <= 2.5) : !value)) throw invalid();
      provenance.set(key, list === mor ? { id, distance: value } : { id, bgtId: value });
    }
    names.registrationAt = key => provenance.get(key);
    names.hasGeoVisia = key => offsets.has(key);
    const seasons = species.map(row => botanicalSeason(row?.[0]));
    names.phenologyAt = key => {
      const i = offsets.get(key);
      if (i !== undefined) return seasons[rows[i + 2]];
    };
    names.estimatedDiameter = key => {
      const i = offsets.get(key);
      if (i !== undefined) return diameterMidpoint.get(classes[rows[i + 4]]);
    };
    names.isDisputed = key => disputed.has(key);
    names.geoVisiaAt = key => {
      const i = offsets.get(key);
      if (i === undefined) return;
      const [latin, dutch] = species[rows[i + 2]];
      return { latin, dutch, year: rows[i + 3] || null, diameterClass: classes[rows[i + 4]] };
    };
  }
  return names;
}

export async function loadEdeTreeTypes() {
  const response = await fetch(new URL('../assets/ede-tree-types.json.gz?v=20261230-mor', import.meta.url));
  if (!response.ok) throw new Error(`Ede tree types request failed: ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  const body = new Response(bytes);
  const json = bytes[0] === 31 && bytes[1] === 139
    ? new Response(body.body.pipeThrough(new DecompressionStream('gzip'))) : body;
  return decodeEdeTreeTypes(await json.json());
}

export async function loadEdeTrees(inventory = 'expanded') {
  async function read(asset) {
    const response = await fetch(new URL(asset, import.meta.url));
    if (!response.ok) throw new Error(`Ede tree data request failed: ${response.status}`);
    return decodeEdeTrees(await response.arrayBuffer());
  }
  if (inventory === 'expanded') {
    try {
      const [records, canopyDensity] = await Promise.all([
        read('../assets/ede-trees-expanded.bin?v=20261230-mor'), loadWoodlandCanopyDensity(),
      ]);
      return { inventory: 'expanded', records, canopyDensity };
    } catch (error) {
      console.warn('[trees] using baseline inventory:', error);
    }
  }
  return { inventory: 'baseline', records: await read('../assets/ede-trees.bin') };
}

async function loadWoodlandCanopyDensity() {
  try {
    const response = await fetch(new URL('../assets/ede-tree-canopy-v1.json', import.meta.url));
    if (!response.ok) return undefined;
    const data = await response.json();
    if (data.version !== 1 || data.tileMeters !== 200 || !Array.isArray(data.cells)) return undefined;
    const density = new Map();
    for (const [x, z, fraction] of data.cells) {
      if (Number.isInteger(x) && Number.isInteger(z) && Number.isFinite(fraction) && fraction >= 0 && fraction <= 1) {
        density.set(`${x}/${z}`, Math.max(0.28, Math.min(1, fraction / 0.9)));
      }
    }
    return density;
  } catch (error) {
    console.warn('[trees] using procedural woodland density:', error);
    return undefined;
  }
}

export function decodeEdeWoodland(buffer, compact = false) {
  const header = new DataView(buffer);
  if (header.byteLength < 24 || header.getUint32(0, true) !== 0x31465745) throw new Error('Invalid Ede woodland asset');
  const width = header.getUint32(4, true), height = header.getUint32(8, true);
  const minX = header.getFloat32(12, true), minZ = header.getFloat32(16, true), step = header.getFloat32(20, true);
  if (!width || !height || ![minX, minZ, step].every(Number.isFinite) || step <= 0 ||
      buffer.byteLength !== 24 + width * height) throw new Error('Invalid Ede woodland extent');
  let cells = new Uint8Array(buffer, 24);
  if (compact) {
    // Smaller devices need the forest type but skip the extra pine planting pass.
    const packed = new Uint8Array(Math.ceil(cells.length / 2));
    for (let i = 0; i < cells.length; i += 2) packed[i >> 1] = cells[i] | (cells[i + 1] << 4);
    cells = packed;
  }
  const coverAt = (x, z) => {
    const col = Math.floor((x - minX) / step), row = Math.floor((z - minZ) / step);
    if (col < 0 || col >= width || row < 0 || row >= height) return 0;
    const i = row * width + col;
    return compact ? (cells[i >> 1] >> ((i & 1) * 4)) & 15 : cells[i];
  };
  const pineCells = [];
  if (compact) return { coverAt, pineCells, step };
  for (let i = cells.indexOf(4); i !== -1; i = cells.indexOf(4, i + 1)) {
    pineCells.push([minX + (i % width + 0.5) * step, minZ + (Math.floor(i / width) + 0.5) * step]);
  }
  return { coverAt, pineCells, step };
}

export async function loadEdeWoodland(compact = false) {
  const response = await fetch(new URL('../assets/ede-woodland.bin.gz', import.meta.url));
  if (!response.ok) throw new Error(`Ede woodland request failed: ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  const buffer = bytes[0] === 31 && bytes[1] === 139
    ? await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
    : bytes.buffer;
  return decodeEdeWoodland(buffer, compact);
}

function randomAt(x, z, salt) {
  const value = Math.sin(x * 12.9898 + z * 78.233 + salt) * 43758.5453;
  return value - Math.floor(value);
}

export function woodlandTreeSpecies(cover, x, z, broadleaf) {
  if (cover === 4) return 4; // Scots pine
  if (cover === 2 || (cover === 3 && randomAt(x, z, 83) < 0.5)) return 3;
  if (cover === 1 || cover === 3) {
    const type = randomAt(x, z, 19);
    return broadleaf ?? (type < 0.56 ? 0 : type < 0.74 ? 1 : 2);
  }
  return broadleaf ?? 255;
}

// Resolve on the original stem coordinates, before visual verge corrections.
export function registeredTreeSite(tree, groundY, types, ai, coverAt) {
  const site = edeTreeSite(tree, groundY);
  if (tree.sources & 128) site.recordedGroup = tree.seasonGroup;
  if (site.priority) return site;
  const key = `${tree.x}/${tree.z}`;
  if (!site.trunkDiameter) site.trunkDiameter = types?.estimatedDiameter?.(key) ?? site.trunkDiameter;
  const model = types?.get(key);
  const botanical = types?.phenologyAt?.(key);
  if (model) site.model = model;
  if (botanical?.profile) site.evergreenProfile = botanical.profile;
  if (botanical && (!model || botanical.override)) {
    site.recordedGroup ??= botanical.group;
    if (botanical.conifer) site.species = 3;
    else if (site.species >= 3) site.species = 0;
  } else if (!model && tree.species === 255 && !types?.hasGeoVisia?.(key)) {
    const cover = coverAt?.(tree.x, tree.z);
    const prediction = !types?.isDisputed?.(key) && ai?.modelAt(tree.x, tree.z, cover);
    if (prediction) site.aiModel = prediction;
    else if (cover) site.species = woodlandTreeSpecies(cover, tree.x, tree.z);
  }
  return site;
}

export function woodlandSampleSite(x, z, height, groundY, ai, coverAt) {
  const cover = coverAt?.(x, z);
  const site = edeTreeSite({ x, z, height, species: woodlandTreeSpecies(cover, x, z) }, groundY);
  site.generatedWoodland = true;
  const prediction = ai?.modelAt(x, z, cover);
  if (prediction) site.aiModel = prediction;
  return site;
}

export function edeTreeSite(tree, groundY) {
  const { x, z, trunkDiameter, crownWidth } = tree;
  const type = randomAt(x, z, 19);
  const species = tree.species !== 255 ? tree.species
    : type < 0.56 ? 0 : type < 0.74 ? 1 : type < 0.98 ? 2 : 3;
  // Unknown sizes get repeatable variation from young trees to mature crowns.
  const height = tree.height || 3.5 + 19 * randomAt(x, z, 47) ** 1.65;
  return {
    x, y: groundY + 0.09, z, height, trunkDiameter, crownWidth, species,
    priority: Boolean(tree.sources & 8),
    // Unknown inventory trees keep generic phenology, independent of their procedural shape.
    seasonGroup: tree.seasonGroup ?? [4, 2, 6, 1, 1][tree.species] ?? 0,
    yaw: randomAt(x, z, 83) * Math.PI * 2,
    tier: tree.height >= 17 ? 0 : height >= 11 ? 1 : 2
  };
}
