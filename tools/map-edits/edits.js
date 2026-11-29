#!/usr/bin/env node
// mapscii-edits: places and roads people add to the map where its data lacks them. See README.md.
'use strict';
const fs = require('fs');
const path = require('path');
const envPaths = require('env-paths');
const MapEdits = require('../../src/MapEdits');
const Gpx = require('../../src/Gpx');
const resolvePlace = require('../../src/resolvePlace');
const SavedPlaces = require('../../src/SavedPlaces');

const paths = envPaths('mapscii');

// Stops with a message
function fail(message) {
  console.error(message);
  process.exit(1);
}

// Runs a command, showing its errors as a message, not a stack trace
const run = (handler) => (argv) => {
  try {
    handler(argv);
  } catch (error) {
    fail(error.message);
  }
};

const edits = () => new MapEdits(process.env.MAPSCII_EDITS || path.join(paths.data, 'map-additions.geojson'));

require('yargs')
  .usage('Usage: $0 <command>')
  .command('add-place <name>', 'Add a place the map lacks', (y) => y
    .option('at', {describe: 'Where: coordinates, a plus code or a saved place', type: 'string', demandOption: true})
    .option('kind', {describe: 'What it is: pharmacy, fuel, bank, hospital, market, food, hotel, school...', type: 'string', default: ''})
    .option('by', {describe: 'Who adds it', type: 'string', default: ''}), run((argv) => {
    const place = resolvePlace(argv.at, {savedPlaces: new SavedPlaces(path.join(paths.config, 'places.txt'))});
    const edit = edits().addPlace({lat: place.lat, lon: place.lon, name: argv.name, category: argv.kind || argv.name, by: argv.by});
    console.log(`Added ${edit.name}${edit.category ? ` (${edit.category})` : ''} (${edit.id})`);
  }))
  .command('add-road <gpx>', 'Add a road the map lacks, along a recorded track (GPX)', (y) => y
    .option('name', {type: 'string', default: ''})
    .option('class', {describe: 'street, path, service, secondary or primary', type: 'string', default: 'street'})
    .option('by', {type: 'string', default: ''}), run((argv) => {
    const tracks = Gpx.parse(fs.readFileSync(argv.gpx, 'utf8')).tracks;
    if (!tracks.length) throw new Error(`${argv.gpx} has no track`);
    for (const track of tracks) {
      const edit = edits().addRoad({points: track.points, name: argv.name || track.name || '', cls: argv.class, by: argv.by});
      console.log(`Added a road of ${Gpx.length(edit.points).toFixed(2)} km (${edit.id})`);
    }
  }))
  .command('list', 'List the additions', () => null, run(() => {
    const list = edits().list();
    for (const e of list) {
      console.log(`${e.id.slice(0, 10)}  ${e.type === 'place' ? `✚ ${e.name}${e.category ? ` (${e.category})` : ''}  ${e.lat}, ${e.lon}` : `road ${e.name || ''} ${Gpx.length(e.points).toFixed(2)} km`}${e.confirmed ? `  ✓${e.confirmed}` : ''}${e.wrong ? `  ✗${e.wrong}` : ''}`);
    }
    console.log(`${list.length} addition${list.length === 1 ? '' : 's'} (${edits().file})`);
  }))
  .command('confirm <id>', 'Say an addition is right', () => null, run((argv) => console.log(`Confirmed ${edits().confirm(argv.id).name || argv.id}`)))
  .command('wrong <id>', 'Say an addition is wrong (two such votes hide it)', () => null, run((argv) => console.log(`Marked ${edits().wrong(argv.id).name || argv.id} wrong`)))
  .command('remove <id>', 'Remove an addition', () => null, run((argv) => console.log(`Removed ${edits().remove(argv.id).name || argv.id}`)))
  .command('export [file]', 'Write the additions as GeoJSON, to share', () => null, run((argv) => {
    const text = JSON.stringify(MapEdits.toGeoJSON(edits().list()), null, 1) + '\n';
    if (argv.file) fs.writeFileSync(argv.file, text);
    else process.stdout.write(text);
  }))
  .command('import <file>', 'Add the additions of a GeoJSON file (from another person)', () => null, run((argv) => {
    const added = edits().merge(MapEdits.fromGeoJSON(JSON.parse(fs.readFileSync(argv.file, 'utf8'))));
    console.log(`${added} new addition${added === 1 ? '' : 's'}`);
  }))
  .demandCommand(1)
  .strict()
  .help()
  .parse();
