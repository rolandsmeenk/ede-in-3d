// Run from the repository root with node tools/report-ede-housing.mjs.
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolveHousingFacade, HOUSING_PERIODS } from '../js/ede-housing-profiles.js';
import { HOUSING_BLOCKS as references } from '../js/ede-housing-blocks.js';

const root = new URL('../', import.meta.url);
const read = path => readFileSync(new URL(path, root));
const asset = JSON.parse(gunzipSync(read('assets/ede-housing-profiles.json.gz')));
const { homes, districts, areas, profiles, yearBreaks } = asset;
const { blocks, pictures, totals, analyzed, planes } = JSON.parse(read('tools/data/ede-panoramax-report.json'));
const accepted = blocks.filter(b=>b.status==='accepted');
const ai = Object.fromEntries(accepted.map(b=>[b.key,b]));
const pack = ({pattern,layout,color,scope,reference}) =>
  [pattern,+layout[0].toFixed(3),+layout[1].toFixed(3),color,scope,reference];
if (yearBreaks.join() !== HOUSING_PERIODS.join()) throw Error('Stale construction periods');
const types = {row:'Rijwoning', pair:'Twee-onder-een-kap', detached:'Vrijstaand', apartment:'Appartement',
  flat:'Hoogbouw', farm:'Boerderij', bungalow:'Bungalow', house:'Woning'};
const groups = new Map(), styles = [], styleIds = new Map(), shared = new Map();
for (const home of homes) {
  const [id,,year,index,area] = home;
  const profile = profiles[index], [,type,era] = profile;
  const key = [area, type, era].join('/');
  if (!groups.has(key)) groups.set(key, {area, type, era, homes:[]});
  const styleKey = resolveHousingFacade(asset,home,shared);
  if (!styleIds.has(styleKey)) {
    const {panorama} = styleKey;
    if (panorama && !ai[panorama]?.pands.includes(id)) throw Error('Stale block ' + panorama);
    styleIds.set(styleKey, styles.length);
    const style = pack(styleKey);
    if (panorama) style.push(panorama, pack(resolveHousingFacade(asset,home,shared,false)));
    styles.push(style);
  }
  groups.get(key).homes.push([id, year, styleIds.get(styleKey)]);
}
const counts = Object.fromEntries(Object.keys(districts).map(d=>[d,0]));
const catalog = [...groups.values()].sort((a,b)=>b.homes.length-a.homes.length);
for (const group of catalog) {
  group.district = 'WK'+group.area.slice(2,8);
  counts[group.district] += group.homes.length;
  const freq = new Map();
  for (const [,,s] of group.homes) freq.set(s, (freq.get(s) || 0)+1);
  // Start with the most frequent block variant, followed by its neighbours.
  group.homes.sort((a,b)=>freq.get(b[2])-freq.get(a[2])||a[1]-b[1]);
}
if (catalog.flatMap(g=>g.homes).filter(r=>styles[r[2]][6]).length !== (totals.pands||0))
  throw Error('Stale Panoramax report');
const data = {districts, areas, styles, types, counts, catalog, yearBreaks, references, ai, pictures, totals, analyzed, planes,
  total: homes.length, block: homes.filter(row=>row.length>5).length, profileCount:profiles.length};
const html = read('tools/ede-housing-report.html').toString()
  .replace('/*DATA*/',()=>JSON.stringify(data).replaceAll('<','\\u003c'))
  .replace('COLOR_DATA',()=>read('assets/ede-residential-facades/color.webp').toString('base64'))
  .replace('GLASS_DATA',()=>read('assets/ede-residential-facades/glass.png').toString('base64'));
writeFileSync(new URL('exports/ede-woongevels.html',root),html);
console.log({renderVariants:styles.length,groups:catalog.length,total:homes.length,counts});
