import { EVERGREEN } from './ede-tree-types.js';

// Low byte: two rendering profiles. High two bits: second share in eighths
// (1..4). Equal profiles represent a pure stand. 1023 is never a valid mix.
export const NO_CROWNS = 1023;
export const PROFILE_COUNT = 16;
const pure = profile => profile * 17;
const isEvergreen = profile => profile === EVERGREEN.conifer || profile >= EVERGREEN.pine;

export function packCanopySeason(weights, start = 0) {
  let total = 0, evergreen = 0, green = -1, deciduous = -1, first = -1, second = -1;
  for (let profile = 0; profile < PROFILE_COUNT; profile++) {
    const weight = weights[start + profile];
    if (!weight) continue;
    total += weight;
    if (isEvergreen(profile)) {
      evergreen += weight;
      if (green < 0 || weight > weights[start + green]) green = profile;
    } else if (deciduous < 0 || weight > weights[start + deciduous]) deciduous = profile;
    if (first < 0 || weight > weights[start + first]) {
      second = first;
      first = profile;
    } else if (second < 0 || weight > weights[start + second]) second = profile;
  }
  if (first < 0) return NO_CROWNS;
  if (second < 0) return pure(first);
  let share;
  if (green >= 0 && deciduous >= 0) {
    // Preserve total winter coverage. Represent each part by its dominant profile.
    first = evergreen > total / 2 ? green : deciduous;
    second = first === green ? deciduous : green;
    share = Math.min(evergreen, total - evergreen) / total;
  } else {
    // An entirely evergreen stand can still mix e.g. pine and spruce.
    share = weights[start + second] / (weights[start + first] + weights[start + second]);
  }
  const eighths = Math.round(share * 8);
  return eighths ? first + second * 16 + (eighths - 1) * 256 : pure(first);
}

export function decodeCanopySeasons(buffer) {
  const invalid = () => new Error('Invalid Ede canopy seasons');
  if (buffer.byteLength < 4) throw invalid();
  const length = new DataView(buffer).getUint32(0, true);
  if (4 + length >= buffer.byteLength) throw invalid();
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, length)));
  const { version, bounds, step } = header;
  if (version !== 2 || step !== 10 || bounds?.length !== 4 || !bounds.every(Number.isFinite)) throw invalid();
  const [west, north, east, south] = bounds;
  const width = (east - west) / step + 1, height = (south - north) / step + 1;
  const grid = new Uint8Array(buffer, 4 + length);
  const size = width * height;
  if (![width, height].every(n => Number.isInteger(n) && n > 1) || grid.length !== size + Math.ceil(size / 4)) throw invalid();
  function sample(x, z) {
    const col = Math.round((x - west) / step), row = Math.round((z - north) / step);
    if (col < 0 || col >= width || row < 0 || row >= height) return NO_CROWNS;
    const i = row * width + col;
    const ratio = (grid[size + (i >> 2)] >> ((i & 3) * 2)) & 3;
    return grid[i] + ratio * 256;
  }
  return { header, sample };
}

export function canopySeasonAt(x, z, seasons, coverAt) {
  const code = seasons?.sample(x, z) ?? NO_CROWNS;
  if (code !== NO_CROWNS) return code;
  const cover = coverAt?.(x, z);
  if (cover === 4) return pure(EVERGREEN.pine);
  if (cover === 2) return pure(EVERGREEN.conifer);
  return cover === 3 ? EVERGREEN.conifer * 16 + 3 * 256 : 0; // 50/50 mixed, otherwise deciduous
}
