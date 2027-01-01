// Reine Logik ohne DOM: Personen und Zonen lesen, Kartenausschnitt berechnen, Tagesverlauf und Ereignisse auswerten.

export const HOUR = 3600000;
const R_EARTH = 6371;

/** Luftlinie in km. */
export function distKm(a, b) {
  if (!a || !b) return null;
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R_EARTH * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** Koordinaten aus den Attributen eines Zustands, sonst null. */
export function posOf(attrs) {
  if (!attrs) return null;
  const lat = Number(attrs.latitude);
  const lon = Number(attrs.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || (lat === 0 && lon === 0)) return null;
  const acc = Number(attrs.gps_accuracy);
  return { lat, lon, acc: Number.isFinite(acc) ? acc : null };
}

// ---------- Web-Mercator ----------

/** Weltpixel bei Zoom z (Kachelgröße 256). */
export function project(lat, lon, z) {
  const n = 256 * 2 ** z;
  const s = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
  return { x: ((lon + 180) / 360) * n, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n };
}

export function unproject(x, y, z) {
  const n = 256 * 2 ** z;
  const lon = (x / n) * 360 - 180;
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI;
  return { lat, lon };
}

/** Mittelpunkt und (gebrochenen) Zoom, damit alle Punkte mit Rand in w × h passen. */
export function fitView(points, w, h, { pad = 70, minZoom = 10, maxZoom = 16 } = {}) {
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
export function tilesFor(view, w, h) {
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
export function toScreen(p, view, w, h) {
  const c = project(view.lat, view.lon, view.zoom);
  const q = project(p.lat, p.lon, view.zoom);
  return { x: q.x - c.x + w / 2, y: q.y - c.y + h / 2 };
}

/** Meter pro Bildschirmpixel. */
export function metersPerPx(view) {
  return (156543.03 * Math.cos((view.lat * Math.PI) / 180)) / 2 ** view.zoom;
}

export function tileUrl(tpl, t) {
  return String(tpl).replace('{z}', t.z).replace('{x}', t.x).replace('{y}', t.y).replace('{s}', 'abc'[(t.x + t.y) % 3]).replace('{r}', '');
}

// ---------- Zonen ----------

const ALARM = /alarm/i;

/** Zonen aus Home Assistant; ohne Liste alle außer Alarmzonen, sehr großen (über max_radius m) und versteckten. */
export function readZones(hass, config = {}) {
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
export function zoneAt(pos, zones) {
  if (!pos) return null;
  let best = null;
  for (const z of zones) {
    const d = distKm(pos, z) * 1000;
    if (d <= z.radius && (!best || z.radius < best.radius)) best = z;
  }
  return best;
}

/** Nächste Zone mit Abstand in km (für „1,2 km von Büro“). */
export function nearestZone(pos, zones) {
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

export const toPersonCfg = (x, i) => {
  const e = typeof x === 'string' ? { person: x } : { ...x, person: x.person || x.entity };
  return { color: COLORS[i % COLORS.length], ...e };
};

/** Name eines Zustands einer Person oder eines Trackers in Klartext. */
export function stateLabel(state, zonesById = {}, home = 'Zuhause') {
  if (state === 'home') return home;
  if (state === 'not_home') return 'unterwegs';
  if (state === 'unknown' || state === 'unavailable' || state === undefined || state === null || state === '') return null;
  const z = Object.values(zonesById).find((x) => x.name.toLowerCase() === String(state).trim().toLowerCase());
  return z ? z.name : String(state).trim();
}

/** Ein Personeneintrag mit allem, was die Karte zeigt. */
export function readPerson(hass, cfg, zones, homeZone, now) {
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
export function shortAddress(s) {
  const parts = String(s).split(/\n|,/).map((x) => x.trim()).filter(Boolean);
  if (!parts.length) return 'unterwegs';
  const city = parts.find((p, i) => i > 0 && /\d{5}/.test(p));
  return [parts[0], city ? city.replace(/^\d{5}\s*/, '') : parts[1]].filter(Boolean).slice(0, 2).join(', ');
}

/** Grobe Fahrzeit aus der Luftlinie: Umweg 1,35, Stadt 28 km/h, mindestens 2 Minuten. */
export function guessMinutes(km) {
  return Math.max(2, Math.round(((km * 1.35) / 28) * 60));
}

/** Nächster oder laufender Termin aus einem Kalender-Zustand, nur heute. */
export function nextEvent(cal, now) {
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
export function historyPoints(raw) {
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
export function timeline(points, { start, end, zones = [], homeOnly = false } = {}) {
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
export function eventsFrom(name, segs, color) {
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
export function track(points, now, minutes = 60) {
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
export function direction(points, pos, home, now) {
  if (!pos || !home) return null;
  const old = [...points].reverse().find((p) => p.pos && p.t <= now - 8 * 60000 && p.t >= now - 30 * 60000);
  if (!old) return null;
  const d = distKm(pos, home) - distKm(old.pos, home);
  if (d < -0.15) return 'towards';
  if (d > 0.15) return 'away';
  return 'still';
}

/** Mittelwert aus Peilung: Winkel in Grad (0 = Norden) vom alten zum neuen Punkt. */
export function bearing(a, b) {
  if (!a || !b) return null;
  const rad = Math.PI / 180;
  const y = Math.sin((b.lon - a.lon) * rad) * Math.cos(b.lat * rad);
  const x = Math.cos(a.lat * rad) * Math.sin(b.lat * rad) - Math.sin(a.lat * rad) * Math.cos(b.lat * rad) * Math.cos((b.lon - a.lon) * rad);
  return ((Math.atan2(y, x) / rad) + 360) % 360;
}

// ---------- Wer holt ab ----------

/** Für jeden Ort: wer von den Fahrern am schnellsten dort ist. */
export function pickup(places, persons, states, zones) {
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
export function bridgeState(cur, values) {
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

export const hhmm = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
export const fmtKm = (v) => (v === null || v === undefined || !Number.isFinite(v) ? '' : v < 10 ? `${v.toFixed(1).replace('.', ',')} km` : `${Math.round(v)} km`);
export const fmtMin = (m) => (m === null || m === undefined ? '–' : m < 1 ? 'unter 1 Min.' : m >= 90 ? `${Math.floor(m / 60)}:${String(Math.round(m % 60)).padStart(2, '0')} Std.` : `${Math.round(m)} Min.`);

/** „seit 13:40“, „seit gestern 21:10“ */
export function sinceText(since, now) {
  if (!since) return '';
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  if (since >= today) return `seit ${hhmm(since)}`;
  if (since >= new Date(today.getTime() - 24 * HOUR)) return `seit gestern ${hhmm(since)}`;
  return `seit ${since.toLocaleDateString('de-DE', { day: 'numeric', month: 'numeric' })}`;
}

/** Kopfzeile: das Wichtigste in einem Satz. */
export function summary(persons, events, now) {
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
