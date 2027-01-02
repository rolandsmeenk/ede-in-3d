// The atlas contains four roles per style. Positive IDs 1–20 are the original
// single-style bays. Larger IDs carry a ground and an upper style in base 32.
// Keep the sign free for the entrance flag in the BAG mesh.
import { EDE_RESIDENTIAL_STYLES as styles } from './ede-residential-styles.js';
import { HOUSING_BLOCKS } from './ede-housing-blocks.js';
import { PANORAMAX_BLOCKS } from './ede-panoramax-blocks.js';

const blockKeys = new Map(Object.entries(HOUSING_BLOCKS).flatMap(([key, b]) => b.pands.map(id => [id, key])));
const inferred = new Map(PANORAMAX_BLOCKS.flatMap(b => b.pands.map(id => [id, b])));

const districts = {
  '01': 'edeOost', '02': 'edeWest', '03': 'veldhuizen', '04': 'kernhem', '05': 'veluwsePoort',
  '10': 'edeZuid', '11': 'maandereng', '12': 'rietkampen', '13': 'frankeneng', '20': 'buitengebied',
  '30': 'bennekom', '40': 'lunteren', '50': 'ederveen', '60': 'deKlomp', '70': 'harskamp',
  '80': 'wekerom', '90': 'otterlo'
};
const localStyles = {
  frankeneng: { ...styles.edeZuid, palette: [0x926956, 0x875d4d, 0x976f60] },
  buitengebied: { ...styles.otterlo, palette: [0x8b5644, 0x9b624c, 0x925b48] }
};
const specials = { BU02280101: 'centrum', BU02281004: 'enka' };
export const HOUSING_PERIODS = [1920, 1945, 1965, 1975, 1990, 2005, 2015];

// These are reusable design choices, not observations. Glazing, bay rhythm,
// storey height and the tint of brickwork are estimated separately.
const eras = [
  [0x89503e, 3.18], [0x965840, 3.04], [0xb47756, 2.80], [0xb19679, 2.84],
  [0x9b694f, 2.77], [0xb28b67, 2.83], [0x9c5e46, 2.96], [0x876052, 3.03]
];
const shapes = {
  row:       [1, 5, 17, 6, 10, 11, 8, 3],
  pair:      [2, 16, 5, 14, 12, 13, 17, 8],
  detached:  [2, 1, 14, 15, 18, 12, 16, 3],
  apartment: [1, 4, 9, 7, 19, 20, 3, 4],
  flat:      [4, 4, 7, 19, 7, 20, 20, 3],
  farm:      [16, 16, 15, 14, 18, 18, 17, 17],
  bungalow:  [5, 5, 14, 15, 11, 12, 8, 3],
  house:     [1, 5, 9, 6, 10, 11, 8, 3]
};
const atlas = new Map(Object.values(styles).map(style => [style.pattern, style]));
const flats = { veldhuizen: 'veldhuizenFlats', edeZuid: 'edeZuidFlats', rietkampen: 'rietkampenFlats' };
function tint(local, era, amount = .36) {
  let rgb = 0;
  for (const shift of [16, 8, 0]) {
    const channel = n => (n >>> shift) & 255;
    rgb |= Math.round(channel(local) * (1 - amount) + channel(era) * amount) << shift;
  }
  return rgb;
}

export function housingFacade(profile, buurt, blockWidth = 0, shade, reference) {
  const [scope, type, era, medianWidth, , year] = profile;
  const district = specials[buurt] || districts[buurt.slice(6, 8)];
  const local = localStyles[district] || styles[district];
  const block = HOUSING_BLOCKS[reference];
  const upperId = styles[block?.upper]?.pattern ?? shapes[type]?.[era];
  if (!local || !upperId) return null;
  const upper = atlas.get(upperId);
  const [brick, height] = eras[era];
  const stacked = type === 'flat' || type === 'apartment';
  // Retain the local entrance. Shop windows and rendered historic villas are
  // reserved for compatible sites; deep gallery bands belong on taller flats.
  let lower = local;
  if (type === 'flat') lower = styles[flats[district]] || upper;
  else if (district === 'centrum' || district === 'edeOost' && (era > 1 || stacked)) lower = upper;
  else if (type === 'farm' || type === 'bungalow') lower = upper;
  if (block) lower = styles[block.lower];
  const bay = .4 * lower.layout[0] + .6 * upper.layout[0];
  const measured = blockWidth || medianWidth;
  const palette = local.palette[shade ?? (Number(buurt.slice(-2)) % local.palette.length)];
  return {
    district, style: district + '/' + type + '/' + era,
    scope: blockWidth ? 'block' : year ? 'year' : scope.startsWith('BU') ? 'neighbourhood' : 'district',
    reference, color: block?.brick ?? tint(palette, brick), pattern: lower.pattern + 32 * upperId,
    layout: [measured ? .40 * bay + .60 * measured / 100 : bay,
      .8 * height + .2 * lower.layout[1], .3 * lower.layout[2] + .7 * upper.layout[2],
      .3 * lower.layout[3] + .7 * upper.layout[3]]
  };
}

// Bits 0-4 and 5-9 select the ground and upper bay. Higher bits select
// the surface treatment, with zero retaining the original shader.
const materials = ['unknown', 'brick', 'render', 'wood', 'panel', 'concrete'];
export function refineHousingFacade(base, sample) {
  if (!base || !sample || base.reference) return base;
  const layout = [...base.layout];
  const rgb = sample.color?.rgb;
  const material = Math.max(0, materials.indexOf(sample.material?.kind));
  const windows = sample.windows;
  // Avoid tinting a plaster or concrete surface with the default red brick.
  const substrate = { render: 0xd8d1bf, wood: 0x997957, panel: 0x92908c, concrete: 0xaaa79f };
  let color = substrate[materials[material]] ?? base.color;
  if (Array.isArray(rgb) && rgb.length === 3 && rgb.every(v => Number.isInteger(v) && v >= 0 && v <= 255)) {
    // The sample contains ambient light and shadow, so retain some design colour.
    color = tint(color, (rgb[0] << 16) | (rgb[1] << 8) | rgb[2], .56);
  }
  let upper = Math.floor(base.pattern / 32);
  if (windows && [windows.fraction, windows.height, windows.spacing].every(Number.isFinite)) {
    const clamp = (x, min, max) => Math.min(max, Math.max(min, x));
    layout[0] = .45 * layout[0] + .55 * clamp(windows.spacing, 1.8, 4.2);
    layout[2] = .4 * layout[2] + .6 * clamp(windows.fraction, .3, .88);
    layout[3] = .4 * layout[3] + .6 * clamp(windows.height / layout[1], .32, .82);
    // Choose a compatible upper drawing by aperture proportions. Keep the
    // ground floor and entrances intact. Gallery bands stay on flats only.
    const score = id => {
      const l = atlas.get(id).layout;
      return Math.hypot(l[2] - layout[2], l[3] - layout[3]) + (id === upper ? 0 : .025);
    };
    const ids = sample.kind === 'flat' ? [7, 19, 20] : [3, 5, 6, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18];
    upper = [upper, ...ids].sort((a, b) => score(a) - score(b))[0];
  }
  return { ...base, color, layout, panorama: sample.key, material: materials[material],
    pattern: base.pattern % 32 + 32 * upper + 1024 * material };
}

// Both the catalogue and the 3D runtime use the same matching and caching rules.
export function resolveHousingFacade(asset, row, shared, usePanoramax = true) {
  const [bag, , year, index, buurt, width, shade] = row;
  const profile = asset.profiles[index];
  if (!profile || !year || (profile[5] && profile[5] !== year) || !asset.areas[buurt] ||
      (profile[0] !== buurt && profile[0] !== 'WK' + buurt.slice(2, 8))) return null;
  const id = blockKeys.get(bag), b = HOUSING_BLOCKS[id];
  const reference = width && b?.area === buurt && year === b.year && profile[1] === b.type ? id : undefined;
  const suggestion = usePanoramax && !reference && inferred.get(bag);
  const sample = suggestion && suggestion.area === buurt && suggestion.kind === profile[1] &&
    suggestion.era === profile[2] ? suggestion : null;
  const key = [index, buurt, width, shade, reference, sample?.key].join('/');
  if (!shared.has(key)) {
    const base = housingFacade(profile, buurt, width, shade, reference);
    shared.set(key, refineHousingFacade(base, sample));
  }
  return shared.get(key);
}

export function applyHousingProfiles(data, asset, compact = false) {
  if (asset?.version !== 1 || !Array.isArray(asset.homes) || !Array.isArray(asset.profiles)
      || asset.yearBreaks?.join() !== HOUSING_PERIODS.join()) return;
  const byOsm = new Map(), byPand = new Map(), shared = new Map();
  for (const home of asset.homes) {
    const [bag, osm, year] = home;
    const facade = resolveHousingFacade(asset, home, shared);
    if (!facade) continue;
    if (!compact) byPand.set(bag, facade);
    // Fused OSM shells cannot reliably choose between different BAG profiles.
    if (osm) byOsm.set(osm, byOsm.has(osm) ? null : { year, facade });
  }
  for (const building of data.buildings) {
    const row = byOsm.get(building.id);
    if (row && !building.part) {
      building.housingFacade = row.facade;
      building.buildYear ??= row.year;
    }
  }
  if (!compact) data.housingByPand = byPand;
}
