// Aircraft from adsb.lol (ODbL), from zoom 5, every 30 s.
'use strict';
const {Layer} = require('./LayerManager');
const Gpx = require('../Gpx');

const ARROWS = ['↑', '↗', '→', '↘', '↓', '↙', '←', '↖'];

class Aircraft extends Layer {
  constructor() {
    super('aircraft', 'aircraft', {aliases: ['planes', 'flights'], every: 30});
    this.planes = [];
    // where each aircraft has been: id -> [{lat, lon, at}], the last 10 minutes
    this.trails = new Map();
  }

  // Redrawn every 2 s: the aircraft move on along their course between the updates
  start() {
    super.start();
    clearInterval(this.tick);
    this.tick = setInterval(() => this.manager.onChange(), 2000);
    if (this.tick.unref) this.tick.unref();
  }

  // Stops the redraws
  stop() {
    super.stop();
    clearInterval(this.tick);
  }

  // The centre and radius in nm to ask adsb.lol for, or null below zoom 5
  _area() {
    const view = this.manager.view;
    if (!view || view.zoom < 5) return null;
    const km = Gpx.length([view.center, {lat: view.bounds.north, lon: view.bounds.east}]);
    return {lat: view.center.lat, lon: view.center.lon, nm: Math.min(250, Math.ceil(km / 1.852))};
  }

  // Asks again when the view moved to a new area
  viewChanged() {
    // at most every 5 s
    const area = this._area();
    if (!area) return;
    const last = this.asked;
    if (!last || Gpx.length([last, area]) > last.nm * 1.852 * 0.5 || Math.abs(last.nm - area.nm) > last.nm * 0.5) {
      if (!this.lastAsk || Date.now() - this.lastAsk > 5000) this._refreshSoon(0.3);
    }
  }

  // Fetches the aircraft in the area
  async refresh() {
    const area = this._area();
    if (!area) {
      this.planes = [];
      this.status = 'zoom in to see aircraft';
      return;
    }
    this.lastAsk = Date.now();
    const data = await this.manager.fetchJson(`https://api.adsb.lol/v2/lat/${area.lat.toFixed(3)}/lon/${area.lon.toFixed(3)}/dist/${area.nm}`);
    this.asked = area;
    this.planes = Aircraft.read(data);
    this.updated = Date.now();
    this.status = 'live';
    // the trails: each position kept for 10 minutes; aircraft gone from the view are forgotten
    const now = Date.now();
    const seen = new Set();
    for (const a of this.planes) {
      if (!a.id) continue;
      seen.add(a.id);
      const trail = (this.trails.get(a.id) || []).filter((p) => now - p.at < 600000);
      trail.push({lat: a.lat, lon: a.lon, at: now});
      this.trails.set(a.id, trail);
    }
    for (const id of this.trails.keys()) if (!seen.has(id)) this.trails.delete(id);
  }

  // Where an aircraft is now: moved on along its course at its speed since the last update (at most a minute)
  static ahead(a, seconds) {
    if (!Number.isFinite(a.track) || !Number.isFinite(a.speed) || seconds <= 0) return {lat: a.lat, lon: a.lon};
    const km = a.speed * 1.852 * Math.min(60, seconds) / 3600;
    return Aircraft.move(a, a.track, km);
  }

  // The place km away from p in a direction (degrees from north)
  static move(p, degrees, km) {
    const rad = degrees * Math.PI / 180;
    const lat = p.lat + km * Math.cos(rad) / 111.32;
    const lon = p.lon + km * Math.sin(rad) / (111.32 * Math.max(0.01, Math.cos(p.lat * Math.PI / 180)));
    // (past the date line it comes round the other side)
    return {lat, lon: ((lon + 540) % 360) - 180};
  }

  // The trail of an aircraft as a line, ending where it is now: where it has been; for one just seen, the way
  // it came, back along its course for its last 2 minutes of flight
  trailOf(a, now = Date.now()) {
    const here = Aircraft.ahead(a, (now - (this.updated || now)) / 1000);
    const all = [...(this.trails.get(a.id) || []).map((p) => ({lat: p.lat, lon: p.lon})), here];
    // (only the part since it last crossed the date line, else the line would go round the whole world)
    let from = 0;
    for (let i = 1; i < all.length; i++) if (Math.abs(all[i].lon - all[i - 1].lon) > 180) from = i;
    const line = all.slice(from);
    if (line.length >= 3) return line;
    if (!Number.isFinite(a.track) || !Number.isFinite(a.speed) || a.speed < 30) return [];
    const back = Math.min(30, a.speed * 1.852 * 2 / 60);
    const behind = Aircraft.move(a, (a.track + 180) % 360, back);
    return Math.abs(behind.lon - here.lon) > 180 ? [] : [behind, here];
  }

  // adsb.lol's answer to [{id, callsign, lat, lon, track, alt, speed, type}]
  static read(data) {
    const list = data && (data.ac || data.aircraft);
    return (Array.isArray(list) ? list : []).filter((a) => a && typeof a === 'object').map((a) => ({
      id: a.hex, callsign: String(a.flight || a.r || a.hex || '').trim(), lat: a.lat, lon: a.lon,
      track: a.track, alt: a.alt_baro, speed: a.gs, type: a.t,
    })).filter((a) => Number.isFinite(a.lat) && Number.isFinite(a.lon) && a.alt !== 'ground');
  }

  // An arrow per aircraft, pointing where it flies, with its callsign
  overlays() {
    const now = Date.now();
    const seconds = (now - (this.updated || now)) / 1000;
    // the trails first, in sky blue, so the aircraft are drawn over them
    const trails = this.planes.map((a) => this.trailOf(a, now)).filter((line) => line.length > 1);
    // one overlay per arrow direction
    const byArrow = new Map();
    for (const a of this.planes) {
      const arrow = Number.isFinite(a.track) ? ARROWS[Math.round(a.track / 45) % 8] : '✈';
      if (!byArrow.has(arrow)) byArrow.set(arrow, []);
      byArrow.get(arrow).push(Object.assign(Aircraft.ahead(a, seconds), {name: a.callsign}));
    }
    return [{lines: trails, color: '#87ceeb'}, ...[...byArrow].map(([marker, points]) => ({points, color: '#5fd7ff', marker}))];
  }

  // The footer text: how many aircraft are in view
  footer() {
    if (this.status !== 'live' && !this.planes.length) return `aircraft: ${this.status}`;
    const old = this.updated && Date.now() - this.updated > 120000 ? ` (${this.age() || 'old'})` : '';
    return `✈ ${this.planes.length} aircraft${old}`;
  }

  // Aircraft whose callsign starts with the text
  search(text) {
    const q = String(text).toLowerCase();
    return this.planes.filter((a) => q && a.callsign.toLowerCase().startsWith(q)).slice(0, 5).map((a) => ({
      name: `${a.callsign}${a.type ? ` (${a.type})` : ''}${Number.isFinite(a.alt) ? `, ${Math.round(a.alt).toLocaleString('en')} ft` : ''}`,
      kind: 'aircraft', lat: a.lat, lon: a.lon, zoom: 10,
    }));
  }
}

module.exports = Aircraft;
