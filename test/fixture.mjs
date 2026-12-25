// Beispieldaten: Toms Zonen und Entitäts-IDs (Stand 25.12.2026), Tagesablauf und Werte ausgedacht.
export const NOW = new Date('2026-12-18T17:20:00+01:00');
const T = (hm, day = 0) => new Date(`2026-12-${18 + day}T${hm}:00+01:00`).toISOString();

export const ZONES = [
  ['zone.home', 'Home', 51, 10, 40],
  ['zone.alarmzone300', 'AlarmZone300', 51, 10, 300],
  ['zone.kita', 'KiTa', 50.9956, 10.006, 70],
  ['zone.grundschule', 'Grundschule', 51.0084, 9.9846, 60],
  ['zone.buero', 'Büro', 50.987, 9.9636, 130],
  ['zone.sportplatz', 'Sportplatz', 50.9938, 9.9908, 150],
  ['zone.region', 'Region', 50.9959, 9.9367, 2289],
  ['zone.innenstadt', 'Innenstadt', 51.002211, 9.981657, 564],
  ['zone.bruecke_sued', 'Brücke Süd', 50.981606, 10.004209, 263],
  ['zone.bruecke_mitte', ' Brücke Mitte', 51.002034, 9.970885, 221],
  ['zone.bruecke_nord', ' Brücke Nord', 51.020323, 9.960285, 185],
  ['zone.bahnhof', 'Bahnhof', 50.995651, 9.957904, 161],
  ['zone.flughafen', 'Flughafen', 51.131, 9.996, 2589],
];
const H = [51, 10];

// Verlauf je Entität: [Zeit, Zustand, lat, lon]
const HIST = {
  'person.tom': [['00:00', 'home', ...H], ['07:30', 'not_home', 51.0013, 9.9908], ['07:38', ' Brücke Mitte', 51.002, 9.9708], ['07:40', 'not_home', 50.9968, 9.9658], ['07:50', 'Büro', 50.987, 9.9636],
    ['16:58', 'not_home', 50.9878, 9.9638], ['17:02', 'not_home', 50.9908, 9.964], ['17:06', 'not_home', 50.9938, 9.9648], ['17:10', 'not_home', 50.9968, 9.9658], ['17:13', 'not_home', 50.999, 9.9664], ['17:15', 'not_home', 51.0006, 9.9668], ['17:18', ' Brücke Mitte', 51.0019, 9.9693]],
  'person.anna': [['00:00', 'home', ...H], ['07:40', 'not_home', 50.9983, 10.0028], ['07:48', 'KiTa', 50.9956, 10.006], ['08:02', 'not_home', 50.9978, 10.0028], ['08:12', 'home', ...H], ['16:40', 'not_home', 51.001, 9.9938], ['16:46', 'not_home', 51.0023, 9.9878], ['16:52', 'Innenstadt', 51.003, 9.9833]],
  'person.mia': [['00:00', 'home', ...H], ['07:20', 'unknown', null, null]],
  'person.leo': [['00:00', 'home', ...H]],
};
const CUR_ATTR = { 'person.tom': 12, 'person.anna': 18, 'person.leo': 35 };

export function makeHass({ dark = false } = {}) {
  const states = {};
  const put = (id, state, attributes = {}, lc = T('00:00')) => { states[id] = { entity_id: id, state: String(state), attributes, last_changed: lc, last_updated: lc }; };
  for (const [id, name, lat, lon, r] of ZONES) put(id, 0, { friendly_name: name, latitude: lat, longitude: lon, radius: r, passive: false, icon: id === 'zone.home' ? 'mdi:home' : 'mdi:map-marker' });
  const names = { 'person.tom': 'Tom', 'person.anna': 'Anna', 'person.mia': 'Mia', 'person.leo': 'Leo' };
  for (const [id, list] of Object.entries(HIST)) {
    const [t, s, lat, lon] = list[list.length - 1];
    put(id, s, lat === null ? { friendly_name: names[id] } : { friendly_name: names[id], latitude: lat, longitude: lon, gps_accuracy: CUR_ATTR[id] || 20, source: 'device_tracker.x' }, T(t));
  }
  states['person.leo'].last_changed = states['person.leo'].last_updated = T('18:10', -1);
  put('device_tracker.ipad_mia', 'unavailable', { friendly_name: 'iPad von Mia' }, T('07:20'));
  put('device_tracker.ipad_leo', 'home', { friendly_name: 'iPad von Leo', latitude: H[0], longitude: H[1], gps_accuracy: 35, source_type: 'gps' }, T('18:10', -1));
  put('sensor.waze_heimweg_tom', 9.3, { friendly_name: 'Waze Heimweg Tom', unit_of_measurement: 'min', distance: 3.2, route: 'Brücke Mitte; Hauptstraße' });
  put('sensor.waze_heimweg_anna', 5.1, { friendly_name: 'Waze Heimweg Anna', unit_of_measurement: 'min', distance: 1.9, route: 'Ringstraße' });
  put('sensor.iphone_tom_battery_level', 64, { unit_of_measurement: '%' });
  put('sensor.iphone_anna_battery_level', 18, { unit_of_measurement: '%' });
  put('calendar.tom', 'off', { message: 'Tennis', start_time: '2026-12-18 19:30:00', end_time: '2026-12-18 21:00:00', all_day: false });
  put('calendar.anna', 'off', { message: 'Elternabend KiTa', start_time: '2026-12-18 20:00:00', end_time: '2026-12-18 21:30:00', all_day: false });
  put('calendar.mia', 'off', { message: 'Schwimmen', start_time: '2026-12-19 10:00:00', end_time: '2026-12-19 11:00:00', all_day: false });
  put('calendar.leo', 'off', { message: 'Kinderturnen', start_time: '2026-12-18 16:00:00', end_time: '2026-12-18 17:00:00', all_day: false });
  put('sensor.waze_home_schule', 8.05, { unit_of_measurement: 'min', distance: 3.0 });
  put('sensor.waze_home_kita', 9.2, { unit_of_measurement: 'min', distance: 4.4 });
  put('sensor.waze_home_bahnhof', 17.5, { unit_of_measurement: 'min', route: 'Brücke Mitte' });
  put('sensor.waze_home_buero', 10.45, { unit_of_measurement: 'min', route: 'Brücke Süd' });
  put('sensor.waze_home_autobahn_nord', 13.85, { unit_of_measurement: 'min', route: 'A7' });

  const BR = { 'sensor.waze_home_bahnhof': 13, 'sensor.waze_home_buero': 10, 'sensor.waze_home_autobahn_nord': 8 };
  const hist = {};
  for (const [id, list] of Object.entries(HIST)) {
    hist[id] = list.map(([t, s, lat, lon]) => ({ state: s, attributes: lat === null ? {} : { latitude: lat, longitude: lon, gps_accuracy: 15 }, last_changed: T(t), last_updated: T(t) }));
  }
  hist['device_tracker.ipad_mia'] = [{ state: 'home', attributes: { latitude: H[0], longitude: H[1] }, last_changed: T('00:00'), last_updated: T('00:00') }, { state: 'unavailable', attributes: {}, last_changed: T('07:20'), last_updated: T('07:20') }];
  hist['device_tracker.ipad_leo'] = [{ state: 'home', attributes: { latitude: H[0], longitude: H[1] }, last_changed: T('00:00'), last_updated: T('00:00') }];
  const brh = {};
  for (const [id, base] of Object.entries(BR)) brh[id] = Array.from({ length: 48 }, (_, i) => ({ s: String(base + ((i * 7) % 5) / 4) }));
  return {
    states,
    themes: { darkMode: dark },
    config: { latitude: H[0], longitude: H[1] },
    callWS: async (msg) => {
      if (msg.type !== 'history/history_during_period') return null;
      const src = msg.minimal_response ? brh : hist;
      return Object.fromEntries(msg.entity_ids.filter((id) => src[id]).map((id) => [id, src[id]]));
    },
  };
}

export const CONFIG = {
  theme: 'auto',
  height: '1024px',
  persons: [
    { person: 'person.tom', name: 'Tom', battery: 'sensor.iphone_tom_battery_level', waze: 'sensor.waze_heimweg_tom', calendar: 'calendar.tom' },
    { person: 'person.anna', name: 'Anna', battery: 'sensor.iphone_anna_battery_level', waze: 'sensor.waze_heimweg_anna', calendar: 'calendar.anna' },
    { person: 'person.mia', tracker: 'device_tracker.ipad_mia', home_only: true, calendar: 'calendar.mia' },
    { person: 'person.leo', tracker: 'device_tracker.ipad_leo', home_only: true, calendar: 'calendar.leo' },
  ],
  transit_zones: ['zone.bruecke_mitte', 'zone.bruecke_sued', 'zone.bruecke_nord'],
  hide_zones: ['zone.sportplatz'],
  pickup: [
    { name: 'Grundschule', zone: 'zone.grundschule', child: 'person.mia', from_home: 'sensor.waze_home_schule', drivers: ['person.tom', 'person.anna'] },
    { name: 'KiTa', zone: 'zone.kita', child: 'person.leo', from_home: 'sensor.waze_home_kita', drivers: ['person.tom', 'person.anna'] },
  ],
  bridges: [
    { name: 'Brücke Mitte', zone: 'zone.bruecke_mitte', sensor: 'sensor.waze_home_bahnhof' },
    { name: 'Brücke Süd', zone: 'zone.bruecke_sued', sensor: 'sensor.waze_home_buero' },
    { name: 'Brücke Nord', zone: 'zone.bruecke_nord', sensor: 'sensor.waze_home_autobahn_nord' },
  ],
};
