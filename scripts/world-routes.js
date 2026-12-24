/*
  Routes at real places of the world, on the live tiles (OpenFreeMap, as the app routes), compared with OSRM's
  public router (router.project-osrm.org, driving; at most one request a second, as its rules ask): from near a
  town of a GeoNames list to a point some way off (short, town, region and long trips), by car mostly, some by
  bike and on foot. For each: whether a route was found (or why not), its length and time against OSRM's, how far
  it starts and ends from the points asked, how long it took to plan. Tiles are kept in memory only.

    node scripts/world-routes.js cities15000.txt [count] [parallel] [out.jsonl]
*/
'use strict';
/* global fetch, AbortSignal */
const fs = require('fs');
const util = require('util');
const config = require('../src/config');
config.persistDownloadedTiles = false;
config.prefetch = false;
config.maxConcurrentDownloads = 8;
const TileSource = require('../src/TileSource');
const Router = require('../src/Router');
const Gpx = require('../src/Gpx');

const [file, countArg, parallelArg, outArg] = process.argv.slice(2);
const count = +(countArg || 50);
const parallel = +(parallelArg || 4);
const out = outArg ? fs.createWriteStream(outArg, {flags: 'a'}) : null;
const errors = [];
console.error = (...args) => errors.push(args.map((a) => (a && a.stack) || util.format(a)).join(' ').slice(0, 300));

// a repeatable random series
let seed = 20261204;
function random() {
  seed = (seed + 0x6D2B79F5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

// A point km away from p, in a direction (degrees)
function away(p, km, bearing) {
  const r = 6371;
  const d = km / r;
  const b = bearing * Math.PI / 180;
  const lat1 = p.lat * Math.PI / 180;
  const lon1 = p.lon * Math.PI / 180;
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(b));
  const lon2 = lon1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat2));
  return {lat: lat2 * 180 / Math.PI, lon: ((lon2 * 180 / Math.PI) + 540) % 360 - 180};
}

// OSRM's route between two places (driving): {km, minutes, snapA, snapB (km from the points asked)}, or {error}
let lastOsrm = 0;
async function osrm(a, b) {
  // (its rules: one request a second at most)
  const wait = lastOsrm + 1100 - Date.now();
  lastOsrm = Math.max(Date.now(), lastOsrm + 1100);
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  const url = `https://router.project-osrm.org/route/v1/driving/${a.lon.toFixed(6)},${a.lat.toFixed(6)};${b.lon.toFixed(6)},${b.lat.toFixed(6)}?overview=false`;
  try {
    const res = await fetch(url, {headers: {'User-Agent': 'MapSCII-test (github.com/lister2005/mapscii)'}, signal: AbortSignal.timeout(30000)});
    const data = await res.json();
    if (data.code !== 'Ok' || !data.routes || !data.routes.length) return {error: data.code || `HTTP ${res.status}`};
    const w = data.waypoints || [];
    return {km: data.routes[0].distance / 1000, minutes: data.routes[0].duration / 60, snapA: w[0] ? w[0].distance / 1000 : null, snapB: w[1] ? w[1].distance / 1000 : null};
  } catch (error) {
    return {error: error.message.slice(0, 80)};
  }
}

(async () => {
  let cities = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => {
    const f = line.split('\t');
    return {name: f[1], lat: +f[4], lon: +f[5], country: f[8], population: +f[14]};
  });
  // an even sample over the list
  const step = cities.length / count;
  cities = Array.from({length: Math.min(count, cities.length)}, (_, i) => cities[Math.floor(i * step)]);
  const tileSource = new TileSource();
  await tileSource.init('https://tiles.openfreemap.org/planet');
  const kinds = [['short', 1, 5], ['town', 5, 15], ['region', 15, 60], ['long', 60, 250]];
  const trips = cities.map((city) => {
    const r = random();
    const [kind, lo, hi] = kinds[r < 0.35 ? 0 : r < 0.7 ? 1 : r < 0.9 ? 2 : 3];
    const start = away(city, random() * 1.5, random() * 360);
    const end = away(start, lo + random() * (hi - lo), random() * 360);
    const mode = kind === 'short' && random() < 0.4 ? (random() < 0.5 ? 'foot' : 'bike') : 'car';
    return {city: city.name, country: city.country, kind, mode, start, end, straightKm: +Gpx.length([start, end]).toFixed(2)};
  });
  const sums = {trips: 0, found: 0, failures: {}, ratios: [], timeRatios: [], planMs: [], detours: [], shortcuts: [], byKind: {}};
  const started = Date.now();
  let next = 0;
  // what each trip under way is doing: should the program run out of things to wait for (a promise that never
  // settles), it says which trips were where, instead of ending in silence
  const inFlight = new Map();
  process.on('beforeExit', () => {
    if (!inFlight.size) return;
    console.log(`\nNOTHING LEFT TO WAIT FOR, yet ${inFlight.size} trips unfinished:`);
    for (const [trip, stage] of inFlight) console.log(`  ${stage}: ${trip.city} (${trip.country}) ${trip.kind} ${trip.mode} ${trip.start.lat.toFixed(4)},${trip.start.lon.toFixed(4)} -> ${trip.end.lat.toFixed(4)},${trip.end.lon.toFixed(4)}`);
    inFlight.clear();
  });
  // a trip that takes over 3 minutes counts as hung (and the run goes on)
  const limit = (promise, what) => Promise.race([promise, new Promise((resolve, reject) => setTimeout(() => reject(new Error(`hung: no answer from ${what} in 3 minutes`)), 180000))]);
  const run = async () => {
    while (next < trips.length) {
      const trip = trips[next++];
      const router = new Router(tileSource);
      const began = Date.now();
      inFlight.set(trip, 'routing');
      try {
        const route = await limit(router.route(trip.start, trip.end, {mode: trip.mode, maxTiles: 150}), 'the router');
        trip.km = +route.km.toFixed(2);
        trip.minutes = +route.minutes.toFixed(1);
        trip.missingTiles = route.missing;
        trip.zoom = route.zoom;
        trip.startOff = +Gpx.length([trip.start, route.points[0]]).toFixed(3);
        trip.endOff = +Gpx.length([trip.end, route.points[route.points.length - 1]]).toFixed(3);
        if ([trip.km, trip.minutes].some((v) => !Number.isFinite(v) || v < 0)) trip.problem = 'NaN or negative length/time';
      } catch (error) {
        trip.error = error.message.slice(0, 160);
      }
      trip.planMs = Date.now() - began;
      inFlight.set(trip, 'asking OSRM');
      if (trip.mode === 'car') trip.osrm = await osrm(trip.start, trip.end);
      inFlight.delete(trip);
      record(trip);
    }
  };
  const record = (t) => {
    sums.trips++;
    const k = sums.byKind[`${t.kind} ${t.mode}`] || (sums.byKind[`${t.kind} ${t.mode}`] = {trips: 0, found: 0, osrmFound: 0, bothFound: 0, ratios: []});
    k.trips++;
    if (out) out.write(JSON.stringify(t) + '\n');
    if (t.error) {
      const kind = t.error.replace(/\d+/g, '#');
      const f = sums.failures[kind] || (sums.failures[kind] = {n: 0, osrmFound: 0, examples: []});
      f.n++;
      if (t.osrm && t.osrm.km) f.osrmFound++;
      if (f.examples.length < 4) f.examples.push(`${t.city} (${t.country}) ${t.kind} ${t.mode} ${t.start.lat.toFixed(4)},${t.start.lon.toFixed(4)} -> ${t.end.lat.toFixed(4)},${t.end.lon.toFixed(4)}`);
    } else {
      sums.found++;
      k.found++;
      sums.planMs.push(t.planMs);
    }
    if (t.osrm && t.osrm.km) {
      k.osrmFound++;
      // (only where both start and end are on roads for OSRM too: points in the sea or a forest say little)
      if (!t.error && t.osrm.snapA < 0.3 && t.osrm.snapB < 0.3 && t.startOff < 0.3 && t.endOff < 0.3) {
        k.bothFound++;
        const ratio = t.km / t.osrm.km;
        sums.ratios.push(ratio);
        k.ratios.push(ratio);
        sums.timeRatios.push(t.minutes / t.osrm.minutes);
        if (ratio > 1.3) sums.detours.push(t);
        if (ratio < 0.8) sums.shortcuts.push(t);
      }
    }
    if (sums.trips % 50 === 0) console.log(`${sums.trips} trips, ${sums.found} found, ${((Date.now() - started) / 60000).toFixed(1)} min`);
  };
  await Promise.all(Array.from({length: parallel}, run));
  const pct = (list, p) => {
    const s = list.slice().sort((a, b) => a - b);
    return s.length ? +s[Math.min(s.length - 1, Math.floor(p * s.length))].toFixed(2) : null;
  };
  console.log(`\n${sums.trips} trips in ${((Date.now() - started) / 60000).toFixed(1)} min: ${sums.found} routes found`);
  console.log(`length against OSRM (car, both on roads, ${sums.ratios.length} trips): median ${pct(sums.ratios, 0.5)}, 10% ${pct(sums.ratios, 0.1)}, 90% ${pct(sums.ratios, 0.9)}, 99% ${pct(sums.ratios, 0.99)}`);
  console.log(`time against OSRM: median ${pct(sums.timeRatios, 0.5)}, 10% ${pct(sums.timeRatios, 0.1)}, 90% ${pct(sums.timeRatios, 0.9)}`);
  console.log(`planning time: median ${pct(sums.planMs, 0.5)} ms, 90% ${pct(sums.planMs, 0.9)} ms, max ${pct(sums.planMs, 1)} ms`);
  console.log(`detours (over 1.3 times OSRM): ${sums.detours.length}; shorter than OSRM by 20% or more: ${sums.shortcuts.length}`);
  for (const [kind, k] of Object.entries(sums.byKind)) {
    console.log(`  ${kind.padEnd(12)} ${k.found}/${k.trips} found${k.osrmFound !== undefined ? `, OSRM found ${k.osrmFound}` : ''}${k.ratios.length ? `, length vs OSRM median ${pct(k.ratios, 0.5)}` : ''}`);
  }
  console.log('failures:');
  for (const [kind, f] of Object.entries(sums.failures).sort((a, b) => b[1].n - a[1].n)) {
    console.log(`  ${String(f.n).padStart(5)} (OSRM found a route for ${f.osrmFound})  ${kind}`);
    for (const e of f.examples.slice(0, 2)) console.log(`          ${e}`);
  }
  for (const t of sums.detours.slice(0, 8)) console.log(`  detour: ${t.city} (${t.country}) ${t.kind} ${t.km} km vs OSRM ${t.osrm.km.toFixed(2)} km, ${t.start.lat.toFixed(4)},${t.start.lon.toFixed(4)} -> ${t.end.lat.toFixed(4)},${t.end.lon.toFixed(4)}`);
  if (errors.length) console.log(`console errors: ${errors.length}, e.g. ${errors[0]}`);
  if (out) out.end();
})();
