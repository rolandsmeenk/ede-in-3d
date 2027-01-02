const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { loadModule } = require('./helpers/module.cjs');

const selector = Promise.all([
  import('../js/city-config.js'), import('../js/ede-residential-regions.js'), import('../js/ede-residential-styles.js')
]).then(([city, regions, styles]) => loadModule(readFileSync(join(__dirname, '../js/ede-neighbourhood-facades.js'), 'utf8'), {
  imports: { './city-config.js': city, './ede-residential-regions.js': regions, './ede-residential-styles.js': styles,
    './ede-geometry.js': { nearestEdeRoad: () => null } }
}).edeFacadeAt);

test('CBS polygons route every district and village to its atlas family', async () => {
  const facadeAt = await selector;
  const houses = [
    ['centrum', -2, 115], ['edeOost', 558, -569], ['veluwsePoort', 385, 1354], ['enka', 530, 2488],
    ['edeWest', -849, -310], ['veldhuizen', -2000, 0], ['kernhem', -1800, -690],
    ['edeZuid', -1284, 1856], ['maandereng', -1252, 2827], ['rietkampen', -2050, 2700],
    ['bennekom', 609, 4327], ['lunteren', -3681, -3999], ['ederveen', -6462, -2033],
    ['deKlomp', -6748, 28], ['harskamp', 5926, -9669], ['wekerom', 3133, -7593], ['otterlo', 7063, -5663],
  ];
  const ids = [];
  for (const [style, x, z] of houses) {
    const year = style === 'edeOost' ? 1932 : 1990;
    const house = facadeAt(x, z, 8, year, 'house');
    assert.equal(house.district, style);
    assert.equal(house.style, style);
    assert.ok(house.layout.every(Number.isFinite));
    ids.push(house.pattern);
    if (['veldhuizen', 'edeZuid', 'rietkampen'].includes(style)) {
      const apartment = facadeAt(x, z, 18, 1973, 'apartments');
      assert.equal(apartment.style, style + 'Flats');
      ids.push(apartment.pattern);
    }
  }
  assert.deepEqual(ids.sort((a, b) => a - b), Array.from({ length: 20 }, (_, i) => i + 1));
});

test('housing use, storage, construction era and settlement edges constrain the residential textures', async () => {
  const facadeAt = await selector;
  const wekerom = (...args) => facadeAt(3133, -7593, ...args);
  assert.equal(wekerom(7, 1970, 'yes', 'home').style, 'wekerom');
  assert.equal(wekerom(7, 1970, 'yes', 'office').pattern, 0);
  assert.equal(wekerom(7, 1970, 'school').pattern, 0);
  assert.equal(wekerom(3, 1970, 'shed').style, 'outbuilding');
  assert.equal(wekerom(3, 1970, 'shed').pattern, 0);
  assert.equal(facadeAt(558, -569, 18, 1990, 'apartments').pattern, 0);
  assert.equal(facadeAt(-2, 115, 9, 1900, 'retail', 'mixed').style, 'centrum');
  assert.equal(facadeAt(6200, -1400, 7, 1962, 'house').style, 'postwar');
  assert.equal(facadeAt(6200, -1400, 7, 1962, 'house').pattern, 0);
});

test('a matched housing profile is used outside legacy regions and respects plain walls', async () => {
  const facadeAt = await selector;
  const profile = { pattern: 8 + 32 * 11, layout: [3, 3, .7, .6], color: 0x996543 };
  const at = (kind, use, role) => facadeAt(6200, -1400, 7, 2004, kind, use, role, profile);
  assert.equal(at('house', 'home').pattern, profile.pattern);
  assert.equal(at('yes', 'office').pattern, 0);
  assert.equal(at('shed', 'home').pattern, 0);
  assert.equal(at('house', 'home', 'stal').pattern, 0);
});
