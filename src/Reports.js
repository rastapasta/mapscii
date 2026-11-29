// Road reports from people on the way: floods, blocked roads, broken bridges, potholes, mud, accidents...
// Each lasts a while (a flood a day, a pothole a month), others can confirm it (it then lasts longer) or say
// it's gone (two such votes remove it). Kept as GeoJSON, merged like field notes, and avoided by routes.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// kind: [hours it lasts, sign, how routes treat it: 'blocked' or a cost factor, by way of travelling]
const KINDS = {
  flood: [24, '≈', {car: 'blocked', moto: 'blocked', bike: 'blocked', foot: 4}],
  blocked: [48, 'X', {car: 'blocked', moto: 'blocked', bike: 3, foot: 2}],
  bridge: [24 * 30, 'X', {car: 'blocked', moto: 'blocked', bike: 'blocked', foot: 'blocked'}],
  accident: [3, '!', {car: 3, moto: 2, bike: 1.5, foot: 1}],
  works: [24 * 14, '#', {car: 3, moto: 2, bike: 1.5, foot: 1.2}],
  pothole: [24 * 30, 'o', {car: 2.5, moto: 2, bike: 1.5, foot: 1}],
  mud: [24 * 7, '~', {car: 4, moto: 3, bike: 3, foot: 1.5}],
  jam: [2, '≡', {car: 3, moto: 1.3, bike: 1, foot: 1}],
  checkpoint: [3, 'P', {car: 1.5, moto: 1.5, bike: 1, foot: 1}],
  danger: [12, '!', {car: 2, moto: 2, bike: 2, foot: 2}],
};
// what people may type for a kind ("flooded", "inondation", "road block")
const WORDS = {
  flood: /flood|inond|water on|\brain/, blocked: /block|closed|ferm|barr/, bridge: /bridge|pont/,
  accident: /accident|crash|collision/, works: /\bwork|travaux|construct/, pothole: /pot ?hole|nid|hole/,
  mud: /mud|boue|slipp|bad road|mauvaise route/, jam: /jam|traffic|go slow|embouteill|bouchon/,
  checkpoint: /check ?point|police|control|barrage/, danger: /danger|robber|unsafe|insecur/,
};

class Reports {
  constructor(file) {
    this.file = file;
  }

  // The reports still in force (expired and disproved ones left out): [{id, lat, lon, kind, note, created,
  // expires, confirmed, denied, by}]
  list(now = Date.now()) {
    return this._all().filter((r) => Date.parse(r.expires) > now && r.denied < 2);
  }

  _all() {
    let data;
    try {
      data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } catch (error) {
      return [];
    }
    return Reports.fromGeoJSON(data);
  }

  // Adds a report of a kind (or words saying one) at a place; returns it
  add({lat, lon, kind, note = '', by = ''}, now = Date.now()) {
    const k = Reports.kindOf(kind);
    if (!k) throw new Error(`report what? ${Object.keys(KINDS).join(', ')}`);
    if (!Number.isFinite(+lat) || !Number.isFinite(+lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      throw new Error('a report needs a position');
    }
    // the same thing reported again nearby confirms the first report
    const same = this.list(now).find((r) => r.kind === k && distanceM(r, {lat, lon}) < 100);
    if (same) return this.confirm(same.id, now);
    const report = {
      id: now.toString(36) + crypto.randomBytes(4).toString('hex'), lat: +(+lat).toFixed(6), lon: +(+lon).toFixed(6), kind: k,
      note: String(note).replace(/\s+/g, ' ').trim().slice(0, 200), created: new Date(now).toISOString(),
      expires: new Date(now + KINDS[k][0] * 3600000).toISOString(), confirmed: 0, denied: 0, by: String(by).slice(0, 40),
    };
    this._write([...this._all(), report], now);
    return report;
  }

  // Someone saw it too: it lasts its full time again from now
  confirm(id, now = Date.now()) {
    return this._change(id, (r) => {
      r.confirmed++;
      r.expires = new Date(Math.max(Date.parse(r.expires), now + KINDS[r.kind][0] * 3600000)).toISOString();
      r.denied = 0;
    }, now);
  }

  // Someone found it gone: two such votes remove it
  deny(id, now = Date.now()) {
    return this._change(id, (r) => {
      r.denied++;
    }, now);
  }

  _change(id, fn, now) {
    const all = this._all();
    // (the id, or its start when only one report has it)
    const start = String(id || '');
    const starting = start ? all.filter((r) => r.id.startsWith(start)) : [];
    const report = all.find((r) => r.id === start) || (starting.length === 1 ? starting[0] : null);
    if (!report) throw new Error(starting.length > 1 ? `${start} could be ${starting.length} reports: give more of the id` : `no report ${id}`);
    fn(report);
    this._write(all, now);
    return report;
  }

  // Reports from elsewhere (another phone, the fleet server): new ones added, known ones take the later
  // expiry and the higher votes. Returns how many were new.
  merge(reports, now = Date.now()) {
    const all = this._all();
    let added = 0;
    for (const r of reports) {
      const known = all.find((x) => x.id === r.id);
      if (!known) {
        all.push(r);
        added++;
      } else {
        known.expires = Date.parse(r.expires) > Date.parse(known.expires) ? r.expires : known.expires;
        known.confirmed = Math.max(known.confirmed, r.confirmed);
        known.denied = Math.max(known.denied, r.denied);
      }
    }
    this._write(all, now);
    return added;
  }

  // The places a route by this way of travelling should avoid: [{lat, lon, km, blocked}]
  avoid(mode = 'car', now = Date.now()) {
    return this.list(now).map((r) => {
      const how = KINDS[r.kind][2][mode] || 1;
      return how === 1 ? null : {lat: r.lat, lon: r.lon, km: 0.06, blocked: how === 'blocked', factor: how === 'blocked' ? Infinity : how};
    }).filter(Boolean);
  }

  // Map overlays: one per sign, labelled with the kind and age
  overlays(now = Date.now()) {
    const groups = new Map();
    for (const r of this.list(now)) {
      const sign = KINDS[r.kind][1];
      if (!groups.has(sign)) groups.set(sign, []);
      const hours = (now - Date.parse(r.created)) / 3600000;
      const age = hours < 1 ? `${Math.max(1, Math.round(hours * 60))} min` : hours < 48 ? `${Math.round(hours)} h` : `${Math.round(hours / 24)} d`;
      groups.get(sign).push({lat: r.lat, lon: r.lon, name: `${r.kind} ${age}${r.confirmed ? ` ✓${r.confirmed}` : ''}`});
    }
    return [...groups].map(([marker, points]) => ({points, color: '#ff8700', marker}));
  }

  // Writes the reports, dropping those expired for a week, through a temporary file
  _write(reports, now) {
    const kept = reports.filter((r) => Date.parse(r.expires) > now - 7 * 86400000);
    fs.mkdirSync(path.dirname(this.file), {recursive: true});
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(Reports.toGeoJSON(kept), null, 1) + '\n');
    fs.renameSync(tmp, this.file);
  }

  // The kind a word or phrase means ("flooded road" -> 'flood'), or null
  static kindOf(text) {
    const t = String(text || '').toLowerCase().normalize('NFKD').replace(/\p{M}+/gu, '');
    if (KINDS[t]) return t;
    const found = Object.entries(WORDS).find(([, re]) => re.test(t));
    return found ? found[0] : null;
  }

  // Reports as a GeoJSON FeatureCollection
  static toGeoJSON(reports) {
    return {
      type: 'FeatureCollection',
      features: reports.map((r) => ({
        type: 'Feature', geometry: {type: 'Point', coordinates: [r.lon, r.lat]},
        properties: {id: r.id, kind: r.kind, note: r.note, created: r.created, expires: r.expires, confirmed: r.confirmed, denied: r.denied, by: r.by},
      })),
    };
  }

  // Reports from GeoJSON; features that aren't valid reports are left out
  static fromGeoJSON(data) {
    const features = data && Array.isArray(data.features) ? data.features : [];
    const out = [];
    for (const f of features) {
      const c = f && f.geometry && f.geometry.type === 'Point' ? f.geometry.coordinates : null;
      const p = (f && f.properties) || {};
      if (!Array.isArray(c) || !Number.isFinite(c[0]) || !Number.isFinite(c[1]) || !KINDS[p.kind] || !p.id || !Number.isFinite(Date.parse(p.expires))) continue;
      out.push({
        id: String(p.id), lat: c[1], lon: c[0], kind: p.kind, note: String(p.note || ''), created: String(p.created || p.expires),
        expires: p.expires, confirmed: +p.confirmed || 0, denied: +p.denied || 0, by: String(p.by || ''),
      });
    }
    return out;
  }
}

// metres between two places
function distanceM(a, b) {
  return Math.hypot(a.lat - b.lat, (a.lon - b.lon) * Math.cos(a.lat * Math.PI / 180)) * 111320;
}

Reports.KINDS = KINDS;
module.exports = Reports;
