/*
  The map at real places of the world, from the live tiles (OpenFreeMap, the app's source): at each town or
  city of a GeoNames list, draws the streets (zoom 14) like MapSCII and Dotpath, and now and then the town
  (zoom 11), then checks the frame and its names - the tiles came, nothing failed or stuck, every line as wide
  as the screen, no NaN or "undefined", a map that isn't empty in a town, names that are text (no replacement
  characters, no control characters), and whether the town's own name is on its map. Tiles are kept in memory
  only (nothing on the disk), on several workers.

    node scripts/world-tiles.js cities15000.txt [count] [workers] [out.jsonl]

  The GeoNames file: https://download.geonames.org/export/dump/cities15000.zip
*/
'use strict';
const fs = require('fs');
const path = require('path');
const util = require('util');
const {Worker, isMainThread, parentPort, workerData} = require('worker_threads');

// eslint-disable-next-line no-control-regex
const stripAnsi = (s) => s.replace(/\x1b\[[0-9;]*m/g, '');
// a name compared loosely: lower case, without accents and punctuation
const loose = (s) => String(s).normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

if (!isMainThread) {
  const config = require('../src/config');
  config.persistDownloadedTiles = false;
  config.prefetch = false;
  config.language = 'en';
  config.maxConcurrentDownloads = 4;
  const TileSource = require('../src/TileSource');
  const Renderer = require('../src/Renderer');
  const stringWidth = require('string-width');
  const errors = [];
  console.error = (...args) => errors.push(args.map((a) => (a && a.stack) || util.format(a)).join(' ').slice(0, 300));
  process.on('unhandledRejection', (error) => errors.push(`unhandled: ${(error && error.stack) || error}`.slice(0, 300)));

  (async () => {
    const tileSource = new TileSource();
    await tileSource.init('https://tiles.openfreemap.org/planet');
    const style = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'styles', 'dark.json'), 'utf8'));
    const renderer = new Renderer({on() {}}, tileSource, style);
    let wake = () => null;
    tileSource.onTileLoaded = () => wake();
    const columns = 100;
    const rows = 30;
    renderer.setSize(columns * 2, rows * 4);

    // Draws a place until its tiles are in (at most 40 s), then once more from memory; the result and its problems
    const look = async (city, zoom) => {
      const problems = [];
      errors.length = 0;
      const began = Date.now();
      const center = {lat: city.lat, lon: city.lon};
      while (Date.now() - began < 40000) {
        await renderer.draw(center, zoom).catch((e) => errors.push(`draw: ${e && e.stack}`.slice(0, 300)));
        if (!renderer.pendingTiles()) break;
        await new Promise((resolve) => {
          wake = resolve;
          setTimeout(resolve, 500);
        });
      }
      const loadMs = Date.now() - began;
      if (renderer.pendingTiles()) problems.push(`stuck loading (${renderer.pendingTiles()} tiles after 40 s)`);
      const failed = renderer.failedTiles();
      if (failed.count) problems.push(`tiles failed: ${failed.count} (${failed.reason})`);
      renderer.previousLines = null;
      const t = process.hrtime.bigint();
      await renderer.draw(center, zoom).catch((e) => errors.push(`draw: ${e && e.stack}`.slice(0, 300)));
      const frameMs = Number(process.hrtime.bigint() - t) / 1e6;
      if (frameMs > 300) problems.push(`slow frame ${frameMs.toFixed(0)} ms`);
      const lines = renderer.canvas.frameLines();
      if (lines.length !== rows) problems.push(`${lines.length} lines, not ${rows}`);
      lines.forEach((line, i) => {
        const plain = stripAnsi(line);
        const width = stringWidth(plain);
        if (width !== columns) problems.push(`line ${i}: ${width} columns`);
        if (/\bNaN\b|\bundefined\b|\[object/.test(plain)) problems.push(`"NaN/undefined" on line ${i}: ${plain.trim().slice(0, 50)}`);
        // eslint-disable-next-line no-control-regex
        if (/[\u0000-\u001f\u007f-\u009f]/.test(plain)) problems.push(`control character on line ${i}`);
      });
      const names = renderer.labelBuffer.tree.all().map((item) => item.feature && item.feature.label).filter(Boolean);
      for (const name of names) {
        if (/\uFFFD|\bundefined\b|\bNaN\b|\[object/.test(name)) problems.push(`odd name: ${JSON.stringify(name).slice(0, 40)}`);
      }
      for (const e of errors) problems.push(`error: ${e}`);
      return {zoom, loadMs, frameMs: +frameMs.toFixed(1), filled: renderer.lastFrame ? +renderer.lastFrame.filled.toFixed(3) : null, names, problems};
    };

    for (const city of workerData.cities) {
      const result = {id: city.id, name: city.name, country: city.country, lat: city.lat, lon: city.lon, population: city.population, problems: []};
      try {
        const streets = await look(city, 14);
        result.streets = {loadMs: streets.loadMs, frameMs: streets.frameMs, filled: streets.filled, names: streets.names.length};
        result.problems.push(...streets.problems.map((p) => `z14 ${p}`));
        // a town's streets: something is drawn
        if (streets.filled !== null && streets.filled < 0.002 && !streets.problems.length) result.problems.push('z14 empty map in a town');
        // its own name on its map (now and then, a zoom further out)
        if (city.sample) {
          const town = await look(city, 11);
          result.problems.push(...town.problems.map((p) => `z11 ${p}`));
          const wanted = [city.name, city.ascii, ...city.alternates].map(loose).filter(Boolean);
          const shown = town.names.concat(streets.names).map(loose);
          result.ownName = shown.some((n) => wanted.some((w) => n === w || n.startsWith(`${w} `) || w.startsWith(`${n} `)));
          result.namesAt11 = town.names.slice(0, 12);
          // names in letters an English reader can't read, though the setting is English
          // eslint-disable-next-line no-control-regex
          result.nonLatin = town.names.filter((n) => /[^\u0000-\u02ff\u1e00-\u1eff\s\d\p{P}\p{S}]/u.test(n)).length;
        }
      } catch (error) {
        result.problems.push(`threw: ${error.stack}`.slice(0, 300));
      }
      parentPort.postMessage(result);
      // (memory: the tiles of the places done go)
      if (tileSource.cache && tileSource.cache.size > 300) tileSource.cache.clear();
    }
    parentPort.postMessage({done: true});
  })();
  return;
}

// ---- main: the towns, shared among the workers; one line per town; the sums ----
const [file, countArg, workersArg, outArg] = process.argv.slice(2);
const count = +(countArg || 100);
const workers = +(workersArg || 6);
const out = outArg ? fs.createWriteStream(outArg, {flags: 'a'}) : null;
let all = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => {
  const f = line.split('\t');
  return {id: +f[0], name: f[1], ascii: f[2], alternates: f[3] ? f[3].split(',').slice(0, 40) : [], lat: +f[4], lon: +f[5], country: f[8], population: +f[14]};
});
// (spread over the world: an even sample of the list when fewer are asked)
if (count < all.length) {
  const step = all.length / count;
  all = Array.from({length: count}, (_, i) => all[Math.floor(i * step)]);
}
all.forEach((city, i) => {
  city.sample = i % 4 === 0;
});
const started = Date.now();
const sums = {places: 0, withProblems: 0, problems: {}, ownName: [0, 0], nonLatin: 0, loadMs: [], frameMs: [], byCountry: {}};
let finished = 0;
for (let w = 0; w < workers; w++) {
  const cities = all.filter((_, i) => i % workers === w);
  const worker = new Worker(__filename, {workerData: {cities}});
  worker.on('message', (r) => {
    if (r.done) {
      if (++finished === workers) report();
      return;
    }
    sums.places++;
    if (out) out.write(JSON.stringify(r) + '\n');
    if (r.problems.length) {
      sums.withProblems++;
      const c = sums.byCountry[r.country] || (sums.byCountry[r.country] = {places: 0, problems: 0});
      c.problems++;
    }
    (sums.byCountry[r.country] || (sums.byCountry[r.country] = {places: 0, problems: 0})).places++;
    for (const p of r.problems) {
      const kind = p.replace(/\d+(\.\d+)?/g, '#').replace(/: .*/, '').slice(0, 60);
      const k = sums.problems[kind] || (sums.problems[kind] = {n: 0, examples: []});
      k.n++;
      if (k.examples.length < 4) k.examples.push(`${r.name} (${r.country}) ${r.lat},${r.lon}: ${p.slice(0, 160)}`);
    }
    if (r.ownName !== undefined) {
      sums.ownName[0] += r.ownName ? 1 : 0;
      sums.ownName[1]++;
      sums.nonLatin += r.nonLatin ? 1 : 0;
    }
    if (r.streets) {
      sums.loadMs.push(r.streets.loadMs);
      sums.frameMs.push(r.streets.frameMs);
    }
    if (sums.places % 500 === 0) console.log(`${sums.places} places, ${sums.withProblems} with problems, ${((Date.now() - started) / 60000).toFixed(1)} min`);
  });
  worker.on('error', (error) => console.error(`worker ${w}: ${error.stack}`));
}

function report() {
  const pct = (list, p) => {
    const s = list.slice().sort((a, b) => a - b);
    return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : null;
  };
  console.log(`\n${sums.places} towns in ${((Date.now() - started) / 60000).toFixed(1)} min: ${sums.withProblems} with problems`);
  console.log(`loading a town's streets: median ${pct(sums.loadMs, 0.5)} ms, 95% ${pct(sums.loadMs, 0.95)} ms; a frame: median ${pct(sums.frameMs, 0.5)} ms, 99% ${pct(sums.frameMs, 0.99)} ms`);
  console.log(`own name on the town's map (zoom 11): ${sums.ownName[0]} of ${sums.ownName[1]}; maps with names an English reader can't read: ${sums.nonLatin}`);
  for (const [kind, k] of Object.entries(sums.problems).sort((a, b) => b[1].n - a[1].n)) {
    console.log(`  ${String(k.n).padStart(7)}  ${kind}`);
    for (const e of k.examples.slice(0, 3)) console.log(`             ${e}`);
  }
  const worst = Object.entries(sums.byCountry).filter(([, c]) => c.places >= 10).map(([cc, c]) => [cc, c.problems / c.places, c.places]).sort((a, b) => b[1] - a[1]).slice(0, 10);
  console.log(`countries with the most problems: ${worst.map(([cc, share, n]) => `${cc} ${(share * 100).toFixed(0)}% of ${n}`).join(', ')}`);
  if (out) out.end();
}
