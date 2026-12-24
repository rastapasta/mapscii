// What people add to the map where the map data lacks it: places (a clinic, a shop, a filling station) and roads
// (from a recorded track). Kept as GeoJSON like field notes and road reports, shared and merged the same way.
// Others can confirm an addition, or say it's wrong (two such votes hide it). Routes use the roads; the search
// finds the places.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Gpx = require('./Gpx');
const PlaceIndex = require('./PlaceIndex');
const Categories = require('./Categories');

const ROAD_CLASSES = ['street', 'path', 'service', 'secondary', 'primary'];

class MapEdits {
  constructor(file) {
    this.file = file;
  }

  // The additions in force: [{id, type: 'place' | 'road', name, category, class, points | lat/lon, by, created, confirmed, wrong}]
  list() {
    return this._all().filter((e) => e.wrong < 2);
  }

  _all() {
    try {
      return MapEdits.fromGeoJSON(JSON.parse(fs.readFileSync(this.file, 'utf8')));
    } catch (error) {
      return [];
    }
  }

  // Adds a place: {lat, lon, name, category (words like "pharmacy"), by}
  addPlace({lat, lon, name, category = '', by = ''}) {
    const clean = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 80);
    if (!clean) throw new Error('a place needs a name');
    if (!Number.isFinite(+lat) || !Number.isFinite(+lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new Error('a place needs a position');
    const wanted = Categories.parse(category);
    const edit = {id: newId(), type: 'place', name: clean, category: wanted ? wanted.category : Categories.ofType(category) || null,
      lat: +(+lat).toFixed(6), lon: +(+lon).toFixed(6), by: String(by).slice(0, 40), created: new Date().toISOString(), confirmed: 0, wrong: 0};
    this._write([...this._all(), edit]);
    return edit;
  }

  // Adds a road along points [{lat, lon}] (e.g. a recorded track): {points, name, class, by}
  addRoad({points, name = '', cls = 'street', by = ''}) {
    const line = (points || []).filter((p) => p && Number.isFinite(p.lat) && Number.isFinite(p.lon)).map((p) => ({lat: +p.lat.toFixed(6), lon: +p.lon.toFixed(6)}));
    if (line.length < 2 || Gpx.length(line) < 0.02) throw new Error('a road needs a track of at least 20 m');
    if (!ROAD_CLASSES.includes(cls)) throw new Error(`a road is one of: ${ROAD_CLASSES.join(', ')}`);
    const edit = {id: newId(), type: 'road', name: String(name).replace(/\s+/g, ' ').trim().slice(0, 80), class: cls, points: simplify(line, 0.005),
      by: String(by).slice(0, 40), created: new Date().toISOString(), confirmed: 0, wrong: 0};
    this._write([...this._all(), edit]);
    return edit;
  }

  // Someone confirms it is there
  confirm(id) {
    return this._change(id, (e) => {
      e.confirmed++;
      e.wrong = 0;
    });
  }

  // Someone says it isn't there, or is wrong: two such votes hide it
  wrong(id) {
    return this._change(id, (e) => {
      e.wrong++;
    });
  }

  // Removes an addition (its author's undo)
  remove(id) {
    const all = this._all();
    const [gone] = all.splice(all.indexOf(find(all, id)), 1);
    this._write(all);
    return gone;
  }

  _change(id, fn) {
    const all = this._all();
    const edit = find(all, id);
    fn(edit);
    this._write(all);
    return edit;
  }

  // Additions from elsewhere: new ones added, known ones take the higher votes. Returns how many were new.
  merge(edits) {
    const all = this._all();
    let added = 0;
    for (const e of edits) {
      const known = all.find((x) => x.id === e.id);
      if (!known) {
        all.push(e);
        added++;
      } else {
        known.confirmed = Math.max(known.confirmed, e.confirmed);
        known.wrong = Math.max(known.wrong, e.wrong);
      }
    }
    this._write(all);
    return added;
  }

  // The places matching a search (a name, or a kind like "pharmacy near me"), as search results
  search(text, near = null) {
    const wanted = Categories.parse(text);
    const query = PlaceIndex.normalize(text);
    if (!query) return [];
    const km = (p) => (near ? Gpx.length([near, p]) : undefined);
    // (a kind matches its places, and those named for it: "City Pharmacy" added without a kind)
    const what = wanted ? PlaceIndex.normalize(Categories.CATEGORIES.find(([name]) => name === wanted.category)[1][0]) : query;
    return this.list().filter((e) => e.type === 'place' && ((wanted && e.category === wanted.category) || PlaceIndex.normalize(e.name).includes(what)))
      .map((e) => ({name: e.name, kind: `${e.category || 'place'}, added`, lat: e.lat, lon: e.lon, zoom: 17, km: wanted ? km(e) : undefined}))
      .sort((a, b) => (a.km || 0) - (b.km || 0)).slice(0, 8);
  }

  // The roads, for the router: [{points, class, name}]
  roads() {
    return this.list().filter((e) => e.type === 'road').map((e) => ({points: e.points, class: e.class, name: e.name}));
  }

  // Map overlays: the added roads and places
  overlays() {
    const list = this.list();
    const roads = list.filter((e) => e.type === 'road');
    const places = list.filter((e) => e.type === 'place');
    return [
      {lines: roads.map((e) => e.points), points: [], color: '#d7af5f'},
      {points: places.map((e) => ({lat: e.lat, lon: e.lon, name: e.name})), color: '#d7af5f', marker: '✚'},
    ].filter((o) => o.lines ? o.lines.length : o.points.length);
  }

  // Writes the additions through a temporary file
  _write(edits) {
    fs.mkdirSync(path.dirname(this.file), {recursive: true});
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(MapEdits.toGeoJSON(edits), null, 1) + '\n');
    fs.renameSync(tmp, this.file);
  }

  // Additions as a GeoJSON FeatureCollection
  static toGeoJSON(edits) {
    return {
      type: 'FeatureCollection',
      features: edits.map((e) => ({
        type: 'Feature',
        geometry: e.type === 'road' ? {type: 'LineString', coordinates: e.points.map((p) => [p.lon, p.lat])} : {type: 'Point', coordinates: [e.lon, e.lat]},
        properties: {id: e.id, edit: e.type, name: e.name, category: e.category || undefined, class: e.class || undefined, by: e.by, created: e.created, confirmed: e.confirmed, wrong: e.wrong},
      })),
    };
  }

  // Additions from GeoJSON; features that aren't valid additions are left out
  static fromGeoJSON(data) {
    const out = [];
    for (const f of (data && Array.isArray(data.features) ? data.features : [])) {
      const p = (f && f.properties) || {};
      const g = (f && f.geometry) || {};
      if (!p.id || (p.edit !== 'place' && p.edit !== 'road')) continue;
      const base = {id: String(p.id), type: p.edit, name: String(p.name || ''), by: String(p.by || ''), created: String(p.created || ''), confirmed: +p.confirmed || 0, wrong: +p.wrong || 0};
      if (p.edit === 'place' && g.type === 'Point' && Array.isArray(g.coordinates) && g.coordinates.every(Number.isFinite)) {
        out.push(Object.assign(base, {lat: g.coordinates[1], lon: g.coordinates[0], category: p.category || null}));
      } else if (p.edit === 'road' && g.type === 'LineString' && Array.isArray(g.coordinates) && g.coordinates.length >= 2 &&
        g.coordinates.every((c) => Array.isArray(c) && Number.isFinite(c[0]) && Number.isFinite(c[1]))) {
        out.push(Object.assign(base, {points: g.coordinates.map((c) => ({lat: c[1], lon: c[0]})), class: ROAD_CLASSES.includes(p.class) ? p.class : 'street'}));
      }
    }
    return out;
  }
}

// The addition with an id, or the start of one when only one addition has it
function find(all, id) {
  const start = String(id || '');
  const starting = start ? all.filter((e) => e.id.startsWith(start)) : [];
  const edit = all.find((e) => e.id === start) || (starting.length === 1 ? starting[0] : null);
  if (!edit) throw new Error(starting.length > 1 ? `${start} could be ${starting.length} additions: give more of the id` : `no addition ${id}`);
  return edit;
}

// time first so ids sort by creation; random so two people never clash
function newId() {
  return Date.now().toString(36) + crypto.randomBytes(4).toString('hex');
}

// A line with the points that add nothing (within km of the straight way) left out (Douglas-Peucker)
function simplify(points, km) {
  if (points.length < 3) return points;
  const a = points[0];
  const b = points[points.length - 1];
  let far = 0;
  let at = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const d = offKm(points[i], a, b);
    if (d > far) {
      far = d;
      at = i;
    }
  }
  if (far <= km) return [a, b];
  return simplify(points.slice(0, at + 1), km).slice(0, -1).concat(simplify(points.slice(at), km));
}

// km from p to the line from a to b
function offKm(p, a, b) {
  const cos = Math.cos(p.lat * Math.PI / 180);
  const ax = (a.lon - p.lon) * cos * 111.32;
  const ay = (a.lat - p.lat) * 111.32;
  const dx = (b.lon - a.lon) * cos * 111.32;
  const dy = (b.lat - a.lat) * 111.32;
  const t = dx || dy ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy))) : 0;
  return Math.hypot(ax + t * dx, ay + t * dy);
}

MapEdits.ROAD_CLASSES = ROAD_CLASSES;
module.exports = MapEdits;
