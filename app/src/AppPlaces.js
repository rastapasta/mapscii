// Saved places (home, work, favourites) and recent destinations, kept in local storage.
'use strict';
const PlaceIndex = require('../../src/PlaceIndex');

const SAVED = 'saved-places';
const RECENT = 'recent-places';
const MAX_RECENT = 20;

// The places kept under a key: [{name, lat, lon}]
function read(key) {
  try {
    const list = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(list) ? list.filter((p) => p && typeof p.name === 'string' && Number.isFinite(p.lat) && Number.isFinite(p.lon)) : [];
  } catch (error) {
    return [];
  }
}

// Keeps places under a key
function write(key, list) {
  try {
    localStorage.setItem(key, JSON.stringify(list));
  } catch (error) {
    throw new Error('the phone\'s storage for this app is full');
  }
}

const same = (a, b) => PlaceIndex.normalize(a) === PlaceIndex.normalize(b);

class AppPlaces {
  // Saved places, home and work first
  saved() {
    const list = read(SAVED);
    const first = list.filter((p) => /^(home|work|maison|travail)$/i.test(p.name));
    return first.concat(list.filter((p) => !first.includes(p)));
  }

  // Recent destinations, the newest first
  recent() {
    return read(RECENT).reverse();
  }

  // Saves a place under a name; one of the same name is replaced
  save(name, lat, lon) {
    const clean = String(name).replace(/\s+/g, ' ').trim().slice(0, 60);
    if (!clean) throw new Error('a place needs a name');
    write(SAVED, read(SAVED).filter((p) => !same(p.name, clean)).concat({name: clean, lat, lon}));
    return {name: clean, lat, lon};
  }

  // Removes a saved place
  remove(name) {
    write(SAVED, read(SAVED).filter((p) => !same(p.name, name)));
  }

  // Remembers a destination as the newest recent one
  remember(name, lat, lon) {
    write(RECENT, read(RECENT).filter((p) => !same(p.name, name)).slice(-(MAX_RECENT - 1)).concat({name: String(name).slice(0, 60), lat, lon}));
  }

  // Saved places matching a search: [{name, kind: 'saved', lat, lon, zoom}]
  search(text) {
    const query = PlaceIndex.normalize(text);
    if (!query) return [];
    return this.saved().filter((p) => PlaceIndex.normalize(p.name).includes(query)).map((p) => ({name: p.name, kind: 'saved', lat: p.lat, lon: p.lon, zoom: 17}));
  }
}

module.exports = AppPlaces;
