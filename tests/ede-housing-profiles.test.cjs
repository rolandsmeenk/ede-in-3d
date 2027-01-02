const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { gunzipSync } = require('node:zlib');
const test = require('node:test');
const readAsset = name => JSON.parse(gunzipSync(readFileSync(join(__dirname, '../assets/' + name + '.json.gz'))));
const mod = import('../js/ede-housing-profiles.js');

test('each residential BAG pand has one valid, local profile, down to year when supported', async () => {
  const { applyHousingProfiles, HOUSING_PERIODS } = await mod;
  const asset = readAsset('ede-housing-profiles');
  const units = readAsset('ede-residential-units').pands;
  const data = { buildings: [] };
  applyHousingProfiles(data, asset);
  assert.equal(data.housingByPand.size, units.length);
  assert.deepEqual(asset.homes.map(r => r[0]), units.map(r => r[0]));
  assert.equal(new Set(asset.homes.map(r => r[4])).size, 71);
  assert.equal(new Set(asset.homes.map(r => r[4].slice(2, 8))).size, 17);
  const scopes = new Set();
  for (const [id,,year,index,area,bay,shade] of asset.homes) {
    const [zone,,era,median,count,exact] = asset.profiles[index];
    assert.ok(asset.areas[area] && asset.districts['WK' + area.slice(2, 8)]);
    assert.ok(zone === area || zone === 'WK' + area.slice(2, 8));
    assert.equal(era, HOUSING_PERIODS.filter(y => year >= y).length);
    if (exact) assert.ok(year === exact && median && count >= 5);
    if (zone === area) assert.ok(count >= 5);
    if (bay) assert.ok(bay >= 240 && bay <= 390 && [0,1,2].includes(shade));
    const { pattern, color, layout, scope } = data.housingByPand.get(id);
    for (const tile of [pattern % 32, Math.floor(pattern / 32) % 32]) assert.ok(tile >= 1 && tile <= 20);
    assert.ok(Number.isInteger(color) && color > 0 && color <= 0xffffff);
    assert.ok(layout.every(Number.isFinite) && layout[0] >= 1.8 && layout[0] <= 4.2);
    scopes.add(scope);
  }
  assert.deepEqual(scopes, new Set(['block','year','neighbourhood','district']));
});

test('same block keeps a rhythm across annual medians and responds to era, district and type', async () => {
  const { housingFacade } = await mod;
  const buurt = 'BU02280402';
  const base = [buurt,'row',5,263,42,2004];
  const adjacent = [buurt,'row',5,300,15,2003];
  const block = housingFacade(base, buurt, 255, 1);
  assert.deepEqual(block, housingFacade(adjacent, buurt, 255, 1));
  assert.notDeepEqual(housingFacade(base, buurt).layout, housingFacade(adjacent, buurt).layout);
  assert.equal(housingFacade(base, buurt).scope, 'year');
  assert.equal(block.scope, 'block');
  for (const other of [[buurt,'pair',5], [buurt,'row',4], ['BU02280201','row',5]]) {
    assert.notEqual(housingFacade(other, other[0]).pattern, block.pattern);
  }
});

test('a photo refinement changes only supported features, leaves the entrance and manual work intact', async () => {
  const { housingFacade, refineHousingFacade } = await mod;
  const id = 'BU02280402';
  const base = housingFacade([id,'row',5,263,42,2004], id, 255, 1);
  const color = refineHousingFacade(base, { key:'sample',color:{rgb:[66,44,33]} });
  assert.notEqual(color.color,base.color);
  assert.equal(color.pattern,base.pattern);
  assert.deepEqual(color.layout,base.layout);
  const windows = refineHousingFacade(base, {key:'sample',kind:'row',windows:{spacing:2.1,fraction:.4,height:1.55}});
  assert.notEqual(windows.layout[0],base.layout[0]);
  assert.equal(windows.layout[1],base.layout[1]);
  assert.equal(windows.pattern % 32,base.pattern % 32);
  assert.equal(windows.color,base.color);
  for (const [k,kind] of ['brick','render','wood','panel','concrete'].entries()) {
    const adjusted = refineHousingFacade(base,{key:'sample',material:{kind}});
    assert.equal(Math.floor(adjusted.pattern/1024),k+1);
    assert.equal(adjusted.pattern%1024,base.pattern);
    if (kind === 'brick') assert.equal(adjusted.color,base.color);
    else assert.notEqual(adjusted.color,base.color);
  }
  const hand = {...base,reference:'deBossen2004'};
  assert.equal(refineHousingFacade(hand,{key:'sample',material:{kind:'panel'}}),hand);
});

test('street references only apply to the selected block, with matching area, type and year', async () => {
  const { resolveHousingFacade } = await mod;
  const { HOUSING_BLOCKS } = await import('../js/ede-housing-blocks.js');
  const asset = readAsset('ede-housing-profiles');
  const shared = new Map(), ref = HOUSING_BLOCKS.deBossen2004;
  const homes = asset.homes.filter(r => resolveHousingFacade(asset, r, shared).reference === 'deBossen2004');
  assert.deepEqual(new Set(homes.map(r => r[0])), new Set(ref.pands));
  assert.ok(ref.projected.every(id => ref.pands.includes(id)));
  assert.equal(new Set(homes.map(r => resolveHousingFacade(asset, r, shared))).size, 1);
  const external = [...homes[0]];
  external[0] = 'unlisted';
  assert.equal(resolveHousingFacade(asset, external, shared).reference, undefined);
  assert.notEqual(resolveHousingFacade(asset, external, shared).pattern,
    resolveHousingFacade(asset, homes[0], shared).pattern);
});

test('avoid borrowing a facade on fused OSM shells, parts and mismatched annual profiles', async () => {
  const { applyHousingProfiles, HOUSING_PERIODS } = await mod;
  const zone = 'BU02280402';
  const asset = { version:1, yearBreaks:HOUSING_PERIODS, areas:{ [zone]:'De Bossen' },
    profiles:[[zone,'row',5,263,45,2004]],
    homes:['one','many','many','part','wrong'].map((osm,i) => [String(i),osm,i === 4 ? 2002 : 2004,0,zone]) };
  for (const compact of [false,true]) {
    const data = { buildings:['one','many','part','wrong'].map(id => ({ id, part:id === 'part' })) };
    applyHousingProfiles(data, asset, compact);
    assert.equal(data.buildings[0].buildYear, 2004);
    assert.ok(data.buildings[0].housingFacade);
    assert.ok(data.buildings.slice(1).every(b => b.housingFacade === undefined));
    assert.equal(data.housingByPand?.size, compact ? undefined : 4);
    if (!compact) assert.equal(data.housingByPand.get('1'), data.buildings[0].housingFacade);
  }
});
