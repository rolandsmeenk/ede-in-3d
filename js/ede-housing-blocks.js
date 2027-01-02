// Only record a block after checking its outlines, era and street views.
// Projected IDs are sightline candidates, never per-window observations.
export const HOUSING_BLOCKS = {
  deBossen2004: {
    area: 'BU02280402', year: 2004, type: 'row',
    pands: [
      '0228100000055906', '0228100000004444', '0228100000062023',
      '0228100000027513', '0228100000025892', '0228100000062225',
      '0228100000053818', '0228100000044415', '0228100000002785',
      '0228100000010860', '0228100000005168', '0228100000056873',
      '0228100000040014', '0228100000032717', '0228100000044877',
      '0228100000004827', '0228100000030265', '0228100000041227',
    ],
    projected: [
      '0228100000002785', '0228100000004444', '0228100000005168',
      '0228100000027513', '0228100000040014', '0228100000044415',
      '0228100000053818', '0228100000055906', '0228100000062225',
    ],
    // Pick existing drawings for the observed palette and vertical mullions.
    lower: 'kernhem', upper: 'edeZuid', brick: 0x7e493b, floors: 3,
    description: 'Roodbruin metselwerk en lichte kozijnen met verticale stijlen. De drie straatbeelden tonen delen van de rij. De positie van de ramen en de precieze kleur blijven schattingen.',
    credit: 'kOSMofant · Panoramax · 3 september 2025', license: 'CC BY-SA 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/deed.nl',
    photos: [
      'https://panoramax.openstreetmap.fr/images/db/23/26/02/5eb3-4b45-b8f0-69a734a1dab7.jpg',
      'https://panoramax.openstreetmap.fr/images/5d/6d/49/31/d01c-41d6-abf4-8116a4304d41.jpg',
      'https://panoramax.openstreetmap.fr/images/f8/98/ac/c2/2cab-4017-9a32-d43d84557818.jpg',
    ],
  },
};
