const assert = require('node:assert/strict');
const test = require('node:test');

test('Amsterdam previews validate civil time and select the earlier autumn occurrence', async () => {
  const { parseAmsterdamPreview } = await import('../js/ede-city-clock.js');
  const iso = value => parseAmsterdamPreview(value)?.toISOString();
  assert.equal(iso('2027-03-28T02:30'), undefined);
  assert.equal(iso('2027-03-28T03:30'), '2027-03-28T01:30:00.000Z');
  assert.equal(iso('2027-10-31T02:30'), '2027-10-31T00:30:00.000Z');
  assert.equal(iso('2027-10-31T03:30'), '2027-10-31T02:30:00.000Z');
  assert.equal(iso('2027-12-19T00:05'), '2027-12-18T23:05:00.000Z');
  for (const value of ['2027-02-29T13:00', '2027-11-27T24:00', '2027-11-27', '0001-01-01T00:00']) {
    assert.equal(iso(value), undefined);
  }
});

test('event activity respects Amsterdam programme hours while campaigns last all day', async () => {
  const { edeEventCampaign, upcomingEdeEvents } = await import('../js/ede-event-calendar.js');
  const { createEdeCityActivity } = await import('../js/ede-city-clock.js');
  const clock = { date: '2027-09-18', seconds: 9 * 3600 };
  const activity = (seconds, calendar = true) => createEdeCityActivity({ ...clock, seconds }, { calendar });
  assert.equal(activity(clock.seconds - 1).events.length, 0);
  assert.equal(activity(clock.seconds).events[0].zone, 'ginkelse-heide');
  assert.equal(activity(16 * 3600).events.length, 0);
  assert.equal(activity(clock.seconds, false).events.length, 0);
  assert.equal(edeEventCampaign(clock.date).title, 'Airborne Ede');
  assert.equal(upcomingEdeEvents(clock.date, 16 * 60).some(event => event.id === 'airborne'), false);
  assert.deepEqual(upcomingEdeEvents('2026-11-27', 0).filter(event => event.background).map(event => event.id),
    ['christmas-market', 'kings-day', 'heideweek', 'airborne']);
});

test('the rolling agenda includes the published 2027 dates and respects each closing time', async () => {
  const { edeEvents, upcomingEdeEvents } = await import('../js/ede-event-calendar.js');
  const entries = edeEvents(2027);
  assert.deepEqual(upcomingEdeEvents('2026-12-28', 0), entries);
  assert.equal(new Set(entries.map(event => event.start.slice(0, 7))).size, 12);
  assert.equal(entries[0].start, '2027-01-06');
  assert.equal(entries.find(event => event.id === 'kunstnacht').start, '2027-01-29');
  assert.equal(upcomingEdeEvents('2026-12-26', 0).at(-1).start, '2027-12-18');
  assert.equal(upcomingEdeEvents('2026-12-27', 0).at(-1).start, '2027-12-27');
  assert.deepEqual(entries.filter(event => event.id === 'lammetjesdagen').map(event => event.start),
    ['2027-03-27', '2027-04-03']);
  const next = (date, minute, id) => upcomingEdeEvents(date, minute).find(event => event.id === id);
  assert.equal(next('2027-12-10', 20 * 60, 'dickens-fair').start, '2027-12-10');
  assert.equal(next('2027-12-10', 21 * 60, 'dickens-fair').start, '2027-12-11');
  assert.equal(next('2027-12-18', 1169, 'christmas-market').start, '2027-12-18');
  assert.equal(next('2027-12-18', 1170, 'christmas-market'), undefined);
  assert.equal(next('2027-12-18', 1170, 'kerst-maandereind').start, '2027-12-18');
  assert.deepEqual(edeEvents(2028).map(event => event.id), ['kings-day']);
});

test('every 2027 preview resolves to an active programme at a playable venue with local foot traffic', async () => {
  const { edeEvents, edeEventPreviewMinute } = await import('../js/ede-event-calendar.js');
  const { clockTime, createEdeCityActivity, parseAmsterdamPreview } = await import('../js/ede-city-clock.js');
  const { TELEPORT_LOCATIONS, containsPlayablePoint } = await import('../js/city-config.js');
  const { edeActivity } = await import('../js/ede-activity.js');
  const keys = new Set();
  for (const event of edeEvents(2027)) {
    const key = event.start + ' ' + event.id;
    assert.ok(!keys.has(key), key);
    keys.add(key);
    assert.equal(new URL(event.source).protocol, 'https:', key);
    assert.ok(event.end >= event.start && parseAmsterdamPreview(event.end + 'T12:00'), key);
    const minute = edeEventPreviewMinute(event);
    assert.ok(parseAmsterdamPreview(event.start + 'T' + clockTime(minute)), key);
    const activity = createEdeCityActivity({ date: event.start, seconds: minute * 60 }, { calendar: true });
    assert.ok(activity.events.some(active => active.id === event.id), key);
    const venue = TELEPORT_LOCATIONS[event.teleport];
    assert.ok(venue && containsPlayablePoint(venue.x, venue.z), key);
    const profile = edeActivity({ ...activity, events: [event] });
    assert.ok(profile.active(venue.x, venue.z) > 2, key);
    if (event.zone !== 'centrum') assert.equal(profile.centrumEvent, false, key);
  }
});

test('start-only and evening programmes preview during attendance without publishing a guessed end', async () => {
  const { activeEdeEvents, edeEventPreviewMinute, upcomingEdeEvents } = await import('../js/ede-event-calendar.js');
  const night = upcomingEdeEvents('2027-04-26', 0)[0];
  assert.deepEqual(night.hours, [23 * 60]);
  assert.equal(edeEventPreviewMinute(night), 23 * 60);
  assert.equal(activeEdeEvents('2027-04-26', 14 * 60).length, 0);
  const walk = upcomingEdeEvents('2027-05-20', 0)[0];
  assert.equal(walk.id, 'avond4daagse');
  assert.equal(walk.hours, undefined);
  assert.equal(edeEventPreviewMinute(walk), 19 * 60 + 30);
  assert.equal(activeEdeEvents('2027-05-21', 19 * 60)[0].id, walk.id);
  assert.equal(activeEdeEvents('2027-05-22', 19 * 60).length, 0);
});

test('public holiday profiles recur without making every holiday a commuter day off', async () => {
  const { createEdeCityActivity } = await import('../js/ede-city-clock.js');
  const get = (date, calendar = true) => createEdeCityActivity({ date, seconds: 8 * 3600 }, { calendar });
  for (const date of ['2027-01-01', '2027-03-29', '2025-04-26', '2027-05-06', '2027-05-17', '2027-12-25', '2030-05-05']) {
    assert.equal(get(date).holiday, true, date);
  }
  for (const date of ['2027-03-26', '2027-05-05']) {
    assert.equal(get(date).holiday, false, date);
    assert.equal(get(date).schoolHoliday, true, date);
  }
  assert.equal(get('2027-03-29', false).schoolHoliday, false);
});
