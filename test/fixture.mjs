// Beispieldaten: Toms Zonen und Entitäts-IDs (Stand 25.12.2026), Tagesablauf und Werte ausgedacht.
export const NOW = new Date('2026-12-18T17:20:00+01:00');
const T = (hm, day = 0) => new Date(`2026-12-${18 + day}T${hm}:00+01:00`).toISOString();

export const ZONES = [
  ['zone.home', 'Home', 50.7362, 7.1392, 40],
  ['zone.alarmzone300', 'AlarmZone300', 50.7362, 7.1392, 300],
  ['zone.kita', 'KiTa', 50.7318, 7.1452, 70],
  ['zone.grundschule', 'Grundschule', 50.7446, 7.1238, 60],
  ['zone.buero', 'Büro', 50.7232, 7.1028, 130],
  ['zone.sportplatz', 'Sportplatz', 50.7300, 7.1300, 150],
  ['zone.city_bonn', 'City Bonn', 50.7321, 7.0759, 2289],
  ['zone.city_beuel', 'City Beuel', 50.738411, 7.120857, 564],
  ['zone.konrad_adenauer_brucke', 'Konrad-Adenauer-Brücke', 50.717806, 7.143409, 263],
  ['zone.kennedybrucke', ' Kennedybrücke', 50.738234, 7.110085, 221],
  ['zone.friedrich_ebert_brucke', ' Friedrich-Ebert-Brücke', 50.756523, 7.099485, 185],
  ['zone.bonn_hbf', 'Bonn HBF', 50.731851, 7.097104, 161],
  ['zone.koln_flughafen', 'Köln Flughafen', 50.867511, 7.135277, 2589],
];
const H = [50.7362, 7.1392];

// Verlauf je Entität: [Zeit, Zustand, lat, lon]
const HIST = {
  'person.tom': [['00:00', 'home', ...H], ['07:30', 'not_home', 50.7375, 7.1300], ['07:38', ' Kennedybrücke', 50.7382, 7.1100], ['07:40', 'not_home', 50.7330, 7.1050], ['07:50', 'Büro', 50.7232, 7.1028],
    ['16:58', 'not_home', 50.7240, 7.1030], ['17:02', 'not_home', 50.7270, 7.1032], ['17:06', 'not_home', 50.7300, 7.1040], ['17:10', 'not_home', 50.7330, 7.1050], ['17:13', 'not_home', 50.7352, 7.1056], ['17:15', 'not_home', 50.7368, 7.1060], ['17:18', ' Kennedybrücke', 50.7381, 7.1085]],
  'person.anna': [['00:00', 'home', ...H], ['07:40', 'not_home', 50.7345, 7.1420], ['07:48', 'KiTa', 50.7318, 7.1452], ['08:02', 'not_home', 50.7340, 7.1420], ['08:12', 'home', ...H], ['16:40', 'not_home', 50.7372, 7.1330], ['16:46', 'not_home', 50.7385, 7.1270], ['16:52', 'City Beuel', 50.7392, 7.1225]],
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
  put('sensor.waze_heimweg_tom', 9.3, { friendly_name: 'Waze Heimweg Tom', unit_of_measurement: 'min', distance: 3.2, route: 'Kennedybrücke; Königswinterer Str.' });
  put('sensor.waze_heimweg_anna', 5.1, { friendly_name: 'Waze Heimweg Anna', unit_of_measurement: 'min', distance: 1.9, route: 'Siegburger Str.' });
  put('sensor.iphone_tom_battery_level', 64, { unit_of_measurement: '%' });
  put('sensor.iphone_anna_battery_level', 18, { unit_of_measurement: '%' });
  put('calendar.tom', 'off', { message: 'Tennis', start_time: '2026-12-18 19:30:00', end_time: '2026-12-18 21:00:00', all_day: false });
  put('calendar.anna', 'off', { message: 'Elternabend KiTa', start_time: '2026-12-18 20:00:00', end_time: '2026-12-18 21:30:00', all_day: false });
  put('calendar.mia', 'off', { message: 'Schwimmen', start_time: '2026-12-19 10:00:00', end_time: '2026-12-19 11:00:00', all_day: false });
  put('calendar.leo', 'off', { message: 'Kinderturnen', start_time: '2026-12-18 16:00:00', end_time: '2026-12-18 17:00:00', all_day: false });
  put('sensor.waze_home_schule', 8.05, { unit_of_measurement: 'min', distance: 3.0 });
  put('sensor.waze_home_kita', 9.2, { unit_of_measurement: 'min', distance: 4.4 });
  put('sensor.waze_home_bonn_hbf', 17.5, { unit_of_measurement: 'min', route: 'Kennedybrücke' });
  put('sensor.waze_home_buero', 10.45, { unit_of_measurement: 'min', route: 'Konrad-Adenauer-Brücke' });
  put('sensor.waze_home_kreuz_bonn_nord', 13.85, { unit_of_measurement: 'min', route: 'A565' });

  const BR = { 'sensor.waze_home_bonn_hbf': 13, 'sensor.waze_home_buero': 10, 'sensor.waze_home_kreuz_bonn_nord': 8 };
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
  transit_zones: ['zone.kennedybrucke', 'zone.konrad_adenauer_brucke', 'zone.friedrich_ebert_brucke'],
  hide_zones: ['zone.sportplatz'],
  pickup: [
    { name: 'Grundschule', zone: 'zone.grundschule', child: 'person.mia', from_home: 'sensor.waze_home_schule', drivers: ['person.tom', 'person.anna'] },
    { name: 'KiTa', zone: 'zone.kita', child: 'person.leo', from_home: 'sensor.waze_home_kita', drivers: ['person.tom', 'person.anna'] },
  ],
  bridges: [
    { name: 'Kennedybrücke', zone: 'zone.kennedybrucke', sensor: 'sensor.waze_home_bonn_hbf' },
    { name: 'Konrad-Adenauer-Brücke', zone: 'zone.konrad_adenauer_brucke', sensor: 'sensor.waze_home_buero' },
    { name: 'Friedrich-Ebert-Brücke', zone: 'zone.friedrich_ebert_brucke', sensor: 'sensor.waze_home_kreuz_bonn_nord' },
  ],
};
