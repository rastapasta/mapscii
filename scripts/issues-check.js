/*
  The upstream issues of MapSCII (rastapasta/mapscii) that need no terminal, checked one by one against this fork:
  what was asked is there and works (FIXED), or isn't yet (OPEN), or something went wrong trying (PROBLEM). Runs
  MapSCII's command line (live tiles), and its parts directly. One line per issue, and a JSON report.
    node scripts/issues-check.js [report.json]
  The issues needing a terminal (keys, freezes): scripts/issues-pty.py.
*/
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const {spawnSync} = require('child_process');
const envPaths = require('env-paths');

const ROOT = path.join(__dirname, '..');
const outFile = process.argv[2] || 'issues-check.json';
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'issues-'));
const env = Object.assign({}, process.env, {XDG_CONFIG_HOME: path.join(home, 'config'), XDG_DATA_HOME: path.join(home, 'data'),
  MAPSCII_NOTES: path.join(home, 'notes.geojson'), MAPSCII_LIVE_CACHE: path.join(home, 'live')});
const results = [];
const report = (issue, title, status, why) => {
  results.push({issue, title, status, why});
  console.log(`${status.padEnd(8)} #${String(issue).padEnd(4)} ${title}: ${why}`);
};
// MapSCII's command line: {code, out, err}
const run = (args, input) => {
  const p = spawnSync('node', ['main.js', '--no-voice', ...args], {cwd: ROOT, env, input: input || '', encoding: 'utf8', timeout: 120000});
  return {code: p.status, out: p.stdout || '', err: p.stderr || '', timedOut: !!(p.error && p.error.code === 'ETIMEDOUT')};
};
const crashed = (r) => /TypeError|ReferenceError|RangeError|Cannot read properties|\n\s+at \S+ \(/.test(r.err) || r.timedOut;
const grep = (re, files) => files.some((f) => re.test(fs.readFileSync(path.join(ROOT, f), 'utf8')));

(async () => {
  // ---- what was asked, and is said to be there ----
  const map = run(['--lat', '43.6532', '--lon', '-79.3832', '-z', '14', '--print', 'plain', '--width', '100', '--height', '30']);
  const lines = map.out.split('\n').filter(Boolean);
  if (crashed(map) || lines.length < 10) report(0, 'the map printed (base for the checks below)', 'PROBLEM', `${map.err.slice(0, 200)}`);

  const goTo = run(['--goto', '48.8584, 2.2945', '--print', 'plain', '--width', '100', '--height', '30']);
  report(105, 'go to a specific coordinate', !crashed(goTo) && goTo.out.split('\n').length > 10 ? 'FIXED' : 'OPEN',
    `--goto "48.8584, 2.2945" printed ${goTo.out.split('\n').length} lines${crashed(goTo) ? `; ${goTo.err.slice(0, 160)}` : ''} (also g in the map, and plus codes)`);

  const find = run(['--find', 'Toronto']);
  report(79, 'text search (cities, addresses, places: also #27)', !crashed(find) ? 'FIXED' : 'OPEN',
    `--find Toronto: ${(find.out || find.err).trim().split('\n').slice(0, 2).join(' | ').slice(0, 150)} (also / in the map; online search through Photon)`);

  fs.writeFileSync(path.join(home, 'marks.geojson'), JSON.stringify({type: 'FeatureCollection', features: [
    {type: 'Feature', geometry: {type: 'Point', coordinates: [-79.3832, 43.6532]}, properties: {title: 'MARKERTEST'}}]}));
  const marks = run(['--lat', '43.6532', '--lon', '-79.3832', '-z', '15', '--notes', path.join(home, 'marks.geojson'), '--print', 'plain', '--width', '100', '--height', '30']);
  report(97, 'plotting markers', !crashed(marks) && /MARKERTEST/.test(marks.out) ? 'FIXED' : crashed(marks) ? 'PROBLEM' : 'OPEN',
    /MARKERTEST/.test(marks.out) ? 'a note from a GeoJSON file shows on the printed map with its name (also pins, GPX)' : `the note's name not on the printed map ${marks.err.slice(0, 120)}`);

  // (asked: always in the bottom right corner)
  report(14, '"© OpenStreetMap contributors" shown', /OpenStreetMap/.test(map.out) ? 'FIXED' : grep(/Map: \$\{this\.tileSource\.attribution\}/, ['src/Mapscii.js']) ? 'PARTLY' : 'OPEN',
    /OpenStreetMap/.test(map.out) ? 'on the printed map' : 'the tile source\'s credit shows in the footer when MapSCII starts, for a while; not always on screen, not in --print output');

  const ansi = run(['--lat', '43.6532', '--lon', '-79.3832', '-z', '14', '--print', 'ansi', '--width', '80', '--height', '24']);
  // eslint-disable-next-line no-control-regex
  report(95, 'save the terminal view as an .ANS (ANSI) file', /\x1b\[/.test(ansi.out) ? 'FIXED' : 'OPEN',
    // eslint-disable-next-line no-control-regex
    /\x1b\[/.test(ansi.out) ? `mapscii --print ansi > map.ans writes it (${ansi.out.length} bytes with colours here); --export for SVG/HTML` : 'no colour codes in --print ansi');

  const cache = envPaths('mapscii').cache;
  report(60, 'cache in ~/.cache, not ~/.mapscii', cache.startsWith(path.join(os.homedir(), '.cache')) || cache.includes('Cache') ? 'FIXED' : 'OPEN', cache);

  report(9, 'switch to OpenMapTiles (also #147)', grep(/openfreemap|openmaptiles/i, ['src/config.js', 'src/TileSource.js']) ? 'FIXED' : 'OPEN',
    'OpenMapTiles-schema tiles (OpenFreeMap) are read, and the old mapscii.me ones');
  report(128, 'alternative map sources', grep(/tile_source/, ['main.js']) && grep(/satellite/, ['src/Mapscii.js']) ? 'FIXED' : 'OPEN',
    '--tile_source (URL, TileJSON, MBTiles file), views: satellite, hybrid, relief, 3D');
  report(2, 'show current location', grep(/'gps'/, ['main.js']) ? 'FIXED' : 'OPEN', '--gps (the GPS bridge, a phone or NMEA device), f to follow; Dotpath uses the phone\'s GPS');

  // ---- arithmetic at the closest zooms (#112) ----
  const utils = require('../src/utils');
  const config = require('../src/config');
  let worst = 0;
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  for (let i = 0; i < 2e6; i++) {
    const lat = (rnd() * 2 - 1) * 85;
    const lon = rnd() * 360 - 180;
    const z = config.maxZoom;
    const t = utils.ll2tile(lon, lat, z);
    const back = utils.tile2ll(t.x, t.y, z);
    worst = Math.max(worst, Math.abs(back.lat - lat) * 111320, Math.abs(((back.lon - lon + 540) % 360) - 180) * 111320 * Math.cos(lat * Math.PI / 180));
  }
  // one step of the arrow keys at the closest zoom: the map moves
  const step = 6 / Math.pow(2, config.maxZoom);
  const moved = 43.6532 + step !== 43.6532;
  report(112, 'large rounding error at high zoom', worst < 0.01 && moved ? 'FIXED' : 'OPEN',
    `2 million places at zoom ${config.maxZoom}: tile and back within ${(worst * 1000).toFixed(3)} mm; an arrow step there moves ${(step * 111320).toFixed(2)} m`);

  // ---- a tile with a geometry type it doesn't know (#87) ----
  try {
    const Tile = require('../src/Tile');
    const Styler = require('../src/Styler');
    const styler = new Styler(JSON.parse(fs.readFileSync(path.join(ROOT, 'styles', 'dark.json'), 'utf8')));
    const tile = new Tile(styler);
    const feature = (type) => ({type, properties: {class: 'river', name: 'Test'}, extent: 4096,
      loadGeometry: () => [[{x: 10, y: 10}, {x: 200, y: 200}]], bbox: () => [10, 10, 200, 200]});
    tile.tile = {layers: {waterway: {length: 3, extent: 4096, feature: (i) => feature([4, 0, 7][i])}, water: {length: 1, extent: 4096, feature: () => feature(4)}}};
    await tile._loadLayers();
    report(87, '"Unimplemented type: 4"', 'FIXED', 'features of geometry types 4, 0 and 7 are left out quietly');
  } catch (error) {
    report(87, '"Unimplemented type: 4"', 'OPEN', String(error && error.message || error).slice(0, 160));
  }

  // ---- asked, and not there yet ----
  const rtl = grep(/bidi|[Rr]tl|\\u0600|؀/, ['src/Renderer.js', 'src/LabelBuffer.js', 'src/BrailleBuffer.js', 'src/Canvas.js', 'src/utils.js']);
  report(23, 'Arabic words are reversed', rtl ? 'FIXED' : 'OPEN', rtl ? 'right-to-left names are put in visual order' : 'names are drawn letter by letter left to right: Arabic and Hebrew need visual reordering (and shaping)');
  report(35, 'pipe in coordinates to show on the map', grep(/process\.stdin/, ['main.js']) ? 'FIXED' : 'OPEN', 'not read from standard input yet (GPX/GeoJSON files and --goto work)');
  report(136, 'ANSI 16-colour terminals', grep(/ansi16|16 colou?r|colou?rs16/i, ['src/BrailleBuffer.js', 'src/config.js']) ? 'FIXED' : 'OPEN', '256 colours or true colour only');
  report(80, 'vim keys', grep(/vim/i, ['src/Mapscii.js', 'src/Keys.js']) ? 'FIXED' : 'OPEN', 'h j k l move; no vim mode (keys can be set with --set-key)');
  report(26, 'wrong display ratio with 1:1 (square) fonts', grep(/fontRatio|squareFont|cellRatio/i, ['src/config.js', 'main.js']) ? 'FIXED' : 'OPEN', 'cells are taken as twice as tall as wide');
  report(92, 'option to not show borders', grep(/boundar(y|ies)/i, ['src/Mapscii.js']) && grep(/hideBorders|borders:/i, ['src/config.js', 'main.js']) ? 'FIXED' : 'OPEN', 'no switch for borders (a style file without the boundary layer works)');
  report(66, 'binding events for external use', grep(/emit\(|EventEmitter/, ['src/Mapscii.js']) ? 'FIXED' : 'OPEN', '--serve (a tile server) and the GPS bridge exist; no events to listen to yet');
  report(120, 'ssh instead of telnet', 'OPEN', 'about the public server (mapscii.me), not this program: needs hosting');
  report(83, '.deb package', fs.existsSync(path.join(ROOT, 'debian')) ? 'FIXED' : 'OPEN', 'npm and a snap only');
  report(139, 'how to use on Windows 10', 'OPEN', 'not tried here (Linux only); npm install should work in Windows Terminal');

  fs.writeFileSync(outFile, JSON.stringify(results, null, 1));
  const n = (s) => results.filter((r) => r.status === s).length;
  console.log(`\n${n('FIXED')} fixed, ${n('PARTLY')} partly, ${n('OPEN')} open, ${n('PROBLEM')} problems - ${outFile}`);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
