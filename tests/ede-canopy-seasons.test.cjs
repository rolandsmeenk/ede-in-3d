const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { gunzipSync } = require('node:zlib');
const { join } = require('node:path');
const test = require('node:test');

function bytes(file) {
  const data = readFileSync(join(__dirname, '../assets', file));
  return new Uint8Array(file.endsWith('.gz') ? gunzipSync(data) : data).buffer;
}

test('the botanical register controls leaf retention even if the mesh is generic', async () => {
  const { decodeEdeTrees, decodeEdeTreeTypes, registeredTreeSite } = await import('../js/ede-tree-data.js');
  const { regionalTreeProfiles, treeModelResolver } = await import('../js/ede-tree-types.js');
  const models = treeModelResolver(regionalTreeProfiles());
  const types = decodeEdeTreeTypes(JSON.parse(new TextDecoder().decode(bytes('ede-tree-types.json.gz'))));
  const groups = new Map([['Quercus ilex', 1], ['Quercus robur', 6], ['Ilex aquifolium', 1],
    ['Taxus baccata', 1], ['Taxodium distichum', 2], ['Metasequoia glyptostroboides', 2], ['Ginkgo biloba', 2]]);
  const found = new Set(), evergreenProfiles = new Set();
  const { EVERGREEN } = await import('../js/ede-tree-types.js');
  let withoutModel = 0;
  for (const tree of decodeEdeTrees(bytes('ede-trees-expanded.bin'))) {
    const key = tree.x + '/' + tree.z;
    const latin = types.geoVisiaAt(key)?.latin;
    if (!latin) continue;
    const site = registeredTreeSite(tree, 0, types, { modelAt: () => assert.fail('Overwrote registration') });
    const { seasonGroup, seasonProfile } = models.site(site);
    if (seasonGroup === 1) {
      assert.equal(seasonProfile, types.phenologyAt(key).profile, latin);
      evergreenProfiles.add(seasonProfile);
    } else assert.equal(seasonProfile, seasonGroup);
    if (latin === 'Quercus ilex') assert.equal(seasonProfile, EVERGREEN.holmOak);
    if (latin === 'Pinus sylvestris') assert.equal(seasonProfile, EVERGREEN.pine);
    if (latin === 'Ilex aquifolium') assert.equal(seasonProfile, EVERGREEN.holly);
    if (!types.has(key)) {
      withoutModel++;
      assert.equal(seasonGroup, types.phenologyAt(key).group, latin);
      assert.equal(site.species === 3, !!types.phenologyAt(key).conifer, latin);
    }
    if (groups.has(latin)) {
      found.add(latin);
      assert.equal(seasonGroup, groups.get(latin), latin);
    }
  }
  assert.deepEqual(evergreenProfiles, new Set(Object.values(EVERGREEN)));
  assert.deepEqual(found, new Set(groups.keys()));
  assert.equal(withoutModel, 4451);
});

test('inventory AI, northern samples and procedural woodland retain their model group', async () => {
  const { registeredTreeSite, woodlandSampleSite } = await import('../js/ede-tree-data.js');
  const { regionalTreeProfiles, treeModelResolver } = await import('../js/ede-tree-types.js');
  const models = treeModelResolver(regionalTreeProfiles());
  const tree = { x: 11, z: 12, species: 255 };
  for (const [model, group] of [['scots-pine', 1], ['oak', 6], ['red-oak', 6], ['beech', 6]]) {
    const ai = { modelAt: () => model };
    const site = registeredTreeSite(tree, 0, undefined, ai);
    assert.equal(models.site({ ...site, height: undefined }).seasonGroup, group);
    assert.equal(models.site({ ...site, height: undefined }).seasonProfile, group === 1 ? 8 : group);
    assert.equal(models.site(woodlandSampleSite(11, 12, 8, 0, ai)).seasonProfile, group === 1 ? 8 : group);
    assert.equal(models.site(woodlandSampleSite(11, 12, 8, 0, ai)).seasonGroup, group);
    assert.equal(models.site({ ...site, recordedGroup: 0 }).seasonGroup, 0);
    assert.equal(models.site({ ...site, model: 'larch' }).seasonGroup, 2);
  }
  const pine = registeredTreeSite(tree, 0, undefined, undefined, () => 4);
  assert.equal(models.site(pine).seasonGroup, 1);
  assert.equal(models.site(pine).seasonProfile, 8);
  assert.equal(models.site({ ...tree, generatedWoodland: true, species: 4 }).seasonProfile, 8);
  assert.equal(models.site({ ...tree, generatedWoodland: true, species: 4 }).seasonGroup, 1);
  assert.equal(models.site({ ...tree, generatedWoodland: true, species: 0 }).seasonGroup, 6);
  assert.equal(models.site({ ...tree, species: 3, priority: true, seasonGroup: 2, aiModel: 'scots-pine' }).seasonGroup, 2);
});

test('distant foliage preserves evergreen area in mixed stands and falls back to BGT', async () => {
  const { packCanopySeason, decodeCanopySeasons, canopySeasonAt } = await import('../js/ede-canopy-seasons.js');
  for (let profile = 0; profile < 16; profile++) {
    const weights = new Float32Array(16);
    assert.equal(packCanopySeason(weights), 1023);
    weights[profile] = 4;
    assert.equal(packCanopySeason(weights), profile * 17);
  }
  assert.equal(packCanopySeason([0, 4, 2, 0, 0, 0, 2, 0]), 2 + 16 + 3 * 256);
  assert.equal(packCanopySeason([0, 6, 0, 0, 0, 0, 2, 0]), 1 + 6 * 16 + 256);
  const stand = new Float32Array(16);
  stand[8] = 3; stand[9] = 1;
  assert.equal(packCanopySeason(stand), 8 + 9 * 16 + 256);
  stand[6] = 4;
  assert.equal(packCanopySeason(stand), 6 + 8 * 16 + 3 * 256, 'combine all evergreen coverage');
  assert.deepEqual([0, 1, 2, 3, 4].map(cover => canopySeasonAt(0, 0, null, () => cover)), [0, 0, 17, 784, 136]);
  const data = bytes('ede-forest-canopy/seasons.bin.gz');
  const seasons = decodeCanopySeasons(data);
  const manifest = JSON.parse(new TextDecoder().decode(bytes('ede-lidar-trees/manifest.json')));
  assert.equal(seasons.header.counts.lidar, manifest.count);
  assert.ok(seasons.header.counts.ai > 100000);
  assert.ok(seasons.header.counts.mixed > 500000);
  assert.equal(canopySeasonAt(99999, 0, seasons, () => 4), 136);
  const [west, north, east, south] = seasons.header.bounds;
  const profiles = new Set();
  let points = 0, mixed = 0;
  for (let z = north; z <= south; z += 10) for (let x = west; x <= east; x += 10) {
    const code = seasons.sample(x, z);
    if (code === 1023) continue;
    points++;
    const a = code & 15, b = (code >> 4) & 15;
    if (a !== b) mixed++;
    profiles.add(a); profiles.add(b);
  }
  assert.equal(points, seasons.header.counts.points);
  assert.equal(mixed, seasons.header.counts.mixed);
  assert.equal(profiles.size, 16);
  assert.throws(() => decodeCanopySeasons(data.slice(0, -1)), /Invalid/);
  const { decodeEdeWoodland } = await import('../js/ede-tree-data.js');
  const woodland = bytes('ede-woodland.bin.gz');
  const normal = decodeEdeWoodland(woodland), compact = decodeEdeWoodland(woodland, true);
  assert.equal(compact.pineCells.length, 0);
  for (let x = -8000; x < 19000; x += 103) for (let z = -13000; z < 7750; z += 117) {
    assert.equal(compact.coverAt(x, z), normal.coverAt(x, z));
  }
});
