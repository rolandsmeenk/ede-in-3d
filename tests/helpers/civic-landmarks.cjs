const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { loadModule } = require('./module.cjs');

const read = name => readFileSync(join(__dirname, '../../js', name), 'utf8');

// Keep the real roof geometry and shader together when testing isolated landmark models.
function loadCivicLandmarks(imports, globals) {
  const roof = loadModule(read('ede-roof-surface.js'), {
    filename: 'ede-roof-surface.js', imports: { 'three/tsl': imports['three/tsl'] },
  });
  return loadModule(read('ede-civic-landmarks.js'), {
    filename: 'ede-civic-landmarks.js', globals,
    imports: {
      './bag3d.js': {}, './ede-grade.js': {}, './ede-geodata.js': { EDE_DATA: {} }, './terrain.js': {},
      './ede-wind-props.js': {}, './aerial-colors.js': {}, './ede-facades.js': {}, './ede-facade-material.js': {},
      './ede-roof-surface.js': roof,
      ...imports,
    },
  });
}

module.exports = { loadCivicLandmarks };
