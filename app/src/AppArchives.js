// Archives: albums of a trip or a time, kept on the phone - photos, videos, songs, PDFs and other files, notes and
// places, each where it was, and the way travelled (recorded as a track while the archive records). The list is
// kept in local storage; the files themselves in the phone's IndexedDB (AppFiles), by id.
'use strict';

const KEY = 'archives';
// a track's points: one each 10 m at least, at most this many
const MAX_POINTS = 20000;

// Kilometres between two places
function km(a, b) {
  const rad = Math.PI / 180;
  const h = Math.sin((b.lat - a.lat) * rad / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin((b.lon - a.lon) * rad / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

// A new id, sorted by time
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

class AppArchives {
  constructor(storage = (typeof localStorage !== 'undefined' ? localStorage : null)) {
    this.storage = storage;
  }

  // All archives, the latest changed first: [{id, name, created, updated, items, track, recording}]
  list() {
    return this._read().sort((a, b) => (b.updated || '').localeCompare(a.updated || ''));
  }

  get(id) {
    return this._read().find((a) => a.id === id) || null;
  }

  // A new archive
  create(name) {
    const now = new Date().toISOString();
    const archive = {id: newId(), name: String(name || '').replace(/\s+/g, ' ').trim().slice(0, 80) || 'My archive', created: now, updated: now, items: [], track: [], recording: false};
    this._write(this._read().concat(archive));
    return archive;
  }

  rename(id, name) {
    return this._change(id, (a) => {
      a.name = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 80) || a.name;
    });
  }

  // Removes an archive; returns it (its files are the caller's to remove)
  remove(id) {
    const all = this._read();
    const archive = all.find((a) => a.id === id);
    this._write(all.filter((a) => a !== archive));
    return archive || null;
  }

  // Adds something: {kind: 'photo'|'video'|'audio'|'pdf'|'file'|'note'|'place', title, text, file: {id, name, type, size},
  // lat, lon, place (a name for where), at (when it was taken)}; returns it
  add(id, item) {
    const entry = {id: newId(), kind: item.kind, title: String(item.title || '').slice(0, 200), text: String(item.text || '').slice(0, 20000),
      file: item.file || null, at: item.at || new Date().toISOString(), added: new Date().toISOString()};
    if (Number.isFinite(item.lat) && Number.isFinite(item.lon) && Math.abs(item.lat) <= 90 && Math.abs(item.lon) <= 180) {
      entry.lat = +item.lat.toFixed(6);
      entry.lon = +item.lon.toFixed(6);
    }
    if (item.place) entry.place = String(item.place).slice(0, 120);
    this._change(id, (a) => {
      a.items.push(entry);
    });
    return entry;
  }

  // Removes something from an archive; returns it
  removeItem(id, itemId) {
    let removed = null;
    this._change(id, (a) => {
      removed = a.items.find((i) => i.id === itemId) || null;
      a.items = a.items.filter((i) => i !== removed);
    });
    return removed;
  }

  // Records the way travelled into this archive (one at a time), or stops
  setRecording(id, on) {
    const all = this._read();
    for (const a of all) {
      if (a.id === id) a.recording = !!on;
      else if (on) a.recording = false;
    }
    this._write(all);
  }

  // The archive recording now, or null
  recording() {
    return this._read().find((a) => a.recording) || null;
  }

  // A position for the archive recording (kept when 10 m or more from the last); true when kept
  addPoint(lat, lon, time = Date.now()) {
    const all = this._read();
    const archive = all.find((a) => a.recording);
    if (!archive || !Number.isFinite(lat) || !Number.isFinite(lon)) return false;
    const last = archive.track[archive.track.length - 1];
    if (last && km({lat: last[0], lon: last[1]}, {lat, lon}) < 0.01) return false;
    archive.track.push([+lat.toFixed(6), +lon.toFixed(6), Math.round(time / 1000)]);
    if (archive.track.length > MAX_POINTS) archive.track.splice(0, archive.track.length - MAX_POINTS);
    archive.updated = new Date().toISOString();
    this._write(all);
    return true;
  }

  // What an archive holds, in numbers: {photos, videos, sounds, documents, notes, places (spots with a position),
  // km (the track's length), from, to (its first and last dates)}
  static stats(archive) {
    const count = (kinds) => archive.items.filter((i) => kinds.includes(i.kind)).length;
    let length = 0;
    for (let i = 1; i < archive.track.length; i++) {
      length += km({lat: archive.track[i - 1][0], lon: archive.track[i - 1][1]}, {lat: archive.track[i][0], lon: archive.track[i][1]});
    }
    const spots = new Set(archive.items.filter((i) => Number.isFinite(i.lat)).map((i) => `${i.lat.toFixed(3)},${i.lon.toFixed(3)}`));
    const dates = archive.items.map((i) => i.at).concat(archive.track.length ? [new Date(archive.track[0][2] * 1000).toISOString(),
      new Date(archive.track[archive.track.length - 1][2] * 1000).toISOString()] : []).filter(Boolean).sort();
    return {photos: count(['photo']), videos: count(['video']), sounds: count(['audio']), documents: count(['pdf', 'file']), notes: count(['note']),
      places: spots.size, km: length, from: dates[0] || archive.created, to: dates[dates.length - 1] || archive.created};
  }

  _read() {
    try {
      const list = JSON.parse((this.storage && this.storage.getItem(KEY)) || '[]');
      return Array.isArray(list) ? list.filter((a) => a && a.id && Array.isArray(a.items)).map((a) => Object.assign({track: []}, a)) : [];
    } catch (error) {
      return [];
    }
  }

  _write(list) {
    try {
      if (this.storage) this.storage.setItem(KEY, JSON.stringify(list));
    } catch (error) {
      throw new Error('the phone\'s storage for this app is full: remove an archive or some of its things');
    }
  }

  _change(id, fn) {
    const all = this._read();
    const archive = all.find((a) => a.id === id);
    if (!archive) throw new Error('no such archive');
    fn(archive);
    archive.updated = new Date().toISOString();
    this._write(all);
    return archive;
  }
}

AppArchives.km = km;
module.exports = AppArchives;
