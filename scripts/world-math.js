/*
  Checks the arithmetic of places at a great many points of the world, on every core: plus codes (full, padded,
  11 digits, shortened near a town and recovered), coordinates written the ways people write them and the map
  links they paste, resolvePlace on all of those, and the map's tile arithmetic. The points: mostly uniform over
  the sphere, a tenth at the hard spots (the poles, the date line, the edges of plus code cells and tiles).
  Nothing is downloaded and nothing is written but the report.

    node scripts/world-math.js 50000000 [seed] [report.json]

  With OLC_DATA=folder (Google's encoding.csv, decoding.csv, shortCodeTests.csv, validityTests.csv from
  github.com/google/open-location-code/tree/main/test_data) the official test vectors are checked first.
*/
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const {Worker, isMainThread, parentPort, workerData} = require('worker_threads');
const PlusCode = require('../src/PlusCode');
const coordinates = require('../src/coordinates');
const resolvePlace = require('../src/resolvePlace');
const utils = require('../src/utils');

// A small fast random generator (the same points again for the same seed)
function random(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

// The hard spots: poles, date line, equator, the meridian, and the edges of cells and tiles
const EDGE_LATS = [-90, -89.9999999, -85.0511, -85.05112878, -60, -0.000125, -1e-12, 0, 1e-12, 0.0025, 20, 40, 85.0511, 85.05112878, 89.9999999, 89.99999999999, 90];
const EDGE_LONS = [-180, -179.9999999, -0.000125, -1e-12, 0, 1e-12, 0.05, 20, 179.9999999, 179.999999999, 180];
const STEPS = [20, 1, 0.05, 0.0025, 0.000125, 0.000125 / 5];

// One point: uniform over the sphere, or a hard spot
function point(rand) {
  if (rand() < 0.9) {
    return {lat: Math.asin(2 * rand() - 1) * 180 / Math.PI, lon: rand() * 360 - 180};
  }
  const pick = (list) => list[Math.floor(rand() * list.length)];
  const kind = rand();
  if (kind < 0.3) return {lat: pick(EDGE_LATS), lon: kind < 0.15 ? pick(EDGE_LONS) : rand() * 360 - 180};
  // on (or a hair off) a cell's edge
  const step = pick(STEPS);
  const hair = pick([0, 0, 1e-13, -1e-13, 1e-9, -1e-9]);
  const lat = Math.max(-90, Math.min(90, Math.round((rand() * 180 - 90) / step) * step + hair));
  const lon = Math.max(-180, Math.min(180, Math.round((rand() * 360 - 180) / step) * step + (rand() < 0.5 ? hair : 0)));
  return {lat, lon};
}

// a longitude in [-180, 180)
const wrap = (lon) => ((lon + 180) % 360 + 360) % 360 - 180;
// the smallest difference between two longitudes
const lonGap = (a, b) => Math.abs(wrap(a - b + 180) - 180) === 360 ? 0 : Math.abs(((a - b) % 360 + 540) % 360 - 180);

// "12°34'56.78\"N"
function dms(value, pos, neg, digits = 2) {
  const v = Math.abs(value);
  let d = Math.floor(v);
  let m = Math.floor((v - d) * 60);
  let s = +(((v - d) * 60 - m) * 60).toFixed(digits);
  if (s >= 60) {
    s = 0;
    m++;
  }
  if (m >= 60) {
    m = 0;
    d++;
  }
  return `${d}°${m}'${s.toFixed(digits)}"${value < 0 ? neg : pos}`;
}

// The ways a place is written or pasted: [text, tolerance in degrees, expected zoom or undefined]; decimals are
// written to 6 places, so they are compared with the point rounded so (writtenAt)
function writings(p, rand) {
  const lat = +p.lat.toFixed(6);
  const lon = +p.lon.toFixed(6);
  const z = 1 + Math.floor(rand() * 18);
  return [
    [`${lat}, ${lon}`, 1e-9],
    [`${lat} ${lon}`, 1e-9],
    [`${lat};${lon}`, 1e-9],
    [`${dms(p.lat, 'N', 'S')} ${dms(p.lon, 'E', 'W')}`, 1e-5],
    [`${dms(p.lat, 'N', 'S')}, ${dms(p.lon, 'E', 'W')}`, 1e-5],
    [`${dms(p.lon, 'E', 'W')} ${dms(p.lat, 'N', 'S')}`, 1e-5],
    [`${p.lat < 0 ? 'S' : 'N'}${Math.abs(lat)} ${p.lon < 0 ? 'W' : 'E'}${Math.abs(lon)}`, 1e-9],
    [`${Math.abs(lat)}${p.lat < 0 ? 'S' : 'N'} ${Math.abs(lon)}${p.lon < 0 ? 'W' : 'E'}`, 1e-9],
    [`lat: ${lat} lon: ${lon}`, 1e-9],
    [`https://www.openstreetmap.org/#map=${z}/${lat}/${lon}`, 1e-9, z],
    [`https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=${z}/${lat}/${lon}`, 1e-9, z],
    [`https://www.google.com/maps/@${lat},${lon},${z}z`, 1e-9, z],
    [`https://www.google.com/maps?q=${lat},${lon}`, 1e-9],
    [`geo:${lat},${lon}?z=${z}`, 1e-9, z],
    [`${lat}, ${lon} z${z}`, 1e-9, z],
  ];
}

// Whether a decoded cell holds a point (lat 90 belongs to the top cell; a hair of rounding allowed)
function holds(area, p) {
  const e = 1e-9;
  const lat = Math.min(90, Math.max(-90, p.lat));
  const lon = wrap(p.lon);
  const inLat = lat >= area.south - e && (lat < area.north + e || (lat === 90 && area.north >= 90 - e));
  const inLon = lon >= area.west - e && lon < area.east + e;
  return inLat && inLon;
}

// The checks at one place; fail(kind, detail) for each that fails
function checkPlace(p, rand, fail, count) {
  // full code, 10 and 11 digits
  let code;
  try {
    code = PlusCode.encode(p.lat, p.lon);
    count('plus code 10');
    if (!PlusCode.isValid(code) || !PlusCode.isFull(code) || code.length !== 11) fail('plus code 10 not valid/full', `${p.lat},${p.lon} -> ${code}`);
    const area = PlusCode.decode(code);
    if (!holds(area, p)) fail('plus code 10 cell misses the point', `${p.lat},${p.lon} -> ${code} [${area.south},${area.west} ${area.north},${area.east}]`);
    const code11 = PlusCode.encode(p.lat, p.lon, 11);
    count('plus code 11');
    if (!code11.startsWith(code) || !holds(PlusCode.decode(code11), p)) fail('plus code 11 misses the point', `${p.lat},${p.lon} -> ${code11}`);
    // a padded short length
    const len = [2, 4, 6, 8][Math.floor(rand() * 4)];
    const padded = PlusCode.encode(p.lat, p.lon, len);
    count('plus code padded');
    if (!PlusCode.isValid(padded) || !holds(PlusCode.decode(padded), p) || !code.startsWith(padded.replace(/0+\+$/, '').replace('+', ''))) {
      fail('padded plus code wrong', `${p.lat},${p.lon} len ${len} -> ${padded}`);
    }
  } catch (error) {
    fail('plus code threw', `${p.lat},${p.lon}: ${error.message}`);
    return;
  }
  // shortened near a town, then recovered from it; found in "CODE Town"
  const ref = {lat: Math.max(-89.9, Math.min(89.9, p.lat + (rand() - 0.5) * 0.8)), lon: wrap(p.lon + (rand() - 0.5) * 0.8)};
  try {
    const short = PlusCode.shorten(code, ref.lat, ref.lon);
    count('short code');
    if (short !== code) {
      const back = PlusCode.recoverNearest(short, ref.lat, ref.lon);
      if (back !== code) fail('short code not recovered', `${code} near ${ref.lat.toFixed(4)},${ref.lon.toFixed(4)} -> ${short} -> ${back}`);
      const found = PlusCode.find(`${short} Kumasi`);
      if (!found || found.code !== short || found.rest !== 'Kumasi') fail('short code not found in text', `"${short} Kumasi" -> ${JSON.stringify(found)}`);
      const resolved = resolvePlace(short, {near: ref});
      if (!holds(PlusCode.decode(PlusCode.encode(resolved.lat, resolved.lon)), PlusCode.decode(code))) fail('resolvePlace short code wrong', `${short} near ${ref.lat},${ref.lon}`);
    }
    const resolved = resolvePlace(code);
    count('resolvePlace code');
    if (!holds(PlusCode.decode(code), resolved)) fail('resolvePlace full code outside its cell', `${code} -> ${resolved.lat},${resolved.lon}`);
  } catch (error) {
    fail('short code threw', `${code} near ${ref.lat},${ref.lon}: ${error.message}`);
  }
  // the ways of writing it (three each, picked at random)
  const forms = writings(p, rand);
  for (let i = 0; i < 3; i++) {
    const [text, tol, zoom] = forms[Math.floor(rand() * forms.length)];
    count('written coordinates');
    try {
      const got = coordinates.parse(text);
      // (decimals: the point as written, 6 places; degrees, minutes, seconds: to a hundredth of a second)
      const decimal = tol < 1e-6;
      const lat = decimal ? +p.lat.toFixed(6) : Math.max(-90, Math.min(90, p.lat));
      const lon = decimal ? +p.lon.toFixed(6) : p.lon;
      if (Math.abs(got.lat - lat) > tol || lonGap(got.lon, lon) > tol * (Math.abs(lat) > 89.9 ? 1e9 : 1)) fail(`read wrong: ${text.replace(/[\d.]+/g, '#').slice(0, 40)}`, `${text} -> ${got.lat},${got.lon}`);
      if (zoom !== undefined && got.zoom !== zoom) fail('zoom read wrong', `${text} -> z ${got.zoom}`);
      const viaResolve = resolvePlace(text);
      if (Math.abs(viaResolve.lat - got.lat) > 1e-12 || Math.abs(viaResolve.lon - got.lon) > 1e-12) fail('resolvePlace differs from parse', text);
    } catch (error) {
      fail(`not read: ${text.replace(/[\d.]+/g, '#').slice(0, 40)}`, `${text}: ${error.message}`);
    }
  }
  // the tile arithmetic, at a random zoom
  const z = Math.floor(rand() * 19);
  const t = utils.ll2tile(p.lon, p.lat, z);
  count('tile arithmetic');
  if (!Number.isFinite(t.x) || !Number.isFinite(t.y) || t.y < -1e-9 || t.y > Math.pow(2, z) + 1e-9) {
    fail('tile out of range', `${p.lat},${p.lon} z${z} -> ${t.x},${t.y}`);
  } else {
    const back = utils.tile2ll(t.x, t.y, z);
    const lat = Math.max(-85.0511, Math.min(85.0511, p.lat));
    if (Math.abs(back.lat - lat) > 1e-7 || lonGap(back.lon, p.lon) > 1e-7) fail('tile arithmetic does not go back', `${p.lat},${p.lon} z${z} -> ${back.lat},${back.lon}`);
  }
}

// ---- a worker: its share of the places ----
if (!isMainThread) {
  const {from, to, seed} = workerData;
  const rand = random(seed);
  const failures = {};
  const counts = {};
  const fail = (kind, detail) => {
    const f = failures[kind] || (failures[kind] = {n: 0, examples: []});
    f.n++;
    if (f.examples.length < 5) f.examples.push(detail);
  };
  const count = (kind) => {
    counts[kind] = (counts[kind] || 0) + 1;
  };
  const start = Date.now();
  for (let i = from; i < to; i++) {
    checkPlace(point(rand), rand, fail, count);
    if ((i - from) % 500000 === 499999) parentPort.postMessage({progress: 500000});
  }
  parentPort.postMessage({done: true, failures, counts, ms: Date.now() - start, places: to - from});
  return;
}

// ---- Google's official test vectors ----
function officialVectors(folder) {
  const rows = (name) => fs.readFileSync(path.join(folder, name), 'utf8').split('\n').filter((l) => l.trim() && !l.startsWith('#')).map((l) => l.split(','));
  const out = {checked: 0, failed: []};
  const bad = (what) => out.failed.length < 40 && out.failed.push(what);
  for (const r of rows('encoding.csv')) {
    // lat, lon, latInt, lonInt, length, expected (the newest format), or lat, lon, length, expected
    const [lat, lon] = [+r[0], +r[1]];
    const length = +(r.length >= 6 ? r[4] : r[2]);
    const expected = r.length >= 6 ? r[5] : r[3];
    out.checked++;
    let got;
    try {
      got = PlusCode.encode(lat, lon, length);
    } catch (error) {
      got = `threw ${error.message}`;
    }
    if (got !== expected) bad(`encode ${lat},${lon} len ${length}: ${got}, expected ${expected}`);
  }
  for (const r of rows('decoding.csv')) {
    // code, length, latLo, lngLo, latHi, lngHi
    const [code, length, south, west, north, east] = [r[0], +r[1], +r[2], +r[3], +r[4], +r[5]];
    out.checked++;
    try {
      const a = PlusCode.decode(code);
      const e = 1e-10;
      if (a.length !== length || Math.abs(a.south - south) > e || Math.abs(a.west - west) > e || Math.abs(a.north - north) > e || Math.abs(a.east - east) > e) {
        bad(`decode ${code}: [${a.south},${a.west} ${a.north},${a.east}] len ${a.length}, expected [${south},${west} ${north},${east}] len ${length}`);
      }
    } catch (error) {
      bad(`decode ${code} threw ${error.message}`);
    }
  }
  for (const r of rows('shortCodeTests.csv')) {
    // full code, lat, lng, short code, test type (B both, S shorten, R recover)
    const [full, lat, lon, short, type] = [r[0], +r[1], +r[2], r[3], r[4]];
    if (type === 'S' || type === 'B') {
      out.checked++;
      const got = PlusCode.shorten(full, lat, lon);
      // (Dotpath drops 4 characters at most, as Google Maps shows short codes; the standard may drop up to 8 when
      // nearer: by design, as long as what it gives is the end of the full code and comes back to it)
      if (got !== short) {
        if (short.length < got.length && full.endsWith(got) && PlusCode.recoverNearest(got, lat, lon) === full) out.byDesign = (out.byDesign || 0) + 1;
        else bad(`shorten ${full} at ${lat},${lon}: ${got}, expected ${short}`);
      }
    }
    if (type === 'R' || type === 'B') {
      out.checked++;
      let got;
      try {
        got = PlusCode.recoverNearest(short, lat, lon);
      } catch (error) {
        got = `threw ${error.message}`;
      }
      if (got !== full) bad(`recover ${short} at ${lat},${lon}: ${got}, expected ${full}`);
    }
  }
  for (const r of rows('validityTests.csv')) {
    // code, isValid, isShort, isFull
    const [code, valid, short, full] = [r[0], r[1] === 'true', r[2] === 'true', r[3] === 'true'];
    out.checked++;
    const got = [PlusCode.isValid(code), PlusCode.isShort(code), PlusCode.isFull(code)];
    if (got[0] !== valid || got[1] !== short || got[2] !== full) bad(`validity ${code}: ${got}, expected ${valid},${short},${full}`);
  }
  return out;
}

// ---- the main thread: shares the places among the cores, adds up ----
const total = +(process.argv[2] || 1e6);
const seed = +(process.argv[3] || 20261204);
const reportFile = process.argv[4] || null;
const cores = Math.max(1, Math.min(os.cpus().length - 1, +(process.env.CORES || 99)));
const report = {places: total, seed, cores, started: new Date().toISOString()};
if (process.env.OLC_DATA) {
  report.official = officialVectors(process.env.OLC_DATA);
  console.log(`official vectors: ${report.official.checked} checked, ${report.official.failed.length} failed${report.official.byDesign ? `, ${report.official.byDesign} shortened less than the standard allows (by design)` : ''}`);
  for (const f of report.official.failed.slice(0, 15)) console.log(`  ${f}`);
}
const failures = {};
const counts = {};
let done = 0;
let finished = 0;
const start = Date.now();
const per = Math.ceil(total / cores);
for (let c = 0; c < cores; c++) {
  const from = c * per;
  const to = Math.min(total, from + per);
  if (from >= to) {
    finished++;
    continue;
  }
  const worker = new Worker(__filename, {workerData: {from, to, seed: seed * 7919 + c * 104729}});
  worker.on('message', (m) => {
    if (m.progress) {
      done += m.progress;
      if (done % 5e6 < m.progress) console.log(`${(done / 1e6).toFixed(0)} M places, ${((Date.now() - start) / 1000).toFixed(0)} s`);
      return;
    }
    for (const [k, v] of Object.entries(m.counts)) counts[k] = (counts[k] || 0) + v;
    for (const [k, f] of Object.entries(m.failures)) {
      const all = failures[k] || (failures[k] = {n: 0, examples: []});
      all.n += f.n;
      all.examples.push(...f.examples.slice(0, 5 - all.examples.length));
    }
    if (++finished === cores) {
      report.seconds = Math.round((Date.now() - start) / 1000);
      report.checks = counts;
      report.failures = failures;
      const failed = Object.values(failures).reduce((n, f) => n + f.n, 0);
      console.log(`\n${total.toLocaleString()} places in ${report.seconds} s on ${cores} cores; ${Object.values(counts).reduce((a, b) => a + b, 0).toLocaleString()} checks, ${failed.toLocaleString()} failed`);
      for (const [k, f] of Object.entries(failures).sort((a, b) => b[1].n - a[1].n)) {
        console.log(`  ${f.n.toLocaleString().padStart(12)}  ${k}`);
        for (const e of f.examples.slice(0, 3)) console.log(`                ${e}`);
      }
      if (reportFile) fs.writeFileSync(reportFile, JSON.stringify(report, null, 1));
    }
  });
  worker.on('error', (error) => {
    console.error(`worker ${c}: ${error.stack}`);
    process.exitCode = 1;
  });
}
