import { shiftDate, weekday } from './ede-transit-time.js';

const municipalCalendar = 'https://www.ede.nl/aanvragen-en-regelen/evenementenkalender/evenementenkalender-2027';
const centre = 'https://www.edecentrum.nl/evenementen/';
const visit = 'https://www.bezoek-ede.nl/agenda/agenda/';
const airborneMonth = 'https://www.ede.nl/in-de-gemeente-ede/airborne-ede-maand/';

// Use the nearest mapped landmark for the preview and the surrounding area for attendance.
const centrum = { location: 'Ede Centrum', zone: 'centrum', teleport: 'oudekerk' };
const kerkplein = { ...centrum, location: 'Oude Kerkplein' };
const markt = { location: 'Marktplein', zone: 'centrum', teleport: 'marktplein' };
const stadspark = { location: 'Stadspark · Raadhuisplein', zone: 'centrum', teleport: 'chico-y-chica' };
const museumplein = { location: 'Museumplein', zone: 'centrum', teleport: 'de-griek' };
const maandereind = { location: 'Maandereind', zone: 'centrum', teleport: 'historische-winkelpuien' };
const ginkel = { location: 'Ginkelse Heide', zone: 'ginkelse-heide', teleport: 'airborne-monument-ginkel' };
const sheepfold = { ...ginkel, location: 'Schaapskooi Ginkelse Heide', teleport: 'schaapskooi-ginkelse-heide' };
const natureCentre = { location: 'Natuurcentrum De Ginkel', zone: 'noord-ginkel', teleport: 'natuurcentrum-de-ginkel' };
const mill = { location: 'Doesburgermolen', zone: 'doesburgermolen', teleport: 'doesburgermolen' };
const kernhem = { location: 'Huis Kernhem', zone: 'kernhem', teleport: 'huis-kernhem' };
const bennekom = { location: 'Dorpsstraat, Bennekom', zone: 'bennekom', teleport: 'alexanderkerk-bennekom' };
const lunteren = { location: 'Dorpsstraat, Lunteren', zone: 'lunteren', teleport: 'lunteren-centrum' };
const christmasMarket = {
  id: 'christmas-market', title: 'Kerstmarkt', ...centrum, location: 'Oude Kerk',
  website: 'edecentrum.nl', background: '#15392f', accent: '#f6ce86',
};

const events = [
  {
    id: 'kings-day', title: 'Koningsdag', ...centrum,
    hours: [9 * 60, 17 * 60],
    source: centre + 'koningsdag/',
    website: 'edecentrum.nl', background: '#762808', accent: '#ffd07d',
    editions: year => year >= 2018 ? [[kingsDayDate(year)]] : [],
  },
  {
    id: 'heideweek', title: 'Heideweek', ...centrum, location: 'Gemeente Ede',
    source: 'https://www.bezoek-ede.nl/plan-je-bezoek/tips-ede-bezoeken/heideweek-ede',
    website: 'heideweek.nl', background: '#422161', accent: '#f3b0ed',
    editions: [['2026-08-21', '2026-08-29'], ['2027-08-20', '2027-08-28']],
  },
  {
    id: 'airborne', title: 'Airborne Ede', ...ginkel,
    hours: [9 * 60, 16 * 60],
    source: airborneMonth + 'airborne-luchtlandingen-en-herdenking',
    website: 'ede.nl', background: '#431b2a', accent: '#e5c3aa',
    editions: [['2026-09-19'], ['2027-09-18']],
  },
  {
    ...christmasMarket, editions: [['2026-12-19']],
    hours: [12 * 60, 17 * 60], source: centre + 'kerstmarkt/',
  },
  {
    ...christmasMarket, editions: [['2027-12-18']],
    hours: [12 * 60, 19 * 60 + 30], source: visit + '426952338/kerst-rond-de-kerk',
  },

  // Published 2027 programme. Only hours appear in the agenda. A single time is a
  // published start, and attendance is an optional simulation window for crowds.
  {
    id: 'nieuwjaarsontmoeting', title: 'Nieuwjaarsontmoeting', ...stadspark,
    editions: [['2027-01-06']], hours: [16 * 60, 18 * 60],
    source: 'https://www.ede.nl/in-de-gemeente-ede/nieuwjaarsontmoeting',
  },
  {
    id: 'noord-ginkel', title: 'Wandelen op de Noord-Ginkel', ...natureCentre,
    editions: [['2027-01-23'], ['2027-02-20']], hours: [13 * 60 + 30, 16 * 60],
    source: visit + '1832718716/cultuurhistorische-wandeling-over-de-noord-ginkel-e-o',
  },
  {
    id: 'kunstnacht', title: 'Kunstnacht Ede', ...centrum, location: 'Cultura · Ede Centrum', teleport: 'cultura',
    editions: [['2027-01-29']], hours: [19 * 60, 23 * 60], source: 'https://cultura-ede.nl/agenda/kunstnacht-ede/',
  },
  {
    id: 'winterwandeling', title: 'Winterwandeling', ...natureCentre,
    editions: [['2027-02-18'], ['2027-02-22']], hours: [13 * 60 + 30, 15 * 60], source: visit + '650043123/winterwandeling',
  },
  {
    id: 'verkiezingsmarkt', title: 'Verkiezingsmarkt', ...kerkplein,
    editions: [['2027-03-13']], source: municipalCalendar,
  },
  {
    id: 'paaseieren', title: 'Paaseieren zoeken', ...markt,
    editions: [['2027-03-27']], hours: [10 * 60, 14 * 60], source: centre + 'paaseieren-zoeken/',
  },
  {
    id: 'lammetjesdagen', title: 'Lammetjesdagen', ...sheepfold,
    editions: [['2027-03-27'], ['2027-04-03']], hours: [10 * 60, 16 * 60],
    source: visit + '1270907799/lammetjesweekend',
  },
  {
    id: 'lentemarkt', title: 'Lentemarkt Maandereind', ...maandereind,
    editions: [['2027-04-03']], hours: [10 * 60, 17 * 60], source: centre + 'lente-markt-maandereind/',
  },
  {
    id: 'sunday-blues', title: 'Sunday Blues', ...centrum,
    editions: [['2027-04-04']], hours: [16 * 60, 20 * 60], source: centre + 'sunday-blues/',
  },
  {
    id: 'koningsnacht', title: 'Koningsnacht', ...museumplein,
    editions: [['2027-04-26']], hours: [23 * 60], source: visit + '3437579282/koningsnacht-op-het-museumplein',
  },
  {
    id: 'bevrijdingsdag', title: 'Bevrijdingsdag · Kindermiddag', ...markt,
    editions: [['2027-05-05']], hours: [12 * 60 + 30, 16 * 60 + 30], source: centre + 'bevrijdingsdag/',
  },
  {
    id: 'straatjutters', title: 'Straatjutters Kidsfestival', ...kerkplein,
    editions: [['2027-05-06']], hours: [12 * 60, 16 * 60], source: centre + 'straatjutters-kidsfestival/',
  },
  {
    id: 'voorjaarsmarkt', title: 'Voorjaarsmarkt', ...mill,
    editions: [['2027-05-08']], source: municipalCalendar,
  },
  {
    id: 'avond4daagse', title: 'Avond4daagse Ede', ...stadspark,
    editions: [['2027-05-18', '2027-05-21']], attendance: [18 * 60, 21 * 60], source: centre + 'avond4daagse-ede/',
  },
  {
    id: 'katong-maluku', title: 'Katong Maluku', location: 'Frisopark', zone: 'frisopark', teleport: 'johan-willem-friso',
    editions: [['2027-06-05']], source: municipalCalendar,
  },
  {
    id: 'schaapscheerdersfeest', title: 'Schaapscheerdersfeest', ...sheepfold,
    editions: [['2027-06-12']], hours: [10 * 60, 16 * 60], source: visit + '569747060/schaapscheerdersfeest-1',
  },
  {
    id: 'wereldfestival', title: 'Wereldfestival', location: 'Bevrijdingsplein', zone: 'centrum', teleport: 'on-the-rocks',
    editions: [['2027-06-12']], source: centre + 'wereldfestival/',
  },
  {
    id: 'dweilstad', title: 'Ede Dweilstad', ...centrum,
    editions: [['2027-06-19']], hours: [11 * 60 + 30, 16 * 60 + 45], source: visit + '1932585172/ede-dweilstad-1',
  },
  {
    id: 'ronde-van-ede', title: 'MKBTR Ronde van Ede', ...centrum,
    editions: [['2027-06-19']], source: centre + 'mkbtr-ronde-van-ede/',
  },
  {
    id: 'zomerbries', title: 'Festival Zomerbries', ...kerkplein,
    editions: [['2027-06-26']], hours: [10 * 60, 15 * 60], source: visit + '86737901/festival-zomerbries',
  },
  {
    id: 'italian-day', title: 'Italian Day', ...maandereind,
    editions: [['2027-07-02']], source: municipalCalendar,
  },
  {
    id: 'zomerfeesten', title: 'Zomerfeesten', ...museumplein,
    editions: [['2027-07-02', '2027-07-04']], source: visit + '4208423345/zomerfeesten-museumplein-ede',
  },
  {
    id: 'dante', title: 'Dante in het Park', ...kernhem,
    editions: [['2027-07-04']], source: municipalCalendar,
  },
  {
    id: 'zomerfair', title: 'ZomerFair', location: 'Kasteel Hoekelum', zone: 'hoekelum', teleport: 'hoekelum',
    editions: [['2027-07-17', '2027-07-18']], source: municipalCalendar,
  },
  {
    id: 'zomermarkt-lunteren', title: 'Zomermarkt Lunteren', ...lunteren,
    editions: [['2027-07-21'], ['2027-07-28'], ['2027-08-04'], ['2027-08-11']],
    hours: [13 * 60, 21 * 60], source: visit + '1532919859/zomermarkten-lunteren',
  },
  {
    id: 'shantykorenfestival', title: 'Shantykorenfestival Ede', ...museumplein,
    editions: [['2027-08-07']], hours: [12 * 60, 17 * 60], source: visit + '3843337138/shantykoren-festival-ede',
  },
  {
    id: 'indie-herdenking', title: 'Indiëherdenking', location: 'Memorial Park', zone: 'paasberg', teleport: 'indie-monument-ede',
    editions: [['2027-08-15']], hours: [19 * 60 + 30], source: 'https://www.ede.nl/in-de-gemeente-ede/herdenking-bij-indie-monument',
  },
  {
    id: 'heidemarkt', title: 'Heidemarkt', ...markt,
    editions: [['2027-08-17']], source: visit + '2450758436/heidemarkt-ede',
  },
  {
    id: 'pasar-ana-upu', title: 'Pasar Ana Upu', ...stadspark,
    editions: [['2027-08-21']], hours: [11 * 60, 19 * 60], source: visit + '1483391539/pasar-malam-heideweek-2026',
  },
  {
    id: 'heide-optocht', title: 'Heide-optocht', ...centrum,
    editions: [['2027-08-21']], hours: [18 * 60, 21 * 60 + 30], source: visit + '1738425480/heide-optocht',
  },
  {
    id: 'vlegeldag', title: 'Vlegeldag Bennekom', ...bennekom,
    editions: [['2027-08-25']], hours: [9 * 60 + 15, 21 * 60 + 30], source: visit + '1165921859/vlegeldag-bennekom',
  },
  {
    id: 'heideweek-culinair', title: 'Heideweek Culinair', ...kerkplein,
    editions: [['2027-08-27']], hours: [16 * 60, 22 * 60 + 30], source: visit + '1118013738/heideweek-culinair-1',
  },
  {
    id: 'veteranenavond', title: 'Airborne Veteranenavond', location: 'Kuiperplein', zone: 'centrum', teleport: 'astrant',
    editions: [['2027-08-27']], hours: [20 * 60], source: airborneMonth + 'airborne-veteranenavond',
  },
  {
    id: 'evermore', title: 'Fantasyfestival Evermore', ...kernhem,
    editions: [['2027-09-04']], hours: [10 * 60, 17 * 60], source: visit + '480735615/fantasyfestival-evermore',
  },
  {
    id: 'kermis', title: 'Kermis Ede', location: 'Bergstraat', zone: 'centrum', teleport: 'raadhuis',
    editions: [['2027-09-07', '2027-09-12']], source: municipalCalendar,
  },
  {
    id: 'oogstmarkt', title: 'Oogstmarkt', ...mill,
    editions: [['2027-09-11']], source: municipalCalendar,
  },
  {
    id: 'airborne-freedom-run', title: 'Airborne Freedom Run · 44 km', ...ginkel,
    editions: [['2027-09-12']], hours: [9 * 60 + 30], source: 'https://airbornefreedomrun.nl/deelnemen/trailrun/',
  },
  {
    id: 'parkweg-herdenking', title: 'Herdenking Parkweg', location: 'Parkweg', zone: 'parkweg', teleport: 'monument-bombardementsslachtoffers',
    editions: [['2027-09-17']], hours: [11 * 60], source: airborneMonth + 'exposities-routes-en-meer/parkweg-herdenking',
  },
  {
    id: 'oktoberfest-in-de-steeg', title: 'Oktoberfest in de steeg', ...museumplein,
    editions: [['2027-09-24', '2027-09-25']], source: municipalCalendar,
  },
  {
    id: 'pegasus', title: 'Pegasus Wandelfestival', ...museumplein,
    editions: [['2027-09-25']], hours: [8 * 60, 17 * 60], source: visit + '1997978708/pegasus-wandelfestival',
  },
  {
    id: 'sunday-soul', title: 'Sunday Soul', ...museumplein,
    editions: [['2027-09-26']], hours: [16 * 60, 20 * 60], source: visit + '2073755472/ede-centrum-sunday-soul',
  },
  {
    id: 'ede-pride', title: 'Ede Pride', ...centrum,
    editions: [['2027-10-01', '2027-10-03']], source: municipalCalendar,
  },
  {
    id: 'najaarsmarkt', title: 'Najaarsmarkt Maandereind', ...maandereind,
    editions: [['2027-10-02']], hours: [10 * 60, 17 * 60], source: visit + '291015763/braderie-maandereind',
  },
  {
    id: 'mijn-city-run', title: 'Mijn City Run', ...stadspark,
    editions: [['2027-10-09']], hours: [18 * 60 + 20, 20 * 60 + 15], source: visit + '2864750120/mijn-city-run',
  },
  {
    id: 'ede-goes-wild', title: 'Ede Goes Wild', ...kerkplein,
    editions: [['2027-10-30']], hours: [10 * 60, 18 * 60], source: visit + '3997285755/ede-goes-wild',
  },
  {
    id: 'sinterklaas', title: 'Sinterklaasintocht', ...museumplein,
    editions: [['2027-11-13']], hours: [12 * 60 + 30, 15 * 60], source: visit + '1084904701/intocht-sinterklaas-ede',
  },
  {
    id: 'dickens-fair', title: 'Dickens Fair Bennekom', ...bennekom,
    editions: [['2027-12-10']], hours: [14 * 60, 21 * 60], source: visit + '4257253800/dickens-fair-bennekom',
  },
  {
    id: 'dickens-fair', title: 'Dickens Fair Bennekom', ...bennekom,
    editions: [['2027-12-11']], hours: [10 * 60, 16 * 60 + 30], source: visit + '4257253800/dickens-fair-bennekom',
  },
  {
    id: 'lunteren-in-kerstsfeer', title: 'Lunteren in Kerstsfeer', ...lunteren, location: 'Lunteren Centrum',
    editions: [['2027-12-10', '2027-12-11']], source: municipalCalendar,
  },
  {
    id: 'kerst-maandereind', title: 'Kerst op het Maandereind', ...maandereind,
    editions: [['2027-12-18']], source: municipalCalendar,
  },
  {
    id: 'midwinterwandeling', title: 'Midwinterwandeling', ...mill,
    editions: [['2027-12-27']], source: municipalCalendar,
  },
];

export function kingsDayDate(year) {
  const april27 = `${year}-04-27`;
  return weekday(april27) === 0 ? shiftDate(april27, -1) : april27;
}

export function edeEvents(year) {
  return events.flatMap(({ editions, ...event }) => {
    const dates = typeof editions === 'function' ? editions(year) : editions;
    return dates.filter(([start]) => start.startsWith(`${year}-`))
      .map(([start, end = start]) => ({ ...event, start, end }));
  }).sort((a, b) => a.start.localeCompare(b.start) ||
    (a.hours?.[0] ?? 1440) - (b.hours?.[0] ?? 1440) || a.id.localeCompare(b.id));
}

export function edeEventPreviewMinute(event) {
  const [start, end = start] = event.hours ?? event.attendance ?? [14 * 60];
  return Math.floor((start + end) / 2);
}

export function activeEdeEvents(date, minute) {
  return edeEvents(Number(date.slice(0, 4))).filter(event => {
    // Model an hour at the venue when only the start is known.
    const [open, close = open + 60] = event.attendance ?? event.hours ?? [12 * 60, 22 * 60];
    return event.start <= date && date <= event.end && minute >= open && minute < close;
  });
}

export function upcomingEdeEvents(date, minute) {
  const year = Number(date.slice(0, 4));
  const monthDay = date.slice(5);
  const horizon = `${year + 1}-${monthDay === '02-29' ? '02-28' : monthDay}`;
  return [year - 1, year, year + 1].flatMap(edeEvents).filter(event =>
    event.start <= horizon && (event.end > date || (event.end === date && minute < (event.hours?.[1] ?? 1440))));
}

const shortDate = new Intl.DateTimeFormat('nl-NL', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const dateLabel = date => shortDate.format(new Date(`${date}T00:00:00Z`));

export function edeEventCampaign(date) {
  const year = Number(date.slice(0, 4));
  const candidates = [year - 1, year, year + 1].flatMap(edeEvents).filter(event => event.background);
  const active = candidates.find(event => event.start <= date && date <= event.end);
  const event = active ?? candidates.find(event => shiftDate(event.start, -14) <= date && date < event.start);
  if (!event) return null;
  const dates = event.start === event.end ? dateLabel(event.start) : `${dateLabel(event.start)} – ${dateLabel(event.end)}`;
  return {
    brand: active ? (event.start === event.end ? 'Vandaag in Ede' : 'Nu in Ede') : 'Binnenkort in Ede',
    title: event.title,
    detail: `${dates} · ${event.location}`,
    website: event.website,
    background: event.background,
    accent: event.accent,
  };
}
