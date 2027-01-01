/* ha-live-card – erzeugt aus src/, nicht von Hand ändern */
(() => {
// Reine Logik ohne DOM: Personen und Zonen lesen, Kartenausschnitt berechnen, Tagesverlauf und Ereignisse auswerten.

const HOUR = 3600000;
const R_EARTH = 6371;

/** Luftlinie in km. */
function distKm(a, b) {
  if (!a || !b) return null;
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R_EARTH * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** Koordinaten aus den Attributen eines Zustands, sonst null. */
function posOf(attrs) {
  if (!attrs) return null;
  const lat = Number(attrs.latitude);
  const lon = Number(attrs.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || (lat === 0 && lon === 0)) return null;
  const acc = Number(attrs.gps_accuracy);
  return { lat, lon, acc: Number.isFinite(acc) ? acc : null };
}

// ---------- Web-Mercator ----------

/** Weltpixel bei Zoom z (Kachelgröße 256). */
function project(lat, lon, z) {
  const n = 256 * 2 ** z;
  const s = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
  return { x: ((lon + 180) / 360) * n, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n };
}

function unproject(x, y, z) {
  const n = 256 * 2 ** z;
  const lon = (x / n) * 360 - 180;
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI;
  return { lat, lon };
}

/** Mittelpunkt und (gebrochenen) Zoom, damit alle Punkte mit Rand in w × h passen. */
function fitView(points, w, h, { pad = 70, minZoom = 10, maxZoom = 16 } = {}) {
  const pts = points.filter(Boolean);
  if (!pts.length) return null;
  const q = typeof pad === 'number' ? { t: pad, r: pad, b: pad, l: pad } : { t: 70, r: 70, b: 70, l: 70, ...pad };
  const lats = pts.map((p) => p.lat);
  const lons = pts.map((p) => p.lon);
  const a = project(Math.max(...lats), Math.min(...lons), 0);
  const b = project(Math.min(...lats), Math.max(...lons), 0);
  const dx = Math.max(b.x - a.x, 1e-9);
  const dy = Math.max(b.y - a.y, 1e-9);
  const bw = Math.max(40, w - q.l - q.r);
  const bh = Math.max(40, h - q.t - q.b);
  const z = Math.max(minZoom, Math.min(Math.log2(bw / dx), Math.log2(bh / dy), maxZoom));
  const k = 2 ** z;
  // Mitte des freien Felds auf die Mitte der Punkte legen
  const cx = ((a.x + b.x) / 2) * k - ((q.l + (w - q.r)) / 2 - w / 2);
  const cy = ((a.y + b.y) / 2) * k - ((q.t + (h - q.b)) / 2 - h / 2);
  const c = unproject(cx, cy, z);
  return { lat: c.lat, lon: c.lon, zoom: z };
}

/** Kacheln für einen Ausschnitt: Ganzzahl-Zoom laden und auf den gebrochenen Zoom skalieren. */
function tilesFor(view, w, h) {
  const tz = Math.max(0, Math.min(19, Math.round(view.zoom)));
  const k = 2 ** (view.zoom - tz);
  const c = project(view.lat, view.lon, tz);
  const ox = c.x - w / 2 / k;
  const oy = c.y - h / 2 / k;
  const size = 256 * k;
  const max = 2 ** tz;
  const out = [];
  for (let tx = Math.floor(ox / 256); tx <= Math.floor((ox + w / k) / 256); tx++) {
    for (let ty = Math.floor(oy / 256); ty <= Math.floor((oy + h / k) / 256); ty++) {
      if (ty < 0 || ty >= max) continue;
      out.push({ z: tz, x: ((tx % max) + max) % max, y: ty, left: (tx * 256 - ox) * k, top: (ty * 256 - oy) * k, size });
    }
  }
  return out;
}

/** Bildschirmpunkt (px im Kartenfeld) für eine Koordinate. */
function toScreen(p, view, w, h) {
  const c = project(view.lat, view.lon, view.zoom);
  const q = project(p.lat, p.lon, view.zoom);
  return { x: q.x - c.x + w / 2, y: q.y - c.y + h / 2 };
}

/** Meter pro Bildschirmpixel. */
function metersPerPx(view) {
  return (156543.03 * Math.cos((view.lat * Math.PI) / 180)) / 2 ** view.zoom;
}

function tileUrl(tpl, t) {
  return String(tpl).replace('{z}', t.z).replace('{x}', t.x).replace('{y}', t.y).replace('{s}', 'abc'[(t.x + t.y) % 3]).replace('{r}', '');
}

// ---------- Zonen ----------

const ALARM = /alarm/i;

/** Zonen aus Home Assistant; ohne Liste alle außer Alarmzonen, sehr großen (über max_radius m) und versteckten. */
function readZones(hass, config = {}) {
  const states = hass.states || {};
  const hide = new Set((config.hide_zones || []).map(String));
  const maxR = Number(config.max_zone_radius) || 1500;
  const names = config.zone_names || {};
  const list = Array.isArray(config.zones) && config.zones.length ? config.zones.map(String) : Object.keys(states).filter((id) => id.startsWith('zone.'));
  return list
    .map((id) => {
      const s = states[id];
      if (!s) return null;
      const a = s.attributes || {};
      const pos = posOf(a);
      if (!pos) return null;
      const name = names[id] || (id === 'zone.home' ? 'Zuhause' : String(a.friendly_name || id.slice(5)).trim());
      return { id, name, lat: pos.lat, lon: pos.lon, radius: Number(a.radius) || 100, passive: !!a.passive, icon: a.icon || '' };
    })
    .filter((z) => z && !hide.has(z.id) && (Array.isArray(config.zones) && config.zones.length ? true : !ALARM.test(z.name) && !ALARM.test(z.id) && z.radius <= maxR));
}

/** Kleinste Zone, in der der Punkt liegt (Mittelpunkt-Abstand ≤ Radius). */
function zoneAt(pos, zones) {
  if (!pos) return null;
  let best = null;
  for (const z of zones) {
    const d = distKm(pos, z) * 1000;
    if (d <= z.radius && (!best || z.radius < best.radius)) best = z;
  }
  return best;
}

/** Nächste Zone mit Abstand in km (für „1,2 km von Büro“). */
function nearestZone(pos, zones) {
  if (!pos) return null;
  let best = null;
  for (const z of zones) {
    const d = Math.max(0, distKm(pos, z) - z.radius / 1000);
    if (!best || d < best.km) best = { zone: z, km: d };
  }
  return best;
}

// ---------- Personen ----------

// Wie die Personen in ha-cal-card und ha-weekend-card, kein Blau (steht nur für Regen)
const COLORS = ['#8A8FD6', '#B5915E', '#6FA38C', '#C98572', '#A58CC0', '#C2789A'];

const toPersonCfg = (x, i) => {
  const e = typeof x === 'string' ? { person: x } : { ...x, person: x.person || x.entity };
  return { color: COLORS[i % COLORS.length], ...e };
};

/** Name eines Zustands einer Person oder eines Trackers in Klartext. */
function stateLabel(state, zonesById = {}, home = 'Zuhause') {
  if (state === 'home') return home;
  if (state === 'not_home') return 'unterwegs';
  if (state === 'unknown' || state === 'unavailable' || state === undefined || state === null || state === '') return null;
  const z = Object.values(zonesById).find((x) => x.name.toLowerCase() === String(state).trim().toLowerCase());
  return z ? z.name : String(state).trim();
}

/** Ein Personeneintrag mit allem, was die Karte zeigt. */
function readPerson(hass, cfg, zones, homeZone, now) {
  const states = hass.states || {};
  const ps = states[cfg.person];
  const tr = cfg.tracker ? states[cfg.tracker] : null;
  const src = tr && posOf(tr.attributes) ? tr : ps;
  const a = (ps && ps.attributes) || {};
  const name = cfg.name || String(a.friendly_name || cfg.person.replace(/^person\./, '')).split(' ')[0];
  const raw = (tr && tr.state) || (ps && ps.state);
  const known = raw && raw !== 'unknown' && raw !== 'unavailable';
  const homeOnly = !!cfg.home_only;
  let pos = posOf(src && src.attributes);
  const atHome = raw === 'home' || (homeZone && pos && distKm(pos, homeZone) * 1000 <= Math.max(homeZone.radius, 60));
  if (homeOnly && atHome && homeZone) pos = { lat: homeZone.lat, lon: homeZone.lon, acc: null };
  if (homeOnly && !atHome) pos = null;
  const zone = atHome ? homeZone : zoneAt(pos, zones) || (raw && raw !== 'not_home' ? zones.find((z) => z.name.toLowerCase() === String(raw).trim().toLowerCase()) : null);
  let place;
  if (!known) place = 'unbekannt';
  else if (atHome) place = 'Zuhause';
  else if (homeOnly) place = 'nicht zu Hause';
  else if (zone) place = zone.name;
  else if (cfg.address && states[cfg.address] && !/^(unknown|unavailable)$/.test(states[cfg.address].state)) place = shortAddress(states[cfg.address].state);
  else place = 'unterwegs';
  const lc = (ps && (ps.last_changed || ps.last_updated)) || null;
  const since = lc ? new Date(lc) : null;
  const km = !atHome && pos && homeZone ? distKm(pos, homeZone) : null;
  const near = !zone && pos && !atHome ? nearestZone(pos, zones.filter((z) => z.id !== (homeZone && homeZone.id))) : null;
  const bat = cfg.battery && states[cfg.battery] ? Number(states[cfg.battery].state) : null;
  const charging = cfg.battery_state && states[cfg.battery_state] ? /charg|lädt|full|voll/i.test(states[cfg.battery_state].state) && !/not|nicht/i.test(states[cfg.battery_state].state) : false;
  let eta = null;
  if (!atHome && known && !homeOnly) {
    const w = cfg.waze && states[cfg.waze];
    const v = w ? parseFloat(w.state) : NaN;
    if (Number.isFinite(v)) eta = { min: v, km: parseFloat(w.attributes && w.attributes.distance) || km, route: (w.attributes && w.attributes.route) || '', guess: false };
    else if (km !== null) eta = { min: guessMinutes(km), km: km * 1.35, route: '', guess: true };
  }
  return {
    id: cfg.person,
    cfg,
    name,
    color: cfg.color,
    initial: name.slice(0, 1).toUpperCase(),
    picture: cfg.picture === false ? null : cfg.picture || a.entity_picture || null,
    known,
    homeOnly,
    atHome: !!(known && atHome),
    pos,
    acc: pos ? pos.acc : null,
    zone,
    place,
    since,
    km,
    near,
    battery: Number.isFinite(bat) ? bat : null,
    charging,
    eta,
    device: cfg.device || (homeOnly ? 'iPad' : 'iPhone'),
    event: nextEvent(cfg.calendar && states[cfg.calendar], now),
  };
}

/** „Hauptstraße 1, 12345 Musterstadt, Deutschland“ → „Hauptstraße 1, Musterstadt“ */
function shortAddress(s) {
  const parts = String(s).split(/\n|,/).map((x) => x.trim()).filter(Boolean);
  if (!parts.length) return 'unterwegs';
  const city = parts.find((p, i) => i > 0 && /\d{5}/.test(p));
  return [parts[0], city ? city.replace(/^\d{5}\s*/, '') : parts[1]].filter(Boolean).slice(0, 2).join(', ');
}

/** Grobe Fahrzeit aus der Luftlinie: Umweg 1,35, Stadt 28 km/h, mindestens 2 Minuten. */
function guessMinutes(km) {
  return Math.max(2, Math.round(((km * 1.35) / 28) * 60));
}

/** Nächster oder laufender Termin aus einem Kalender-Zustand, nur heute. */
function nextEvent(cal, now) {
  if (!cal || !cal.attributes) return null;
  const a = cal.attributes;
  if (!a.message || !a.start_time) return null;
  const start = new Date(String(a.start_time).replace(' ', 'T'));
  const end = a.end_time ? new Date(String(a.end_time).replace(' ', 'T')) : null;
  if (Number.isNaN(start.getTime())) return null;
  if (end && end < now) return null;
  const sameDay = start.toDateString() === now.toDateString();
  if (!sameDay && start > now) return null;
  return { title: String(a.message), start, end, allDay: !!a.all_day, running: start <= now };
}

// ---------- Verlauf ----------

/** Verlaufseinträge (minimal oder voll) vereinheitlichen: [{t, s, pos}] */
function historyPoints(raw) {
  if (!Array.isArray(raw)) return [];
  let last = null;
  const out = [];
  for (const e of raw) {
    const s = e.s !== undefined ? e.s : e.state;
    const lu = e.lu !== undefined ? e.lu * 1000 : Date.parse(e.last_updated || e.last_changed);
    const lc = e.lc !== undefined ? e.lc * 1000 : e.last_changed ? Date.parse(e.last_changed) : lu;
    const attrs = e.a || e.attributes;
    const pos = posOf(attrs);
    if (s !== undefined) last = s;
    out.push({ t: Number.isFinite(lc) ? Math.min(lc, lu || lc) : lu, s: last, pos });
  }
  return out.filter((p) => Number.isFinite(p.t)).sort((a, b) => a.t - b.t);
}

/** Tagesabschnitte aus dem Verlauf: [{from, to, label, kind: 'stay'|'move'|'away'|'unknown'}]. */
function timeline(points, { start, end, zones = [], homeOnly = false } = {}) {
  const zbn = Object.fromEntries(zones.map((z) => [z.id, z]));
  const segs = [];
  const pts = points.filter((p) => p.t < end);
  let first = null;
  for (const p of pts) if (p.t <= start) first = p;
  const list = (first ? [{ ...first, t: start }] : []).concat(pts.filter((p) => p.t > start));
  for (let i = 0; i < list.length; i++) {
    const p = list[i];
    const to = i + 1 < list.length ? list[i + 1].t : end;
    let label = stateLabel(p.s, zbn);
    let kind = 'stay';
    if (label === null) { label = ''; kind = 'unknown'; }
    else if (p.s === 'not_home') { label = homeOnly ? 'nicht zu Hause' : 'unterwegs'; kind = homeOnly ? 'away' : 'move'; }
    const prev = segs[segs.length - 1];
    if (prev && prev.label === label && prev.kind === kind) prev.to = to;
    else segs.push({ from: p.t, to, label, kind });
  }
  return segs.filter((s) => s.to > s.from);
}

/** Ankommen und Losfahren aus den Abschnitten. */
function eventsFrom(name, segs, color) {
  const out = [];
  for (let i = 1; i < segs.length; i++) {
    const a = segs[i - 1];
    const b = segs[i];
    if (b.kind === 'stay' && a.kind !== 'unknown') out.push({ t: b.from, name, color, type: 'arrive', place: b.label });
    else if (a.kind === 'stay' && (b.kind === 'move' || b.kind === 'away')) out.push({ t: b.from, name, color, type: 'leave', place: a.label });
  }
  return out;
}

/** Spur der letzten Minuten aus Positionen im Verlauf. */
function track(points, now, minutes = 60) {
  const t0 = now - minutes * 60000;
  const out = [];
  for (const p of points) {
    if (p.t < t0 || !p.pos) continue;
    const last = out[out.length - 1];
    if (last && distKm(last, p.pos) < 0.02) continue;
    out.push({ lat: p.pos.lat, lon: p.pos.lon, t: p.t });
  }
  return out;
}

/** Kommt näher / entfernt sich: Abstand zu Home jetzt gegen vor etwa 10 Minuten. */
function direction(points, pos, home, now) {
  if (!pos || !home) return null;
  const old = [...points].reverse().find((p) => p.pos && p.t <= now - 8 * 60000 && p.t >= now - 30 * 60000);
  if (!old) return null;
  const d = distKm(pos, home) - distKm(old.pos, home);
  if (d < -0.15) return 'towards';
  if (d > 0.15) return 'away';
  return 'still';
}

/** Mittelwert aus Peilung: Winkel in Grad (0 = Norden) vom alten zum neuen Punkt. */
function bearing(a, b) {
  if (!a || !b) return null;
  const rad = Math.PI / 180;
  const y = Math.sin((b.lon - a.lon) * rad) * Math.cos(b.lat * rad);
  const x = Math.cos(a.lat * rad) * Math.sin(b.lat * rad) - Math.sin(a.lat * rad) * Math.cos(b.lat * rad) * Math.cos((b.lon - a.lon) * rad);
  return ((Math.atan2(y, x) / rad) + 360) % 360;
}

// ---------- Wer holt ab ----------

/** Für jeden Ort: wer von den Fahrern am schnellsten dort ist. */
function pickup(places, persons, states, zones) {
  return places.map((pl) => {
    const zone = zones.find((z) => z.id === pl.zone) || (states[pl.zone] && { id: pl.zone, name: pl.name, ...posOf(states[pl.zone].attributes), radius: Number(states[pl.zone].attributes.radius) || 100 });
    const home = states[pl.from_home];
    const homeMin = home ? parseFloat(home.state) : NaN;
    const drivers = persons
      .filter((p) => (pl.drivers || []).includes(p.id) || (!pl.drivers && !p.homeOnly))
      .map((p) => {
        if (!p.known) return { p, min: null, how: 'unbekannt' };
        if (zone && p.zone && p.zone.id === zone.id) return { p, min: 0, how: 'ist schon da' };
        if (p.atHome) return Number.isFinite(homeMin) ? { p, min: homeMin, how: 'ab Zuhause' } : { p, min: zone ? guessMinutes(distKm(p.pos || zone, zone)) : null, how: 'ab Zuhause, geschätzt', guess: true };
        if (p.pos && zone) return { p, min: guessMinutes(distKm(p.pos, zone)), how: `ab ${p.place}, geschätzt`, guess: true };
        return { p, min: null, how: 'unbekannt' };
      })
      .sort((a, b) => (a.min === null) - (b.min === null) || (a.min || 0) - (b.min || 0));
    return { name: pl.name || (zone && zone.name) || pl.zone, child: pl.child, time: pl.time || '', zone, drivers, best: drivers.find((d) => d.min !== null) || null };
  });
}

// ---------- Brücken ----------

/** Zustand einer Brücke aus einem Waze-Sensor, der darüber führt: Minuten jetzt gegen Mittel der letzten 24 Stunden. */
function bridgeState(cur, values) {
  if (!Number.isFinite(cur)) return { level: 'none', text: 'keine Daten' };
  const v = (values || []).filter(Number.isFinite).sort((a, b) => a - b);
  if (v.length < 6) return { level: 'none', text: `${Math.round(cur)} Min.` };
  const med = v[Math.floor(v.length / 2)];
  const d = cur - med;
  if (d >= Math.max(5, med * 0.35)) return { level: 'bad', text: `Stau, +${Math.round(d)} Min.` };
  if (d >= Math.max(2, med * 0.15)) return { level: 'warn', text: `zäh, +${Math.round(d)} Min.` };
  return { level: 'good', text: 'frei' };
}

// ---------- Text ----------

const hhmm = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
const fmtKm = (v) => (v === null || v === undefined || !Number.isFinite(v) ? '' : v < 10 ? `${v.toFixed(1).replace('.', ',')} km` : `${Math.round(v)} km`);
const fmtMin = (m) => (m === null || m === undefined ? '–' : m < 1 ? 'unter 1 Min.' : m >= 90 ? `${Math.floor(m / 60)}:${String(Math.round(m % 60)).padStart(2, '0')} Std.` : `${Math.round(m)} Min.`);

/** „seit 13:40“, „seit gestern 21:10“ */
function sinceText(since, now) {
  if (!since) return '';
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  if (since >= today) return `seit ${hhmm(since)}`;
  if (since >= new Date(today.getTime() - 24 * HOUR)) return `seit gestern ${hhmm(since)}`;
  return `seit ${since.toLocaleDateString('de-DE', { day: 'numeric', month: 'numeric' })}`;
}

/** Kopfzeile: das Wichtigste in einem Satz. */
function summary(persons, events, now) {
  const coming = persons.filter((p) => p.eta && p.dir === 'towards').sort((a, b) => a.eta.min - b.eta.min)[0];
  const fresh = events.filter((e) => now - e.t < 10 * 60000).sort((a, b) => b.t - a.t)[0];
  if (fresh && fresh.type === 'arrive') return `${fresh.name} ist gerade ${fresh.place === 'Zuhause' ? 'nach Hause gekommen' : `bei ${fresh.place} angekommen`}`;
  if (coming) return `${coming.name} kommt in ${fmtMin(coming.eta.min).replace('Min.', 'Minuten')} nach Hause`;
  if (fresh && fresh.type === 'leave') return `${fresh.name} ist gerade ${fresh.place === 'Zuhause' ? 'von zu Hause' : `bei ${fresh.place}`} losgefahren`;
  const home = persons.filter((p) => p.atHome).length;
  if (home === persons.length && persons.length) return 'Alle sind zu Hause';
  if (home === 0) return 'Niemand ist zu Hause';
  const away = persons.filter((p) => !p.atHome && p.known);
  if (away.length === 1 && home === persons.length - 1) return `Alle zu Hause außer ${away[0].name}`;
  return `${home} von ${persons.length} zu Hause`;
}


const VERSION = '0.1.4';
const DESIGN_W = 1280;
const DESIGN_H = 1024;
const MAP_W = 860;
const MAP_H = 672;
// OpenStreetMap verlangt den Referer (Nutzungsregeln), Home Assistant verbietet ihn: deshalb referrerpolicy am Bild.
const OSM = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';

const P = {
  pin: '<path d="M12 21s-6.5-5.6-6.5-11A6.5 6.5 0 0 1 18.5 10c0 5.4-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>',
  home: '<path d="M4 11 12 4l8 7M6 9.5V20h12V9.5M10 20v-5h4v5"/>',
  gps: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/><circle cx="12" cy="12" r="7"/>',
  wifi: '<path d="M2.5 9a14 14 0 0 1 19 0M5.5 12.5a9.5 9.5 0 0 1 13 0M8.7 16a4.7 4.7 0 0 1 6.6 0"/><circle cx="12" cy="19.3" r=".8"/>',
  arr: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  cal: '<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  car: '<path d="M5 17h14M6 17v2M18 17v2M4 13l2-5a2 2 0 0 1 1.9-1.4h8.2A2 2 0 0 1 18 8l2 5v4H4z"/><path d="M7.5 14h.01M16.5 14h.01"/>',
  in: '<path d="M10 17l5-5-5-5M15 12H3M14 4h5a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-5"/>',
  out: '<path d="M14 7l5 5-5 5M19 12H8M10 20H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h5"/>',
  bridge: '<path d="M2 16h20M4 16V9M20 16V9M4 9c4 4 12 4 16 0M8 16v-3.5M12 16v-2.5M16 16v-3.5"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  q: '<circle cx="12" cy="12" r="8.5"/><path d="M9.6 9.5a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .8-1 1.5v.4M12 17h.01"/>',
  kid: '<circle cx="12" cy="7" r="3"/><path d="M6 21v-3a6 6 0 0 1 12 0v3"/>',
};
const ic = (n, cls = '') => `<svg class="i ${cls}" viewBox="0 0 24 24" aria-hidden="true">${P[n] || ''}</svg>`;
const esc = (s) => String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const STYLE = `
:host{display:block;position:relative;overflow:hidden;box-sizing:border-box;font-family:Inter,Roboto,system-ui,sans-serif;background:var(--bg);
  --bg:#F2F4F6;--card:#FFFFFF;--inner:#EEF1F4;--line:#D9DFE5;--text:#16202A;--muted:#55626E;--border:#B5C0CA;
  --accent:#F2B544;--good:#1E9E7A;--warn:#C98A00;--bad:#D64545;--zone:#7A8794;--shadow:0 1px 4px rgba(0,0,0,.14)}
:host([data-theme="dark"]){--bg:#0F1418;--card:#182028;--inner:#1F2933;--line:#26313B;--text:#E8EEF2;--muted:#9AA8B4;--border:#33414D;
  --good:#5FD4B1;--warn:#F2B544;--bad:#FF6B6B;--zone:#9AA6B2;--shadow:0 1px 5px rgba(0,0,0,.5)}
*{box-sizing:border-box;margin:0}
.stage{position:absolute;left:0;top:0;width:${DESIGN_W}px;height:${DESIGN_H}px;transform-origin:0 0;padding:16px;display:grid;gap:12px;
  grid-template-columns:${MAP_W}px minmax(0,1fr);grid-template-rows:96px ${MAP_H}px minmax(0,1fr);background:var(--bg);color:var(--text);font-size:13px;line-height:1.3;font-variant-numeric:tabular-nums}
.c{background:var(--card);border-radius:12px;padding:16px 18px;display:flex;flex-direction:column;min-width:0;min-height:0;overflow:hidden;position:relative}
h3{font-size:11.5px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:var(--muted);display:flex;align-items:center;gap:8px;min-height:18px;white-space:nowrap}
h3 .r{margin-left:auto;letter-spacing:0;text-transform:none;font-weight:600;font-size:13px}
svg.i{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;flex:none}
button{font:inherit;color:inherit;cursor:pointer;-webkit-tap-highlight-color:transparent;border:0;background:none;padding:0;text-align:left}
.mu{color:var(--muted)}
.pill{font-size:12.5px;font-weight:700;padding:3px 9px;border-radius:8px;background:var(--inner);color:var(--muted);display:inline-flex;align-items:center;gap:5px;white-space:nowrap}
.pill svg.i{width:15px;height:15px;stroke-width:2.3}
.pill.good{background:color-mix(in srgb,var(--good) 17%,transparent);color:var(--good)}
.pill.warn{background:color-mix(in srgb,var(--warn) 18%,transparent);color:var(--warn)}
.pill.bad{background:color-mix(in srgb,var(--bad) 16%,transparent);color:var(--bad)}
:host(:not([data-theme="dark"])) .pill.good{color:#13795C}

.head{grid-column:1/3;flex-direction:row;align-items:center;gap:18px;padding:14px 22px}
.head .ico{width:52px;height:52px;border-radius:12px;background:var(--inner);display:grid;place-items:center;flex:none}
.head .ico svg{width:30px;height:30px}
.head .t{flex:1;min-width:0}
.head .t b{font-size:26px;font-weight:700;display:block}
.head .t span{font-size:15px;font-weight:600;display:block;margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.head .clock{text-align:right}
.head .clock b{font-size:34px;font-weight:700;display:block;line-height:1}
.head .clock span{font-size:13px;color:var(--muted)}

/* Landkarte */
.map{padding:0;touch-action:none;user-select:none;-webkit-user-select:none}
.tiles{position:absolute;inset:0;overflow:hidden;background:var(--inner)}
.tiles img{position:absolute;display:block;max-width:none;filter:saturate(.55) brightness(1.03)}
:host([data-theme="dark"]) .tiles img{filter:var(--dark-filter,invert(1) hue-rotate(180deg) saturate(.35) brightness(.82) contrast(.9))}
.ov{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
.ov .zone{fill:color-mix(in srgb,var(--zone) 6%,transparent);stroke:var(--zone);stroke-width:1.2;stroke-dasharray:3 5;stroke-opacity:.55}
.ov .acc{stroke:none;opacity:.14}
.ov .trk{fill:none;stroke-width:5;stroke-linecap:round;stroke-linejoin:round;opacity:.85}
.zl{position:absolute;display:flex;align-items:center;gap:4px;background:color-mix(in srgb,var(--card) 72%,transparent);border-radius:6px;padding:2px 7px 2px 5px;font-size:11.5px;font-weight:600;white-space:nowrap;pointer-events:none;color:var(--muted,var(--text));opacity:.9}
.zl svg.i{width:13px;height:13px;color:var(--zone);stroke-width:2}
.pins{position:absolute;inset:0;pointer-events:none}
.pin{position:absolute;transform:translate(-50%,-26px);display:flex;flex-direction:column;align-items:center;pointer-events:auto}
.pin .row{display:flex;gap:4px}
.av{width:52px;height:52px;border-radius:50%;background:var(--k);color:#fff;display:grid;place-items:center;font-size:20px;font-weight:800;border:3px solid var(--card);box-shadow:0 2px 8px rgba(0,0,0,.28);position:relative;flex:none;background-size:cover;background-position:center}
.av.s{width:42px;height:42px;font-size:16px}
.av.xs{width:30px;height:30px;font-size:12.5px;border-width:2px;box-shadow:none}
.av.off{filter:grayscale(1);opacity:.6}
.av .dir{position:absolute;right:-8px;bottom:-6px;width:24px;height:24px;border-radius:50%;background:var(--card);color:var(--k);display:grid;place-items:center;box-shadow:var(--shadow)}
.av .dir svg.i{width:16px;height:16px;stroke-width:2.6}
.tag{margin-top:6px;background:var(--card);border-radius:8px;padding:3px 9px;font-size:13px;font-weight:700;white-space:nowrap;box-shadow:var(--shadow)}
.tag small{font-weight:600;color:var(--muted);margin-left:5px;font-size:12px}
.chips{position:absolute;left:14px;top:14px;display:flex;gap:8px;z-index:3}
.chip{background:var(--card);border-radius:20px;padding:8px 14px;font-size:14px;font-weight:600;display:flex;align-items:center;gap:8px;box-shadow:var(--shadow)}
.chip.on{background:var(--text);color:var(--card)}
.live{width:9px;height:9px;border-radius:50%;background:var(--good);box-shadow:0 0 0 4px color-mix(in srgb,var(--good) 25%,transparent)}
.live.old{background:var(--warn);box-shadow:0 0 0 4px color-mix(in srgb,var(--warn) 25%,transparent)}
.zoom{position:absolute;right:14px;bottom:30px;display:flex;flex-direction:column;border-radius:10px;overflow:hidden;box-shadow:var(--shadow);z-index:3}
.zoom button{width:44px;height:44px;background:var(--card);display:grid;place-items:center;font-size:22px;font-weight:600}
.zoom button+button{border-top:1px solid var(--line)}
.attr{position:absolute;right:0;bottom:0;background:color-mix(in srgb,var(--card) 82%,transparent);font-size:10px;color:var(--muted);padding:2px 6px;border-top-left-radius:6px;z-index:3}
.evs{position:absolute;right:14px;top:14px;width:300px;background:var(--card);border-radius:10px;box-shadow:var(--shadow);padding:8px 12px;z-index:3}
.ev{display:grid;grid-template-columns:42px 22px 1fr;align-items:center;gap:6px;min-height:28px;font-size:13px}
.ev+.ev{border-top:1px solid var(--line)}
.ev b{font-weight:700}
.ev .t{font-weight:700;color:var(--muted)}
.ev svg.i{width:18px;height:18px;color:var(--k);stroke-width:2.2}
.ev.new .t{color:var(--text)}
.ev.new{font-weight:600}
.br{position:absolute;left:14px;bottom:14px;width:318px;background:var(--card);border-radius:10px;box-shadow:var(--shadow);padding:10px 12px;z-index:3}
.br img{display:block;width:100%;height:120px;object-fit:cover;border-radius:7px;margin:8px 0 4px;background:var(--inner)}
.br h3{cursor:pointer}
.br h3 .cam{margin-left:auto;font-size:11px;letter-spacing:.5px;color:var(--muted);background:var(--inner);border-radius:6px;padding:3px 8px;text-transform:none;font-weight:600;pointer-events:auto}
.brr{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px;align-items:center;min-height:32px}
.brr+.brr{border-top:1px solid var(--line)}
.brr b{font-size:14px;font-weight:600;display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.brr span.who{font-size:12px;color:var(--muted)}
.empty-map{position:absolute;inset:0;display:grid;place-items:center;color:var(--muted);font-size:15px;text-align:center;padding:40px}

/* Detail */
.det{position:absolute;left:14px;top:66px;bottom:14px;width:340px;background:var(--card);border-radius:12px;box-shadow:0 4px 18px rgba(0,0,0,.22);z-index:4;padding:16px;display:flex;flex-direction:column;gap:12px;overflow:hidden}
.det .top{display:flex;gap:14px;align-items:center}
.det .top .av{border-color:var(--card);box-shadow:none;width:60px;height:60px;font-size:24px}
.det .top b{font-size:24px;display:block;line-height:1.15}
.det .top span{font-size:13.5px;color:var(--muted)}
.det .close{margin-left:auto;align-self:flex-start;width:40px;height:40px;border-radius:10px;background:var(--inner);display:grid;place-items:center}
.facts{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.fact{background:var(--inner);border-radius:10px;padding:9px 11px}
.fact span{display:block;font-size:11.5px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.6px}
.fact b{display:block;font-size:19px;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.fact b small{font-size:12px;color:var(--muted);font-weight:600;margin-left:3px}
.stays{flex:1;min-height:0;overflow:hidden;display:flex;flex-direction:column}
.stay{display:grid;grid-template-columns:96px 1fr;gap:8px;align-items:center;min-height:30px;font-size:14px;border-top:1px solid var(--line)}
.stay .tm{font-weight:700;color:var(--muted);font-size:13px}
.stay.mv{color:var(--muted);font-size:13px}

/* Personen */
.side{padding:14px 16px;gap:9px}
.p{flex:1;min-height:0;border-radius:12px;background:var(--inner);display:grid;grid-template-columns:56px minmax(0,1fr);column-gap:14px;align-items:center;padding:8px 14px 8px 12px;position:relative;border-left:5px solid var(--k);width:100%}
.p .av{border-color:var(--inner);box-shadow:none}
.p .nm{font-size:13.5px;font-weight:700;color:var(--muted)}
.p .st{font-size:21px;font-weight:700;line-height:1.2;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.p .st.unk{color:var(--muted)}
.p .ds{font-size:13.5px;color:var(--muted);margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.p .ds b{color:var(--text);font-weight:600}
.p .xs{display:flex;gap:6px;margin-top:5px;flex-wrap:nowrap;overflow:hidden}
.p .cal{font-size:13px;color:var(--text);font-weight:600;display:flex;align-items:center;gap:5px;margin-top:5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.p .cal svg.i{width:15px;height:15px;color:var(--muted)}
.p .cal span{overflow:hidden;text-overflow:ellipsis}
.src{position:absolute;right:10px;top:8px;font-size:11px;font-weight:700;letter-spacing:.4px;text-transform:uppercase;color:var(--muted);display:flex;align-items:center;gap:6px}
.src svg.i{width:14px;height:14px;stroke-width:2.2}
.bat{display:inline-flex;align-items:center;gap:4px;letter-spacing:0}
.bat i{display:inline-block;width:24px;height:11px;border:1.6px solid currentColor;border-radius:3px;position:relative;padding:1px}
.bat i::after{content:'';position:absolute;right:-4px;top:2.5px;width:2px;height:4px;background:currentColor;border-radius:0 1px 1px 0}
.bat i em{display:block;height:100%;border-radius:1px;background:currentColor}
.bat.low{color:var(--bad)}
.bat.mid{color:var(--warn)}

/* Heute */
.today{padding:12px 18px 8px}
.tl{flex:1;display:grid;grid-template-columns:78px 1fr;row-gap:6px;margin-top:8px;position:relative;align-content:start}
.tl .n{font-size:13.5px;font-weight:700;display:flex;align-items:center;gap:8px}
.tl .n i{width:10px;height:10px;border-radius:50%;background:var(--k)}
.lane{position:relative;background:var(--inner);border-radius:6px;height:25px;overflow:hidden}
.seg{position:absolute;top:0;bottom:0;border-radius:5px;background:color-mix(in srgb,var(--k) 30%,var(--card));border-left:3px solid var(--k);font-size:12px;font-weight:600;padding:0 6px;display:flex;align-items:center;overflow:hidden;white-space:nowrap}
.seg.move{background:repeating-linear-gradient(135deg,color-mix(in srgb,var(--k) 22%,transparent) 0 6px,transparent 6px 12px);border-left:0;color:var(--muted)}
.seg.away{background:repeating-linear-gradient(135deg,color-mix(in srgb,var(--muted) 20%,transparent) 0 6px,transparent 6px 12px);border-left:0;color:var(--muted)}
.seg.unknown{background:transparent;border-left:0}
.axis{grid-column:2;position:relative;height:15px}
.axis span{position:absolute;transform:translateX(-50%);font-size:11.5px;font-weight:600;color:var(--muted)}
.now{position:absolute;top:-1px;bottom:17px;width:2px;background:var(--text)}

/* Wer holt ab */
.pick{padding:12px 16px 10px;gap:6px}
.pk{flex:1;display:flex;flex-direction:column;justify-content:center;border-top:1px solid var(--line);min-height:0}
.pk:first-of-type{border-top:0}
.pk .w{display:flex;align-items:baseline;gap:6px;font-size:13px;color:var(--muted)}
.pk .w b{font-size:14.5px;color:var(--text)}
.pk .best{display:flex;align-items:center;gap:9px;margin-top:4px}
.pk .best .av{border-color:var(--card)}
.pk .best b{font-size:17px}
.pk .best .m{margin-left:auto;font-size:20px;font-weight:700;white-space:nowrap}
.pk .best .m small{font-size:12px;color:var(--muted);font-weight:600;margin-left:2px}
.pk .alt{font-size:12.5px;color:var(--muted);margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.empty{flex:1;display:grid;place-items:center;text-align:center;color:var(--muted);font-size:14px;padding:16px}
`;

class HaLiveCard extends HTMLElement {
  setConfig(config) {
    if (!config || !Array.isArray(config.persons) || !config.persons.length) {
      throw new Error('ha-live-card: Bitte unter "persons" die Personen eintragen, z. B. - person: person.tom');
    }
    this._config = { theme: 'light', day_start: 6, day_end: 22, ...config };
    this._persons = config.persons.map(toPersonCfg);
    this._hist = {};
    this._brHist = {};
    this._loaded = 0;
    this._queue();
  }

  set hass(hass) {
    const old = this._hass;
    this._hass = hass;
    if (!this._config) return;
    if (this.isConnected && !this._root) this._build();
    if (Date.now() - this._loaded > 5 * 60000) this._load();
    if (!old || this._changed(old, hass)) this._queue();
  }

  /** Nur neu zeichnen, wenn sich eine der genutzten Entitäten geändert hat. */
  _changed(old, hass) {
    if (old.themes !== hass.themes) return true;
    const ids = this._watched();
    return ids.some((id) => old.states[id] !== hass.states[id]);
  }

  _watched() {
    if (this._watch) return this._watch;
    const c = this._config;
    const ids = [];
    for (const p of this._persons) ids.push(p.person, p.tracker, p.battery, p.battery_state, p.waze, p.calendar, p.address);
    for (const pl of c.pickup || []) ids.push(pl.zone, pl.from_home);
    for (const b of c.bridges || []) ids.push(b.sensor);
    this._watch = ids.filter(Boolean);
    return this._watch;
  }

  getCardSize() {
    return 12;
  }

  connectedCallback() {
    if (this._hass && this._config && !this._root) this._build();
    this._timer = setInterval(() => this._load(), 5 * 60000);
    this._clock = setInterval(() => this._queue(), 30000);
    if (typeof ResizeObserver !== 'undefined' && this._root && !this._ro) {
      this._ro = new ResizeObserver(() => this._fit());
      this._ro.observe(this);
    }
  }

  disconnectedCallback() {
    clearInterval(this._timer);
    clearInterval(this._clock);
    if (this._ro) this._ro.disconnect();
    this._ro = null;
  }

  _build() {
    if (!this.shadowRoot) this.attachShadow({ mode: 'open' });
    this.style.height = String(this._config.height || 'calc(100vh - var(--header-height, 56px))');
    this.shadowRoot.innerHTML = `<style>${STYLE}</style><div class="stage" id="stage">
      <div class="c head" id="head"></div>
      <div class="c map" id="map"><div class="tiles" id="tiles"></div><svg class="ov" id="ov" viewBox="0 0 ${MAP_W} ${MAP_H}"></svg><div class="pins" id="pins"></div><div id="ui"></div></div>
      <div class="c side" id="side"></div>
      <div class="c today" id="today"></div>
      <div class="c pick" id="pick"></div></div>`;
    this._root = this.shadowRoot;
    const $ = (id) => this._root.getElementById(id);
    this._stage = $('stage');
    this._el = { head: $('head'), map: $('map'), tiles: $('tiles'), ov: $('ov'), pins: $('pins'), ui: $('ui'), side: $('side'), today: $('today'), pick: $('pick') };
    this._root.addEventListener('click', (ev) => this._onClick(ev));
    this._dragSetup();
    if (typeof ResizeObserver !== 'undefined') {
      this._ro = new ResizeObserver(() => this._fit());
      this._ro.observe(this);
    }
  }

  /** Die Entwurfsfläche 1280 × 1024 als Ganzes auf die verfügbare Größe skalieren und mittig setzen. */
  _fit() {
    const w = this.clientWidth;
    const h = this.clientHeight;
    if (!w || !h || !this._stage) return;
    const k = Math.min(w / DESIGN_W, h / DESIGN_H);
    this._k = k;
    this._stage.style.transform = `translate(${Math.max(0, (w - DESIGN_W * k) / 2)}px, ${Math.max(0, (h - DESIGN_H * k) / 2)}px) scale(${k})`;
  }

  _queue() {
    if (this._raf || !this._root) return;
    this._raf = requestAnimationFrame(() => {
      this._raf = null;
      try {
        this._render();
      } catch (e) {
        console.error('ha-live-card:', e);
      }
    });
  }

  _now() {
    return new Date();
  }

  _dayStart(now) {
    const d = new Date(now);
    d.setHours(0, 0, 0, 0);
    return d;
  }

  /** Verlauf seit Mitternacht für die Personen (mit Koordinaten) und 24 Stunden für die Brücken-Sensoren. */
  async _load() {
    if (!this._hass || !this._config || this._loading) return;
    this._loading = true;
    this._loaded = Date.now();
    const now = this._now();
    const start = new Date(Math.min(this._dayStart(now).getTime(), now.getTime() - 2 * HOUR));
    const ids = [...new Set(this._persons.flatMap((p) => [p.person, p.tracker]).filter(Boolean))];
    try {
      const h = await this._hass.callWS({
        type: 'history/history_during_period',
        start_time: start.toISOString(),
        end_time: now.toISOString(),
        entity_ids: ids,
        minimal_response: false,
        no_attributes: false,
        significant_changes_only: false,
      });
      for (const id of ids) this._hist[id] = historyPoints(h && h[id]);
      this._histAt = now.getTime();
    } catch (e) {
      console.warn('ha-live-card: Verlauf nicht geladen', e);
    }
    const br = (this._config.bridges || []).map((b) => b.sensor).filter(Boolean);
    if (br.length) {
      try {
        const h = await this._hass.callWS({
          type: 'history/history_during_period',
          start_time: new Date(now.getTime() - 24 * HOUR).toISOString(),
          end_time: now.toISOString(),
          entity_ids: br,
          minimal_response: true,
          no_attributes: true,
        });
        for (const id of br) this._brHist[id] = ((h && h[id]) || []).map((e) => parseFloat(e.s !== undefined ? e.s : e.state));
      } catch (e) {
        console.warn('ha-live-card: Brücken-Verlauf nicht geladen', e);
      }
    }
    this._loading = false;
    this._queue();
  }

  /** Verlauf plus aktueller Zustand (falls neuer als der letzte geladene Punkt). */
  _points(cfg) {
    const id = cfg.tracker && this._hist[cfg.tracker] && this._hist[cfg.tracker].length ? cfg.tracker : cfg.person;
    const pts = (this._hist[id] || []).slice();
    const s = this._hass.states[id];
    if (s) {
      const t = Date.parse(s.last_updated || s.last_changed);
      const lc = Date.parse(s.last_changed || s.last_updated);
      const last = pts[pts.length - 1];
      if (!last || t > last.t) pts.push({ t: Math.min(lc, t) > (last ? last.t : 0) ? Math.min(lc, t) : t, s: s.state, pos: s.attributes && Number.isFinite(Number(s.attributes.latitude)) ? { lat: Number(s.attributes.latitude), lon: Number(s.attributes.longitude) } : null });
    }
    return pts;
  }

  _data(now) {
    const c = this._config;
    const hass = this._hass;
    const zones = readZones(hass, c);
    const homeZone = zones.find((z) => z.id === 'zone.home') || (hass.states['zone.home'] && readZones(hass, { zones: ['zone.home'] })[0]) || null;
    const transit = new Set((c.transit_zones || []).map(String));
    const tNames = new Set(zones.filter((z) => transit.has(z.id)).map((z) => z.name));
    const d0 = this._dayStart(now).getTime();
    const persons = this._persons.map((cfg) => {
      const p = readPerson(hass, cfg, zones, homeZone, now);
      const pts = this._points(cfg);
      p.pts = pts;
      p.transit = !!(p.zone && transit.has(p.zone.id));
      const segs = timeline(pts, { start: d0, end: now.getTime(), zones, homeOnly: p.homeOnly }).map((s) => (tNames.has(s.label) ? { ...s, kind: 'move', label: 'unterwegs' } : s));
      const merged = [];
      for (const s of segs) {
        const prev = merged[merged.length - 1];
        if (prev && prev.kind === s.kind && prev.label === s.label) prev.to = s.to;
        else merged.push({ ...s });
      }
      p.segs = merged;
      p.trk = p.homeOnly || p.atHome || (p.zone && !p.transit) ? [] : track(pts, now.getTime(), Number(c.track_minutes) || 60);
      p.dir = p.atHome || p.homeOnly ? null : direction(pts, p.pos, homeZone, now.getTime());
      const tr = p.trk;
      p.heading = tr.length >= 2 && distKm(tr[tr.length - 2], tr[tr.length - 1]) > 0.05 ? bearing(tr[tr.length - 2], tr[tr.length - 1]) : null;
      // „seit“ aus dem Verlauf: Beginn des letzten Abschnitts
      const lastSeg = merged[merged.length - 1];
      if (lastSeg && lastSeg.from > d0) p.since = new Date(lastSeg.from);
      if (!p.known) {
        const seen = [...merged].reverse().find((s) => s.kind !== 'unknown');
        p.lastSeen = seen ? { label: seen.label, t: new Date(seen.to) } : null;
      }
      return p;
    });
    const events = persons.flatMap((p) => eventsFrom(p.name, p.segs, p.color)).sort((a, b) => b.t - a.t);
    return { zones, homeZone, persons, events };
  }

  _render() {
    const h = this._hass;
    const c = this._config;
    if (!h || !c || !this._stage) return;
    const dark = c.theme === 'dark' || (c.theme === 'auto' && h.themes && h.themes.darkMode);
    this.setAttribute('data-theme', dark ? 'dark' : 'light');
    if (c.dark_filter) this.style.setProperty('--dark-filter', c.dark_filter);
    this._fit();
    const now = this._now();
    const d = this._data(now);
    this._d = d;
    if (this._detail && !d.persons.some((p) => p.id === this._detail)) this._detail = null;
    if (this._detail && this._detailAt && now - this._detailAt > 90000) this._detail = null;
    if (this._manual && this._manualAt && now - this._manualAt > 120000 && !this._detail) this._manual = null;
    this._el.head.innerHTML = this._headHtml(now, d);
    this._renderMap(now, d);
    this._el.side.innerHTML = this._sideHtml(now, d);
    this._el.today.innerHTML = this._todayHtml(now, d);
    const pk = this._pickHtml(d);
    this._el.pick.innerHTML = pk;
    this._el.pick.style.display = pk ? '' : 'none';
    this._el.today.style.gridColumn = pk ? '' : '1/3';
  }

  _headHtml(now, d) {
    const date = now.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });
    return `<div class="ico">${ic('pin')}</div>
      <div class="t"><b>${esc(this._config.title || 'Wer ist wo')}</b><span>${esc(summary(d.persons, d.events, now.getTime()))}</span></div>
      <div class="clock"><b>${hhmm(now)}</b><span>${esc(date)}</span></div>`;
  }

  // ---------- Karte ----------

  _view(d) {
    if (this._manual) return this._manual;
    const det = this._detail && d.persons.find((p) => p.id === this._detail && p.pos);
    if (det) {
      // Person rechts neben dem Detailfeld mittig zeigen
      const z = 15;
      const c = project(det.pos.lat, det.pos.lon, z);
      const ll = unproject(c.x - 185, c.y, z);
      return { lat: ll.lat, lon: ll.lon, zoom: z };
    }
    const pts = d.persons.filter((p) => p.pos).map((p) => p.pos);
    if (d.homeZone) pts.push(d.homeZone);
    const extra = this._config.always_show || [];
    for (const id of extra) {
      const z = d.zones.find((x) => x.id === id);
      if (z) pts.push(z);
    }
    const evs = d.events.some((e) => e.t >= this._dayStart(this._now()).getTime());
    const br = (this._config.bridges || []).length && (this._config.show_bridges === 'always' || d.persons.some((p) => p.known && !p.atHome && !p.homeOnly && (p.dir === 'towards' || p.transit)));
    return fitView(pts, MAP_W, MAP_H, { pad: { t: evs ? 170 : 90, r: 80, b: br ? 210 : 80, l: 80 }, maxZoom: Number(this._config.max_zoom) || 16 }) || { lat: 51.0, lon: 10.0, zoom: 12 };
  }

  _renderMap(now, d) {
    const c = this._config;
    const view = this._view(d);
    this._viewNow = view;
    const key = `${view.lat.toFixed(6)},${view.lon.toFixed(6)},${view.zoom.toFixed(3)}`;
    if (key !== this._tileKey) {
      this._tileKey = key;
      const tpl = c.tiles || OSM;
      this._el.tiles.innerHTML = tilesFor(view, MAP_W, MAP_H)
        .map((t) => `<img alt="" referrerpolicy="strict-origin-when-cross-origin" draggable="false" src="${esc(tileUrl(tpl, t))}" style="left:${t.left.toFixed(1)}px;top:${t.top.toFixed(1)}px;width:${(t.size + 0.5).toFixed(1)}px;height:${(t.size + 0.5).toFixed(1)}px">`)
        .join('');
    }
    const mpp = metersPerPx(view);
    const S = (p) => toScreen(p, view, MAP_W, MAP_H);
    const inView = (s, m = 60) => s.x > -m && s.x < MAP_W + m && s.y > -m && s.y < MAP_H + m;
    // Zonen
    let svg = '';
    const labels = [];
    const boxes = [];
    const zs = d.zones.filter((z) => inView(S(z), z.radius / mpp + 40)).sort((a, b) => b.radius - a.radius);
    for (const z of zs) {
      const s = S(z);
      const r = Math.max(z.radius / mpp, z.id === 'zone.home' ? 18 : 12);
      svg += `<circle class="zone" cx="${s.x.toFixed(1)}" cy="${s.y.toFixed(1)}" r="${r.toFixed(1)}"/>`;
      if (r > 300 || (this._config.transit_zones || []).includes(z.id)) continue;
      const w = 36 + z.name.length * 7.6;
      const cand = [
        { x: s.x + r + 8, y: s.y - 14 },
        { x: s.x - r - 8 - w, y: s.y - 14 },
        { x: s.x - w / 2, y: s.y - r - 36 },
        { x: s.x - w / 2, y: s.y + r + 8 },
      ];
      const pinBoxes = d.persons.filter((p) => p.pos).map((p) => { const q = S(p.pos); return { x: q.x - 34, y: q.y - 30, w: 68, h: 90 }; });
      const hit = (b) => boxes.concat(pinBoxes).some((o) => b.x < o.x + o.w && b.x + w > o.x && b.y < o.y + o.h && b.y + 28 > o.y) || b.x < 4 || b.x + w > MAP_W - 4 || b.y < 60 || b.y + 28 > MAP_H - 4;
      const pos = cand.find((b) => !hit(b));
      if (!pos) continue;
      boxes.push({ x: pos.x, y: pos.y, w, h: 28 });
      labels.push(`<div class="zl" style="left:${pos.x.toFixed(0)}px;top:${pos.y.toFixed(0)}px">${ic(z.id === 'zone.home' ? 'home' : 'pin')}${esc(z.name)}</div>`);
    }
    // Genauigkeit und Spur
    for (const p of d.persons) {
      if (!p.pos || p.homeOnly) continue;
      if (p.acc && p.acc > 40 && !p.atHome) {
        const s = S(p.pos);
        svg += `<circle class="acc" cx="${s.x.toFixed(1)}" cy="${s.y.toFixed(1)}" r="${(p.acc / mpp).toFixed(1)}" fill="${esc(p.color)}"/>`;
      }
      if (p.trk.length >= 2) {
        const pts = p.trk.concat([p.pos]).map((q) => { const s = S(q); return `${s.x.toFixed(1)},${s.y.toFixed(1)}`; }).join(' ');
        svg += `<polyline class="trk" points="${pts}" stroke="${esc(p.color)}"/>`;
      }
    }
    this._el.ov.innerHTML = svg;
    // Personen, nahe beieinander zusammengefasst
    const groups = [];
    for (const p of d.persons.filter((x) => x.pos)) {
      const s = S(p.pos);
      const g = groups.find((x) => Math.hypot(x.x - s.x, x.y - s.y) < 46);
      if (g) { g.list.push(p); g.x = (g.x + s.x) / 2; g.y = (g.y + s.y) / 2; } else groups.push({ x: s.x, y: s.y, list: [p] });
    }
    const pins = groups.map((g) => {
      const small = g.list.length > 1;
      const avs = g.list.map((p) => this._avatar(p, small ? 's' : '', !small && p.heading !== null ? p.heading : null)).join('');
      let tag = '';
      if (!small) {
        const p = g.list[0];
        const sub = p.atHome ? '' : p.eta && p.dir === 'towards' ? `${fmtMin(p.eta.min)}` : p.zone ? p.zone.name : '';
        tag = `<div class="tag">${esc(p.name)}${sub ? `<small>${esc(sub)}</small>` : ''}</div>`;
      }
      return `<button class="pin" data-a="person" data-id="${esc(g.list[0].id)}" style="left:${g.x.toFixed(1)}px;top:${g.y.toFixed(1)}px"><div class="row">${avs}</div>${tag}</button>`;
    }).join('');
    this._el.pins.innerHTML = labels.join('') + pins;
    // Bedienelemente, Ereignisse, Brücken, Detail
    const stale = this._histAt && this._now().getTime() - this._histAt > 15 * 60000;
    const evs = this._eventsHtml(now, d);
    const ui = `<div class="chips"><div class="chip"><span class="live${stale ? ' old' : ''}"></span>Live</div><button class="chip${this._manual || this._detail ? '' : ' on'}" data-a="all">Alle</button></div>
      ${this._detail ? '' : evs}
      <div class="zoom"><button data-a="zin">+</button><button data-a="zout">−</button></div>
      <div class="attr">${esc(c.attribution || '© OpenStreetMap-Mitwirkende')}</div>
      ${this._detail ? this._detailHtml(now, d) : this._bridgesHtml(d)}
      ${d.persons.some((p) => p.pos) ? '' : '<div class="empty-map">Gerade hat niemand einen Standort.<br>Die Home-Assistant-App auf dem Handy liefert ihn, wenn der Standort auf „Immer“ steht.</div>'}`;
    this._el.ui.innerHTML = ui;
  }

  _avatar(p, size = '', heading = null) {
    const pic = p.picture ? `background-image:url('${esc(p.picture)}');` : '';
    const dir = heading !== null ? `<span class="dir" style="transform:rotate(${Math.round(heading)}deg)">${ic('arr')}</span>` : '';
    return `<span class="av ${size}${p.known ? '' : ' off'}" style="--k:${esc(p.color)};${pic}">${p.picture ? '' : esc(p.initial)}${dir}</span>`;
  }

  _eventsHtml(now, d) {
    const today = this._dayStart(now).getTime();
    const list = d.events.filter((e) => e.t >= today).slice(0, Number(this._config.events) || 3);
    if (!list.length) return '';
    return `<div class="evs"><h3>Zuletzt</h3>${list.map((e) => {
      const fresh = now.getTime() - e.t < 10 * 60000;
      const txt = e.type === 'arrive' ? (e.place === 'Zuhause' ? 'ist nach Hause gekommen' : `ist bei ${e.place} angekommen`) : e.place === 'Zuhause' ? 'ist von zu Hause los' : `ist bei ${e.place} losgefahren`;
      return `<div class="ev${fresh ? ' new' : ''}" style="--k:${esc(e.color)}"><span class="t">${hhmm(new Date(e.t))}</span>${ic(e.type === 'arrive' ? 'in' : 'out')}<span><b>${esc(e.name)}</b> ${esc(txt)}</span></div>`;
    }).join('')}</div>`;
  }

  _bridgesHtml(d) {
    const c = this._config;
    const list = c.bridges || [];
    if (!list.length) return '';
    const moving = d.persons.filter((p) => p.known && !p.atHome && !p.homeOnly && (p.dir === 'towards' || p.transit));
    if (c.show_bridges !== 'always' && !moving.length) return '';
    const states = this._hass.states;
    const img = list.find((b) => b.image);
    const rows = list.map((b) => {
      const s = b.sensor && states[b.sensor];
      const cur = s ? parseFloat(s.state) : NaN;
      const st = bridgeState(cur, this._brHist[b.sensor]);
      const name = b.name || (b.zone && states[b.zone] && states[b.zone].attributes.friendly_name) || b.sensor;
      const key = String(b.match || name).toLowerCase().split(/[-\s]+/).filter((w) => w && !/^br(ü|ue)cke$/.test(w))[0] || String(name).toLowerCase().trim();
      const who = moving.filter((p) => (p.zone && p.zone.id === b.zone) || (p.eta && p.eta.route && p.eta.route.toLowerCase().includes(key))).map((p) => p.name);
      return `<div class="brr"><span><b>${esc(String(name).trim())}</b>${who.length ? `<span class="who">${esc(who.join(', '))} ${who.length > 1 ? 'fahren' : 'fährt'} hier</span>` : ''}</span><span class="pill ${st.level}">${esc(st.text)}</span></div>`;
    }).join('');
    const camOn = img && this._camOn();
    const tog = img ? `<span class="r cam" data-a="cam">${camOn ? 'Bild aus' : 'Bild an'}</span>` : '';
    return `<div class="br"><h3${img ? ' data-a="cam"' : ''}>${ic('bridge')}${esc(this._config.bridges_title || 'Brücken')}${tog}</h3>${camOn ? `<img alt="" src="${esc(img.image)}${img.image.includes('?') ? '&' : '?'}t=${Math.floor(Date.now() / 60000)}" onerror="this.style.display='none'">` : ''}${rows}</div>`;
  }

  _detailHtml(now, d) {
    const p = d.persons.find((x) => x.id === this._detail);
    if (!p) return '';
    const sub = this._statusLine(p, now);
    const facts = [];
    if (!p.atHome && p.km !== null) facts.push(['Von zu Hause', `${fmtKm(p.km).replace(' km', '')}<small>km</small>`]);
    if (p.eta && !p.atHome) facts.push([p.eta.guess ? 'Heimweg, geschätzt' : 'Heimweg', `${Math.round(p.eta.min)}<small>Min.</small>`]);
    if (p.battery !== null) facts.push(['Akku', `${Math.round(p.battery)}<small>%${p.charging ? ', lädt' : ''}</small>`]);
    if (p.event) facts.push([p.event.running ? 'Termin jetzt' : 'Nächster Termin', `${p.event.allDay ? '' : `${hhmm(p.event.start)} `}${esc(p.event.title)}`]);
    if (p.acc) facts.push(['Genauigkeit', `${Math.round(p.acc)}<small>m</small>`]);
    const stays = [...p.segs].reverse().filter((s) => s.kind !== 'unknown').slice(0, 9).map((s) => `<div class="stay${s.kind === 'stay' ? '' : ' mv'}"><span class="tm">${hhmm(new Date(s.from))}–${s.to >= now.getTime() - 60000 ? 'jetzt' : hhmm(new Date(s.to))}</span><span>${esc(s.label)}</span></div>`).join('');
    return `<div class="det"><div class="top">${this._avatar(p)}<div><b>${esc(p.name)}</b><span>${esc(p.place)}${sub ? ` · ${esc(sub)}` : ''}</span></div><button class="close" data-a="close">${ic('x')}</button></div>
      ${facts.length ? `<div class="facts">${facts.map(([k, v]) => `<div class="fact"><span>${esc(k)}</span><b>${v}</b></div>`).join('')}</div>` : ''}
      <div class="stays"><h3 style="margin-bottom:4px">Heute</h3>${stays || '<div class="mu">Noch kein Verlauf für heute.</div>'}</div></div>`;
  }

  // ---------- Personen ----------

  _statusLine(p, now) {
    if (!p.known) return p.lastSeen ? `zuletzt ${p.lastSeen.label}, ${hhmm(p.lastSeen.t)}` : `${p.device} meldet sich nicht`;
    if (p.transit) return p.dir === 'towards' ? 'auf dem Heimweg' : 'unterwegs';
    if (p.zone || p.atHome) return sinceText(p.since, now);
    if (p.homeOnly) return sinceText(p.since, now);
    if (p.near && p.near.km < 3) return `${fmtKm(p.near.km)} von ${p.near.zone.name}`;
    return sinceText(p.since, now);
  }

  _sideHtml(now, d) {
    const home = d.persons.filter((p) => p.atHome).length;
    const tiles = d.persons.map((p) => {
      const line = this._statusLine(p, now);
      const km = !p.atHome && p.km !== null && !(p.eta && p.dir === 'towards') ? ` · <b>${fmtKm(p.km)}</b> von zu Hause` : '';
      const hint = p.homeOnly && p.known ? ' · iPad im WLAN' : '';
      let extra = '';
      if (p.eta && p.known && !p.atHome && (p.dir === 'towards' || p.transit)) {
        extra = `<div class="xs"><span class="pill good">${ic('home')}kommt in ${esc(fmtMin(p.eta.min))}${p.eta.guess ? ' (ca.)' : ''}${p.eta.km ? ` · ${esc(fmtKm(p.eta.km))}` : ''}</span></div>`;
      }
      const cal = p.event ? `<div class="cal">${ic('cal')}<span>${p.event.running ? 'jetzt ' : p.event.allDay ? 'heute ' : `${hhmm(p.event.start)} `}${esc(p.event.title)}</span></div>` : '';
      const bat = p.battery === null ? '' : `<span class="bat ${p.battery < 20 ? 'low' : p.battery < 35 ? 'mid' : ''}"><i><em style="width:${Math.max(6, Math.min(100, p.battery))}%"></em></i>${Math.round(p.battery)} %</span>`;
      const src = `<span style="display:flex;align-items:center;gap:4px">${ic(p.homeOnly ? 'wifi' : 'gps')}${esc(p.device)}</span>`;
      return `<button class="p" data-a="person" data-id="${esc(p.id)}" style="--k:${esc(p.color)}">${this._avatar(p)}<div style="min-width:0"><div class="nm">${esc(p.name)}</div>
        <div class="st${p.known ? '' : ' unk'}">${esc(p.known ? p.place : 'Unbekannt')}</div><div class="ds">${esc(line)}${km}${esc(hint)}</div>${extra || cal}</div>
        <div class="src">${bat}${src}</div></button>`;
    }).join('');
    return `<h3>Familie<span class="r">${home} von ${d.persons.length} zu Hause</span></h3>${tiles}`;
  }

  // ---------- Heute ----------

  _todayHtml(now, d) {
    const c = this._config;
    const h = now.getHours() + now.getMinutes() / 60;
    const t0 = Math.min(Number(c.day_start), Math.floor(h));
    const t1 = Math.max(Number(c.day_end), Math.ceil(h + 0.01));
    const base = this._dayStart(now).getTime();
    const x = (t) => ((t - base) / HOUR - t0) / (t1 - t0) * 100;
    const lanes = d.persons.map((p) => {
      const segs = p.segs.filter((s) => s.to > base + t0 * HOUR).map((s) => {
        const a = Math.max(x(s.from), 0);
        const b = Math.min(x(s.to), 100);
        const wide = (b - a) / 100 * 1120 > 64;
        return `<div class="seg ${s.kind === 'stay' ? '' : s.kind}" style="--k:${esc(p.color)};left:${a.toFixed(2)}%;width:calc(${(b - a).toFixed(2)}% - 1px)">${wide ? esc(s.label) : ''}</div>`;
      }).join('');
      return `<div class="n" style="--k:${esc(p.color)}"><i></i>${esc(p.name)}</div><div class="lane">${segs}</div>`;
    }).join('');
    const step = t1 - t0 > 12 ? 2 : 1;
    let axis = '';
    for (let t = Math.ceil(t0 / step) * step; t <= t1; t += step) axis += `<span style="left:${(((t - t0) / (t1 - t0)) * 100).toFixed(2)}%">${t}</span>`;
    const nx = x(now.getTime());
    return `<h3>Heute<span class="r">${t0} bis ${t1} Uhr</span></h3><div class="tl">${lanes}<div class="axis">${axis}</div>
      <div class="now" style="left:calc(78px + (100% - 78px) * ${(nx / 100).toFixed(4)})"></div></div>`;
  }

  // ---------- Wer holt ab ----------

  _pickHtml(d) {
    const places = this._config.pickup || [];
    if (!places.length) return '';
    const res = pickup(places, d.persons, this._hass.states, d.zones);
    const rows = res.map((r) => {
      const child = r.child && d.persons.find((p) => p.id === r.child);
      const head = `<div class="w"><b>${esc(r.name)}</b>${child ? `<span>${esc(child.name)}</span>` : ''}${r.time ? `<span>· ab ${esc(r.time)}</span>` : ''}</div>`;
      if (!r.best) return `<div class="pk">${head}<div class="alt">Gerade kann niemand abholen.</div></div>`;
      const b = r.best;
      const others = r.drivers.filter((x) => x !== b).map((x) => `${x.p.name} ${x.min === null ? 'unbekannt' : `${x.guess ? 'ca. ' : ''}${Math.round(x.min)} Min.`}`).join(' · ');
      return `<div class="pk">${head}<div class="best">${this._avatar(b.p, 'xs')}<b>${esc(b.p.name)}</b><span class="mu" style="font-size:12.5px">${esc(b.how)}</span><span class="m">${b.min === 0 ? 'da' : `${b.guess ? '<small>ca.</small> ' : ''}${Math.round(b.min)}<small>Min.</small>`}</span></div>${others ? `<div class="alt">${esc(others)}</div>` : ''}</div>`;
    }).join('');
    return `<h3>${ic('car')}Wer holt ab<span class="r">am schnellsten dort</span></h3>${rows}`;
  }

  // ---------- Bedienung ----------

  _onClick(ev) {
    if (this._dragMoved) { this._dragMoved = false; return; }
    const el = ev.composedPath().find((n) => n.dataset && n.dataset.a);
    if (!el) return;
    const a = el.dataset.a;
    const v = this._viewNow;
    if (a === 'person') {
      this._detail = this._detail === el.dataset.id ? null : el.dataset.id;
      this._detailAt = Date.now();
      this._manual = null;
    } else if (a === 'close') {
      this._detail = null;
    } else if (a === 'all') {
      this._detail = null;
      this._manual = null;
    } else if (a === 'cam') {
      const on = !this._camOn();
      this._cam = on;
      try { localStorage.setItem('ha-live-card-cam', on ? '1' : '0'); } catch (e) { /* egal */ }
    } else if ((a === 'zin' || a === 'zout') && v) {
      this._manual = { ...v, zoom: Math.max(3, Math.min(18, Math.round(v.zoom) + (a === 'zin' ? 1 : -1))) };
      this._manualAt = Date.now();
    }
    this._queue();
  }

  /** Webcam-Bild im Brücken-Feld an? Merkt sich die Wahl im Browser. */
  _camOn() {
    if (this._cam === undefined) {
      let v = null;
      try { v = localStorage.getItem('ha-live-card-cam'); } catch (e) { /* egal */ }
      this._cam = v === null ? this._config.bridges_image !== 'hidden' : v === '1';
    }
    return this._cam;
  }

  /** Karte mit dem Finger verschieben. */
  _dragSetup() {
    const map = this._el.map;
    let start = null;
    map.addEventListener('pointerdown', (e) => {
      if (e.composedPath().some((n) => n.classList && (n.classList.contains('zoom') || n.classList.contains('det') || n.classList.contains('chips')))) return;
      start = { x: e.clientX, y: e.clientY, view: this._viewNow };
      this._dragMoved = false;
    });
    map.addEventListener('pointermove', (e) => {
      if (!start || !start.view) return;
      const k = this._k || 1;
      const dx = (e.clientX - start.x) / k;
      const dy = (e.clientY - start.y) / k;
      if (!this._dragMoved && Math.hypot(dx, dy) < 8) return;
      this._dragMoved = true;
      const v = start.view;
      const c = project(v.lat, v.lon, v.zoom);
      const ll = unproject(c.x - dx, c.y - dy, v.zoom);
      this._manual = { lat: ll.lat, lon: ll.lon, zoom: v.zoom };
      this._manualAt = Date.now();
      this._queue();
    });
    const end = () => { start = null; setTimeout(() => { this._dragMoved = false; }, 50); };
    map.addEventListener('pointerup', end);
    map.addEventListener('pointercancel', end);
  }

  static getStubConfig() {
    return { theme: 'auto', persons: [] };
  }
}

if (!customElements.get('ha-live-card')) {
  customElements.define('ha-live-card', HaLiveCard);
  window.customCards = window.customCards || [];
  window.customCards.push({
    type: 'ha-live-card',
    name: 'ha-live-card',
    description: 'Familien-Livekarte: alle auf einer Landkarte, wo jemand ist, wann er zu Hause ist, wer am schnellsten abholen kann.',
  });
  console.info(`%c ha-live-card ${VERSION} `, 'background:#8A8FD6;color:#fff;border-radius:3px');
}

})();
