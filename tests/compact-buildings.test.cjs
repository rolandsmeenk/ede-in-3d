const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { loadModule } = require('./helpers/module.cjs');

const read = file => readFileSync(join(__dirname, '../js', file), 'utf8');

test('compact buildings share the render cell containing the centre of their bounds', () => {
  const geometry = loadModule(read('ede-surface-geometry.js'), {
    imports: { './terrain.js?v=20261124-workers': {} }
  });
  const source = read('buildings.js');
  const imports = Object.fromEntries([...source.matchAll(/from '([^']+)';/g)].map(([, name]) => [name, {}]));
  imports['./ede-geometry.js'] = geometry;
  imports['./ede-building-bases.js'] = { EDE_BUILDING_BASES: [] };
  const { compactBuildingCells } = loadModule(source + '\nexport { compactBuildingCells };', { imports });
  const rows = [
    { id: 'a', ring: [749, 0, 755, 0, 755, 4, 749, 4] },
    { id: 'b', ring: [-3, 0, 1, 0, 1, 4, -3, 4] },
    { id: 'd', ring: [1130, 0, 1135, 0, 1135, 4, 1130, 4] },
    { id: 'c', ring: [755, 0, 760, 0, 760, 4, 755, 4] },
  ];
  const cells = Array.from(compactBuildingCells(rows), cell => Array.from(cell, source => source.id));
  assert.deepEqual(cells, [['a', 'c'], ['b'], ['d']]);
});
