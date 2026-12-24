#!/usr/bin/env node
// mapscii-route: offline directions along the map's roads. See README.md.
'use strict';
const fs = require('fs');
const path = require('path');
const envPaths = require('env-paths');
const TileSource = require('../../src/TileSource');
const DataMeter = require('../../src/DataMeter');
const Router = require('../../src/Router');
const PlaceIndex = require('../../src/PlaceIndex');
const SavedPlaces = require('../../src/SavedPlaces');
const resolvePlace = require('../../src/resolvePlace');
const config = require('../../src/config');

const paths = envPaths('mapscii');
TileSource.meter.file = path.join(paths.data, 'usage.json');
process.on('exit', () => TileSource.meter.save());

const argv = require('yargs')
  .usage('Usage: $0 <from> [stops...] <to> [--by car|moto|bike|foot]\n\nPlaces: coordinates, plus codes, saved places or names of places in the maps seen.')
  .demandCommand(2, 'Give where from and where to, e.g.: route "Office" "Alexanderplatz" --by foot')
  .option('by', {choices: ['car', 'moto', 'bike', 'foot'], default: 'car'})
  .option('prefer', {describe: 'The fastest or the shortest way', choices: ['fastest', 'shortest'], default: 'fastest'})
  .option('alternatives', {describe: 'Also show up to this many other ways', type: 'number', default: 0})
  .option('fuel-price', {describe: 'The price of a litre of fuel, for the cost of the trip', type: 'number'})
  .option('currency', {describe: 'The currency of --fuel-price', type: 'string', default: ''})
  .option('offline', {describe: 'Use only the tiles already on this computer', type: 'boolean'})
  .option('gpx', {describe: 'Also write the route as a GPX file', type: 'string'})
  .option('tile_source', {describe: 'The tile source (mapscii, openfreemap, a URL or a map pack)', type: 'string', default: config.source})
  .strict()
  .help()
  .argv;

// Stops with a message
function fail(message) {
  console.error(message);
  process.exit(1);
}

// Plans the route and prints the directions, or writes them as GPX
async function main() {
  let placeIndex = null;
  try {
    placeIndex = new PlaceIndex(path.join(paths.data, 'places.sqlite'));
  } catch (error) {
    void 0;
  }
  const savedPlaces = new SavedPlaces(path.join(paths.config, 'places.txt'));
  const place = (text) => {
    try {
      return resolvePlace(text, {savedPlaces, placeIndex});
    } catch (error) {
      return fail(`${text}: ${error.message}`);
    }
  };
  const texts = argv._.map(String);
  const fromText = texts[0];
  const toText = texts[texts.length - 1];
  const stops = texts.map((text) => Object.assign({name: text}, place(text)));
  const a = stops[0];
  const b = stops[stops.length - 1];
  const Reports = require('../../src/Reports');
  let avoid = [];
  try {
    avoid = new Reports(process.env.MAPSCII_REPORTS || path.join(paths.data, 'reports.geojson')).avoid(argv.by);
  } catch (error) {
    avoid = [];
  }
  const tileSource = new TileSource();
  await tileSource.init(argv.tile_source);
  const result = await new Router(tileSource).route(a, b, {
    mode: argv.by, prefer: argv.prefer, via: stops.slice(1, -1), avoid, roads: new (require('../../src/MapEdits'))(process.env.MAPSCII_EDITS || path.join(paths.data, 'map-additions.geojson')).roads(), alternatives: Math.max(0, Math.min(3, argv.alternatives)), download: !argv.offline,
    onProgress: (done, total) => process.stderr.write(`\r\x1b[Kreading the roads: ${done}/${total} tiles`),
  }).catch((error) => fail(`\r\x1b[K${error.message}`));
  process.stderr.write('\r\x1b[K');
  await tileSource.flushWrites();
  const Trip = require('../../src/Trip');
  const money = {fuelPrice: argv['fuel-price'], currency: argv.currency};
  console.log(`${a.name || fromText} to ${b.name || toText}: ${Trip.summary(result, money)}`);
  result.steps.forEach((step, i) => console.log(`${String(i + 1).padStart(3)}. ${step.text}`));
  result.alternatives.forEach((other, i) => console.log(`Other way ${i + 1}: ${Trip.summary(other, money)} (${other.minutes >= result.minutes ? '+' : ''}${Math.round(other.minutes - result.minutes)} min)`));
  const trust = Trip.confidence(result, {source: tileSource.tileUrl || argv.tile_source});
  console.log(`Confidence: ${trust.level} (${trust.why}).${avoid.length ? ` ${avoid.length} road report${avoid.length === 1 ? ' was' : 's were'} taken into account.` : ''}`);
  console.log(result.note + (result.missing ? ` ${result.missing} of the ${result.tiles} map tiles were missing.` : ''));
  if (TileSource.meter.sessionBytes()) console.log(`(${DataMeter.format(TileSource.meter.sessionBytes())} downloaded)`);
  if (argv.gpx) {
    const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;');
    const points = result.points.map((p) => `<rtept lat="${+p.lat.toFixed(6)}" lon="${+p.lon.toFixed(6)}"/>`).join('\n');
    fs.writeFileSync(argv.gpx, `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="MapSCII" xmlns="http://www.topografix.com/GPX/1/1">\n<rte><name>${esc(`${fromText} to ${toText}`)}</name>\n${points}\n</rte>\n</gpx>\n`);
    console.log(`Wrote ${argv.gpx}`);
  }
  process.exit(0);
}

main().catch((error) => fail(error.message));
