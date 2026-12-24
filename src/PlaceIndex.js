// An offline index of the place names in every tile read, kept in SQLite.
'use strict';
const fs = require('fs');
const path = require('path');
const MBTilesFile = require('./MBTilesFile');
const Categories = require('./Categories');
const utils = require('./utils');

// kind of label by style: [kind, rank (lower first), zoom to show it at]
const kinds = {
  country_label: ['country', 0, 5],
  state_label: ['state', 1, 7],
  place_label_city: ['city', 2, 11],
  marine_label: ['water', 3, 7],
  water_label: ['water', 3, 12],
  place_label_town: ['town', 4, 13],
  airport_label: ['airport', 5, 13],
  place_label_village: ['village', 6, 14],
  rail_station_label: ['station', 7, 15],
  place_label_other: ['place', 8, 15],
  poi_label: ['sight', 9, 16],
  road_label: ['street', 10, 16],
};

// [kind, rank, zoom] of a label, by its style
function kindOf(feature) {
  const id = feature.style && feature.style.id;
  if (id && kinds[id]) {
    return kinds[id];
  }
  if (kinds[feature.layer]) {
    return kinds[feature.layer];
  }
  return null;
}

const letters = {'ł': 'l', 'ø': 'o', 'ß': 'ss', 'æ': 'ae', 'œ': 'oe', 'đ': 'd', 'ı': 'i', 'þ': 'th', 'ð': 'd', 'ħ': 'h'};

// lower case, without accents and punctuation
function normalize(text) {
  return String(text)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .replace(/[łøßæœđıþðħ]/g, (c) => letters[c])
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

// rows {key, name, kind, rank, zoom, lat, lon, cell}; long streets get one row about every km
function namesOf(z, x, y, tile) {
  const n = Math.pow(2, z);
  const rows = [];
  for (const [layerName, layer] of Object.entries(tile.layers || {})) {
    if (!/label/.test(layerName)) continue;
    for (const feature of layer.tree.all()) {
      const kind = kindOf(feature);
      if (!kind || !feature.label || !feature.points || !feature.points.length) continue;
      let point = feature.points[0];
      if (Array.isArray(point)) point = point[0];
      if (!point || point.x < 0 || point.y < 0 || point.x >= layer.extent || point.y >= layer.extent) continue;
      const lon = (x + point.x / layer.extent) / n * 360 - 180;
      const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + point.y / layer.extent) / n))) * 180 / Math.PI;
      const key = normalize(feature.label);
      if (!key) continue;
      rows.push({key, name: feature.label, kind: kind[0], rank: kind[1], zoom: kind[2], lat: +lat.toFixed(6), lon: +lon.toFixed(6), cell: `${lat.toFixed(2)},${lon.toFixed(2)}`, category: feature.category || null});
    }
  }
  return rows;
}

// typos allowed for a query of this length: none below 4 letters, one up to 6, then two
const typosFor = (query) => query.length < 4 ? 0 : query.length < 7 ? 1 : 2;

// How far a name is from a query with typos: the fewest edits between the query and the start of
// any run of the name's words (so "makola marke" still finds "Makola Market" while typing)
function typoDistance(key, query) {
  const max = typosFor(query);
  const words = key.split(' ');
  const parts = query.split(' ').length;
  let found = max + 1;
  for (let i = 0; i + parts <= words.length; i++) {
    const run = words.slice(i, i + parts).join(' ');
    found = Math.min(found, utils.editDistance(query, run.slice(0, query.length), max), utils.editDistance(query, run, max));
    if (!found) break;
  }
  // (a space typed in the wrong place: "joaquin vgonzalez" for Joaquín V. González)
  if (found && (query.includes(' ') || key.includes(' '))) {
    const q = query.replace(/ /g, '');
    const k = key.replace(/ /g, '');
    found = Math.min(found, utils.editDistance(q, k.slice(0, q.length), max), utils.editDistance(q, k, max));
  }
  return found;
}

// whole names, then prefixes, then word prefixes, then substrings, then names with typos;
// then rank, then distance
function best(rows, query, near, limit) {
  const match = (key) => key === query ? 0 : key.startsWith(query) ? 1 : (' ' + key).includes(' ' + query) ? 2 :
    key.includes(query) ? 3 : 4 + typoDistance(key, query);
  const distance = (row) => near ? Math.hypot(row.lat - near.lat, (row.lon - near.lon) * Math.cos(near.lat * Math.PI / 180)) : 0;
  for (const row of rows) row.match = match(row.key);
  rows.sort((a, b) => a.match - b.match || a.rank - b.rank || distance(a) - distance(b) || a.name.length - b.name.length);
  const results = [];
  for (const row of rows) {
    if (row.match > 4 + typosFor(query)) break;
    if (results.some((r) => r.name === row.name && r.kind === row.kind && Math.abs(r.lat - row.lat) < 0.05 && Math.abs(r.lon - row.lon) < 0.05)) continue;
    results.push({name: row.name, kind: row.category || row.kind, lat: row.lat, lon: row.lon, zoom: row.zoom});
    if (results.length >= limit) break;
  }
  return results;
}

// The search of any index ({_rows(query), _typoRows(query), nearestOf(category, place, limit)}):
// a kind of place near somewhere ("pharmacy near me", "fuel near Makola"), else names, with typos
// only when too few names match as typed
function searchIndex(index, text, {near = null, limit = 20, typos = true} = {}) {
  const wanted = Categories.parse(text);
  if (wanted) {
    let ref = wanted.near && wanted.near !== 'me' ? searchIndex(index, wanted.near, {near, limit: 1, typos})[0] : near;
    if (ref) {
      const found = index.nearestOf(wanted.category, ref, limit);
      if (found.length) {
        const around = wanted.near && wanted.near !== 'me' ? ` near ${ref.name}` : '';
        return found.map((row) => ({name: row.name, kind: `${wanted.category}${around}`, lat: row.lat, lon: row.lon, zoom: 17, km: row.km}));
      }
    }
  }
  const query = normalize(text);
  if (!query) return [];
  let rows = index._rows(query);
  // (without typos, only names holding the query as typed)
  if (!typos) rows = rows.filter((row) => row.key.includes(query));
  if (rows.length < limit && typos && typosFor(query)) {
    const seen = new Set(rows.map((row) => `${row.key}|${row.kind}|${row.lat}|${row.lon}`));
    for (const row of index._typoRows(query)) {
      if (!seen.has(`${row.key}|${row.kind}|${row.lat}|${row.lon}`) && typoDistance(row.key, query) <= typosFor(query)) rows.push(row);
    }
  }
  return best(rows, query, near, limit);
}

// Rows of a category nearest a place, nearest first, each with its distance in km
function nearestRows(rows, place, limit) {
  const cos = Math.cos(place.lat * Math.PI / 180);
  const seen = new Set();
  return rows.map((row) => Object.assign({}, row, {km: Math.hypot(row.lat - place.lat, (row.lon - place.lon) * cos) * 111.32}))
    .sort((a, b) => a.km - b.km)
    .filter((row) => !seen.has(row.name + row.cell) && seen.add(row.name + row.cell))
    .slice(0, limit);
}

class PlaceIndex {
  constructor(file) {
    fs.mkdirSync(path.dirname(file), {recursive: true});
    const {DatabaseSync} = MBTilesFile.sqlite();
    this.db = new DatabaseSync(file);
    this.db.exec(`
      PRAGMA busy_timeout = 2000;
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      CREATE TABLE IF NOT EXISTS places (
        key TEXT, name TEXT, kind TEXT, rank INTEGER, zoom INTEGER, lat REAL, lon REAL, cell TEXT,
        UNIQUE (key, kind, cell)
      );
      CREATE TABLE IF NOT EXISTS tiles (tile TEXT PRIMARY KEY);
    `);
    // indexes made before places had categories: add the column, and read the tiles again as they come
    if (!this.db.prepare('PRAGMA table_info(places)').all().some((c) => c.name === 'category')) {
      this.db.exec('ALTER TABLE places ADD COLUMN category TEXT; DELETE FROM tiles;');
    }
    this.db.exec('CREATE INDEX IF NOT EXISTS places_category ON places (category, lat, lon)');
    // a name seen again only adds its category, if it had none
    this.insert = this.db.prepare(`INSERT INTO places (key, name, kind, rank, zoom, lat, lon, cell, category) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (key, kind, cell) DO UPDATE SET category = excluded.category WHERE places.category IS NULL AND excluded.category IS NOT NULL`);
    this.markTile = this.db.prepare('INSERT OR IGNORE INTO tiles VALUES (?)');
    this.hasTile = this.db.prepare('SELECT 1 FROM tiles WHERE tile = ?');
  }

  // Adds a tile's names; returns how many were new
  addTile(source, z, x, y, tile) {
    const id = `${source} ${z}/${x}/${y}`;
    if (this.hasTile.get(id)) {
      return 0;
    }
    let added = 0;
    this.db.exec('BEGIN');
    try {
      for (const p of namesOf(z, x, y, tile)) {
        added += this.insert.run(p.key, p.name, p.kind, p.rank, p.zoom, p.lat, p.lon, p.cell, p.category).changes;
      }
      this.markTile.run(id);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    return added;
  }

  // The best matches for a search: [{name, kind, lat, lon, zoom, km (for kinds of places)}]
  search(text, options = {}) {
    return searchIndex(this, text, options);
  }

  // Names containing the query
  _rows(query) {
    const pattern = `%${query.replace(/[%_\\]/g, (c) => '\\' + c)}%`;
    return this.db.prepare('SELECT name, key, kind, rank, zoom, lat, lon, category FROM places WHERE key LIKE ? ESCAPE \'\\\' LIMIT 5000').all(pattern);
  }

  // Names that may be the query with a typo: a word starting with its first two letters, or holding
  // its second to fourth (for a typo in the first letter)
  _typoRows(query) {
    const like = (text) => text.replace(/[%_\\]/g, (c) => '\\' + c);
    const start = like(query.slice(0, 2));
    const middle = like(query.slice(1, 4));
    return this.db.prepare('SELECT name, key, kind, rank, zoom, lat, lon, category FROM places WHERE key LIKE ? ESCAPE \'\\\' OR key LIKE ? ESCAPE \'\\\' OR key LIKE ? ESCAPE \'\\\' LIMIT 20000')
      .all(`${start}%`, `% ${start}%`, `%${middle}%`);
  }

  // Places of a category nearest a place, within 50 km, nearest first, with their distance (km)
  nearestOf(category, place, limit = 8) {
    const select = this.db.prepare('SELECT name, kind, zoom, lat, lon, cell FROM places WHERE category = ? AND lat BETWEEN ? AND ? AND lon BETWEEN ? AND ? LIMIT 2000');
    for (const km of [3, 10, 25, 50]) {
      const dLat = km / 111.32;
      const dLon = km / (111.32 * Math.max(0.01, Math.cos(place.lat * Math.PI / 180)));
      const rows = select.all(category, place.lat - dLat, place.lat + dLat, place.lon - dLon, place.lon + dLon);
      // (enough within km itself: one in a corner of the box may be farther than one just outside it)
      const within = nearestRows(rows, place, rows.length).filter((row) => row.km <= km);
      if (within.length >= limit || km === 50) return within.slice(0, limit);
    }
    return [];
  }

  // Towns (or other kinds) nearest a point within maxKm, nearest first
  nearest(lat, lon, {kinds = ['city', 'town', 'village'], maxKm = 30, limit = 5} = {}) {
    const dLat = maxKm / 111.32;
    const dLon = maxKm / (111.32 * Math.max(0.01, Math.cos(lat * Math.PI / 180)));
    const rows = this.db.prepare(`SELECT name, kind, zoom, lat, lon FROM places WHERE lat BETWEEN ? AND ? AND lon BETWEEN ? AND ? AND kind IN (${kinds.map(() => '?').join(',')})`)
      .all(lat - dLat, lat + dLat, lon - dLon, lon + dLon, ...kinds);
    const km = (row) => Math.hypot(row.lat - lat, (row.lon - lon) * Math.cos(lat * Math.PI / 180)) * 111.32;
    const seen = new Set();
    return rows.map((row) => Object.assign(row, {km: km(row)}))
      .filter((row) => row.km <= maxKm)
      .sort((a, b) => a.km - b.km)
      .filter((row) => !seen.has(row.name) && seen.add(row.name))
      .slice(0, limit);
  }

  // How many names the index has
  size() {
    return this.db.prepare('SELECT COUNT(*) AS n FROM places').get().n;
  }

  // Closes the database
  close() {
    this.db.close();
  }
}

PlaceIndex.normalize = normalize;
PlaceIndex.namesOf = namesOf;
PlaceIndex.best = best;
PlaceIndex.searchIndex = searchIndex;
PlaceIndex.nearestRows = nearestRows;
PlaceIndex.typoDistance = typoDistance;
module.exports = PlaceIndex;
