import { test } from 'node:test';
import assert from 'node:assert/strict';
import { distKm, fitView, toScreen, readZones, readPerson, toPersonCfg, historyPoints, timeline, eventsFrom, pickup, summary, bridgeState, nextEvent, shortAddress, guessMinutes, direction } from '../src/logic.js';
import { makeHass, NOW, CONFIG } from './fixture.mjs';

const hass = makeHass();

test('Luftlinie', () => {
  const d = distKm({ lat: 51, lon: 10 }, { lat: 50.987, lon: 9.9636 });
  assert.ok(d > 2.8 && d < 3.0, String(d));
});

test('Zonen: Alarmzonen und sehr große Zonen fallen weg, Home heißt Zuhause', () => {
  const z = readZones(hass, {});
  const ids = z.map((x) => x.id);
  assert.ok(!ids.includes('zone.alarmzone300'));
  assert.ok(!ids.includes('zone.region') && !ids.includes('zone.flughafen'));
  assert.equal(z.find((x) => x.id === 'zone.home').name, 'Zuhause');
  assert.equal(z.find((x) => x.id === 'zone.bruecke_mitte').name, 'Brücke Mitte');
  assert.ok(!readZones(hass, { hide_zones: ['zone.buero'] }).some((x) => x.id === 'zone.buero'));
});

test('Ausschnitt passt alle Punkte ins Feld', () => {
  const pts = [{ lat: 51, lon: 10 }, { lat: 50.987, lon: 9.9636 }, { lat: 51.0019, lon: 9.9693 }];
  const v = fitView(pts, 860, 672, { pad: { t: 170, r: 80, b: 210, l: 80 } });
  for (const p of pts) {
    const s = toScreen(p, v, 860, 672);
    assert.ok(s.x >= 79 && s.x <= 781 && s.y >= 169 && s.y <= 463, JSON.stringify(s));
  }
});

test('Personen lesen: unterwegs mit Heimweg, nur-zu-Hause-iPad, unbekannt', () => {
  const zones = readZones(hass, CONFIG);
  const home = zones.find((z) => z.id === 'zone.home');
  const [tom, anna, mia, leo] = CONFIG.persons.map(toPersonCfg).map((c) => readPerson(hass, c, zones, home, NOW));
  assert.equal(tom.place, 'Brücke Mitte');
  assert.equal(tom.eta.min, 9.3);
  assert.equal(tom.battery, 64);
  assert.equal(tom.event.title, 'Tennis');
  assert.equal(anna.place, 'Innenstadt');
  assert.ok(anna.km > 1.1 && anna.km < 1.5, String(anna.km));
  assert.equal(mia.known, false);
  assert.equal(mia.pos, null);
  assert.equal(mia.event, null, 'Termin von morgen zählt nicht');
  assert.equal(leo.atHome, true);
  assert.equal(leo.pos.lat, home.lat);
});

test('Tagesabschnitte und Ereignisse', () => {
  const zones = readZones(hass, CONFIG);
  return hass.callWS({ type: 'history/history_during_period', entity_ids: ['person.anna'] }).then((h) => {
    const pts = historyPoints(h['person.anna']);
    const d0 = new Date(NOW); d0.setHours(0, 0, 0, 0);
    const segs = timeline(pts, { start: d0.getTime(), end: NOW.getTime(), zones });
    assert.deepEqual(segs.map((s) => s.label), ['Zuhause', 'unterwegs', 'KiTa', 'unterwegs', 'Zuhause', 'unterwegs', 'Innenstadt']);
    const ev = eventsFrom('Anna', segs, '#000');
    assert.equal(ev.length, 6);
    assert.deepEqual(ev[ev.length - 1], { t: new Date('2026-12-18T16:52:00+01:00').getTime(), name: 'Anna', color: '#000', type: 'arrive', place: 'Innenstadt' });
    const away = timeline(pts, { start: d0.getTime(), end: NOW.getTime(), zones, homeOnly: true });
    assert.equal(away[1].label, 'nicht zu Hause');
  });
});

test('Richtung zu Hause', () => {
  const home = { lat: 51, lon: 10 };
  const t = NOW.getTime();
  const pts = [{ t: t - 12 * 60000, pos: { lat: 50.9908, lon: 9.964 } }];
  assert.equal(direction(pts, { lat: 51.0019, lon: 9.9693 }, home, t), 'towards');
  assert.equal(direction(pts, { lat: 50.9788, lon: 9.9558 }, home, t), 'away');
  assert.equal(direction([], { lat: 51.0019, lon: 9.9693 }, home, t), null);
});

test('Wer holt ab: schneller Fahrer zuerst, ab Zuhause mit Waze-Zeit', () => {
  const zones = readZones(hass, CONFIG);
  const home = zones.find((z) => z.id === 'zone.home');
  const ps = CONFIG.persons.map(toPersonCfg).map((c) => readPerson(hass, c, zones, home, NOW));
  const r = pickup(CONFIG.pickup, ps, hass.states, zones);
  assert.equal(r[1].best.p.name, 'Anna');
  assert.ok(r[1].best.guess);
  const athome = ps.map((p) => (p.name === 'Tom' ? { ...p, atHome: true, zone: home } : p));
  const r2 = pickup(CONFIG.pickup, athome, hass.states, zones);
  const tom = r2[0].drivers.find((x) => x.p.name === 'Tom');
  assert.equal(tom.min, 8.05);
  assert.equal(tom.how, 'ab Zuhause');
});

test('Kopfzeile', () => {
  const p = (name, o) => ({ name, atHome: false, known: true, eta: null, dir: null, ...o });
  assert.equal(summary([p('Tom', { eta: { min: 9.3 }, dir: 'towards' }), p('Leo', { atHome: true })], [], NOW.getTime()), 'Tom kommt in 9 Minuten nach Hause');
  assert.equal(summary([p('Tom', { atHome: true }), p('Anna', { atHome: true })], [], NOW.getTime()), 'Alle sind zu Hause');
  assert.equal(summary([p('Tom', { atHome: true }), p('Anna')], [], NOW.getTime()), 'Alle zu Hause außer Anna');
  assert.equal(summary([p('Tom', { atHome: true })], [{ t: NOW.getTime() - 120000, name: 'Anna', type: 'arrive', place: 'KiTa' }], NOW.getTime()), 'Anna ist gerade bei KiTa angekommen');
});

test('Brücken, Termine, Kleinkram', () => {
  const v = Array(10).fill(10);
  assert.equal(bridgeState(10.5, v).level, 'good');
  assert.equal(bridgeState(13, v).level, 'warn');
  assert.equal(bridgeState(18, v).level, 'bad');
  assert.equal(bridgeState(18, [1, 2]).level, 'none');
  assert.equal(nextEvent({ attributes: { message: 'X', start_time: '2026-12-18 16:00:00', end_time: '2026-12-18 17:00:00' } }, NOW), null);
  assert.equal(nextEvent({ attributes: { message: 'X', start_time: '2026-12-18 17:00:00', end_time: '2026-12-18 18:00:00' } }, NOW).running, true);
  assert.equal(shortAddress('Hauptstraße 1\n12345 Musterstadt\nDeutschland'), 'Hauptstraße 1, Musterstadt');
  assert.equal(guessMinutes(0.1), 2);
});

test('Kopfzeile: Unbekannte zählen nicht als zu Hause', () => {
  const P = (name, atHome, known = true) => ({ name, atHome, known });
  assert.equal(summary([P('Tom', false), P('Anna', true), P('Mia', false, false), P('Leo', false, false)], [], 0), '1 von 4 zu Hause');
  assert.equal(summary([P('Tom', false), P('Anna', true), P('Mia', true), P('Leo', true)], [], 0), 'Alle zu Hause außer Tom');
});
