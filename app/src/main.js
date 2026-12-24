// Dotpath: MapSCII's maps on a touch screen, in the terminal look or a sharp drawn one.
'use strict';
const config = require('../../src/config');
const utils = require('../../src/utils');
const Renderer = require('../../src/Renderer');
const RasterSource = require('../../src/RasterSource');
const SvgMap = require('../../src/SvgMap');
const PlusCode = require('../../src/PlusCode');
const resolvePlace = require('../../src/resolvePlace');
const PlaceIndex = require('../../src/PlaceIndex');
const AppTileSource = require('./AppTileSource');
const CellPainter = require('./CellPainter');
const darkStyle = require('../../styles/dark.json');
// the light theme's and the sharp look's colours: green woods and parks, blue water, coloured roads
const lightStyle = require('../../styles/light.json');
// the amber theme: a terminal's amber glow
const amberStyle = require('../../styles/amber.json');
const Terrain3D = require('../../src/Terrain3D');
const Router = require('../../src/Router');
const Navigator = require('../../src/Navigator');
const Guidance = require('../../src/Guidance');
const AppPlaceIndex = require('./AppPlaceIndex');
const {makeLayers} = require('./AppLayers');
const Weather = require('../../src/layers/Weather');
const AppNotes = require('./AppNotes');
const AppTrack = require('./AppTrack');
const Gpx = require('../../src/Gpx');
const Net = require('../../src/Net');
const AppFiles = require('./AppFiles');
const GroupLink = require('./GroupLink');
const Calls = require('./Calls');
const DialCodes = require('./DialCodes');
const EmojiCatalog = require('./EmojiCatalog');
const AppArchives = require('./AppArchives');
const Exif = require('./Exif');
const FieldNotes = require('../../src/FieldNotes');
const Phrases = require('../../src/Phrases');
const Trip = require('../../src/Trip');
const Share = require('../../src/Share');
const Reports = require('../../src/Reports');
const AppReports = require('./AppReports');
const AppPlaces = require('./AppPlaces');
const AppMapEdits = require('./AppMapEdits');
const MapEdits = require('../../src/MapEdits');

// a character cell in CSS pixels (terminal cells are about 1:2)
const CELL_W = 8;
const CELL_H = 16;
// one Braille dot is 4 CSS pixels
const WORLD_CSS = 256 * 4;
// (below 0: the whole earth fits a phone's screen)
const MIN_ZOOM = -2;
const MAX_ZOOM = 18;
// the views offered (the 3D view's code stays, for a better 3D later: VIEWS_ALL)
const VIEWS_ALL = [['map', 'Map'], ['satellite', 'Satellite'], ['hybrid', 'Hybrid'], ['relief', 'Relief'], ['3d', '3D']];
const VIEWS = VIEWS_ALL.filter(([view]) => view !== '3d');
const MAP_CREDIT = '© OpenMapTiles © OpenStreetMap contributors';

const params = new URLSearchParams(location.search);
// ?local: tiles and pictures from the local test server
const local = params.has('local');

config.prefetch = false;
config.useBraille = true;

// The element with this id
const $ = (id) => document.getElementById(id);
// the languages names on the map can be shown in (where the map data has them; else English, else in Latin letters)
const NAME_LANGUAGES = [['en', 'English'], ['local', 'As written there'], ['fr', 'Français'], ['es', 'Español'], ['pt', 'Português'], ['de', 'Deutsch'],
  ['it', 'Italiano'], ['nl', 'Nederlands'], ['sw', 'Kiswahili'], ['ar', 'العربية'], ['ru', 'Русский'], ['tr', 'Türkçe'], ['hi', 'हिन्दी'],
  ['zh', '中文'], ['ja', '日本語'], ['ko', '한국어']];
// the first start: the whole earth, as wide as the screen (then the person zooms to where they are, or searches)
const EARTH_ZOOM = Math.max(MIN_ZOOM, Math.min(2, Math.log2(Math.max(320, window.innerWidth || 390) / WORLD_CSS)));
const DEFAULTS = {lat: 20, lon: 10, zoom: EARTH_ZOOM, view: 'map', look: 'terminal', heading: 0, photo: false, mode: 'car', voice: true,
  prefer: 'fastest', language: 'en', theme: 'dark', saver: false, side: false, labels: 'balanced', voiceName: '', names: 'en', sharing: false,
  marker: 'pin'};
const state = checked(Object.assign({}, DEFAULTS, loadState(), fromAddress()));
config.language = state.names;

// damaged saved settings or odd link values fall back to the default
function checked(s) {
  const out = Object.assign({}, DEFAULTS);
  const num = (v) => typeof v === 'number' && Number.isFinite(v);
  if (num(s.lat)) out.lat = Math.max(-85, Math.min(85, s.lat));
  if (num(s.lon)) out.lon = ((s.lon + 180) % 360 + 360) % 360 - 180;
  if (num(s.zoom)) out.zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, s.zoom));
  if (num(s.heading)) out.heading = ((Math.round(s.heading) % 360) + 360) % 360;
  if (VIEWS.some(([v]) => v === s.view)) out.view = s.view;
  if (s.look === 'terminal' || s.look === 'sharp') out.look = s.look;
  if (['car', 'moto', 'bike', 'foot'].includes(s.mode)) out.mode = s.mode;
  if (s.prefer === 'fastest' || s.prefer === 'shortest') out.prefer = s.prefer;
  if (Phrases.LANGUAGES[s.language]) out.language = s.language;
  if (['dark', 'light', 'amber', 'auto'].includes(s.theme)) out.theme = s.theme;
  if (NAME_LANGUAGES.some(([code]) => code === s.names)) out.names = s.names;
  // (settings kept before themes: day colours on or off)
  else if (typeof s.day === 'boolean') out.theme = s.day ? 'light' : 'dark';
  if (typeof s.saver === 'boolean') out.saver = s.saver;
  if (typeof s.side === 'boolean') out.side = s.side;
  if (typeof s.sharing === 'boolean') out.sharing = s.sharing;
  if (['few', 'balanced', 'all'].includes(s.labels)) out.labels = s.labels;
  if (typeof s.voiceName === 'string') out.voiceName = s.voiceName.slice(0, 200);
  if (typeof s.photo === 'boolean') out.photo = s.photo;
  if (typeof s.voice === 'boolean') out.voice = s.voice;
  if (['pin', 'chat', 'dot'].includes(s.marker)) out.marker = s.marker;
  return out;
}

// The place and settings in the address of a shared link
function fromAddress() {
  const out = {};
  for (const key of ['lat', 'lon', 'zoom', 'heading']) {
    const value = parseFloat(params.get(key));
    if (Number.isFinite(value)) out[key] = value;
  }
  if (VIEWS.some(([v]) => v === params.get('view'))) out.view = params.get('view');
  if (['terminal', 'sharp'].includes(params.get('look'))) out.look = params.get('look');
  return out;
}
let me = null;
let follow = false;
let messageTimer = null;

const TILEJSON = local ? 'local/tilejson.json' : 'https://tiles.openfreemap.org/planet';
const tileSource = new AppTileSource({tilejson: TILEJSON});
// the sharp look reads the same cached bytes with another style, as its own source
const sharpSource = new AppTileSource({tilejson: TILEJSON, maxTiles: 80, memoryMB: 60});
const renderer = new Renderer({on() {}}, tileSource, darkStyle);
const rasters = {
  imagery: new RasterSource('imagery', {onLoad: () => requestDraw()}),
  terrain: new RasterSource('terrain', {onLoad: () => requestDraw()}),
};
if (local) {
  rasters.imagery.url = 'local/pictures/imagery/{z}/{x}-{y}.jpg';
  rasters.terrain.url = 'local/pictures/terrain/{z}/{x}-{y}.png';
}
// pictures are rendered PICTURE_LEVELS zoom levels finer than the cells, then smoothed
const PICTURE_LEVELS = 2;
const pictures = new Renderer({on() {}}, {useStyler() {}}, darkStyle);
renderer.skipPictures = true;
tileSource.onTileLoaded = () => requestDraw();
sharpSource.onTileLoaded = () => requestDraw();
const placeIndex = new AppPlaceIndex();
tileSource.onTileParsed = (z, x, y, tile) => placeIndex.addTile(z, x, y, tile);
const layers = makeLayers(() => {
  requestDraw();
  if (!$('panel').hidden || !$('layers').hidden) updatePanelLayers();
  renderWeatherCard();
});
const notes = new AppNotes();
const track = new AppTrack();
const reports = new AppReports();
const mapEdits = new AppMapEdits();
const places = new AppPlaces();
let opened = loadOpened();

// What is drawn over the map: files, notes, the track, the route and the layers
function overlays() {
  const list = [];
  for (const file of opened) list.push({lines: file.lines, points: file.points, color: '#ff8fb1', marker: '◆'});
  if (track.points.length > 1) list.push({lines: [track.points], color: '#f5a623'});
  list.push(...layers.overlays());
  list.push(...reports.overlays(), ...mapEdits.overlays());
  return list;
}

// The view, as the layers want it (see LayerManager.setView)
function layerView() {
  const box = $('map').getBoundingClientRect();
  const c = utils.ll2tile(state.lon, state.lat, 0);
  const corner = (dx, dy) => {
    const y = Math.max(0, Math.min(1, c.y + dy / scale()));
    return {lat: Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180 / Math.PI, lon: (c.x + dx / scale()) * 360 - 180};
  };
  const nw = corner(-box.width / 2, -box.height / 2);
  const se = corner(box.width / 2, box.height / 2);
  return {center: {lat: state.lat, lon: state.lon}, zoom: state.zoom, width: Math.round(box.width / 4), height: Math.round(box.height / 4),
    bounds: {north: nw.lat, west: nw.lon, south: se.lat, east: se.lon}};
}

// ---- drawing ----

const cells = $('cells');
const sharp = $('sharp');
let dirty = true;
let drawing = false;
let size = null;

// Draws with the next screen refresh, combining many requests into one frame
function requestDraw() {
  dirty = true;
  if (!drawing && !document.hidden) schedule(drawNow);
}

// a hidden tab or some embedded browsers have no animation frames
function schedule(fn) {
  let done = false;
  const run = () => {
    if (done) return;
    done = true;
    fn();
  };
  requestAnimationFrame(run);
  setTimeout(run, 50);
}

const debug = params.has('debug') ? {draws: 0, step: 'start', error: ''} : null;

// Draws the map in the current look and view
async function drawNow() {
  if (debug) debug.draws++;
  if (drawing || !dirty) return;
  dirty = false;
  drawing = true;
  try {
    if (state.look === 'sharp' && state.view === 'map') await drawSharp();
    else await drawCells();
  } catch (error) {
    if (error) console.error(error);
    if (debug) debug.error = String((error && error.stack) || error).slice(0, 200);
  } finally {
    drawing = false;
    drawOverlay();
    updateBar();
    if (dirty) schedule(drawNow);
  }
}

// The renderer's markers: none, the overlay canvas draws them
function markers() {
  return [];
}

// Draws the position, the route and the destination over the map
function drawOverlay() {
  const overlay = $('overlay');
  const box = $('map').getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  overlay.width = Math.round(box.width * dpr);
  overlay.height = Math.round(box.height * dpr);
  overlay.style.width = `${box.width}px`;
  overlay.style.height = `${box.height}px`;
  const ctx = overlay.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, box.width, box.height);
  if (state.view === '3d') return;
  const c = utils.ll2tile(state.lon, state.lat, 0);
  // the short way round, near the date line
  const toScreen = (place) => {
    const p = utils.ll2tile(place.lon, place.lat, 0);
    return [box.width / 2 + (((p.x - c.x + 1.5) % 1) - 0.5) * scale(), box.height / 2 + (p.y - c.y) * scale()];
  };
  const line = nav ? (me && !startPin ? nav.remaining() : nav.route ? nav.route.points : []) : [];
  if (line.length > 1) {
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    // the route: bold magenta on a white edge, a colour no map feature has
    for (const [width, colour] of [[11, '#ffffff'], [7, '#d6007f']]) {
      ctx.lineWidth = width;
      ctx.strokeStyle = colour;
      ctx.beginPath();
      line.forEach((place, i) => {
        const [px, py] = toScreen(place);
        if (i) ctx.lineTo(px, py);
        else ctx.moveTo(px, py);
      });
      ctx.stroke();
    }
  }
  if (startPin) {
    const [px, py] = toScreen(startPin);
    ctx.fillStyle = '#2e7d32';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(px, py, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  if (dest) {
    const [px, py] = toScreen(dest);
    ctx.fillStyle = '#e53935';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(px, py - 22, 10, Math.PI * 0.85, Math.PI * 2.15);
    ctx.lineTo(px, py);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(px, py - 22, 3.5, 0, Math.PI * 2);
    ctx.fill();
  }
  drawArchiveTrack(ctx, toScreen);
  drawGroupRoutes(ctx, toScreen);
  drawMarks(toScreen, box);
  if (!me) return;
  // on the route, the dot sits on the road (GPS fixes wander a few metres off it)
  const [x, y] = toScreen((nav && nav.state && nav.state.snapped) || me);
  const metresPerPixel = 40075016.7 * Math.cos(me.lat * Math.PI / 180) / scale();
  const ring = Math.min(2000, (me.accuracy || 0) / metresPerPixel);
  if (ring > 10) {
    ctx.fillStyle = 'rgba(66, 133, 244, 0.15)';
    ctx.strokeStyle = 'rgba(66, 133, 244, 0.5)';
    ctx.beginPath();
    ctx.arc(x, y, ring, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  // the heading: a wedge pointing where you go
  if (Number.isFinite(me.heading)) {
    const a = (me.heading - 90) * Math.PI / 180;
    ctx.fillStyle = 'rgba(66, 133, 244, 0.35)';
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.arc(x, y, 30, a - 0.45, a + 0.45);
    ctx.closePath();
    ctx.fill();
  }
  drawMe(ctx, x, y, state.marker);
}

// Your position: a red location pin, a red chat pin (a speech bubble pointing at the spot) or a blue dot; the
// pins stand on the spot, with a small dot under them
function drawMe(ctx, x, y, kind) {
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 3;
  if (kind === 'dot') {
    ctx.fillStyle = '#4285f4';
    ctx.beginPath();
    ctx.arc(x, y, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    return;
  }
  ctx.fillStyle = '#4285f4';
  ctx.beginPath();
  ctx.arc(x, y, 4, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.fillStyle = '#e53935';
  ctx.beginPath();
  if (kind === 'chat') {
    // a rounded box with a tail down to the spot
    const w = 30, h = 24, top = y - 40, left = x - w / 2, r = 7;
    ctx.moveTo(left + r, top);
    ctx.arcTo(left + w, top, left + w, top + h, r);
    ctx.arcTo(left + w, top + h, left, top + h, r);
    ctx.lineTo(x + 5, top + h);
    ctx.lineTo(x, y - 4);
    ctx.lineTo(x - 5, top + h);
    ctx.arcTo(left, top + h, left, top, r);
    ctx.arcTo(left, top, left + w, top, r);
  } else {
    ctx.arc(x, y - 30, 13, Math.PI * 0.8, Math.PI * 2.2);
    ctx.lineTo(x, y - 4);
  }
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  // a person in white: a head and shoulders
  const cy = kind === 'chat' ? y - 28 : y - 30;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(x, cy - 3.5, 3.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x, cy + 6, 6, Math.PI, 0);
  ctx.fill();
}

// Draws the terminal look: MapSCII's cells, and the view's picture under them
async function drawCells() {
  const box = $('map').getBoundingClientRect();
  const columns = Math.max(4, Math.floor(box.width / CELL_W));
  const rows = Math.max(2, Math.floor(box.height / CELL_H));
  if (!size || size.columns !== columns || size.rows !== rows) {
    size = {columns, rows};
    renderer.setSize(columns * 2, rows * 4);
  }
  renderer.setView(state.view, rasters);
  renderer.heading = state.heading;
  renderer.photo3d = state.photo;
  layers.setView(layerView());
  renderer.setOverlays(overlays());
  const center = {lat: state.lat, lon: state.lon};
  if (state.view !== '3d') await renderer.draw(center, state.zoom, markers());
  const dpr = window.devicePixelRatio || 1;
  cells.width = Math.round(columns * CELL_W * dpr);
  cells.height = Math.round(rows * CELL_H * dpr);
  cells.style.width = `${columns * CELL_W}px`;
  cells.style.height = `${rows * CELL_H}px`;
  cells.style.left = `${(box.width - columns * CELL_W) / 2}px`;
  cells.style.top = `${(box.height - rows * CELL_H) / 2}px`;
  const ctx = cells.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const background = (renderer.styler.styleById.background || {paint: {}}).paint['background-color'] || '#000000';
  if (state.view === 'map') {
    CellPainter.paint(ctx, renderer.canvas.buffer, {cellW: CELL_W, cellH: CELL_H, background});
  } else {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, columns * CELL_W, rows * CELL_H);
    drawPicture(center, columns, rows);
    CellPainter.paintPicture(ctx, pictures.canvas.buffer, columns * CELL_W, rows * CELL_H);
    if (state.view !== '3d') CellPainter.paint(ctx, renderer.canvas.buffer, {cellW: CELL_W, cellH: CELL_H, background: null});
  }
  if (debug) debug.step = `painted ${columns}x${rows}, filled ${renderer.lastFrame ? renderer.lastFrame.filled.toFixed(3) : '-'}, missing ${renderer.missingTiles}, failed ${renderer.failedCount}, canvas ${cells.width}x${cells.height}`;
  cells.hidden = false;
  sharp.hidden = true;
}

// Renders the view's picture finer than the cells
function drawPicture(center, columns, rows) {
  const k = Math.pow(2, PICTURE_LEVELS);
  const width = columns * 2 * k;
  const height = rows * 4 * k;
  if (pictures.width !== width || pictures.height !== height) pictures.setSize(width, height);
  pictures.setView(state.view, rasters);
  pictures.canvas.clear();
  pictures.canvas.buffer.rasterTop = null;
  pictures.canvas.buffer.rasterBottom = null;
  if (state.view === '3d') {
    Terrain3D.render(pictures.canvas.buffer, {
      center, zoom: state.zoom, heading: state.heading, terrain: rasters.terrain, tint: Renderer.tint,
      columns: width >> 1, rows: height >> 2, detail: config.terrainDetail + 2, imagery: state.photo ? rasters.imagery : null,
    });
  } else {
    pictures._drawRaster(center, state.zoom + PICTURE_LEVELS);
  }
}

// never waits for the network: on a slow line the map fills in as tiles come
const sharpNow = {
  useStyler: (styler) => sharpSource.useStyler(styler),
  maxZoom: () => sharpSource.maxZoom(),
  // Tiles in memory at once; others load and count as missing for this frame
  getTile(z, x, y) {
    const tile = sharpSource.peekTile(z, x, y);
    if (tile) return Promise.resolve(tile);
    sharpSource.requestTile(z, x, y);
    // "no tile here" for this frame, not missing
    return Promise.reject(Object.assign(new Error('on its way'), {status: 404}));
  },
};

let sharpUrl = null;
// Draws the sharp look as SVG
async function drawSharp() {
  const box = $('map').getBoundingClientRect();
  const width = Math.round(box.width);
  const height = Math.round(box.height);
  // one SVG unit per CSS pixel: two zoom levels on from the cells
  layers.setView(layerView());
  sharpSource.beginFrame();
  const {svg} = await SvgMap.render(sharpNow, {center: {lat: state.lat, lon: state.lon}, zoom: state.zoom + 2, width, height, markers: markers(), overlays: overlays(), style: lightStyle});
  const url = URL.createObjectURL(new Blob([svg], {type: 'image/svg+xml'}));
  await new Promise((resolve) => {
    sharp.onload = resolve;
    sharp.onerror = resolve;
    sharp.src = url;
  });
  if (sharpUrl) URL.revokeObjectURL(sharpUrl);
  sharpUrl = url;
  sharp.style.width = `${width}px`;
  sharp.style.height = `${height}px`;
  sharp.hidden = false;
  cells.hidden = true;
}

// ---- the bar: where, what loads, whose data ----

// Updates the bar: the plus code, what loads and the credits
function updateBar() {
  // where the finger last touched the map (else its middle)
  const spot = touchedPlace || {lat: state.lat, lon: state.lon};
  const code = PlusCode.encode(spot.lat, spot.lon);
  const loading = (state.look === 'sharp' && state.view === 'map' ? sharpSource.pending() : state.view === '3d' ? 0 : tileSource.pending()) +
    (state.view === 'map' ? 0 : pictures.pendingPictures());
  const credits = [];
  if (state.view === 'satellite' || state.view === 'hybrid' || (state.view === '3d' && state.photo)) credits.push('Imagery: Esri, Maxar, Earthstar Geographics');
  if (state.view === 'relief' || state.view === '3d') credits.push('Terrain: Mapzen/AWS');
  if (state.view !== '3d' && state.view !== 'satellite') credits.push(MAP_CREDIT);
  // (for the tests: what loads, kept on the credits button)
  if (debug) $('credits').dataset.debug = JSON.stringify(Object.assign({}, debug, {cached: tileSource.cache.size, loading: tileSource.loading.size, failed: tileSource.failed.size, queue: tileSource.queue.length, template: tileSource.template}));
  currentCredits = credits;
  $('wherecode').textContent = code;
  $('zoomlevel').textContent = `${loading ? '⟳ ' : ''}zoom ${state.zoom.toFixed(1)}${state.view === '3d' ? ` · ${compass(state.heading)}` : ''}`;
  $('live').textContent = liveShort();
  updateWeatherButton();
  // (rebuilt only when it changes: the bar is updated with every frame)
  if ($('look').dataset.look !== state.look) {
    $('look').dataset.look = state.look;
    $('look').textContent = '';
    $('look').append(icon(state.look === 'terminal' ? 'dots' : 'map'), el('span', {}, state.look === 'terminal' ? 'Dots' : 'Sharp'));
  }
  $('view').value = state.view;
  $('turn').hidden = state.view !== '3d';
  $('photo').classList.toggle('on', state.photo);
  $('locate').classList.toggle('on', follow);
  updateSimButtons();
  $('trackbtn').classList.toggle('recording', track.recording);
  updateArchiveDot();
  updateOffline();
  saveState();
}

// the credits of what the map shows now (the © button shows them)
let currentCredits = [];

// The weather button: the weather now in a few words, or "Weather" to switch it on
function updateWeatherButton() {
  const weather = layers.get('weather');
  if (!weather) return;
  const w = weather.on && weather.now;
  const text = w && Number.isFinite(w.temp) ? `${w.symbol} ${Math.round(w.temp)}°C ${w.words}` : weather.on ? '… Weather' : 'Weather';
  if ($('weatherbtn').dataset.text === text) return;
  $('weatherbtn').dataset.text = text;
  $('weatherbtn').textContent = '';
  if (!w) $('weatherbtn').append(icon('sun'));
  $('weatherbtn').append(text);
}

// The live layers in a few words, for the chip under the search: the weather as its symbol and temperature
function liveShort() {
  const parts = layers.layers.filter((layer) => layer.on && layer.id !== 'weather').map((layer) => layer.footer()).filter(Boolean);
  if (track.recording) parts.push(`● recording ${formatKm(track.km())}`);
  return parts.join(' · ');
}

// A heading as a compass point
function compass(heading) {
  return ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(heading / 45) % 8];
}

// Shows a message over the map for a while
function say(text, ms = 4000) {
  clearTimeout(messageTimer);
  // (long enough to read it all: about a third of a second a word)
  const time = Math.max(ms, String(text).split(/\s+/).length * 330);
  messageTimer = setTimeout(() => {
    $('toast').hidden = true;
  }, time);
  // the whole message, over the map; a tap puts it away
  $('toast').textContent = text;
  $('toast').hidden = false;
}

// ---- moving the map ----

// The world's width in CSS pixels at the current zoom
function scale() {
  return WORLD_CSS * Math.pow(2, state.zoom);
}

// Moves the map by CSS pixels
function moveBy(dx, dy) {
  const c = utils.ll2tile(state.lon, state.lat, 0);
  setCenter(c.x - dx / scale(), c.y - dy / scale());
}

// Centres the map on world coordinates (0..1)
function setCenter(wx, wy) {
  const y = Math.max(0, Math.min(1, wy));
  const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180 / Math.PI;
  const lon = ((wx * 360 - 180) % 360 + 540) % 360 - 180;
  state.lat = lat;
  state.lon = lon;
  requestDraw();
}

// keeps the point at (sx, sy) in place
function zoomBy(levels, sx = null, sy = null) {
  const box = $('map').getBoundingClientRect();
  const ox = sx === null ? 0 : sx - box.left - box.width / 2;
  const oy = sy === null ? 0 : sy - box.top - box.height / 2;
  const c = utils.ll2tile(state.lon, state.lat, 0);
  const px = c.x + ox / scale();
  const py = c.y + oy / scale();
  state.zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, state.zoom + levels));
  setCenter(px - ox / scale(), py - oy / scale());
}

const pointers = new Map();
let pinch = null;
// a tap neither moves nor lasts
let touchStart = null;
let lastTap = null;
const surface = $('map');
// touches on the buttons are not map gestures
const onControl = (e) => !!(e.target && e.target.closest && e.target.closest('button, select, input, a'));
// a touch on the map puts away what lies over it (the search list, the settings, the map and info sheets): the map
// is wanted again, and the touch goes on moving it
function putAway() {
  if (!$('results').hidden) {
    onlineAsked++;
    $('results').hidden = true;
    $('query').blur();
  }
  for (const id of ['panel', 'layers', 'info']) $(id).hidden = true;
}
surface.addEventListener('pointerdown', (e) => {
  if (!e.target.closest('#pinbar')) putAway();
  // the plus code in the bar: of the place under the finger
  if (e.isPrimary && !onControl(e)) {
    touchedPlace = placeAt({x: e.clientX, y: e.clientY});
    updateBar();
  }
}, true);
// the place last touched on the map (its plus code shows in the bar), or null: the middle
let touchedPlace = null;
surface.addEventListener('pointerdown', (e) => {
  if (onControl(e)) return;
  // a first finger starts a new gesture; a lift that went unnoticed (after a pinch) is forgotten
  if (e.isPrimary) pointers.clear();
  surface.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, {x: e.clientX, y: e.clientY});
  touchStart = pointers.size === 1 ? {x: e.clientX, y: e.clientY, at: Date.now(), moved: false} : null;
  if (exploring && pointers.size === 1) exploreAt({x: e.clientX, y: e.clientY});
  pinch = null;
});
surface.addEventListener('pointermove', (e) => {
  const before = pointers.get(e.pointerId);
  if (!before) return;
  const now = {x: e.clientX, y: e.clientY};
  // exploring: one finger reads the map, two still move it
  if (exploring && pointers.size === 1) {
    if (touchStart) touchStart.moved = true;
    pointers.set(e.pointerId, now);
    exploreAt(now);
    return;
  }
  if (touchStart && Math.hypot(now.x - touchStart.x, now.y - touchStart.y) > 10) touchStart.moved = true;
  if (pointers.size === 1) {
    if (follow && Math.hypot(now.x - before.x, now.y - before.y) > 2) follow = false;
    moveBy(now.x - before.x, now.y - before.y);
  } else if (pointers.size === 2) {
    pointers.set(e.pointerId, now);
    const [a, b] = [...pointers.values()];
    const distance = Math.hypot(a.x - b.x, a.y - b.y);
    const mid = {x: (a.x + b.x) / 2, y: (a.y + b.y) / 2};
    if (pinch) {
      moveBy(mid.x - pinch.mid.x, mid.y - pinch.mid.y);
      zoomBy(Math.log2(distance / pinch.distance), mid.x, mid.y);
    }
    pinch = {distance, mid};
    return;
  }
  pointers.set(e.pointerId, now);
});
// A finger lifted or cancelled: forgets it and ends a pinch
const lift = (e) => {
  pointers.delete(e.pointerId);
  pinch = null;
};
surface.addEventListener('pointerup', (e) => {
  if (onControl(e)) return;
  const wasTap = touchStart && !touchStart.moved && Date.now() - touchStart.at < 300 && pointers.size === 1;
  lift(e);
  if (!wasTap) {
    touchStart = null;
    return;
  }
  if (lastTap && Date.now() - lastTap.at < 350 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 40) {
    clearTimeout(lastTap.timer);
    // a double tap pins the place (to go there, or start from there); zooming is with two fingers or ＋
    const at = {x: e.clientX, y: e.clientY};
    if (!(nav && !startPin)) {
      if (navigator.vibrate) navigator.vibrate(30);
      askPin(placeAt(at), at);
    }
    lastTap = null;
  } else {
    // one tap (no second one coming): the name there, in full
    const at = {x: e.clientX, y: e.clientY};
    lastTap = {x: e.clientX, y: e.clientY, at: Date.now(), timer: setTimeout(() => showNameAt(at), 360)};
  }
  touchStart = null;
});
surface.addEventListener('pointercancel', lift);
surface.addEventListener('lostpointercapture', lift);
surface.addEventListener('wheel', (e) => {
  e.preventDefault();
  zoomBy(-e.deltaY * 0.0025, e.clientX, e.clientY);
}, {passive: false});
window.addEventListener('resize', () => requestDraw());

// The name at a point of the screen in full, where the dots look had to shorten it (the sharp look writes
// names in full); it then stays in full on the map until another is tapped
function showNameAt(at) {
  if (exploring) return;
  if (picking) {
    const what = picking;
    picking = false;
    $('directions').classList.remove('picking');
    $('toast').hidden = true;
    if (what === 'start') {
      startPin = placeAt(at);
      startRoute();
      requestDraw();
    } else if (what === 'me') {
      const p = placeAt(at);
      setManualPosition(p.lat, p.lon);
    } else {
      askPin(placeAt(at), at);
    }
    return;
  }
  // suggesting a way for someone: each tap a place to pass through
  if (suggesting) {
    if (suggesting.via.length < 8) suggesting.via.push(placeAt(at));
    renderGuidebar();
    requestDraw();
    return;
  }
  const kept = archiveAt(at);
  if (kept) {
    itemSheet(kept.archive, kept.item);
    return;
  }
  const person = personAt(at);
  if (person) {
    personCard(person.entry, person.member);
    return;
  }
  const note = noteAt(at);
  if (note) {
    showNote(note);
    return;
  }
  if (state.look !== 'terminal' || state.view === '3d' || !size) return;
  const box = cells.getBoundingClientRect();
  const column = Math.floor((at.x - box.left) / CELL_W);
  const row = Math.floor((at.y - box.top) / CELL_H);
  if (column < 0 || row < 0 || column >= size.columns || row >= size.rows) return;
  const name = renderer.labelAt(column, row);
  if (!name) return;
  renderer.expandLabel(name);
  say(name, 5000);
  requestDraw();
}

// ---- the buttons ----

$('zoomin').onclick = () => zoomBy(1);
$('zoomout').onclick = () => zoomBy(-1);
// Switches between the terminal and the sharp look
$('look').onclick = () => {
  state.look = state.look === 'terminal' ? 'sharp' : 'terminal';
  if (state.look === 'sharp' && state.view !== 'map') say('The sharp look draws the map view; the picture views stay in cells');
  requestDraw();
};
for (const [value, name] of VIEWS) {
  const option = document.createElement('option');
  option.value = value;
  option.textContent = name;
  $('view').appendChild(option);
}
// Switches the view
$('view').onchange = () => {
  if (!VIEWS.some(([v]) => v === $('view').value)) {
    $('view').value = state.view;
    return;
  }
  state.view = $('view').value;
  const about = {satellite: 'Satellite imagery: about 25 KB a picture tile', hybrid: 'Satellite imagery with roads', relief: 'Relief: elevation tiles, about 150 KB each', '3d': '3D: turn with ⟲ ⟳; Photo for satellite colours'};
  if (about[state.view]) say(about[state.view]);
  requestDraw();
};
// Turns the 3D view left
$('left').onclick = () => {
  state.heading = (state.heading + 340) % 360;
  requestDraw();
};
// Turns the 3D view right
$('right').onclick = () => {
  state.heading = (state.heading + 20) % 360;
  requestDraw();
};
// Switches the 3D colours between height and satellite
$('photo').onclick = () => {
  state.photo = !state.photo;
  say(state.photo ? '3D in satellite colours' : '3D in height colours');
  requestDraw();
};

// How to let Dotpath see where you are, when the phone or the browser said no
function locationHelp() {
  const installed = window.matchMedia && window.matchMedia('(display-mode: standalone)').matches;
  openInfo('Your position is off for Dotpath',
    el('p', {}, 'Dotpath needs your permission to show where you are and to guide you. It is only used on this phone.'),
    el('div', {class: 'kv'}, el('b', {}, '1. Location'), el('div', {}, 'Swipe down from the top of the screen and turn Location on.')),
    el('div', {class: 'kv'}, el('b', {}, '2. Allow it'), el('div', {}, installed ?
      'Press and hold the Dotpath icon on your home screen, choose App info, then Permissions, then Location, and choose Allow.' :
      'In Chrome, tap the icon on the left of the address bar, then Permissions (or Site settings), then Location, and choose Allow.')),
    el('div', {class: 'kv'}, el('b', {}, '3. Try again'), el('div', {}, 'Come back and tap ◎.')),
    el('div', {class: 'buttons'}, el('button', {class: 'primary', onclick: () => {
      $('info').hidden = true;
      locateMe();
    }}, icon('locate'), 'Try again')));
}

// asked for the first time ◎ is pressed
let watching = false;
// (the card saying there is no position: once per press of ◎)
let noPositionShown = false;
// where the map was before ◎ took it to your position (◎ again goes back there), and whether a press is waiting
// for the first position to go to it
let beforeLocate = null;
let goWhenFound = false;
let positionTimer = null;
const LOCATE_ZOOM = 18;

// No position after a while: no GPS here (a computer, an emulator such as Waydroid), or location is off. The middle
// of the map can stand in for it (to try routes, sharing and archives)
function noPosition() {
  $('toast').hidden = true;
  noPositionShown = true;
  // (browsers give positions only to https pages, and to localhost)
  const insecure = window.isSecureContext === false;
  openInfo('No position yet',
    el('p', {}, insecure ? `The browser gives positions only to secure (https) addresses, and this one (${location.host}) isn't. Open Dotpath at its https address, or at localhost.` :
      'This device hasn\'t given a position. It may have no GPS (a computer, or Android in Waydroid), or location may be off.'),
    el('div', {class: 'kv'}, el('b', {}, 'On a phone'), el('div', {}, 'Turn Location on in the quick settings, go outside or near a window, and tap ◎ again.')),
    el('div', {class: 'kv'}, el('b', {}, 'Without GPS'), el('div', {}, 'Tap the map where you are (move and zoom it first if you need), or use its middle.')),
    el('div', {class: 'buttons'},
      el('button', {class: 'primary', onclick: () => {
        $('info').hidden = true;
        picking = 'me';
        say('Tap the map where you are', 8000);
      }}, icon('pin'), 'Tap where you are'),
      el('button', {onclick: () => {
        $('info').hidden = true;
        setManualPosition(state.lat, state.lon);
      }}, icon('locate'), 'Use the middle of the map'),
      el('button', {onclick: () => {
        $('info').hidden = true;
        goWhenFound = false;
        noPositionShown = false;
      }}, 'Keep waiting')));
}

// A position set by hand (no GPS): kept until a real one comes
function setManualPosition(lat, lon) {
  me = {lat, lon, accuracy: 0, manual: true};
  clearTimeout(positionTimer);
  goWhenFound = false;
  follow = true;
  state.zoom = Math.max(state.zoom, 16);
  say('Your position is set to the middle of the map (no GPS): it is used for routes, sharing and archives until a real one comes', 7000);
  if (nav && !startPin) {
    nav.update(me);
    updateNav();
  }
  if (dest) updateDest();
  if (routeWhenFound && dest) startRoute();
  groupWhere();
  requestDraw();
}

// Takes the map to your position (close, at zoom 18) and follows it; the first time, asks the phone for it. Where
// the map was is kept, for ◎ pressed again
function locateMe() {
  if (!('geolocation' in navigator)) return say('This browser gives no position');
  if (window.isSecureContext === false && !me) return noPosition();
  if (!follow) beforeLocate = {lat: state.lat, lon: state.lon, zoom: state.zoom};
  if (me) {
    follow = true;
    state.lat = me.lat;
    state.lon = me.lon;
    state.zoom = LOCATE_ZOOM;
    requestDraw();
  } else {
    goWhenFound = true;
    say('Finding your position…', 12000);
    // (the phone may never answer: no GPS, or a permission question that never shows; then say so)
    clearTimeout(positionTimer);
    noPositionShown = false;
    positionTimer = setTimeout(() => {
      if (!me && !noPositionShown) noPosition();
    }, 12000);
    // location blocked for this site: how to allow it, at once
    if (navigator.permissions && navigator.permissions.query) {
      navigator.permissions.query({name: 'geolocation'}).then((p) => {
        if (p.state === 'denied' && !me) {
          clearTimeout(positionTimer);
          goWhenFound = false;
          watching = false;
          locationHelp();
        }
      }, () => null);
    }
  }
  watchPosition();
}

// ◎: to your position (it turns blue), and pressed again back to where the map was
$('locate').onclick = () => {
  if (follow && me) {
    follow = false;
    if (beforeLocate) Object.assign(state, beforeLocate);
    beforeLocate = null;
    requestDraw();
    return;
  }
  locateMe();
};

// Watches the phone's position (once started, it goes on)
function watchPosition() {
  if (watching) return;
  watching = true;
  navigator.geolocation.watchPosition((pos) => gotPosition(pos), (error) => {
    // only a refused permission stops watching; a lost signal keeps the last position
    if (error.code === 1) {
      watching = false;
      follow = false;
      goWhenFound = false;
      clearTimeout(positionTimer);
      locationHelp();
    } else if (me) {
      if (!me.manual) say('GPS signal lost: showing the last position', 5000);
    } else if (!noPositionShown) {
      clearTimeout(positionTimer);
      noPosition();
    }
  }, {enableHighAccuracy: true, maximumAge: 5000, timeout: 20000});
}

// A position: from the GPS, or from a simulated trip (then the GPS waits)
function gotPosition(pos) {
  if (simulation && !pos.simulated) return;
  {
    const first = !me;
    const before = me;
    me = {lat: pos.coords.latitude, lon: pos.coords.longitude, accuracy: pos.coords.accuracy,
      speed: Number.isFinite(pos.coords.speed) ? pos.coords.speed * 3.6 : undefined};
    // the heading: the phone's while moving, else the way from the last position 8 m or more away
    if (Number.isFinite(pos.coords.heading) && me.speed >= 3) me.heading = pos.coords.heading;
    else if (before && distanceKm(before, me) >= 0.008) me.heading = utils.bearing(before, me);
    else if (before) me.heading = before.heading;
    track.add({lat: me.lat, lon: me.lon, altitude: pos.coords.altitude === null ? undefined : pos.coords.altitude, time: new Date(pos.timestamp || Date.now()).toISOString()});
    if (goWhenFound) {
      goWhenFound = false;
      follow = true;
      state.zoom = LOCATE_ZOOM;
    }
    if (follow) {
      state.lat = me.lat;
      state.lon = me.lon;
    }
    if (first) {
      clearTimeout(positionTimer);
      if (noPositionShown && !$('info').hidden) $('info').hidden = true;
      say(`Found you (within ${Math.round(me.accuracy)} m)`);
    }
    // the places a suggested way goes through, once passed
    if (routeVia.length) routeVia = routeVia.filter((p) => distanceKm(p, me) > 0.08);
    groupWhere();
    // the way travelled, into the archive recording
    if (archives.addPoint(me.lat, me.lon) && archiveShown) requestDraw();
    // (a route from a pinned start is a plan to look at, not navigation from here)
    if (nav && !startPin) {
      if (first) follow = true;
      nav.update(me);
      guide();
      updateNav();
    }
    if (dest) updateDest();
    if (first && routeWhenFound && dest) startRoute();
    requestDraw();
  }
}

// ---- a trip that drives itself: navigation, live location, rerouting and suggested ways tried without moving
// (no GPS here, e.g. Waydroid). Along the route, five times the real speed; "Wrong turn" leaves it to see the new
// route come ----
let simulation = null;
const SIMULATED_KMH = {car: 40, moto: 35, bike: 16, foot: 5};
function simulateTrip() {
  if (simulation) return stopSimulation();
  if (!nav || !nav.route) return say('Route somewhere and press Start first');
  simulation = {offset: null, timer: setInterval(simulationStep, 1000)};
  if (!me) me = Object.assign({}, nav.route.points[0], {accuracy: 5, manual: true});
  follow = true;
  say('Driving the route by itself, five times faster: your group sees you move', 5000);
  updateNav();
  updateSimButtons();
}
function stopSimulation(words = 'Stopped driving') {
  if (!simulation) return;
  clearInterval(simulation.timer);
  simulation = null;
  if (me) me.manual = true;
  if (words) say(words);
  updateNav();
  updateSimButtons();
}
function simulationStep() {
  if (!nav || !nav.route) return stopSimulation();
  if (nav.state && nav.state.status === 'arrived') return stopSimulation('Arrived: the simulated trip ended');
  let step = (SIMULATED_KMH[nav.mode] || 40) * 5 / 3600;
  let at = me;
  // off the route on purpose: straight on from there, until the new route comes
  if (simulation.offset) {
    simulation.offset--;
    const a = (simulation.heading || 0) * Math.PI / 180;
    const next = {lat: at.lat + Math.cos(a) * step / 111.32, lon: at.lon + Math.sin(a) * step / (111.32 * Math.cos(at.lat * Math.PI / 180))};
    return feed(next, at);
  }
  const ahead = nav.remaining();
  for (let i = 1; i < ahead.length; i++) {
    const d = distanceKm(at, ahead[i]);
    if (d >= step) {
      const f = step / d;
      return feed({lat: at.lat + (ahead[i].lat - at.lat) * f, lon: at.lon + (ahead[i].lon - at.lon) * f}, me);
    }
    step -= d;
    at = ahead[i];
  }
  feed(at, me);
}
function feed(next, before) {
  const heading = before ? utils.bearing(before, next) : 0;
  if (simulation) simulation.heading = heading;
  gotPosition({simulated: true, timestamp: Date.now(), coords: {latitude: next.lat, longitude: next.lon, accuracy: 5, altitude: null,
    speed: (SIMULATED_KMH[nav ? nav.mode : 'car'] || 40) / 3.6, heading}});
}
// Leaves the route at an angle, for a few seconds: the navigation finds the way again
function wrongTurn() {
  if (!simulation) return;
  simulation.heading = ((simulation.heading || 0) + 90) % 360;
  simulation.offset = 4;
  say('A wrong turn: watch the route come again');
}

const KINDS = {saved: 'saved', recent: 'recent', note: 'your note', country: 'country', state: 'region', city: 'city', town: 'town', village: 'village', water: 'water', airport: 'airport', station: 'station', place: 'place', sight: 'place', street: 'street'};
// Lists the search results for the query
function showResults() {
  const text = $('query').value.trim();
  const list = $('results');
  list.textContent = '';
  // nothing typed: kinds of places, home and work, the saved places, then what was searched and gone to lately
  if (!text) {
    smartStart(list);
    return;
  }
  const kept = [];
  const found = text.length >= 2 ? [
    ...places.search(text).slice(0, 3),
    ...mapEdits.search(text, {lat: state.lat, lon: state.lon}).slice(0, 4),
    ...notes.search(text).slice(0, 3).map((n) => ({name: n.title, kind: 'note', lat: n.lat, lon: n.lon, zoom: 17})),
    ...layers.search(text).slice(0, 3),
    ...placeIndex.search(text, {near: {lat: state.lat, lon: state.lon}, limit: 8}),
  ].slice(0, 10) : kept;
  for (const place of found) list.appendChild(resultItem(place));
  list.hidden = !found.length;
  // places anywhere in the world, from the internet, after the ones on the phone
  if (text.length >= 3) {
    searchOnline(text).then((online) => {
      if ($('query').value.trim() !== text || !online.length || document.activeElement !== $('query')) return;
      const seen = new Set(found.map((p) => `${PlaceIndex.normalize(p.name)}|${Math.round(p.lat * 100)}|${Math.round(p.lon * 100)}`));
      const fresh = online.filter((p) => !seen.has(`${PlaceIndex.normalize(p.name)}|${Math.round(p.lat * 100)}|${Math.round(p.lon * 100)}`));
      if (!fresh.length) return;
      list.appendChild(el('li', {class: 'heading'}, 'Around the world'));
      for (const place of fresh) list.appendChild(resultItem(place));
      list.hidden = false;
    });
  }
}

// the kinds of places offered before typing (their words are found by the search)
const QUICK_KINDS = [['Fuel', 'fuel'], ['Pharmacy', 'pharmacy'], ['Hospital', 'hospital'], ['Food', 'restaurant'], ['Bank / ATM', 'bank'], ['Market', 'market'], ['Hotel', 'hotel']];

// The search before typing: kinds of places, home and work, the saved places and the recent searches
function smartStart(list) {
  const chips = el('li', {class: 'chips'}, ...QUICK_KINDS.map(([name, words]) => el('button', {type: 'button', onclick: (e) => {
    e.stopPropagation();
    $('query').value = words;
    showResults();
  }}, name)));
  list.append(chips);
  const saved = places.saved();
  const home = saved.find((p) => /^(home|maison)$/i.test(p.name));
  const work = saved.find((p) => /^(work|travail)$/i.test(p.name));
  const mine = (place, name, picture) => el('button', {type: 'button', class: 'mine', onclick: (e) => {
    e.stopPropagation();
    if (place) {
      choose({name: place.name, kind: 'saved', lat: place.lat, lon: place.lon, zoom: 17});
    } else if (confirm(`Set ${name} to the middle of the map? (Move the map there first.)`)) {
      places.save(name, state.lat, state.lon);
      say(`${name} saved`);
      showResults();
    }
  }}, el('span', {class: 'hicon'}, icon(picture)), el('span', {}, el('b', {}, name), el('small', {}, place ? formatKm(distanceKm({lat: state.lat, lon: state.lon}, place)) : 'Set address')));
  list.append(el('li', {class: 'heading'}, 'My places'), el('li', {class: 'mineline'}, mine(home, 'Home', 'home'), mine(work, 'Work', 'map')));
  const others = saved.filter((p) => p !== home && p !== work).slice(0, 4);
  if (others.length) {
    list.append(el('li', {class: 'heading'}, 'Saved'));
    for (const p of others) list.append(resultItem({name: p.name, kind: 'saved', lat: p.lat, lon: p.lon, zoom: 17}));
  }
  const recent = recentSearches().concat(places.recent().map((p) => ({name: p.name, kind: 'recent', lat: p.lat, lon: p.lon, zoom: 17})));
  const seen = new Set();
  const shown = recent.filter((p) => !seen.has(PlaceIndex.normalize(p.name)) && seen.add(PlaceIndex.normalize(p.name))).slice(0, 6);
  if (shown.length) {
    list.append(el('li', {class: 'heading'}, 'Recent'));
    for (const p of shown) list.append(resultItem(Object.assign({}, p, {kind: 'recent'})));
  }
  list.hidden = false;
}

// The places chosen in the search lately, the newest first: [{name, lat, lon, zoom, where}]
function recentSearches() {
  try {
    const list = JSON.parse(localStorage.getItem('recent-searches') || '[]');
    return Array.isArray(list) ? list.filter((p) => p && typeof p.name === 'string' && Number.isFinite(p.lat) && Number.isFinite(p.lon)) : [];
  } catch (error) {
    return [];
  }
}

// Remembers a place chosen in the search
function rememberSearch(place) {
  if (!place || !place.name || ['satellite', 'aircraft', 'earthquake'].includes(place.kind)) return;
  const entry = {name: String(place.name).slice(0, 80), lat: place.lat, lon: place.lon, zoom: place.zoom || 16, where: place.where || KINDS[place.kind] || ''};
  const list = recentSearches().filter((p) => PlaceIndex.normalize(p.name) !== PlaceIndex.normalize(entry.name));
  try {
    localStorage.setItem('recent-searches', JSON.stringify([entry, ...list].slice(0, 20)));
  } catch (error) {
    void 0;
  }
}

// One search result: its picture, name, what it is and how far
function resultItem(place) {
  const km = distanceKm({lat: state.lat, lon: state.lon}, place);
  const badge = place.kind === 'saved' ? (/^(home|maison)$/i.test(place.name) ? 'home' : 'star') : place.kind === 'recent' ? 'clock' :
    place.kind === 'note' ? 'note' : ['satellite', 'aircraft', 'earthquake'].includes(place.kind) ? 'sky' : 'pin';
  const li = el('li', {}, el('div', {class: 'badge'}, icon(badge)),
    el('div', {class: 'text'}, el('div', {class: 'name'}, place.name), el('small', {}, `${place.where || KINDS[place.kind] || place.kind} · ${formatKm(km)}`)));
  li.onclick = () => {
    rememberSearch(place);
    choose(place);
  };
  return li;
}

// Coordinates, a plus code or a map link: found exactly on the phone, never looked up as a name
function looksLikeCoordinates(text) {
  return /^[\s\d.,°'"′″+\-NSEWnsew]+$/.test(text) && /\d/.test(text) || /\+[0-9A-Z]{2}/i.test(text) || /^https?:/.test(text);
}

// Places of the world matching a text, from Photon (OpenStreetMap's data, by Komoot): the nearest to the map
// first. [] offline, in the tests (?local) or when it can't be reached.
let onlineAsked = 0;
async function searchOnline(text) {
  if (local || isOffline() || looksLikeCoordinates(text)) return [];
  const asked = ++onlineAsked;
  // (a short pause: only the text the person stops at is asked for)
  await new Promise((resolve) => setTimeout(resolve, 350));
  if (asked !== onlineAsked) return [];
  const lang = ['de', 'fr', 'it'].includes(state.names) ? state.names : 'en';
  try {
    const data = await Net.fetchJson(`https://photon.komoot.io/api/?q=${encodeURIComponent(text)}&limit=7&lang=${lang}&lat=${state.lat.toFixed(3)}&lon=${state.lon.toFixed(3)}`);
    return (data.features || []).filter((f) => f && f.geometry && Array.isArray(f.geometry.coordinates) && f.properties && f.properties.name).map((f) => {
      const p = f.properties;
      const type = p.type || p.osm_value || 'place';
      const area = [p.city && p.city !== p.name ? p.city : null, p.state, p.country].filter(Boolean).join(', ');
      return {
        name: p.name, kind: 'place', where: `${String(p.osm_value || type).replace(/_/g, ' ')}${area ? `, ${area}` : ''}`,
        lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0],
        zoom: type === 'country' ? 5 : type === 'state' ? 7 : ['city', 'county', 'district'].includes(type) ? 12 : ['town', 'village', 'locality'].includes(type) ? 14 : 17,
      };
    });
  } catch (error) {
    return [];
  }
}
let typing = null;
$('query').addEventListener('input', () => {
  clearTimeout(typing);
  typing = setTimeout(showResults, 150);
});
// an empty search offers the saved and recent places
$('query').addEventListener('focus', () => {
  if (!$('query').value.trim()) showResults();
});
// Enter in the search: goes to the place typed (coordinates, a plus code or a name)
$('search').onsubmit = (e) => {
  e.preventDefault();
  // (the list goes: the map is wanted now; online results that come later aren't shown)
  onlineAsked++;
  $('query').blur();
  $('results').hidden = true;
  const input = $('query');
  try {
    choose(resolvePlace(input.value, {near: {lat: state.lat, lon: state.lon}, placeIndex}));
  } catch (error) {
    if (!/don't know/.test(error.message)) {
      say(error.message, 7000);
      return;
    }
    const text = input.value.trim();
    searchOnline(text).then((online) => {
      if (online.length) {
        choose(online[0]);
        return;
      }
      say(isOffline() || local ? `"${text}" isn't in the maps on this phone, and there is no internet to look further` :
        `No place called "${text}" was found`, 7000);
    });
  }
};

// Goes to a search result and makes it the destination, unless it is in the sky or underground
function choose(place) {
  state.lat = place.lat;
  state.lon = place.lon;
  state.zoom = place.zoom || Math.max(state.zoom, 15);
  follow = false;
  $('query').blur();
  $('results').hidden = true;
  if (place.onSelect) place.onSelect();
  // things in the sky or underground are shown, not routed to
  if (['satellite', 'earthquake', 'aircraft'].includes(place.kind)) {
    requestDraw();
    return;
  }
  setDest({lat: place.lat, lon: place.lon, name: place.name || null});
}

// ---- destination, route, navigation ----

let dest = null;
let nav = null;
let guidance = null;
let wakeLock = null;

// The distance between two places in km
function distanceKm(a, b) {
  const rad = Math.PI / 180;
  const h = Math.sin((b.lat - a.lat) * rad / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin((b.lon - a.lon) * rad / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

// "120 m", "1.4 km"
function formatKm(km) {
  return km < 1 ? `${Math.max(10, Math.round(km * 100) * 10)} m` : `${km < 10 ? km.toFixed(1) : Math.round(km)} km`;
}

// Sets the destination (null: none)
function setDest(place) {
  if (!place || !dest || place.lat !== dest.lat || place.lon !== dest.lon) routeVia = [];
  dest = place;
  if (dest && !dest.name) dest.name = PlusCode.encode(dest.lat, dest.lon);
  updateDest();
  requestDraw();
}

// Shows or hides the destination bar
function updateDest() {
  const bar = $('destbar');
  document.body.classList.toggle('hasdest', !!dest);
  bar.hidden = !dest || (!!nav && !previewing && !startPin);
  if (!dest) return;
  const from = startPin || me || {lat: state.lat, lon: state.lon};
  $('destname').textContent = '';
  $('destname').append(el('b', {}, dest.name),
    el('small', {}, `${formatKm(distanceKm(from, dest))} ${startPin ? 'from the pinned start' : me ? 'from you' : 'from the middle of the map'}`));
  $('mode').value = state.mode;
  for (const button of $('modes').children) button.classList.toggle('sel', button.dataset.value === state.mode);
  // the trip: where from, then its ways to choose, and Start
  $('from').textContent = '';
  $('from').append(el('span', {class: 'dot'}), el('span', {class: 'grow'}, `From: ${startPin ? 'the pinned start' : me ? 'my location' : 'the middle of the map'}`),
    el('button', {type: 'button', class: 'link', onclick: () => {
      say('Tap the map where the trip starts', 6000);
      picking = 'start';
      $('directions').classList.add('picking');
    }}, 'Pick on map'));
  const opts = $('routeopts');
  opts.textContent = '';
  const s = nav && nav.state;
  if (previewing && s && (s.status === 'planning' || s.status === 'rerouting')) opts.append(el('div', {class: 'opt wait'}, 'Finding the way…'));
  else if (previewing && s && s.status === 'failed') opts.append(el('div', {class: 'opt fail'}, `No route: ${s.error}`));
  else if (previewing && nav.route) {
    const main = nav.route;
    for (const way of [main, ...(main.alternatives || [])]) {
      const f = Trip.fuel(way.km, way.mode);
      const more = Math.round(way.minutes - main.minutes);
      const trust = Trip.confidence(way, {source: tileSource.template});
      const sub = way === main ? `${state.prefer === 'shortest' ? 'Shortest' : 'Fastest'} · arrive ${Trip.arrival(way.minutes)}${f ? ` · fuel about ${f.litres < 1 ? f.litres.toFixed(2) : f.litres.toFixed(1)} L` : ''} · confidence ${trust.level}` :
        `Other way · ${more === 0 ? 'about the same time' : `${more > 0 ? '+' : '−'}${Math.abs(more)} min`}`;
      opts.append(el('button', {type: 'button', class: `opt${way === main ? ' sel' : ''}`, onclick: () => {
        if (way === main) return;
        nav.useRoute(way);
        updateDest();
        requestDraw();
      }}, el('b', {}, `${Trip.duration(way.minutes)} · ${formatKm(way.km)}`), el('small', {}, sub)));
    }
  }
  opts.hidden = !previewing;
  $('go').textContent = '';
  $('go').append(icon('navigate'), previewing && nav && nav.route ? 'Start' : 'Route');
  $('go').disabled = previewing && !(nav && nav.route);
}

// The ways of travelling, as a row of buttons (the hidden #mode holds the choice)
$('modes').append(...[['car', 'Car', 'car'], ['moto', 'Moto', 'moto'], ['bike', 'Bike', 'bike'], ['foot', 'Walk', 'walk']].map(([value, name, picture]) =>
  el('button', {type: 'button', 'data-value': value, 'aria-label': name, title: name, onclick: () => {
    $('mode').value = value;
    $('mode').onchange();
    updateDest();
  }}, icon(picture), name)));
// The way of travelling for routes
$('mode').onchange = () => {
  state.mode = $('mode').value;
  saveState();
  // a trip (looked at, or under way) is planned again for the new way of travelling
  if (nav && dest) {
    const going = !previewing;
    startRoute();
    if (going) startNavigation();
  }
};
$('cleardest').onclick = () => {
  if (previewing) stopRoute();
  startPin = null;
  setDest(null);
};
$('go').onclick = () => (previewing && nav && nav.route ? startNavigation() : startRoute());
// Saves the destination as a place (Home, Work or any name)
$('savedest').onclick = () => {
  if (!dest) return;
  const name = prompt('Save this place as (e.g. Home, Work):', /\+/.test(dest.name) ? '' : dest.name);
  if (!name) return;
  try {
    places.save(name, dest.lat, dest.lon);
    dest.name = name.trim();
    updateDest();
    say(`Saved as ${name.trim()}`);
  } catch (error) {
    say(error.message);
  }
};
// Follows the other way the route could take
$('otherway').onclick = () => {
  if (!nav || !nav.route || !nav.route.alternatives.length) return;
  nav.useRoute(nav.route.alternatives[0]);
  guidance = new Guidance(state.mode, dest && dest.name, state.language);
  say(`The other way: ${Trip.summary(nav.route)}`);
};
$('stop').onclick = () => stopRoute();
// Switches the voice on or off
$('voice').onclick = () => {
  state.voice = !state.voice;
  if (!state.voice && 'speechSynthesis' in window) speechSynthesis.cancel();
  if (state.voice && guidance) {
    guidance.said.clear();
    guide();
  }
  updateNav();
  saveState();
};

let pressTimer = null;
let pressAt = null;
surface.addEventListener('pointerdown', (e) => {
  clearTimeout(pressTimer);
  if (onControl(e)) return;
  pressAt = {x: e.clientX, y: e.clientY};
  pressTimer = setTimeout(() => {
    // not while navigating
    if (!pressAt || pointers.size !== 1 || (nav && !startPin) || exploring) return;
    if (navigator.vibrate) navigator.vibrate(30);
    askPin(placeAt(pressAt), pressAt, true);
  }, 600);
});

// The place at a point of the screen
function placeAt(at) {
  const box = surface.getBoundingClientRect();
  const c = utils.ll2tile(state.lon, state.lat, 0);
  const wx = c.x + (at.x - box.left - box.width / 2) / scale();
  const wy = c.y + (at.y - box.top - box.height / 2) / scale();
  return {lat: Math.atan(Math.sinh(Math.PI * (1 - 2 * wy))) * 180 / Math.PI, lon: ((wx * 360 - 180) % 360 + 540) % 360 - 180};
}

// the start of a route pinned on the map (else it starts at your position, or the middle of the map)
let startPin = null;

// After a long press: "Start here" or "Go here", in a small bar next to the finger (never under it)
// fingerDown: a long press, whose finger is still down (its lifting mustn't choose for the person)
function askPin(place, at, fingerDown = false) {
  let bar = document.getElementById('pinbar');
  if (bar) bar.remove();
  const box = surface.getBoundingClientRect();
  let armed = !fingerDown;
  const arm = () => {
    document.removeEventListener('pointerup', arm, true);
    document.removeEventListener('pointercancel', arm, true);
    setTimeout(() => {
      armed = true;
    }, 0);
  };
  if (fingerDown) document.addEventListener('pointerup', arm, true);
  // (a press the browser takes over ends without pointerup)
  if (fingerDown) document.addEventListener('pointercancel', arm, true);
  const choose = (fn) => () => {
    if (!armed) return;
    bar.remove();
    fn();
  };
  bar = el('div', {id: 'pinbar', class: 'glass'},
    el('button', {onclick: choose(() => {
      startPin = place;
      say(dest ? 'Start pinned' : 'Start pinned: now press and hold where to go');
      if (dest) startRoute();
      requestDraw();
    })}, el('span', {style: 'width:12px;height:12px;border-radius:50%;background:#22c55e;box-shadow:0 0 0 3px rgba(34,197,94,.3)'}), 'Start here'),
    el('button', {class: 'on', onclick: choose(() => {
      setDest(Object.assign({name: null}, place));
      // with a start pinned, the route comes at once
      if (startPin) startRoute();
    })}, icon('pin'), 'Go here'),
    el('button', {'aria-label': 'Mark this place with a flag or an emoji', onclick: choose(() => openComposer(null, {place, where: 'at the place pinned'}, true))}, icon('flag'), 'Mark'),
    el('button', {'aria-label': 'Archive this place: create a new archive, or add to one', onclick: choose(() => archivePlace(place))}, icon('album'), 'Archive'),
    el('button', {'aria-label': 'Close', class: 'ghost', onclick: choose(() => null)}, icon('close')));
  $('map').append(bar);
  // above the finger, with room for it; below it where there is no room above
  const x = at.x - box.left;
  const y = at.y - box.top;
  const above = y - bar.offsetHeight - 40;
  // (clear of the buttons on the right)
  bar.style.left = `${Math.max(8, Math.min(box.width - bar.offsetWidth - 68, x - bar.offsetWidth / 2))}px`;
  bar.style.top = `${above >= 8 ? above : Math.min(box.height - bar.offsetHeight - 8, y + 40)}px`;
  setTimeout(() => bar.remove(), 8000);
}
surface.addEventListener('pointermove', (e) => {
  if (pressAt && Math.hypot(e.clientX - pressAt.x, e.clientY - pressAt.y) > 8) {
    clearTimeout(pressTimer);
    pressAt = null;
  }
});
surface.addEventListener('pointerup', () => {
  clearTimeout(pressTimer);
  pressAt = null;
});

// from the GPS position, else from the middle of the map
function startRoute() {
  if (!dest) return;
  // no position and no start pinned, and the map's middle is the destination itself: there is nowhere to come from
  if (!me && !startPin && distanceKm({lat: state.lat, lon: state.lon}, dest) < 0.05) {
    // from your position: found first, then the route comes by itself
    routeWhenFound = true;
    locateMe();
    say('Finding your position to start from it… (or tap "Pick on map" to choose the start)', 9000);
    return;
  }
  routeWhenFound = false;
  // some phones only allow speech that starts from a tap: say something silent now
  if (state.voice && 'speechSynthesis' in window) {
    const unlock = new SpeechSynthesisUtterance(' ');
    unlock.volume = 0;
    speechSynthesis.speak(unlock);
  }
  if (nav) nav.stopped = true;
  const mode = state.mode;
  try {
    // (a pin without a name is kept by its plus code)
    places.remember(dest.name || PlusCode.encode(dest.lat, dest.lon), dest.lat, dest.lon);
  } catch (error) {
    void 0;
  }
  const navigatorObject = new Navigator(new Router(tileSource), dest, {
    mode,
    routeOptions: () => ({prefer: state.prefer, avoid: reports.avoid(mode), roads: mapEdits.roads(), alternatives: routeVia.length ? 0 : 2, via: routeVia}),
    onChange: () => {
      if (navigatorObject.stopped) return;
      guide();
      updateNav();
      requestDraw();
    },
  });
  nav = navigatorObject;
  guidance = new Guidance(mode, dest.name, state.language);
  // first the trip to look at (its ways, time and distance), then Start
  previewing = true;
  nav.plan(startPin || me || {lat: state.lat, lon: state.lon});
  updateNav();
  updateDest();
}

// whether the route is being looked at before Start
let previewing = false;
// Route was pressed before the position was known: it is planned when the position comes
let routeWhenFound = false;

// Start: navigation along the way chosen (from your position: ◎ is asked for when it isn't known)
function startNavigation() {
  previewing = false;
  if (me) follow = true;
  else if (!startPin && !watching) locateMe();
  keepScreenOn(true);
  if (guidance) guidance.said.clear();
  guide();
  updateNav();
  updateDest();
  requestDraw();
}

// the buttons to drive a route by itself: on a trip under way, without GPS (a position set by hand), or while it drives
function updateSimButtons() {
  const box = $('simbar');
  const show = !!(nav && nav.route && !previewing && !startPin && (simulation || !me || me.manual));
  box.hidden = !show;
  if (!show) return;
  const key = simulation ? 'on' : 'off';
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  box.textContent = '';
  box.append(el('button', {type: 'button', onclick: simulateTrip}, simulation ? '■ Stop driving' : '▶ Drive it (test, no GPS)'),
    simulation ? el('button', {type: 'button', onclick: wrongTurn}, '↪ Wrong turn') : null);
}

// Ends the route and navigation
function stopRoute() {
  stopSimulation('');
  startPin = null;
  routeVia = [];
  previewing = false;
  if (nav) nav.stopped = true;
  nav = null;
  guidance = null;
  if ('speechSynthesis' in window) speechSynthesis.cancel();
  keepScreenOn(false);
  updateNav();
  updateDest();
  requestDraw();
}

// Updates the navigation banner
function updateNav() {
  const going = !!nav && !previewing;
  $('nav').hidden = !going;
  document.body.classList.toggle('navigating', going);
  $('search').hidden = going;
  if (previewing) updateDest();
  shareRoute();
  $('voice').textContent = '';
  $('voice').append(icon(state.voice ? 'volume' : 'mute'));
  $('voice').classList.toggle('off', !state.voice);
  $('voice').setAttribute('aria-pressed', String(state.voice));
  if (!nav) return;
  const s = nav.state;
  let top;
  let bottom = '';
  if (s.status === 'planning' || s.status === 'rerouting') {
    top = s.status === 'planning' ? 'Planning the route…' : 'Off the route: a new one…';
  } else if (s.status === 'failed') {
    top = 'No route';
    bottom = s.error;
  } else if (s.status === 'arrived') {
    top = `You have arrived${dest && dest.name ? ` at ${dest.name}` : ''}`;
  } else if (!me || startPin) {
    // the headline short (how far, how long); the rest below it
    const r = nav.route;
    top = `${formatKm(r.km)} · ${Trip.duration(r.minutes)}`;
    const f = Trip.fuel(r.km, r.mode);
    const trust = Trip.confidence(r, {source: tileSource.template});
    bottom = [`by ${{car: 'car', moto: 'motorcycle', bike: 'bike', foot: 'foot'}[r.mode] || r.mode}, arriving about ${Trip.arrival(r.minutes)}${f ? `, fuel about ${f.litres < 1 ? f.litres.toFixed(2) : f.litres.toFixed(1)} L` : ''}`,
      startPin ? 'from the pinned start (the mode below plans it again)' : 'from the middle of the map (◎ for live navigation)',
      `confidence ${trust.level}${trust.level === 'high' ? '' : ` (${trust.why})`}`].join(' · ');
  } else {
    const next = Phrases.step(s.next, state.language);
    top = /^head /i.test(s.next) ? next : `${s.in < 0.03 ? 'Now' : `In ${formatKm(s.in)}`}: ${next}`;
    bottom = `${formatKm(s.left)} · ${Trip.duration(s.minutes)} left · arriving ${Trip.arrival(s.minutes)}${s.status === 'off route' ? ' · off the route' : ''}`;
  }
  $('navnext').textContent = top;
  $('navleft').textContent = bottom;
  // the picture of what comes next: the turn, the arrival, or the route
  const picture = s.status === 'failed' ? 'alert' : s.status === 'arrived' ? 'flag' : s.status === 'planning' || s.status === 'rerouting' ? 'clock' :
    !me || startPin ? 'navigate' : /^arrive/i.test(s.next || '') ? 'flag' : /^stop/i.test(s.next || '') ? 'pin' : /^head/i.test(s.next || '') ? 'navigate' :
      /left/i.test(s.next || '') ? 'left' : /right/i.test(s.next || '') ? 'right' : 'straight';
  if ($('navicon').dataset.picture !== picture) {
    $('navicon').dataset.picture = picture;
    $('navicon').textContent = '';
    $('navicon').append(icon(picture));
  }
  // another way: the next of the route's alternatives, with how much longer it takes
  const other = nav.route && nav.route.alternatives && nav.route.alternatives[0];
  $('otherway').hidden = !other || s.status === 'arrived';
  if (other) {
    const more = Math.round(other.minutes - nav.route.minutes);
    $('otherway').textContent = '';
    $('otherway').append(icon('swap'), `Other way: ${more === 0 ? 'about the same time' : `${more > 0 ? '+' : '−'}${Math.abs(more)} min`}, ${formatKm(other.km)}`);
  }
}

// Says what is due now, with the phone's own speech
function guide() {
  if (!nav || !guidance || previewing) return;
  if (!me && nav.state.status !== 'failed') return;
  const text = guidance.update(nav.state, nav.route);
  // ("now" in any language: a double buzz at the turn itself)
  const now = !!(guidance.lastSaid && guidance.lastSaid.now);
  // the last 100 metres: the notes about the destination (its entrance, a photo of the door)
  const stretch = guidance.lastStretch(nav.state, nav.destination, notes.list());
  if (stretch) {
    const close = notes.list().filter((n) => distanceKm(n, nav.destination) <= 0.06);
    if (close.length) showNote(close[0]);
  }
  // battery saver: the screen may go dark between turns, and comes back on close to the next one
  if (state.saver && nav.state.status === 'on route') keepScreenOn(nav.state.in < 0.4);
  if (text && navigator.vibrate) navigator.vibrate(now ? [80, 60, 80] : 60);
  if (!state.voice || !('speechSynthesis' in window) || (!text && !stretch)) return;
  // the direction replaces what is still being said; the notes come after it
  if (text) speechSynthesis.cancel();
  const chosen = state.voiceName && phoneVoices().find((v) => v.name === state.voiceName);
  for (const sentence of [text, stretch].filter(Boolean)) {
    const utterance = new SpeechSynthesisUtterance(sentence);
    utterance.lang = Phrases.lang(state.language).voice;
    if (chosen) utterance.voice = chosen;
    speechSynthesis.speak(utterance);
  }
}

// Keeps the screen on while navigating, where the browser allows it
async function keepScreenOn(on) {
  try {
    if (on && !wakeLock && navigator.wakeLock) wakeLock = await navigator.wakeLock.request('screen');
    if (!on && wakeLock) {
      await wakeLock.release();
      wakeLock = null;
    }
  } catch (error) {
    wakeLock = null;
  }
}

// ---- the menu: live layers, notes, the track, files ----

// what the side panel shows: 'prefs' (☰ in the search bar) or 'settings' (the gear)
let panelKind = 'prefs';
// Opens the preferences
$('menu').onclick = () => {
  panelKind = 'prefs';
  renderPanel();
  $('panel').hidden = false;
};
// Opens the settings
$('settings').onclick = () => {
  panelKind = 'settings';
  renderPanel();
  $('panel').hidden = false;
};
// Closes the menu
$('closepanel').onclick = () => {
  $('panel').hidden = true;
};
// Opens the map sheet: the view, the look, the theme and the live layers
$('layersbtn').onclick = () => {
  renderLayers();
  $('layers').hidden = false;
};
$('closelayers').onclick = () => {
  $('layers').hidden = true;
};
// a tap beside a sheet, or Escape, closes it
for (const id of ['panel', 'layers', 'info']) {
  $(id).addEventListener('click', (e) => {
    if (e.target === $(id)) $(id).hidden = true;
  });
}
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  $('panel').hidden = true;
  $('layers').hidden = true;
  $('info').hidden = true;
});
$('closeinfo').onclick = () => {
  $('info').hidden = true;
};
// the message put away
$('toast').onclick = () => {
  $('toast').hidden = true;
};
// the buttons on the map: a note, a place the map lacks
$('addnote').onclick = () => addNote();
$('addplace').onclick = () => addPlace();
// the plus code in the bar: what it is, to copy or share
$('where').onclick = () => spotCard();
// the credits of the map shown
$('credits').onclick = () => openInfo('Map data',
  ...currentCredits.map((credit) => el('p', {}, credit)),
  el('p', {}, 'Dotpath is made with OpenStreetMap data, open to everyone: openstreetmap.org/copyright'),
  el('p', {}, el('a', {href: 'dist/LICENSES.txt', target: '_blank'}, 'Licences of the software')));
// the live line in the bar: the full report of each layer
$('live').onclick = () => liveCard();
// the weather: switched on the first time, then its full report
// (it unfolds into the full report under it; a second tap folds it)
$('weatherbtn').onclick = () => {
  const weather = layers.get('weather');
  if (weather && !weather.on) layers.toggle('weather');
  $('weathercard').hidden = !$('weathercard').hidden;
  $('weatherbtn').setAttribute('aria-expanded', String(!$('weathercard').hidden));
  renderWeatherCard();
};

// The full weather report, under the weather button (when unfolded)
function renderWeatherCard() {
  const card = $('weathercard');
  if (card.hidden) return;
  const weather = layers.get('weather');
  const w = weather && weather.on ? weather.now : null;
  card.textContent = '';
  const deg = (t) => (Number.isFinite(t) ? `${Math.round(t)}°` : '–');
  if (!w) {
    card.append(el('p', {}, weather ? weather.footer() : 'No weather'));
  } else {
    // now: big, with how it feels, the wind and the rain
    const facts = [Number.isFinite(w.feels) ? `feels ${deg(w.feels)}` : null, Number.isFinite(w.wind) ? `wind ${Math.round(w.wind)} km/h ${w.from}` : null,
      Number.isFinite(w.humidity) ? `humidity ${Math.round(w.humidity)}%` : null].filter(Boolean);
    card.append(el('div', {class: 'wnow'}, el('span', {class: 'wsym'}, w.symbol), el('div', {}, el('b', {}, `${deg(w.temp)}C`), el('span', {}, w.words)),
      el('small', {}, facts.join(' · '))));
    // the next 24 hours, every 3 hours, in a row that scrolls
    const hours = (w.hours || []).filter((h, i) => i > 0 && i % 3 === 0);
    if (hours.length) {
      card.append(el('div', {class: 'wlabel'}, 'Next hours'), el('div', {class: 'whours'}, ...hours.map((h) => el('div', {class: 'whour'},
        el('small', {}, h.time), el('span', {class: 'wsym'}, h.symbol), el('b', {}, deg(h.temp)),
        el('small', {class: 'wrain'}, Number.isFinite(h.chance) && h.chance >= 10 ? `${h.chance}%` : ' ')))));
    }
    // the coming days: each with its range of temperatures, as a bar on the week's scale
    const days = w.days || [];
    if (days.length) {
      const lows = days.map((d) => d.low).filter(Number.isFinite);
      const highs = days.map((d) => d.high).filter(Number.isFinite);
      const min = Math.min(...lows);
      const span = Math.max(1, Math.max(...highs) - min);
      card.append(el('div', {class: 'wlabel'}, 'Forecast'), el('div', {class: 'wdays'}, ...days.map((d, i) => {
        const left = Number.isFinite(d.low) ? (d.low - min) / span * 100 : 0;
        const width = Number.isFinite(d.high) && Number.isFinite(d.low) ? Math.max(6, (d.high - d.low) / span * 100) : 0;
        return el('div', {class: 'wday', title: d.words},
          el('b', {}, i === 0 ? 'Today' : Weather.dayName(d.date)), el('span', {class: 'wsym'}, d.symbol),
          el('small', {class: 'wrain'}, Number.isFinite(d.chance) && d.chance >= 20 ? `${d.chance}%` : ''),
          el('small', {}, deg(d.low)), el('span', {class: 'wbar'}, el('i', {style: `left:${left}%;width:${width}%`})), el('small', {}, deg(d.high)));
      })));
    }
    const t = w.today || {};
    const old = weather.age();
    card.append(el('p', {}, `${t.sunrise ? `Sunrise ${t.sunrise}, sunset ${t.sunset}. ` : ''}${old ? `Updated ${old}. ` : ''}Weather data by Open-Meteo.com`));
  }
  card.append(
    el('button', {class: 'off', onclick: (e) => {
      e.stopPropagation();
      layers.toggle('weather');
      card.hidden = true;
      updateBar();
    }}, 'Switch the weather off'));
}

// ---- the drawer of map buttons ----

// Opens or closes the drawer (remembered, unless at the start)
function openSide(open, remember = true) {
  state.side = open;
  $('side').classList.toggle('open', open);
  $('sidehandle').setAttribute('aria-expanded', String(open));
  $('sidehandle').setAttribute('aria-label', open ? 'Hide the map buttons' : 'Show the map buttons');
  if (remember) saveState();
}
// (each button its place in the order they drop)
[...$('sidebody').children].forEach((child, i) => child.style.setProperty('--i', i));
$('sidehandle').onclick = () => openSide(!state.side);
openSide(state.side, false);

// ---- explore by touch: a finger on the map hears the names and feels the lines ----
let exploring = false;
let explored = {name: null, onLine: false, at: 0};

// Starts exploring (in the dots look, where the cells can be read)
function startExplore() {
  if (state.look !== 'terminal') $('look').onclick();
  exploring = true;
  explored = {name: null, onLine: false, at: 0};
  document.body.classList.add('exploring');
  $('explorebar').hidden = false;
  $('exploreinfo').hidden = false;
  $('explorename').textContent = 'Move a finger over the map';
  $('explorewhat').textContent = 'Two fingers move and zoom the map';
  speak('Explore by touch. Move a finger over the map.');
}

// Stops exploring
function stopExplore() {
  exploring = false;
  document.body.classList.remove('exploring');
  $('explorebar').hidden = true;
  $('exploreinfo').hidden = true;
  if ('speechSynthesis' in window) speechSynthesis.cancel();
}
$('exploredone').onclick = () => stopExplore();

// Says a sentence at once, in the directions' language, with the voice chosen
function speak(text) {
  if (!('speechSynthesis' in window)) return;
  speechSynthesis.cancel();
  const words = new SpeechSynthesisUtterance(text);
  words.lang = Phrases.lang(state.language).voice;
  const chosen = state.voiceName && phoneVoices().find((v) => v.name === state.voiceName);
  if (chosen) words.voice = chosen;
  speechSynthesis.speak(words);
}

// What is under the finger: a buzz on drawn lines, the nearest name said aloud when it changes
function exploreAt(at) {
  if (!size || !renderer.canvas) return;
  const box = cells.getBoundingClientRect();
  const column = Math.floor((at.x - box.left) / CELL_W);
  const row = Math.floor((at.y - box.top) / CELL_H);
  if (column < 0 || row < 0 || column >= size.columns || row >= size.rows) return;
  const buffer = renderer.canvas.buffer;
  const onLine = !!buffer.pixelBuffer[row * size.columns + column];
  if (onLine && !explored.onLine && navigator.vibrate) navigator.vibrate(18);
  explored.onLine = onLine;
  // the name here, or within a cell or two
  let name = null;
  for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [2, 0], [-2, 0], [1, 1], [-1, -1]]) {
    name = renderer.labelAt(column + dx, row + dy);
    if (name) break;
  }
  if (!name || name === explored.name) return;
  explored.name = name;
  const kind = renderer.featuresAt(column, row).map((hit) => hit.feature && hit.feature.layer).find(Boolean) || '';
  $('explorename').textContent = name;
  $('explorewhat').textContent = {road_label: 'a street', place_label: 'a place', poi_label: 'a place', water_label: 'water'}[kind] || (onLine ? 'on a line of the map' : '');
  if (navigator.vibrate) navigator.vibrate([12, 40, 12]);
  speak(name);
}

// ---- directions: the button, then a tap on the map where to go ----
let picking = false;
$('directions').onclick = () => {
  picking = !picking;
  $('directions').classList.toggle('picking', picking);
  if (picking) say('Tap the map where you want to go (move and zoom it first if you need). You can also pick a start there.', 8000);
};

// Opens the info sheet with a title and its content
function openInfo(title, ...content) {
  $('infotitle').textContent = title;
  $('infobody').textContent = '';
  $('infobody').append(...content);
  $('info').hidden = false;
}

// The middle of the map as an address: its plus code, what that is, and ways to use it
function spotCard() {
  const spot = touchedPlace || {lat: state.lat, lon: state.lon};
  const code = PlusCode.encode(spot.lat, spot.lon);
  let town = null;
  try {
    town = placeIndex.nearestTown ? placeIndex.nearestTown(spot) : null;
  } catch (error) {
    town = null;
  }
  const short = town ? PlusCode.address(spot.lat, spot.lon, town) : null;
  const copy = (text) => {
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(() => say('Copied'), () => say(text, 8000));
    else say(text, 8000);
  };
  openInfo('This spot',
    el('div', {class: 'big'}, short || code),
    el('p', {}, `${short ? `${code} · ` : ''}${spot.lat.toFixed(5)}, ${spot.lon.toFixed(5)} - ${touchedPlace ? 'where you touched the map' : 'the middle of the map'}`),
    el('div', {class: 'buttons'},
      el('button', {class: 'primary', onclick: () => copy(short || code)}, icon('copy'), 'Copy'),
      el('button', {onclick: () => {
        const text = `${short || code}\nhttps://www.openstreetmap.org/?mlat=${spot.lat.toFixed(5)}&mlon=${spot.lon.toFixed(5)}#map=17/${spot.lat.toFixed(5)}/${spot.lon.toFixed(5)}`;
        if (navigator.share) navigator.share({text}).catch(() => null);
        else copy(text);
      }}, icon('share'), 'Share'),
      el('button', {onclick: () => {
        $('info').hidden = true;
        setDest({lat: spot.lat, lon: spot.lon, name: short || code});
      }}, icon('pin'), 'Go here')),
    el('h4', {}, icon('info'), 'What is a plus code?'),
    el('p', {}, 'An address for any spot on Earth, about 3 m across, where there is no street name or house number: a market stall, a house in a new area, a farm. ' +
      'Give it to a taxi driver, a delivery or a friend: they type it into Dotpath or Google Maps and come to the very spot. The short form needs the town with it.'));
}

// The full report of the live layers that are on
function liveCard() {
  const on = layers.layers.filter((layer) => layer.on);
  const content = [];
  for (const layer of on) {
    const rows = layer.details ? layer.details() : [['', layer.footer() || '']];
    content.push(el('h4', {}, layer.name.charAt(0).toUpperCase() + layer.name.slice(1)));
    for (const [label, text] of rows) content.push(label ? el('div', {class: 'kv'}, el('b', {}, label), el('div', {}, text)) : el('p', {}, text));
  }
  if (!on.length) content.push(el('p', {}, 'No live layer is on: switch one on in the map sheet.'));
  content.push(el('div', {class: 'buttons'}, el('button', {onclick: () => {
    $('info').hidden = true;
    $('layersbtn').onclick();
  }}, icon('layers'), 'Live layers')));
  openInfo('Live', ...content);
}

// An icon of the page's set (see the <symbol>s in index.html)
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'i');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `#i-${name}`);
  svg.append(use);
  return svg;
}

// A row of choices, one of them chosen: options [[value, label, icon]]; pick(value) when one is tapped
function segment(options, current, pick) {
  const box = el('div', {class: 'segment'});
  for (const [value, label, picture] of options) {
    const button = el('button', {type: 'button', 'data-value': value, class: value === current ? 'sel' : ''}, picture ? icon(picture) : null, label);
    button.onclick = () => {
      for (const other of box.children) other.classList.toggle('sel', other === button);
      pick(value);
    };
    box.append(button);
  }
  return box;
}

// A row with a switch: label, a line about it, on or off, and what to do when it changes
function switchRow(label, about, on, change, disabled = false) {
  const box = el('input', {type: 'checkbox', class: 'switch'});
  box.checked = on;
  box.disabled = disabled;
  box.onchange = () => change(box.checked);
  return el('label', {class: 'row'}, el('div', {class: 'text'}, label, about ? el('small', {}, about) : null), box);
}

// Creates an element with attributes and children
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (key.startsWith('on')) node[key] = value;
    else if (key === 'class') node.className = value;
    else node.setAttribute(key, value);
  }
  for (const child of children) if (child !== null && child !== undefined) node.append(child);
  return node;
}

// the pin, else your position, else the middle
function notePlace() {
  if (dest) return {place: dest, where: 'at the 📍'};
  if (me) return {place: me, where: 'at your position'};
  return {place: {lat: state.lat, lon: state.lon}, where: 'in the middle of the map'};
}

// Fills the menu: settings first, then reports, sharing, additions, notes, the track, files and credits; the
// chips at the top jump to each
function renderPanel() {
  const body = $('panelbody');
  body.textContent = '';
  $('paneltitle').textContent = panelKind === 'prefs' ? 'Preferences' : 'Settings';
  const section = (id, picture, title) => {
    const box = el('section', {id: `sec-${id}`}, el('h3', {}, el('span', {class: 'hicon'}, icon(picture)), title));
    body.append(box);
    return box;
  };
  if (panelKind === 'prefs') {
    // (one card, under the title)
    const box = el('section', {id: 'sec-prefs'});
    body.append(box);
    renderSettings(box);
    return;
  }
  // the theme, routes, voice and the rest first: where people look for them (also under ☰)
  renderSettings(section('prefs', 'sliders', 'Preferences'));
  guideSection(section('guide', 'info', 'How to use Dotpath'));
  offlineSection(section('offline', 'dl', 'Offline maps'));
  renderShare(section('share', 'share', 'Share and SOS'));
  savedSection(section('saved', 'note', 'Saved on this phone'));
  filesSection(section('files', 'folder', 'Files'));
  const about = section('about', 'info', 'About');
  about.append(el('p', {style: 'color:var(--text);font-weight:650;font-size:15px'}, ABOUT_DOTPATH),
    el('p', {}, `This version was built on ${self.DOTPATH_BUILD || 'an unknown date'}.`),
    el('p', {}, 'It reuses open-source code from MapSCII, the terminal map by Michael Straßburger and its contributors (MIT licence).'),
    el('p', {}, 'Map data © OpenStreetMap contributors; tiles by OpenMapTiles and OpenFreeMap; imagery by Esri, Maxar, Earthstar Geographics; terrain from the Mapzen terrain tiles on AWS; satellites from CelesTrak, earthquakes from the USGS, weather by Open-Meteo.com. ',
      el('a', {href: 'dist/LICENSES.txt', target: '_blank'}, 'Licences')));
}

// ---- offline maps: areas downloaded before the signal goes ----

// the areas kept: [{name, z0, z1, tiles: [[z, x, y]], bytes, at}]
function offlineAreas() {
  try {
    const list = JSON.parse(localStorage.getItem('offline-areas') || '[]');
    return Array.isArray(list) ? list.filter((a) => a && Array.isArray(a.tiles)) : [];
  } catch (error) {
    return [];
  }
}
function saveAreas(list) {
  try {
    localStorage.setItem('offline-areas', JSON.stringify(list));
  } catch (error) {
    say('The phone\'s storage for this app is full');
  }
}

// The map tiles of the area on the screen, from a little coarser than now down to the streets (zoom 14)
function areaTiles() {
  const box = $('map').getBoundingClientRect();
  const c = utils.ll2tile(state.lon, state.lat, 0);
  const halfW = box.width / 2 / scale();
  const halfH = box.height / 2 / scale();
  const z0 = Math.max(0, Math.min(14, Math.floor(state.zoom) - 3));
  const tiles = [];
  for (let z = z0; z <= 14; z++) {
    const n = 2 ** z;
    const x0 = Math.floor((c.x - halfW) * n);
    const x1 = Math.floor((c.x + halfW) * n);
    const y0 = Math.max(0, Math.floor((c.y - halfH) * n));
    const y1 = Math.min(n - 1, Math.floor((c.y + halfH) * n));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) tiles.push([z, ((x % n) + n) % n, y]);
  }
  return {z0, tiles};
}

// about this many bytes a map tile (OpenFreeMap: a few KB in the country, ~50-100 KB in a dense city at zoom 14)
const TILE_BYTES = 45000;
let downloading = null;

// The offline maps: download the area on the screen, and the areas kept
function offlineSection(body) {
  const {z0, tiles} = areaTiles();
  const tooMany = tiles.length > 3000;
  body.append(el('p', {}, 'Download the area on the screen before you lose the signal: its streets, places and names stay on the phone, for the map, search and routes without internet. Zoom out to take a bigger area.'));
  if (downloading) {
    body.append(el('div', {class: 'progress'}, el('div', {class: 'bar', style: `width:${Math.round(100 * downloading.done / downloading.total)}%`})),
      el('p', {}, `${downloading.done} of ${downloading.total} parts · ${(downloading.bytes / 1e6).toFixed(1)} MB`),
      el('div', {class: 'buttons'}, el('button', {onclick: () => {
        downloading.stop = true;
      }}, 'Stop')));
  } else {
    body.append(el('div', {class: 'kv'}, el('b', {}, 'This area'), el('div', {}, tooMany ? 'Too big: zoom in a little' :
      `${tiles.length} parts of the map, about ${Math.max(1, Math.round(tiles.length * TILE_BYTES / 1e6))} MB (an estimate)`)));
    body.append(el('div', {class: 'buttons'}, el('button', {class: 'primary', onclick: () => downloadArea(z0, tiles)}, icon('dl'), 'Download this area')));
    if (tooMany) body.lastChild.firstChild.disabled = true;
  }
  const areas = offlineAreas();
  for (const area of areas) {
    body.append(el('div', {class: 'row'},
      el('div', {class: 'text', onclick: () => {
        const [z, x, y] = area.tiles[0];
        const n = 2 ** z;
        goTo(Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + 0.5) / n))) * 180 / Math.PI, (x + 0.5) / n * 360 - 180, Math.max(z + 3, 12));
      }}, area.name, el('small', {}, `${(area.bytes / 1e6).toFixed(1)} MB · ${new Date(area.at).toLocaleDateString()}`)),
      el('button', {class: 'ghost', 'aria-label': 'Remove', onclick: async () => {
        if (!confirm(`Remove "${area.name}" from the phone?`)) return;
        const rest = offlineAreas().filter((a) => a.at !== area.at);
        const kept = new Set(rest.flatMap((a) => a.tiles.map((t) => t.join('/'))));
        await tileSource.removeArea(area.tiles.filter((t) => !kept.has(t.join('/'))).map(([z, x, y]) => ({z, x, y})));
        saveAreas(rest);
        renderPanel();
      }}, icon('trash'))));
  }
}

// Downloads the area's tiles, showing the progress in the settings
async function downloadArea(z0, tiles) {
  if (isOffline()) {
    say('There is no internet now: download areas while you have a connection');
    return;
  }
  const mb = Math.max(1, Math.round(tiles.length * TILE_BYTES / 1e6));
  if (!confirm(`Download about ${mb} MB for this area? (Use Wi-Fi if your data is limited.)`)) return;
  let town = null;
  try {
    town = placeIndex.nearestTown ? placeIndex.nearestTown({lat: state.lat, lon: state.lon}) : null;
  } catch (error) {
    town = null;
  }
  const name = town ? `Around ${town.name}` : `Area at ${PlusCode.encode(state.lat, state.lon)}`;
  downloading = {done: 0, total: tiles.length, bytes: 0, stop: false};
  if (!$('panel').hidden) renderPanel();
  let last = 0;
  const result = await tileSource.downloadArea(tiles.map(([z, x, y]) => ({z, x, y})), (done, total, bytes) => {
    Object.assign(downloading, {done, bytes});
    if (Date.now() - last > 400 && !$('panel').hidden) {
      last = Date.now();
      renderPanel();
    }
  }, () => downloading.stop);
  const stopped = downloading.stop;
  downloading = null;
  if (result.done) {
    saveAreas([...offlineAreas(), {name, z0, tiles: tiles.slice(0, result.done), bytes: result.bytes, at: Date.now()}]);
  }
  say(stopped ? `Stopped: ${result.done} of ${tiles.length} parts are on the phone` :
    `${name} is on the phone (${(result.bytes / 1e6).toFixed(1)} MB)${result.failed ? `; ${result.failed} parts could not be loaded` : ''}`, 7000);
  if (!$('panel').hidden) renderPanel();
}

// The steps of the guide: [picture, what, how]
const GUIDE = [
  ['search', 'Find a place', 'Type it in "Where to?": a name, an address, a plus code or coordinates. With internet, places all over the world are found.'],
  ['navigate', 'Get directions', 'Tap Directions, then tap the map where you want to go, and choose "Go here", then Route. You can also double-tap the map, or press and hold it.'],
  ['pin', 'Start somewhere else', 'Choose "Start here" where the trip starts, then "Go here" where it ends: the route is drawn at once, with its distance and time. Car, moto, bike or walk plan it again.'],
  ['locate', 'Be guided', 'Tap ◎ so Dotpath knows where you are, then Route: the next turn shows at the top and the voice says it.'],
  ['noteadd', 'Keep a memory of a place', 'The note button keeps words, emoji, photos, videos, songs and files at a place; they show on the map as sticky notes.'],
  ['plus', 'Report the road', 'The round + button: a flood, a blocked road, a pothole... in two taps. Routes then avoid it.'],
  ['dl', 'Use it without internet', 'Settings, Offline maps: download the area on the screen before you go.'],
  ['users', 'Travel together', 'The Groups button: create your account, make a group and invite people by email. You see each other on the map, chat, call, and can suggest a shorter way to someone while they drive.'],
  ['album', 'Keep memories', 'Archives: photos, videos, songs, notes and documents of a trip, each where it was. Record the way you travel, then play it back as a collage. Double-tap a place to archive it.'],
  ['layers', 'Change the map', 'The layers button: map, satellite, hybrid or relief, dots or sharp, and live layers such as the weather.'],
];

// The guide, as rows
function guideSection(body) {
  for (const [picture, what, how] of GUIDE) {
    body.append(el('div', {class: 'row'}, el('span', {class: 'hicon'}, icon(picture)),
      el('div', {class: 'text'}, what, el('small', {}, how))));
  }
}

// The first time Dotpath opens: the guide (not in the tests)
function welcome() {
  let seen = true;
  try {
    seen = !!localStorage.getItem('welcomed');
    localStorage.setItem('welcomed', '1');
  } catch (error) {
    seen = true;
  }
  if (seen || debug) return;
  const body = el('div');
  guideSection(body);
  openInfo('Welcome to Dotpath', body,
    el('div', {class: 'buttons'}, el('button', {class: 'primary', onclick: () => {
      $('info').hidden = true;
    }}, 'Start')));
}

// The notes and the places added to the map, kept on this phone: to look at, share or delete (they are added
// with the buttons on the map)
function savedSection(body) {
  const mine = notes.list();
  const added = mapEdits.list();
  if (!mine.length && !added.length) {
    body.append(el('p', {}, 'Nothing yet. Add a note or a place the map lacks with the buttons on the right of the map.'));
  }
  if (mine.length) {
    body.append(el('h4', {}, `Notes (${mine.length})`));
    notesSection(body);
  }
  if (added.length) {
    body.append(el('h4', {}, `Places and roads you added (${added.length})`));
    renderAdditions(body);
  }
}

// who made Dotpath, in its author's words
const ABOUT_DOTPATH = 'Dotpath was created by Kudi Aye Lordlister.';

// The notes: add one, export them, and each with its photo and recording
function notesSection(body) {
  const mine = notes.list();
  body.append(el('div', {class: 'buttons'},
    mine.length ? el('button', {onclick: () => share('notes.geojson', notes.geojson(), 'application/geo+json')}, 'Export GeoJSON') : null,
    mine.length ? el('button', {onclick: () => share('notes.gpx', FieldNotes.toGPX(mine), 'application/gpx+xml')}, 'Export GPX') : null));
  for (const note of mine.slice().reverse().slice(0, 50)) {
    body.append(el('div', {class: 'row'},
      el('div', {class: 'text', onclick: () => {
        goTo(note.lat, note.lon, 17);
        showNote(note);
      }}, note.title, el('small', {}, `${attachedCount(note) ? `📎 ${attachedCount(note)} · ` : ''}${note.text ? `${note.text} · ` : ''}${PlusCode.encode(note.lat, note.lon)}`)),
      el('button', {class: 'ghost', 'aria-label': 'Attach more', onclick: () => {
        $('panel').hidden = true;
        openComposer(note);
      }}, icon('clip')),
      el('button', {class: 'ghost', 'aria-label': 'Delete', onclick: () => {
        if (!confirm(`Delete the note "${note.title}"?`)) return;
        deleteNote(note);
        renderPanel();
      }}, icon('trash'))));
  }
}

// The track card (the track button on the map): record the way you go, save it as GPX, or add it to the map
// as a road
function trackCard() {
  const content = [el('p', {}, track.points.length ? `${track.points.length} points, ${formatKm(track.km())}${track.recording ? ' - recording' : ''}` :
    track.recording ? 'Recording: the points come with your position (◎).' : 'Records the way you go, with your position, to keep as a GPX file or add to the map as a road it lacks.')];
  content.push(el('div', {class: 'buttons'},
    el('button', {class: track.recording ? 'danger' : 'primary', onclick: () => {
      if (track.recording) track.stop();
      else {
        track.start();
        watchPosition();
      }
      updateBar();
      trackCard();
    }}, track.recording ? '■ Stop recording' : '● Record'),
    track.points.length > 1 ? el('button', {onclick: () => share(`track-${new Date().toISOString().slice(0, 10)}.gpx`, track.gpx(), 'application/gpx+xml')}, 'Save GPX') : null,
    track.points.length > 1 ? el('button', {onclick: () => {
      const name = prompt('Name of the road (optional):', '');
      if (name === null) return;
      try {
        const edit = mapEdits.addRoad({points: track.points, name});
        say(`Added a road of ${formatKm(Gpx.length(edit.points))}`);
      } catch (error) {
        say(error.message);
      }
      requestDraw();
    }}, icon('placeadd'), 'Add as a road') : null,
    track.points.length ? el('button', {onclick: () => {
      if (!confirm('Clear the recorded track?')) return;
      track.clear();
      requestDraw();
      trackCard();
    }}, 'Clear') : null));
  openInfo('Your track', ...content);
}
$('trackbtn').onclick = () => trackCard();

// ---- no internet ----

// Whether the phone is offline: it says so, or downloads have lately found no connection (a phone may say it is
// online with no data flowing)
// (what the downloads do decides, not only the browser: some Androids, e.g. in Waydroid, say "offline" while the
// internet works)
function isOffline() {
  const s = Net.status;
  // the latest download failed, a moment ago
  if (s.lastFail > s.lastOk && Date.now() - s.lastFail < 60000) return true;
  // the browser says offline, and nothing has come from the internet yet
  return navigator.onLine === false && !s.lastOk;
}
let wasOffline = false;
// Shows or hides the "no internet" sign; says when the connection is back
function updateOffline() {
  const off = isOffline();
  $('offline').hidden = !off;
  if (wasOffline && !off) say('Back online: new maps and live data load again');
  wasOffline = off;
}
// (the service worker says when the network failed, though it answered from the cache)
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', (e) => {
    if (!e.data || typeof e.data.dotpathNet !== 'boolean') return;
    Net.status[e.data.dotpathNet ? 'lastOk' : 'lastFail'] = Date.now();
    updateOffline();
  });
}
window.addEventListener('online', updateOffline);
window.addEventListener('offline', updateOffline);
setInterval(updateOffline, 5000);
// What works without internet
$('offline').onclick = () => openInfo('No internet',
  el('p', {}, 'The phone has no internet connection now. Dotpath keeps working with what is saved on this phone:'),
  el('div', {class: 'kv'}, el('b', {}, 'Works'), el('div', {}, 'the maps and satellite pictures you have already looked at, search for the places in them, routes over them, your position, notes, reports, places you added and your track')),
  el('div', {class: 'kv'}, el('b', {}, 'Waits'), el('div', {}, 'places you have not looked at yet, the weather and other live layers, sharing your position online')),
  el('p', {}, 'They load by themselves as soon as the connection is back. Tip: with internet, download the areas you need in Settings, Offline maps.'));

// Files: GPX tracks and waypoints to show, notes, reports and additions to merge
function filesSection(body) {
  body.append(el('p', {}, 'Open GPX tracks and waypoints to see them on the map, or GeoJSON from MapSCII or another phone: notes, road reports and map additions are merged.'));
  body.append(el('div', {class: 'buttons'}, el('button', {onclick: () => $('file').click()}, icon('folder'), 'Open GPX / GeoJSON…')));
  for (const file of opened) {
    body.append(el('div', {class: 'row'},
      el('div', {class: 'text', onclick: () => {
        const all = [...file.lines.flat(), ...file.points];
        if (all.length) goTo(all[0].lat, all[0].lon, 14);
      }}, file.name, el('small', {}, `${file.lines.length} track${file.lines.length === 1 ? '' : 's'}, ${file.points.length} point${file.points.length === 1 ? '' : 's'}`)),
      el('button', {class: 'ghost', 'aria-label': 'Remove', onclick: () => {
        opened = opened.filter((other) => other !== file);
        saveOpened();
        renderPanel();
        requestDraw();
      }}, icon('close'))));
  }
}

// What each map type shows, and what it is good for
const VIEW_ABOUT = {
  map: 'Streets, buildings and places from OpenStreetMap: for finding your way.',
  satellite: 'Photos from above: see the buildings, fields, rivers and roads as they really look.',
  hybrid: 'The satellite photos with the roads and names on top.',
  relief: 'The shape of the land: hills and valleys shaded as if lit from the north-west, coloured by height. For hiking and cycling, ' +
    'or to see where it is steep, where water runs and where it floods. Flat towns look plain in it.',
  '3d': 'The land in perspective, as if flying above the middle of the map: shows mountains, valleys and slopes. ' +
    'It is only useful where the land is hilly; turn it with the arrows at the bottom.',
};

// Which names the dots look writes: few (towns, streets, water), balanced (also the main places), or all
const LABEL_LEVELS = {few: /^(poi_label|rail_station_label|airport_label|housenum_label)/, balanced: /^(poi_label_[34]|housenum_label)/, all: null};
function applyLabels() {
  renderer.hiddenLabels = LABEL_LEVELS[state.labels] || null;
}
applyLabels();

// The colours of the dots, as the map's style has them: [[CSS colour, what]]
function dotKey() {
  const c = (darkStyle.constants || {});
  return [[c['@road_motorway'], 'Motorways'], [c['@road_trunk_primary'], 'Main roads'], [c['@road_street'], 'Streets'], [c['@road_path_pedestrian'], 'Paths'],
    [c['@building'], 'Buildings'], [c['@water'], 'Water'], [c['@landuse_park'], 'Parks'], [c['@place_label_city'], 'Towns (names)'],
    [c['@poi_label_1'], 'Places (names)'], ['#d6007f', 'Your route']].filter(([colour]) => colour);
}

// The map sheet: the view, the look, the theme and the live layers
function renderLayers() {
  const body = $('layersbody');
  body.textContent = '';
  body.append(el('div', {class: 'label'}, 'Map type'));
  body.append(el('div', {class: 'tiles'}, ...VIEWS.map(([value, name]) => el('button', {type: 'button', class: `tile${state.view === value ? ' sel' : ''}`, onclick: () => {
    $('view').value = value;
    $('view').onchange();
    renderLayers();
  }}, el('div', {class: `pic ${value === '3d' ? 'd3' : value}`}), name))));
  body.append(el('p', {class: 'about'}, VIEW_ABOUT[state.view]));
  if (state.look === 'terminal') {
    // reading the dots: how many names, what the colours mean
    body.append(el('div', {class: 'label'}, 'Names on the dots'));
    body.append(segment([['few', 'Few'], ['balanced', 'Balanced'], ['all', 'All']], state.labels, (value) => {
      state.labels = value;
      applyLabels();
      saveState();
      requestDraw();
    }));
    body.append(el('div', {class: 'label'}, 'What the dots are'));
    body.append(el('div', {class: 'dotkey'}, ...dotKey().map(([colour, name]) => el('div', {}, el('span', {class: 'dots', style: `color:${colour}`}, '••••'), name))));
    body.append(el('div', {class: 'row'}, el('div', {class: 'text'}, 'Explore by touch', el('small', {}, 'Move a finger over the map to hear the streets and places under it, and feel a buzz on the lines')),
      el('button', {type: 'button', onclick: () => {
        $('layers').hidden = true;
        startExplore();
      }}, 'Open')));
  } else {
    body.append(el('p', {class: 'about'}, 'The SHARP button on the right switches back to the dots, where names, a key of the dots and explore by touch are.'));
  }
  body.append(el('div', {class: 'label'}, 'Live layers'));
  for (const layer of layers.layers) {
    const row = switchRow(layer.name.charAt(0).toUpperCase() + layer.name.slice(1), null, layer.on, () => {
      layers.toggle(layer.id);
      renderLayers();
    }, !!layer.browserBlocked);
    row.querySelector('.text').append(el('small', {'data-layer': layer.id}, layerText(layer)));
    body.append(row);
  }
}

// Dark, light, or as the phone is set
function themeChoice() {
  return segment([['dark', 'Dark', 'moon'], ['light', 'Light', 'sun'], ['amber', 'Amber', 'crt'], ['auto', 'Auto', 'auto']], state.theme, (value) => {
    state.theme = value;
    saveState();
    applyColours();
  });
}

const LAYER_ABOUT = {satellites: 'space stations and bright satellites, moving live (~30 KB a day)', quakes: 'earthquakes of M2.5 and up in the last 24 hours (USGS)',
  aircraft: 'only in the APK version: the servers don\'t allow browsers', weather: 'the weather in the middle of the map (Open-Meteo)'};
// The settings in the menu: the way routes are chosen, the language, colours and the battery
function renderSettings(body) {
  const choice = (label, key, options) => {
    const select = el('select', {'aria-label': label});
    for (const [value, text] of options) {
      const option = el('option', {value}, text);
      if (state[key] === value) option.selected = true;
      select.append(option);
    }
    select.onchange = () => {
      state[key] = select.value;
      saveState();
      if (key === 'language' && nav && dest) {
        // (the notes at the destination aren't said again)
        const toldNotes = guidance && guidance.toldNotes;
        guidance = new Guidance(state.mode, dest.name, state.language);
        guidance.toldNotes = toldNotes;
      }
      updateNav();
    };
    return el('label', {class: 'row'}, el('div', {class: 'text'}, label), select);
  };
  const row = (label, control, about) => el('div', {class: 'row'}, el('div', {class: 'text'}, label, about ? el('small', {}, about) : null), control);
  body.append(row('Theme', themeChoice()));
  body.append(row('Your position', segment([['pin', 'Pin', 'pin'], ['chat', 'Chat pin', 'chat'], ['dot', 'Dot', 'locate']], state.marker, (value) => {
    state.marker = value;
    saveState();
    requestDraw();
  }), 'How you show on the map when ◎ finds you'));
  body.append(row('Routes', segment([['fastest', 'Fastest'], ['shortest', 'Shortest']], state.prefer, (value) => {
    state.prefer = value;
    saveState();
  })));
  // the names on the map: read again from the tiles kept (no download)
  const names = el('select', {'aria-label': 'Names on the map'}, ...NAME_LANGUAGES.map(([code, name]) => {
    const option = el('option', {value: code}, name);
    if (state.names === code) option.selected = true;
    return option;
  }));
  names.onchange = () => {
    state.names = names.value;
    config.language = state.names;
    saveState();
    tileSource.restyle();
    sharpSource.restyle();
    requestDraw();
  };
  body.append(el('label', {class: 'row'}, el('div', {class: 'text'}, 'Names on the map', el('small', {}, 'The language of streets and places, where the map has it')), names));
  body.append(choice('Directions and voice', 'language', Object.entries(Phrases.LANGUAGES).map(([code, L]) => [code, `${L.name}${L.draft ? ' (draft)' : ''}`])));
  // the phone's voices for the language (most Android phones have natural ones: Settings, Text-to-speech)
  const voices = phoneVoices();
  if (voices.length) {
    body.append(choice('Voice', 'voiceName', [['', 'The phone\'s usual voice'], ...voices.map((v) => [v.name, `${v.name}${v.localService ? '' : ' (online)'}`])]));
  }
  body.append(switchRow('Battery saver', 'Lets the screen switch off while you drive or walk a route. It lights up again near each turn, and the voice and a buzz still tell you every turn.', state.saver, (on) => {
    state.saver = on;
    saveState();
    if (!state.saver && nav) keepScreenOn(true);
  }));
}

// The phone's voices that speak the chosen language
function phoneVoices() {
  if (!('speechSynthesis' in window)) return [];
  const want = Phrases.lang(state.language).voice.split('-')[0].toLowerCase();
  return speechSynthesis.getVoices().filter((v) => String(v.lang).toLowerCase().replace('_', '-').split('-')[0] === want);
}
// (the voices come a moment after the page: the menu shows them then)
if ('speechSynthesis' in window) {
  speechSynthesis.onvoiceschanged = () => {
    if (!$('panel').hidden) renderPanel();
  };
}

// Day or night colours, for the page and the map
function applyColours() {
  const light = isLight();
  const amber = state.theme === 'amber';
  document.body.classList.toggle('day', light);
  document.body.classList.toggle('amber', amber);
  renderer.setStyle(light ? lightStyle : amber ? amberStyle : darkStyle);
  const meta = document.querySelector('meta[name=theme-color]');
  if (meta) meta.setAttribute('content', light ? '#eef1ec' : amber ? '#120a01' : '#0a0f0d');
  requestDraw();
}

// Whether the light colours show: chosen, or (Auto) the phone is set to light
const lightQuery = window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null;
function isLight() {
  return state.theme === 'light' || (state.theme === 'auto' && !!lightQuery && lightQuery.matches);
}
if (lightQuery && lightQuery.addEventListener) {
  lightQuery.addEventListener('change', () => {
    if (state.theme === 'auto') applyColours();
  });
}


// Road reports in the menu: report what is here, and confirm or clear the ones nearby
function renderReports(body, refresh) {
  const {place, where} = notePlace();
  const nearby = reports.list().map((r) => ({r, km: distanceKm(place, r)})).filter((x) => x.km < 2).sort((a, b) => a.km - b.km).slice(0, 8);
  body.append(el('p', {}, `Report the road ${where}: two taps. Routes avoid floods and blocked roads, and take care around the rest. Reports end by themselves.`));
  body.append(el('div', {class: 'reportgrid'}, ...Object.keys(Reports.KINDS).map((kind) => el('button', {type: 'button', class: `rk-${kind}`, onclick: () => {
    try {
      const report = reports.add({lat: place.lat, lon: place.lon, kind});
      say(`${report.kind} reported${report.confirmed ? ` (confirmed ${report.confirmed}×)` : ''}: thank you`);
    } catch (error) {
      say(error.message);
    }
    refresh();
    requestDraw();
  }}, icon(`r-${kind}`), kind))));
  if (nearby.length) body.append(el('div', {class: 'label'}, 'Reported nearby'));
  for (const {r, km} of nearby) {
    body.append(el('div', {class: 'row'},
      el('div', {class: `rk-${r.kind}`, style: 'flex:none;display:grid;place-items:center;width:36px;height:36px;border-radius:50%;background:var(--hover)'}, icon(`r-${r.kind}`)),
      el('div', {class: 'text', onclick: () => goTo(r.lat, r.lon, 17)}, r.kind, el('small', {}, `${formatKm(km)} away${r.confirmed ? ` · seen ${r.confirmed}× more` : ''}${r.note ? ` · ${r.note}` : ''}`)),
      el('button', {onclick: () => {
        reports.confirm(r.id);
        refresh();
      }}, 'Still there'),
      el('button', {onclick: () => {
        reports.deny(r.id);
        refresh();
        requestDraw();
      }}, 'Gone')));
  }
}

// The + button on the map: road reports, here
function reportSheet() {
  const body = el('div');
  renderReports(body, reportSheet);
  openInfo('Report the road', body);
}
$('addbtn').onclick = () => reportSheet();

// Adding what the map lacks: a place at the pin (or your position), or the recorded track as a road
function renderAdditions(body) {
  const mine = mapEdits.list();
  body.append(el('div', {class: 'buttons'},
    mine.length ? el('button', {onclick: () => share('map-additions.geojson', JSON.stringify(MapEdits.toGeoJSON(mine), null, 1), 'application/geo+json')}, 'Share them') : null));
  for (const e of mine.slice().reverse().slice(0, 30)) {
    body.append(el('div', {class: 'row'},
      el('div', {class: 'text', onclick: () => (e.type === 'place' ? goTo(e.lat, e.lon, 17) : goTo(e.points[0].lat, e.points[0].lon, 16))},
        e.type === 'place' ? `✚ ${e.name}` : `road ${e.name || ''}`, el('small', {}, e.type === 'place' ? `${e.category || 'place'}` : formatKm(Gpx.length(e.points)))),
      el('button', {class: 'ghost', 'aria-label': 'Remove', onclick: () => {
        if (!confirm('Remove this addition?')) return;
        mapEdits.remove(e.id);
        renderPanel();
        requestDraw();
      }}, icon('close'))));
  }
}

// Sharing where you are, and calling for help by SMS to the contacts kept on the phone
function renderShare(body) {
  const contacts = loadContacts();
  body.append(el('p', {}, contacts.length ? `SOS sends an SMS to ${contacts.join(', ')}.` : 'Add the numbers of people to call for help: SOS then opens an SMS to them with where you are.'));
  body.append(el('div', {class: 'buttons'},
    el('button', {onclick: () => shareWhere(false)}, 'Share where I am'),
    el('button', {class: 'danger', onclick: () => {
      if (!contacts.length) return say('Add SOS contacts first');
      if (confirm('Send an SOS message with your position to your contacts?')) shareWhere(true);
    }}, 'SOS'),
    el('button', {onclick: () => {
      const text = prompt('Phone numbers for SOS, separated by commas:', contacts.join(', '));
      if (text === null) return;
      // (numbers may be written with spaces, dashes or brackets: "+233 24 123-4567")
      const numbers = text.split(/[,;\n]+/).map((n) => n.replace(/[\s().-]+/g, '')).filter(Boolean);
      const wrong = numbers.filter((n) => !/^\+?\d{6,15}$/.test(n));
      saveContacts(numbers.filter((n) => !wrong.includes(n)));
      if (wrong.length) say(`Not phone numbers: ${wrong.join(', ')}`);
      renderPanel();
    }}, 'SOS contacts…')));
}

// Shares the position (the GPS one, else the middle of the map): the phone's share sheet, else an SMS;
// sos: an SMS to the SOS contacts
function shareWhere(sos) {
  const place = me ? Object.assign({heading: me.heading}, me) : {lat: state.lat, lon: state.lon};
  const town = placeIndex.nearestTown ? placeIndex.nearestTown(place) : null;
  const text = Share.message(place, {sos, town, gps: !!me});
  if (sos) {
    location.href = `sms:${loadContacts().join(',')}?body=${encodeURIComponent(text)}`;
    return;
  }
  if (navigator.share) {
    navigator.share({text}).catch(() => null);
  } else {
    location.href = `sms:?body=${encodeURIComponent(text)}`;
  }
}

// The SOS contacts kept on the phone
function loadContacts() {
  try {
    const list = JSON.parse(localStorage.getItem('sos-contacts') || '[]');
    return Array.isArray(list) ? list.filter((n) => typeof n === 'string') : [];
  } catch (error) {
    return [];
  }
}

// Keeps the SOS contacts
function saveContacts(list) {
  try {
    localStorage.setItem('sos-contacts', JSON.stringify(list.slice(0, 10)));
  } catch (error) {
    say('The phone\'s storage for this app is full');
  }
}

// A layer's line in the menu
function layerText(layer) {
  return layer.on && layer.footer() ? layer.footer() : LAYER_ABOUT[layer.id] || '';
}

// only the layer lines update, so the menu doesn't jump while scrolling
function updatePanelLayers() {
  for (const small of document.querySelectorAll('small[data-layer]')) {
    const layer = layers.get(small.dataset.layer);
    if (layer) small.textContent = layerText(layer);
  }
}

// Centres the map on a place
function goTo(lat, lon, zoom) {
  state.lat = lat;
  state.lon = lon;
  state.zoom = Math.max(state.zoom, zoom);
  follow = false;
  $('panel').hidden = true;
  $('layers').hidden = true;
  requestDraw();
}

// Adds a place the map lacks at the pin, the position or the middle of the map
function addPlace() {
  const {place, where} = notePlace();
  const name = prompt(`A place the map lacks, ${where} - its name:`);
  if (!name || !name.trim()) return;
  const kind = prompt('What is it? (pharmacy, fuel, bank, hospital, market, food, hotel, school...)', '') || name;
  try {
    const edit = mapEdits.addPlace({lat: place.lat, lon: place.lon, name, category: kind});
    say(`Added ${edit.name} to the map: the search finds it`);
  } catch (error) {
    say(error.message);
  }
  if (!$('panel').hidden) renderPanel();
  requestDraw();
}

// Adds a note at the pin, the position or the middle of the map
function addNote() {
  openComposer(null);
}

// ---- notes: written like a message, with photos, videos, songs and files; shown as sticky notes ----

// How many things a note has attached (the old photo and recording too)
function attachedCount(note) {
  return (note.files || []).length + (note.photo ? 1 : 0) + (note.audio ? 1 : 0);
}

// the note being written: {note (null: a new one), place, files: [File], recorder}
let composing = null;
// what can mark a note on the map
const MARKS = '📍 🚩 ⭐ ❤️ 🏠 💼 🏫 🏥 ⛽ 🍲 ☕ 🛒 🎉 📷 ⚠️ 🚧 😀 😍 😎 🙏 👍 🔥 🌳 🌊'.split(' ');
const EMOJIS = '😀 😂 🥰 😍 😎 🤩 😢 😮 🙏 👍 👏 💪 🎉 ❤️ 💛 💚 💙 🔥 ⭐ ✨ 📍 🏠 🏫 🏥 ⛪ 🕌 🛒 🍲 ☕ 🍺 🚗 🚌 🏍️ 🚲 🚶 ✈️ 🌳 🌊 ⛰️ 🌅 📷 🎵 📚 💼 ⚠️ 🚧 ✅ ❌'.split(' ');

// Opens the composer: a new note at the pin, your position or the middle (or at a place given: {place, where}), or
// more for a note; marking: the marks shown at once (a place pinned, to mark with a flag or an emoji)
function openComposer(note, at = null, marking = false) {
  const {place, where} = at || notePlace();
  composing = {note, place: note || place, files: [], recorder: null, mark: (note && note.mark) || '📍', marked: false};
  showMark();
  $('marklist').hidden = !marking;
  $('composetitle').textContent = note ? note.title : 'New note';
  $('composewhere').textContent = note ? 'Add words, photos, videos, songs or files to it' : `${where.replace(/^at /, 'At ').replace(/^in /, 'In ')} - its first line is its title`;
  $('notetext').value = note ? '' : '';
  $('notetext').placeholder = note ? 'Add to the note…' : 'Write a note…';
  $('attachmenu').hidden = true;
  $('emojis').hidden = true;
  $('attachbtn').classList.remove('open');
  renderAttachments();
  $('composer').hidden = false;
  // (measured once shown: hidden, the box has no height)
  composerReady();
  setTimeout(() => $('notetext').focus(), 150);
}

// Closes the composer (a recording is stopped and dropped)
function closeComposer() {
  if (composing && composing.recorder) {
    composing.recorder.onstop = null;
    composing.recorder.stop();
  }
  composing = null;
  $('composer').hidden = true;
}

// The mark chosen, on its button and in the list
function showMark() {
  if (!composing) return;
  $('markbtn').textContent = composing.mark;
  for (const button of $('marklist').children) button.classList.toggle('sel', button.textContent === composing.mark);
}

// The send button: on when there is something to keep (a mark alone is enough to mark a place)
function composerReady() {
  $('savenote').disabled = !composing || (!$('notetext').value.trim() && !composing.files.length && !composing.marked);
  // (the box grows with the text)
  const box = $('notetext');
  box.style.height = '44px';
  if (box.scrollHeight > 44) box.style.height = `${box.scrollHeight}px`;
}

// The files chosen so far, as small tiles with a ✕
function renderAttachments() {
  const row = $('attachments');
  for (const url of row.querySelectorAll('[data-url]')) URL.revokeObjectURL(url.dataset.url);
  row.textContent = '';
  if (!composing) return;
  composing.files.forEach((file, i) => {
    const kind = fileKind(file.type, file.name);
    const tile = el('div', {class: 'attach'});
    if (kind === 'image' || kind === 'video') {
      const url = URL.createObjectURL(file);
      const media = el(kind === 'image' ? 'img' : 'video', {src: url, 'data-url': url, alt: ''});
      if (kind === 'video') media.muted = true;
      tile.append(media);
    } else {
      tile.append(icon(kind === 'audio' ? 'music' : 'file'), el('span', {}, file.name));
    }
    tile.append(el('button', {type: 'button', 'aria-label': 'Remove', onclick: () => {
      composing.files.splice(i, 1);
      renderAttachments();
      composerReady();
    }}, icon('close')));
    row.append(tile);
  });
}

// What a file is, by its type or name: 'image', 'video', 'audio', 'pdf' or 'file'
function fileKind(type, name = '') {
  if (/^image\//.test(type)) return 'image';
  if (/^video\//.test(type)) return 'video';
  if (/^audio\//.test(type)) return 'audio';
  if (type === 'application/pdf' || /\.pdf$/i.test(name)) return 'pdf';
  return 'file';
}

// Asks the phone for files: the camera, photos and videos, songs, or any file
function pickFiles(what) {
  const input = el('input', {type: 'file'});
  input.multiple = what !== 'camera';
  input.accept = {camera: 'image/*,video/*', media: 'image/*,video/*', audio: 'audio/*', any: '*/*'}[what];
  if (what === 'camera') input.setAttribute('capture', 'environment');
  input.onchange = () => {
    if (!composing) return;
    for (const file of input.files || []) {
      if (file.size > 300e6) {
        say(`${file.name} is too big to keep (over 300 MB)`);
        continue;
      }
      composing.files.push(file);
    }
    $('attachmenu').hidden = true;
    $('attachbtn').classList.remove('open');
    renderAttachments();
    composerReady();
  };
  input.click();
}

$('closecompose').onclick = () => closeComposer();
// (a tap beside it closes it - only one that started there: the keyboard going away moves the sheet under the finger)
let composerDown = false;
$('composer').addEventListener('pointerdown', (e) => {
  composerDown = e.target === $('composer');
});
$('composer').addEventListener('click', (e) => {
  if (e.target === $('composer') && composerDown) closeComposer();
  composerDown = false;
});
// the composer's and the chat bar's buttons keep the keyboard up (tapping one doesn't take the focus from the text)
for (const box of ['composebar', 'marklist', 'emojis', 'grbar', 'grattach', 'gremojis', 'grmention']) {
  $(box).addEventListener('pointerdown', (e) => {
    const button = e.target.closest('button');
    // (send too: else the first tap only closes the keyboard, the bar moves down, and it takes a second tap)
    if (button && document.activeElement && /TEXTAREA|INPUT/.test(document.activeElement.tagName)) e.preventDefault();
  });
}
$('notetext').addEventListener('input', composerReady);
$('attachbtn').onclick = () => {
  $('attachmenu').hidden = !$('attachmenu').hidden;
  $('attachbtn').classList.toggle('open', !$('attachmenu').hidden);
  $('emojis').hidden = true;
  $('marklist').hidden = true;
};
// the marks: a pin, a flag, an emoji
$('marklist').append(...MARKS.map((mark) => el('button', {type: 'button', 'aria-label': `Mark it ${mark}`, onclick: () => {
  if (!composing) return;
  composing.mark = mark;
  composing.marked = true;
  showMark();
  composerReady();
}}, mark)));
$('markbtn').onclick = () => {
  $('marklist').hidden = !$('marklist').hidden;
  $('emojis').hidden = true;
  $('attachmenu').hidden = true;
  $('attachbtn').classList.remove('open');
};
for (const button of $('attachmenu').querySelectorAll('[data-pick]')) button.onclick = () => pickFiles(button.dataset.pick);
// emoji: put where the cursor is
$('emojis').append(...EMOJIS.map((emoji) => el('button', {type: 'button', onclick: () => {
  const box = $('notetext');
  const at = box.selectionStart === undefined ? box.value.length : box.selectionStart;
  box.value = box.value.slice(0, at) + emoji + box.value.slice(box.selectionEnd || at);
  box.selectionStart = box.selectionEnd = at + emoji.length;
  composerReady();
}}, emoji)));
$('emojibtn').onclick = () => {
  $('emojis').hidden = !$('emojis').hidden;
  $('marklist').hidden = true;
  $('attachmenu').hidden = true;
  $('attachbtn').classList.remove('open');
};
// a voice note: tap to record, tap again to stop (it is attached)
$('micbtn').onclick = async () => {
  if (!composing) return;
  if (composing.recorder) {
    composing.recorder.stop();
    return;
  }
  if (!navigator.mediaDevices || !window.MediaRecorder) {
    pickFiles('audio');
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({audio: true});
    const recorder = new MediaRecorder(stream);
    const parts = [];
    recorder.ondataavailable = (e) => parts.push(e.data);
    recorder.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      $('micbtn').classList.remove('recording');
      if (!composing) return;
      composing.recorder = null;
      const type = recorder.mimeType || 'audio/webm';
      composing.files.push(new File(parts, `Voice note ${new Date().toLocaleTimeString().slice(0, 5)}.${/ogg/.test(type) ? 'ogg' : /mp4/.test(type) ? 'm4a' : 'webm'}`, {type}));
      renderAttachments();
      composerReady();
    };
    composing.recorder = recorder;
    recorder.start();
    $('micbtn').classList.add('recording');
    say('Recording: tap the microphone again to stop');
  } catch (error) {
    say('The microphone isn\'t allowed: allow it in the browser\'s site settings, or attach a recording with ＋', 7000);
  }
};
// Keeps the note: the first line its title, the rest its text, the files in the phone's storage
$('composebar').onsubmit = async (e) => {
  e.preventDefault();
  if (!composing || $('savenote').disabled) return;
  const lines = $('notetext').value.trim().split('\n');
  const now = composing;
  $('savenote').disabled = true;
  const kept = [];
  for (const file of now.files) {
    try {
      kept.push(await AppFiles.put(file));
    } catch (error) {
      say(`${file.name} couldn't be kept: ${error.message}`, 7000);
    }
  }
  try {
    if (now.note) {
      const text = lines.join('\n').trim();
      notes.update(now.note.id, {text: [now.note.text, text].filter(Boolean).join('\n'), files: [...(now.note.files || []), ...kept], mark: now.mark});
      say(`Added to "${now.note.title}"`);
    } else {
      const title = lines[0] || (kept[0] ? kept[0].name : now.mark === '🚩' ? 'Flag' : 'Marked place');
      notes.add({lat: now.place.lat, lon: now.place.lon, title, text: lines.slice(1).join('\n').trim(), files: kept, mark: now.mark});
      say(`Noted "${title.trim()}"`);
    }
  } catch (error) {
    say(error.message, 6000);
  }
  closeComposer();
  if (!$('panel').hidden) renderPanel();
  requestDraw();
};

// Deletes a note and its files
function deleteNote(note) {
  notes.remove(note.id);
  for (const file of note.files || []) AppFiles.remove(file.id);
  const card = document.getElementById('notecard');
  if (card && card.dataset.id === note.id) closeNoteCard();
  requestDraw();
}

// Closes the opened note (what plays stops; the files' addresses are given back)
function closeNoteCard() {
  const card = document.getElementById('notecard');
  if (!card) return;
  for (const media of card.querySelectorAll('audio, video')) media.pause();
  for (const url of card.querySelectorAll('[data-url]')) URL.revokeObjectURL(url.dataset.url);
  card.remove();
}

// Opens a note as a sticky note: its words, photos, videos, songs and files
async function showNote(note) {
  closeNoteCard();
  const card = el('div', {id: 'notecard', class: 'card', 'data-id': note.id});
  $('bottom').prepend(card);
  const media = el('div', {class: 'media'});
  card.append(el('div', {class: 'nhead'}, el('span', {class: 'memo'}, note.mark || '📍'), el('div', {},
    el('div', {class: 'title'}, note.title),
    el('div', {class: 'meta'}, `${PlusCode.encode(note.lat, note.lon)}${note.created ? ` · ${new Date(note.created).toLocaleDateString()}` : ''}`))),
  note.text ? el('div', {class: 'text'}, note.text) : null, media,
  el('div', {class: 'actions'},
    el('button', {onclick: () => openComposer(note)}, icon('clip'), 'Add'),
    el('button', {class: 'primary', onclick: () => {
      closeNoteCard();
      setDest({lat: note.lat, lon: note.lon, name: note.title});
    }}, icon('navigate'), 'Go here'),
    el('button', {'aria-label': 'Delete', onclick: () => {
      if (confirm(`Delete the note "${note.title}"?`)) deleteNote(note);
    }}, icon('trash')),
    el('button', {style: 'margin-left:auto', onclick: closeNoteCard}, 'Close')));
  if (note.photo) media.append(el('img', {src: note.photo, alt: note.title}));
  if (note.audio) media.append(el('audio', {src: note.audio, controls: ''}));
  for (const meta of note.files || []) {
    const kept = await AppFiles.get(meta.id);
    if (!card.isConnected) return;
    if (!kept) {
      media.append(el('div', {class: 'filelink'}, icon('file'), `${meta.name} (not on this phone)`));
      continue;
    }
    const url = URL.createObjectURL(kept.blob);
    const kind = fileKind(kept.type, kept.name);
    if (kind === 'image') media.append(el('img', {src: url, 'data-url': url, alt: kept.name}));
    else if (kind === 'video') media.append(el('video', {src: url, 'data-url': url, controls: '', playsinline: ''}));
    else if (kind === 'audio') media.append(el('div', {}, el('div', {class: 'meta'}, kept.name), el('audio', {src: url, 'data-url': url, controls: ''})));
    else media.append(el('a', {class: 'filelink', href: url, 'data-url': url, target: '_blank', download: kept.name}, icon('file'), `${kind === 'pdf' ? 'Open the PDF: ' : ''}${kept.name}`));
  }
}

// where the notes were drawn: [{note, x, y, w, h}], for taps
let noteSpots = [];
// the marks on the map (notes, the people of the group), kept from frame to frame: {key: element}
const markEls = new Map();

// Places the marks over the map: each note as a glass tag with its emoji, pinned to its spot, and the people of the
// group as their pictures (see groupMarks)
function drawMarks(toScreen, box) {
  noteSpots = [];
  const seen = new Set();
  // the element for a key, made once, moved to (x, y)
  const place = (key, make, x, y) => {
    let node = markEls.get(key);
    if (!node) {
      node = make();
      markEls.set(key, node);
      $('marks').append(node);
      node.size = [node.firstChild.offsetWidth, node.firstChild.offsetHeight];
    }
    seen.add(key);
    node.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    return node;
  };
  for (const note of notes.list()) {
    const [x, y] = toScreen(note);
    if (x < -200 || y < -80 || x > box.width + 40 || y > box.height + 80) continue;
    const clip = attachedCount(note) > 0;
    const node = place(`n|${note.id}|${note.mark || ''}|${note.title}|${clip}`, () => noteMark(note, clip), x, y);
    const [w, h] = node.size;
    // (the tag sits above and right of its spot: see .mark .mtag)
    noteSpots.push({note, x: x - 20, y: y - 16 - h, w: w + 8, h: h + 22});
  }
  groupMarks(place, toScreen, box);
  archiveMarks(place, toScreen, box);
  for (const [key, node] of markEls) {
    if (seen.has(key)) continue;
    node.remove();
    markEls.delete(key);
  }
}

// A note's mark: its emoji (a pin unless chosen) and title on glass, with a stem down to its spot
function noteMark(note, clip) {
  const sign = note.mark || '📍';
  return el('div', {class: `mark${sign === '🚩' ? ' flag' : ''}`},
    el('div', {class: 'mtag'}, el('span', {class: 'memo'}, sign), el('span', {class: 'mtitle'}, note.title), clip ? el('span', {class: 'mclip'}, '📎') : null),
    el('i', {class: 'mstem'}), el('i', {class: 'mdot'}));
}

// The note drawn at a point of the screen, or null
function noteAt(at) {
  const box = $('map').getBoundingClientRect();
  const x = at.x - box.left;
  const y = at.y - box.top;
  const hit = noteSpots.slice().reverse().find((spot) => x >= spot.x && x <= spot.x + spot.w && y >= spot.y && y <= spot.y + spot.h);
  return hit ? hit.note : null;
}

// the share sheet where there is one, else a download
async function share(name, text, type) {
  const file = new File([text], name, {type});
  try {
    if (navigator.canShare && navigator.canShare({files: [file]})) {
      await navigator.share({files: [file], title: name});
      return;
    }
  } catch (error) {
    if (error && error.name === 'AbortError') return;
  }
  const url = URL.createObjectURL(file);
  const link = el('a', {href: url, download: name});
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// Opens files: GPX onto the map, GeoJSON notes into the notebook
$('file').onchange = async () => {
  const files = [...$('file').files];
  $('file').value = '';
  for (const file of files) {
    try {
      const text = await file.text();
      if (/^\s*[{[]/.test(text)) {
        const data = JSON.parse(text);
        // map additions and road reports from another phone, else field notes
        const additions = MapEdits.fromGeoJSON(data);
        const roadReports = Reports.fromGeoJSON(data);
        if (additions.length) {
          const added = mapEdits.merge(additions);
          say(`${file.name}: ${added} new addition${added === 1 ? '' : 's'} to the map`, 5000);
        } else if (roadReports.length) {
          const added = reports.merge(roadReports);
          say(`${file.name}: ${added} new road report${added === 1 ? '' : 's'}`, 5000);
        } else {
          const {added, updated} = notes.merge(FieldNotes.fromGeoJSON(data));
          say(`${file.name}: ${added} new note${added === 1 ? '' : 's'}${updated ? `, ${updated} updated` : ''}`, 5000);
        }
      } else {
        const gpx = Gpx.parse(text);
        const lines = [...gpx.tracks, ...(gpx.routes || [])].map((t) => t.points).filter((points) => points.length > 1);
        const points = (gpx.waypoints || []).map((w) => ({lat: w.lat, lon: w.lon, name: w.name || ''}));
        if (!lines.length && !points.length) throw new Error('no tracks or points in it');
        opened = opened.filter((other) => other.name !== file.name).concat({name: file.name, lines, points});
        saveOpened();
        const first = lines.length ? lines[0][0] : points[0];
        goTo(first.lat, first.lon, 13);
        say(`${file.name}: ${lines.length} track${lines.length === 1 ? '' : 's'}, ${points.length} point${points.length === 1 ? '' : 's'}`, 5000);
      }
    } catch (error) {
      say(`${file.name}: ${error.message}`, 7000);
    }
  }
  renderPanel();
  requestDraw();
};

// The files opened last time
function loadOpened() {
  try {
    const saved = JSON.parse(localStorage.getItem('opened-files') || '[]');
    return Array.isArray(saved) ? saved.filter((f) => f && Array.isArray(f.lines) && Array.isArray(f.points)) : [];
  } catch (error) {
    return [];
  }
}

// Saves the opened files
function saveOpened() {
  try {
    localStorage.setItem('opened-files', JSON.stringify(opened));
  } catch (error) {
    // too big to keep: shown until the app is closed
    say('The file is shown, but too big to keep for next time', 5000);
  }
}

// ---- groups: the people you travel with, where they are, a chat, calls and the ways they suggest ----

// the server for new groups: the test server with ?local, else the one used last (an invitation carries its own)
// the server for new groups: this site's own (where the app is served by a Dotpath server, as in tests), until
// another is chosen; an invitation carries its own
const GROUP_SERVER = /^https?:$/.test(location.protocol) ? `${location.origin.replace(/^http/, 'ws')}/groups` : '';
// the pictures people can choose for themselves
const FACES = '🙂 😎 🤠 🥳 🦁 🐯 🦊 🐼 🐸 🦉 🐝 🌻 🚕 🏍️ 🚲 🚶 🚚 ⭐ 🔥 ⚽'.split(' ');
// the group shown in the chat (null: the start, to make or join one), and the one the message bar was last for
let groupOpen = null;
let composeFor = null;
// what the panel beside the chat shows: null, 'people', 'invite', 'me'
let groupPanel = null;
// invitations asked for, waiting for their code: {ref: {how, to, name}}
const inviting = new Map();
// where each person was when we were last told they moved: {key: {lat, lon, at}}
const movedNotice = new Map();
// suggesting a way for someone: {entry, member, via: [{lat, lon}]}
let suggesting = null;
// the places my route goes through, from a way someone suggested
let routeVia = [];
// the way suggested to me, shown on the map: {entry, suggestion}
let suggested = null;
// the group of the call we are in
let callGroup = null;
let callShown = true;
// the last position and route sent to the groups
let sentWhere = {at: 0, lat: null, lon: null};
let sentRoute = null;

// Who we are in the groups: the account's {name, avatar}
function groupMe() {
  const user = groupLink.account && groupLink.account.user;
  return {name: user ? user.username : '', avatar: (user && user.picture) || '🙂'};
}
// the account screen shown when logged out: 'login', 'signup', 'verify', 'forgot', 'reset'
let accountStep = 'login';
// the email being verified or reset
let accountEmail = '';
// the server used last for a new group
function lastServer() {
  try {
    return (groupLink.account && groupLink.account.server) || localStorage.getItem('group-server') || GROUP_SERVER;
  } catch (error) {
    return GROUP_SERVER;
  }
}

let groupStorage = null;
try {
  groupStorage = window.localStorage;
} catch (error) {
  groupStorage = null;
}
const groupLink = new GroupLink({WebSocket: window.WebSocket, storage: groupStorage, onEvent: groupEvent});
const calls = new Calls({send: (to, data) => callGroup && groupLink.send(callGroup, {t: 'signal', to, data}), onChange: () => renderCall()});

// A person's picture: their emoji or photo, in a circle of their colour
function face(member, cls = 'gav') {
  const box = el('span', {class: cls, style: `--pc:${(member && member.colour) || 'var(--line)'}`});
  const avatar = (member && member.avatar) || '🙂';
  if (/^data:image\//.test(avatar)) box.append(el('img', {src: avatar, alt: ''}));
  else box.append(avatar);
  return box;
}

// "online", or when they were last active ("active 3 h ago")
function lastActive(m) {
  if (m.online) return 'online';
  return m.lastActive ? `active ${ago(m.lastActive)}` : 'offline';
}

// A person of a group, by id
function memberOf(entry, id) {
  return entry && entry.group ? entry.group.members.find((m) => m.id === id) || null : null;
}

// "just now", "4 min ago", "2 h ago"
function ago(iso) {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (!Number.isFinite(s)) return '';
  return s < 60 ? 'just now' : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} d ago`;
}

// Tells of something while Dotpath is in the background (where notifications are allowed), else with a message
function notify(title, body) {
  if (!document.hidden || !('Notification' in window) || Notification.permission !== 'granted') {
    say(`${title}: ${body}`, 5000);
    return;
  }
  const options = {body, icon: 'icon-192.png', tag: title};
  if (navigator.serviceWorker && navigator.serviceWorker.controller) navigator.serviceWorker.ready.then((r) => r.showNotification(title, options)).catch(() => null);
  else {
    try {
      new Notification(title, options);
    } catch (error) {
      void 0;
    }
  }
}

// What the server tells: the groups' people, messages, places, routes, calls and suggestions
function groupEvent(kind, entry, ...details) {
  if (kind === 'status') {
    // (told once per group: the strip is fetched again a moment later, once)
    clearTimeout(statusTimer);
    statusTimer = setTimeout(() => {
      if (!$('groups').hidden && !groupOpen) fillStatusStrip();
    }, 300);
    return;
  }
  if (kind === 'update' || kind === 'receipt') {
    if (!$('groups').hidden && groupOpen === entry.id) refreshMessage(entry, details[0], kind === 'update');
    return;
  }
  if (kind === 'msg') {
    const [msg] = details;
    const reading = !$('groups').hidden && groupOpen === entry.id;
    if (reading) {
      entry.unread = 0;
      appendMessage(entry, msg);
    } else if (msg.from !== (entry.group && entry.group.you) && msg.kind !== 'system') {
      const who = memberOf(entry, msg.from);
      const named = (msg.mentions || []).includes(entry.group.you);
      notify(entry.dm ? (who ? who.name : 'A message') : `${who ? who.name : 'Someone'} ${named ? 'mentioned you' : ''} in ${entry.name}`.replace('  ', ' '), gist(msg));
    }
    updateGroupBadge();
    // (the chats list: its last message and count)
    if (!$('groups').hidden && !groupOpen && groupLink.account) {
      if (homeTab === 'chats') renderStart(null);
      else renderTabs();
    }
    return;
  }
  if (kind === 'where') {
    const [who, before] = details;
    noticeMove(entry, who, before);
    requestDraw();
    if (groupOpen === entry.id && groupPanel === 'people') renderGroupPanel();
    return;
  }
  if (kind === 'route') {
    const [who, route] = details;
    if (who && route && who.id !== entry.group.you && !entry.seenRoute) {
      entry.seenRoute = true;
      say(`${who.name} shares a route to ${route.dest.name || 'a place'}: tap their picture to see it, or to suggest a way`, 7000);
    }
    requestDraw();
    return;
  }
  if (kind === 'call') {
    const [call] = details;
    if (callGroup === entry.id) {
      if (!call || !call.people.includes(entry.group.you)) leaveCall(false);
      else calls.people(call.people);
    } else if (call && !call.people.includes(entry.group.you) && entry.group.inChat && !entry.ringing) {
      // someone calls: a ring, and a way to join
      entry.ringing = true;
      const who = memberOf(entry, call.from);
      if (navigator.vibrate) navigator.vibrate([200, 100, 200, 100, 200]);
      notify(`${who ? who.name : 'Someone'} is calling`, `${call.kind === 'video' ? 'A video' : 'An audio'} call in ${entry.name}`);
    }
    if (!call) entry.ringing = false;
    renderGroups();
    return;
  }
  if (kind === 'signal') {
    if (callGroup === entry.id) calls.signal(details[0], details[1]);
    return;
  }
  if (kind === 'suggest') {
    const [suggestion] = details;
    if (suggestion.to === entry.group.you) showSuggestion(entry, suggestion);
    return;
  }
  if (kind === 'answer') {
    const [who, ok] = details;
    say(`${who ? who.name : 'They'} ${ok ? 'took' : 'didn\'t take'} the way you suggested`, 5000);
    return;
  }
  if (kind === 'invited') {
    const [member, ref] = details;
    sendInvitation(entry, member, inviting.get(ref));
    inviting.delete(ref);
    return;
  }
  if (kind === 'account' && !groupLink.account) {
    groupOpen = null;
    if (callGroup) leaveCall(false);
  }
  if (kind === 'removed') {
    const [why] = details;
    if (why === 'login') say('Log in again to see your groups', 6000);
    say(why === 'ended' ? `The group "${entry.name}" was ended` : why === 'left' ? `You left "${entry.name}"` : `You are no longer in "${entry.name}"`, 6000);
    if (groupOpen === entry.id) groupOpen = null;
    if (callGroup === entry.id) leaveCall(false);
  }
  if (kind === 'error') say(details[0], 6000);
  renderGroups();
  requestDraw();
}

// Tells when someone starts sharing where they are, and when they have moved a good way (300 m, at most once a minute each)
function noticeMove(entry, who, before) {
  if (!who || who.id === entry.group.you || !who.position) return;
  const key = `${entry.id}|${who.id}`;
  const last = movedNotice.get(key);
  const now = Date.now();
  if (!before && !last) {
    movedNotice.set(key, {lat: who.position.lat, lon: who.position.lon, at: now});
    notify(who.name, `shares where they are${me ? `, ${formatKm(distanceKm(me, who.position))} from you` : ''}`);
    return;
  }
  if (!last) {
    movedNotice.set(key, {lat: who.position.lat, lon: who.position.lon, at: now});
    return;
  }
  const moved = distanceKm(last, who.position);
  if (moved >= 0.3 && now - last.at >= 60000) {
    movedNotice.set(key, {lat: who.position.lat, lon: who.position.lon, at: now});
    notify(who.name, `moved ${formatKm(moved)}${me ? ` - now ${formatKm(distanceKm(me, who.position))} from you` : ''}`);
  }
}

// The count of unread messages, on the groups button
function updateGroupBadge() {
  const unread = groupLink.list().reduce((n, e) => n + (e.unread || 0), 0);
  $('groupsbadge').hidden = !unread;
  $('groupsbadge').textContent = unread > 99 ? '99+' : String(unread);
}

// ---- sharing where we are, and our route ----

// Sends where we are to the groups, when sharing: every 10 s at most, or when 25 m away from the last sent
function groupWhere() {
  if (!state.sharing || !me || !groupLink.list().length) return;
  const now = Date.now();
  const far = sentWhere.lat === null || distanceKm(sentWhere, me) >= 0.025;
  if (now - sentWhere.at < 10000 && !far) return;
  if (now - sentWhere.at < 3000) return;
  sentWhere = {at: now, lat: me.lat, lon: me.lon};
  groupLink.sendAll({t: 'where', lat: me.lat, lon: me.lon, accuracy: me.accuracy, heading: me.heading, speed: me.speed});
}

// Sends our route to the groups when it changed (null: none now), when sharing
function shareRoute() {
  if (!state.sharing) return;
  const route = nav && nav.route && !previewing ? nav.route : null;
  if (route === sentRoute) return;
  sentRoute = route;
  if (!route) {
    groupLink.sendAll({t: 'route', route: null});
    return;
  }
  // (a long route sent in 300 points at most: enough to see it)
  const step = Math.max(1, Math.ceil(route.points.length / 300));
  const points = route.points.filter((p, i) => i % step === 0 || i === route.points.length - 1).map((p) => [p.lat, p.lon]);
  groupLink.sendAll({t: 'route', route: {dest: {lat: dest.lat, lon: dest.lon, name: dest.name || ''}, points, mode: route.mode, km: route.km, minutes: route.minutes}});
}

// Starts or stops sharing where we are (asking for the position the first time)
function setSharing(on) {
  state.sharing = on;
  saveState();
  if (on) {
    watchPosition();
    sentWhere = {at: 0, lat: null, lon: null};
    sentRoute = null;
    groupWhere();
    shareRoute();
    say(groupLink.list().length ? 'Your groups now see where you are, and your route' : 'Sharing is on: make or join a group to be seen', 5000);
  } else {
    groupLink.sendAll({t: 'hide'});
    sentRoute = null;
    say('You no longer share where you are');
  }
  renderGroups();
}

// ---- on the map: the people, their routes, the ways suggested ----

// where the people were drawn: [{entry, member, x, y, w, h}], for taps
let personSpots = [];

// Places the people of the groups on the map (see drawMarks)
function groupMarks(place, toScreen, box) {
  personSpots = [];
  for (const entry of groupLink.list()) {
    if (!entry.group) continue;
    for (const m of entry.group.members) {
      if (m.id === entry.group.you || !m.position) continue;
      const [x, y] = toScreen(m.position);
      if (x < -60 || y < -60 || x > box.width + 60 || y > box.height + 60) continue;
      const old = Date.now() - Date.parse(m.position.at) > 600000;
      place(`p|${entry.id}|${m.id}|${m.avatar}|${m.name}|${old}`, () => el('div', {class: `mark person${old ? ' old' : ''}`, style: `--pc:${m.colour}`},
        face(m, 'pface'), el('span', {class: 'pname'}, m.name)), x, y);
      personSpots.push({entry, member: m, x: x - 24, y: y - 24, w: 48, h: 64});
    }
  }
}

// The person drawn at a point of the screen, or null
function personAt(at) {
  const box = $('map').getBoundingClientRect();
  const x = at.x - box.left;
  const y = at.y - box.top;
  return personSpots.slice().reverse().find((s) => x >= s.x && x <= s.x + s.w && y >= s.y && y <= s.y + s.h) || null;
}

// Draws the others' routes (in their colours, dashed), the places a way goes through, and those being suggested
function drawGroupRoutes(ctx, toScreen) {
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  for (const entry of groupLink.list()) {
    if (!entry.group) continue;
    for (const [id, route] of Object.entries(entry.group.routes || {})) {
      if (id === entry.group.you || !route || !route.points) continue;
      const who = memberOf(entry, id);
      ctx.setLineDash([10, 8]);
      for (const [width, colour] of [[8, 'rgba(0, 0, 0, 0.45)'], [4, (who && who.colour) || '#a78bfa']]) {
        ctx.lineWidth = width;
        ctx.strokeStyle = colour;
        ctx.beginPath();
        route.points.forEach(([lat, lon], i) => {
          const [px, py] = toScreen({lat, lon});
          if (i) ctx.lineTo(px, py);
          else ctx.moveTo(px, py);
        });
        ctx.stroke();
      }
      ctx.setLineDash([]);
      const [dx, dy] = toScreen(route.dest);
      ctx.fillStyle = (who && who.colour) || '#a78bfa';
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(dx, dy, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }
  // numbered places: being suggested (violet), suggested to us (violet, dashed ring), or taken on our route
  const dots = (list, colour) => list.forEach((p, i) => {
    const [px, py] = toScreen(p);
    ctx.fillStyle = colour;
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(px, py, 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.font = '700 12px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(i + 1), px, py + 1);
  });
  if (suggesting) dots(suggesting.via, '#7c3aed');
  if (suggested) dots(suggested.suggestion.via, '#7c3aed');
  if (routeVia.length && nav) dots(routeVia, '#d6007f');
  ctx.restore();
}

// A person's card: how far, since when, their route; go there, write, call, suggest a way
function personCard(entry, m) {
  const route = entry.group.routes && entry.group.routes[m.id];
  const content = [
    el('div', {class: 'row'}, face(m), el('div', {class: 'text'}, m.name, el('small', {}, `${m.online ? 'online' : 'offline'} · in ${entry.name}`))),
    el('div', {class: 'kv'}, el('b', {}, 'Where'), el('div', {}, `${me ? `${formatKm(distanceKm(me, m.position))} from you, ` : ''}seen ${ago(m.position.at)}${Number.isFinite(m.position.speed) && m.position.speed >= 3 ? `, moving ${Math.round(m.position.speed)} km/h` : ''}`)),
  ];
  if (route) content.push(el('div', {class: 'kv'}, el('b', {}, 'Going to'), el('div', {}, `${route.dest.name || PlusCode.encode(route.dest.lat, route.dest.lon)}${Number.isFinite(route.km) ? ` · ${formatKm(route.km)}` : ''}${Number.isFinite(route.minutes) ? ` · ${Trip.duration(route.minutes)}` : ''}`)));
  content.push(el('div', {class: 'buttons'},
    el('button', {class: 'primary', onclick: () => {
      $('info').hidden = true;
      setDest({lat: m.position.lat, lon: m.position.lon, name: m.name});
    }}, icon('navigate'), 'Go to them'),
    route ? el('button', {onclick: () => {
      $('info').hidden = true;
      startSuggesting(entry, m);
    }}, icon('route'), 'Suggest a way') : null,
    entry.group.inChat && m.inChat ? el('button', {onclick: () => {
      $('info').hidden = true;
      openGroups(entry.id);
    }}, icon('chat'), 'Chat') : null,
    entry.group.inChat && m.inChat ? el('button', {'aria-label': 'Call', onclick: () => {
      $('info').hidden = true;
      openGroups(entry.id);
      joinCall('audio');
    }}, icon('phone')) : null));
  if (!route) content.push(el('p', {}, `When ${m.name} follows a route, it shows here and on the map, and you can suggest a better way.`));
  openInfo(m.name, ...content);
}

// Suggesting a way for someone: taps on the map choose where they should pass, then Send
function startSuggesting(entry, member) {
  suggesting = {entry, member, via: []};
  const route = entry.group.routes[member.id];
  if (route) {
    // (the map shows their route whole)
    const lats = route.points.map((p) => p[0]);
    const lons = route.points.map((p) => p[1]);
    state.lat = (Math.min(...lats) + Math.max(...lats)) / 2;
    state.lon = (Math.min(...lons) + Math.max(...lons)) / 2;
  }
  renderGuidebar();
  requestDraw();
}

function renderGuidebar() {
  const bar = $('guidebar');
  document.body.classList.toggle('suggesting', !!suggesting);
  bar.hidden = !suggesting;
  if (!suggesting) return;
  const n = suggesting.via.length;
  const word = el('input', {type: 'text', placeholder: `A word for ${suggesting.member.name} (optional)`, maxlength: '300'});
  word.value = suggesting.word || '';
  word.oninput = () => {
    suggesting.word = word.value;
  };
  bar.textContent = '';
  bar.append(el('b', {}, `A way for ${suggesting.member.name}`),
    el('small', {}, n ? `${n} place${n === 1 ? '' : 's'} to pass through. Tap the map to add another, or send.` : 'Tap the map where they should pass (up to 8 places, in order).'),
    word,
    el('div', {class: 'buttons'},
      el('button', {type: 'button', onclick: () => stopSuggesting()}, 'Cancel'),
      n ? el('button', {type: 'button', onclick: () => {
        suggesting.via.pop();
        renderGuidebar();
        requestDraw();
      }}, 'Undo') : null,
      el('button', {type: 'button', class: 'primary', disabled: n ? null : '', onclick: () => {
        if (!suggesting.via.length) return;
        groupLink.send(suggesting.entry.id, {t: 'suggest', to: suggesting.member.id, via: suggesting.via, text: suggesting.word || ''});
        say(`Sent to ${suggesting.member.name}: they choose whether to take it`, 5000);
        stopSuggesting();
      }}, icon('send'), 'Send')));
  if (!n) bar.querySelector('button.primary').disabled = true;
}

function stopSuggesting() {
  suggesting = null;
  renderGuidebar();
  requestDraw();
}

// A way suggested to us: a card with Use it, Show and No
function showSuggestion(entry, suggestion) {
  const from = memberOf(entry, suggestion.from);
  suggested = {entry, suggestion};
  if (navigator.vibrate) navigator.vibrate([60, 60, 60]);
  notify(`${from ? from.name : 'Someone'} suggests a way`, suggestion.text || `through ${suggestion.via.length} place${suggestion.via.length === 1 ? '' : 's'}`);
  const bar = $('suggestbar');
  bar.textContent = '';
  const answer = (ok) => {
    groupLink.send(entry.id, {t: 'answer', to: suggestion.from, suggestion: suggestion.id, ok});
    suggested = null;
    bar.hidden = true;
    requestDraw();
  };
  bar.append(el('div', {class: 'shead'}, face(from), el('div', {},
    el('b', {}, `${from ? from.name : 'Someone'} suggests another way`),
    el('small', {}, `${suggestion.text ? `"${suggestion.text}" · ` : ''}through ${suggestion.via.length} place${suggestion.via.length === 1 ? '' : 's'}, shown on the map`))),
  el('div', {class: 'buttons'},
    el('button', {type: 'button', onclick: () => answer(false)}, 'No'),
    el('button', {type: 'button', onclick: () => {
      const p = suggestion.via[0];
      goTo(p.lat, p.lon, Math.max(state.zoom, 14));
    }}, icon('pin'), 'Show'),
    el('button', {type: 'button', class: 'primary', onclick: () => {
      useWay(suggestion.via);
      answer(true);
    }}, icon('route'), 'Use it')));
  bar.hidden = false;
  requestDraw();
}

// Plans our route again through these places (going on with navigation if it was on)
function useWay(via) {
  routeVia = via.map((p) => ({lat: p.lat, lon: p.lon}));
  if (!dest) {
    say('Choose where you are going first: the way then goes through these places', 6000);
    return;
  }
  const going = !!nav && !previewing;
  startRoute();
  if (going) startNavigation();
  say('The route now goes the way suggested', 4000);
}

// ---- the chat screen ----

// Opens the groups (on one of them)
function openGroups(id = null) {
  if (id) groupOpen = id;
  else if (!groupOpen && groupLink.list().length) groupOpen = groupLink.list()[0].id;
  groupPanel = null;
  $('groups').hidden = false;
  renderGroups();
}
$('groupsbtn').onclick = () => openGroups();
$('grclose').onclick = () => {
  $('groups').hidden = true;
  requestDraw();
};
$('gradd').onclick = () => {
  groupOpen = null;
  groupPanel = null;
  renderGroups();
};
$('grpeople').onclick = () => {
  groupPanel = groupPanel ? null : 'people';
  renderGroupPanel();
};
$('grcall').onclick = () => joinCall('audio');
$('grvideo').onclick = () => joinCall('video');

// The groups screen: the rail of groups, the open one's chat, or the start (make or join one)
function renderGroups() {
  updateGroupBadge();
  if ($('groups').hidden) return;
  // the groups need Dotpath installed, and an account, logged in
  if (!installed() || !groupLink.account) {
    for (const id of ['grhead', 'grbar', 'grattach', 'gremojis', 'grpreview', 'grbanner', 'grpanel', 'grrec', 'grlocked']) $(id).hidden = true;
    $('grlist').textContent = '';
    $('gradd').hidden = true;
    return installed() ? renderAccount() : renderInstall();
  }
  $('gradd').hidden = false;
  ensureServerInfo();
  const list = groupLink.list();
  if (groupOpen && !groupLink.get(groupOpen)) groupOpen = null;
  $('grlist').textContent = '';
  for (const entry of list) {
    const initials = (entry.name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => [...w][0]).join('').toUpperCase();
    const button = el('button', {type: 'button', class: entry.id === groupOpen ? 'sel' : '', 'aria-label': entry.name, title: entry.name, onclick: () => {
      groupOpen = entry.id;
      groupPanel = null;
      renderGroups();
    }}, initials || '#');
    if (entry.unread && entry.id !== groupOpen) button.append(el('span', {class: 'count'}, String(Math.min(99, entry.unread))));
    if (!entry.connected) button.append(el('span', {class: 'off', title: 'Connecting…'}));
    $('grlist').append(button);
  }
  const entry = groupOpen ? groupLink.get(groupOpen) : null;
  $('groups').classList.toggle('chatting', !!entry);
  $('grhead').hidden = !entry;
  $('grbar').hidden = !entry || !(entry.group && entry.group.inChat);
  closeDrawers();
  if (entry && entry.id !== composeFor) {
    // (another group: what the bar was doing stops)
    composeFor = entry.id;
    composeCtx = null;
    $('grpreview').hidden = true;
    showContext();
  }
  if (!entry) {
    $('grbanner').hidden = true;
    if ($('grpinned')) $('grpinned').hidden = true;
    $('grpanel').hidden = true;
    renderStart();
    return;
  }
  const g = entry.group;
  entry.unread = 0;
  updateGroupBadge();
  renderTabs();
  renderPinned(entry);
  $('grname').textContent = chatName(entry);
  const people = g ? g.members.filter((m) => m.joined) : [];
  const sharing = people.filter((m) => m.position && m.id !== g.you).length;
  const other = chatPerson(entry);
  const hash = document.querySelector('#grhead .grhash');
  hash.textContent = '';
  hash.append(other ? face(other) : icon('hash'));
  $('grsub').textContent = !entry.connected ? 'Connecting… (what you write is sent when the line is back)' : other ? lastActive(other) :
    `${people.length} ${people.length === 1 ? 'person' : 'people'}${sharing ? ` · ${sharing} on the map` : ''}${state.sharing ? ' · you share where you are' : ''}`;
  const canCall = !!(g && g.inChat);
  $('grcall').hidden = !canCall;
  $('grvideo').hidden = !canCall;
  // a call going on that we are not in: join it
  const call = g && g.call;
  $('grbanner').hidden = !call || callGroup === entry.id;
  if (call && callGroup !== entry.id) {
    const who = memberOf(entry, call.from);
    $('grbanner').textContent = '';
    $('grbanner').append(icon(call.kind === 'video' ? 'video' : 'phone'),
      el('span', {}, `${who ? who.name : 'Someone'} started a${call.kind === 'video' ? ' video' : 'n audio'} call · ${call.people.length} in it`),
      el('button', {type: 'button', onclick: () => joinCall(call.kind)}, 'Join'));
  }
  renderMessages(entry);
  renderGroupPanel();
}

// ---- the chat: bubbles with the name, time and ticks; voice notes, photos, videos and files; replies and actions ----

// each person's look of the chat: its background (the map blurred, a gradient, a colour or their picture), the colour
// of their bubbles and of the ticks that say a message was read
const WALLS = {map: ['The map', ''], aurora: ['Aurora', 'linear-gradient(160deg, #0b3d3a, #1e3a5f 55%, #4c1d95)'],
  ocean: ['Ocean', 'linear-gradient(170deg, #0c4a6e, #155e75 50%, #0f766e)'], sunset: ['Sunset', 'linear-gradient(165deg, #7c2d12, #be185d 55%, #4c1d95)'],
  forest: ['Forest', 'linear-gradient(160deg, #14532d, #365314 60%, #1c1917)'], night: ['Night', 'radial-gradient(circle at 30% 20%, #312e81, #0f172a 70%)'],
  rose: ['Rose', 'linear-gradient(160deg, #831843, #9d174d 50%, #581c87)'], sand: ['Sand', 'linear-gradient(160deg, #a16207, #c2410c 60%, #78350f)'],
  slate: ['Slate', '#1e293b'], paper: ['Paper', '#e7e5e4']};
const BUBBLES = {green: ['rgba(16, 185, 129, 0.30)', 'rgba(52, 211, 153, 0.5)', '#10b981'], blue: ['rgba(59, 130, 246, 0.32)', 'rgba(96, 165, 250, 0.5)', '#3b82f6'],
  violet: ['rgba(124, 58, 237, 0.34)', 'rgba(167, 139, 250, 0.5)', '#7c3aed'], pink: ['rgba(219, 39, 119, 0.30)', 'rgba(244, 114, 182, 0.5)', '#db2777'],
  amber: ['rgba(217, 119, 6, 0.32)', 'rgba(251, 191, 36, 0.5)', '#d97706'], glass: ['rgba(255, 255, 255, 0.08)', 'rgba(255, 255, 255, 0.22)', '#64748b']};
const TICKS = {blue: '#53bdeb', green: '#34d399', pink: '#f472b6', gold: '#fbbf24', violet: '#a78bfa', white: '#ffffff'};

// The look chosen: {wall, bubble, tick} (a picture's background is kept apart: 'chat-wall')
function chatLook() {
  let look = {};
  try {
    look = JSON.parse(localStorage.getItem('chat-look') || '{}') || {};
  } catch (error) {
    look = {};
  }
  return {wall: WALLS[look.wall] || look.wall === 'picture' ? look.wall : 'map', bubble: BUBBLES[look.bubble] ? look.bubble : 'green', tick: TICKS[look.tick] ? look.tick : 'blue'};
}

// Puts the chosen look on the chat
function applyChatLook() {
  const look = chatLook();
  const root = $('groups');
  root.style.setProperty('--mine', BUBBLES[look.bubble][0]);
  root.style.setProperty('--mine-line', BUBBLES[look.bubble][1]);
  root.style.setProperty('--tick', TICKS[look.tick]);
  let picture = null;
  if (look.wall === 'picture') {
    try {
      picture = localStorage.getItem('chat-wall');
    } catch (error) {
      picture = null;
    }
  }
  const shade = 'linear-gradient(rgba(0, 0, 0, 0.28), rgba(0, 0, 0, 0.28))';
  $('grmain').style.background = picture ? `${shade}, url("${picture}") center / cover` : look.wall !== 'map' ? WALLS[look.wall][1] : '';
}

// The chat's look: backgrounds, bubbles and ticks to choose, applied at once
function chatLookSheet() {
  const look = chatLook();
  const save = (changes) => {
    try {
      localStorage.setItem('chat-look', JSON.stringify(Object.assign(chatLook(), changes)));
    } catch (error) {
      say('The phone\'s storage for this app is full');
    }
    applyChatLook();
    chatLookSheet();
  };
  const walls = el('div', {class: 'walls'}, ...Object.entries(WALLS).map(([key, [name, css]]) => el('button', {type: 'button', class: key === look.wall ? 'sel' : '',
    style: key === 'map' ? 'background: var(--glass-strong)' : `background: ${css}`, onclick: () => save({wall: key})}, name)),
  el('button', {type: 'button', class: look.wall === 'picture' ? 'sel' : '', style: 'background: var(--glass-strong)', onclick: () => {
    const input = el('input', {type: 'file', accept: 'image/*'});
    input.onchange = () => {
      const file = input.files && input.files[0];
      if (!file) return;
      shrinkPicture(file, 1080, 0.72).then((url) => {
        try {
          localStorage.setItem('chat-wall', url);
          save({wall: 'picture'});
        } catch (error) {
          say('That picture is too big to keep: try another', 6000);
        }
      }, () => say('That picture couldn\'t be read'));
    };
    input.click();
  }}, icon('image'), 'My picture'));
  const swatch = (list, current, key) => el('div', {class: 'swatches'}, ...Object.entries(list).map(([name, value]) => el('button', {type: 'button',
    class: name === current ? 'sel' : '', 'aria-label': name, style: `background: ${Array.isArray(value) ? value[2] : value}`, onclick: () => save({[key]: name})})));
  openInfo('The chat\'s look', el('h4', {}, 'Background'), walls, el('h4', {}, 'Your bubbles'), el('div', {class: 'kv'}, swatch(BUBBLES, look.bubble, 'bubble')),
    el('h4', {}, 'Ticks when read'), el('div', {class: 'kv'}, swatch(TICKS, look.tick, 'tick')),
    el('p', {}, 'Only on this phone: each person chooses their own.'));
}
$('grlook').onclick = () => chatLookSheet();
// back from a chat to the groups (on a phone the chat fills the screen)
$('grback').onclick = () => {
  groupOpen = null;
  groupPanel = null;
  homeTab = 'chats';
  renderGroups();
};
// the keyboard: the chat fits in what is left above it, its header kept at the top (browsers that only shrink the
// visible part would push the header off)
if (window.visualViewport) {
  const fit = () => {
    const v = window.visualViewport;
    $('groups').style.height = `${Math.round(v.height)}px`;
    $('groups').style.top = `${Math.round(v.offsetTop)}px`;
  };
  window.visualViewport.addEventListener('resize', fit);
  window.visualViewport.addEventListener('scroll', fit);
}

// A picture made smaller (its longest side at most `side` pixels), as a JPEG data: address
function shrinkPicture(file, side, quality) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, side / Math.max(img.width, img.height));
      const canvas = el('canvas', {width: String(Math.round(img.width * k)), height: String(Math.round(img.height * k))});
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL('image/jpeg', quality));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('not a picture'));
    };
    img.src = url;
  });
}

// the messages deleted on this phone only: {group: [ids]}
function hiddenMessages(id) {
  try {
    const all = JSON.parse(localStorage.getItem('chat-hidden') || '{}');
    return new Set(Array.isArray(all[id]) ? all[id] : []);
  } catch (error) {
    return new Set();
  }
}
function hideMessage(id, msgId) {
  try {
    const all = JSON.parse(localStorage.getItem('chat-hidden') || '{}');
    all[id] = [...new Set([...(all[id] || []), msgId])].slice(-2000);
    localStorage.setItem('chat-hidden', JSON.stringify(all));
  } catch (error) {
    void 0;
  }
}

// The messages to show: those kept (less those deleted here), then ours on their way
function shownMessages(entry) {
  const hidden = hiddenMessages(entry.id);
  return entry.messages.filter((m) => !hidden.has(m.id)).slice(-300).concat(entry.pending);
}

// The chat's messages
function renderMessages(entry) {
  const body = $('grbody');
  body.textContent = '';
  applyChatLook();
  if (!entry.group) {
    body.append(el('p', {class: 'gsys'}, 'Connecting to the group…'));
    return;
  }
  if (!entry.group.inChat) {
    body.append(el('div', {class: 'grwelcome'}, el('div', {class: 'big'}, '🗺️'), el('h2', {}, entry.name),
      el('p', {}, 'You are in this group to share where you are and to guide each other on the map. The admin has not added you to its chat.')));
    return;
  }
  const list = shownMessages(entry);
  if (!list.length) body.append(el('div', {class: 'gsys'}, el('span', {}, 'No messages yet. Say hello!')));
  let last = null;
  for (const msg of list) {
    body.append(...messageNodes(entry, msg, last));
    last = msg;
  }
  body.scrollTop = body.scrollHeight;
  markSeen(entry);
}

// Tells the writers we read their messages: while the chat shows on the screen
function markSeen(entry) {
  if (!document.hidden && !$('groups').hidden && groupOpen === entry.id) groupLink.seen(entry.id);
}
document.addEventListener('visibilitychange', () => {
  const entry = groupOpen && groupLink.get(groupOpen);
  if (entry) markSeen(entry);
});

// A message come in while the chat is open (ours, back from the server: in place of its waiting copy)
function appendMessage(entry, msg) {
  const body = $('grbody');
  const atEnd = body.scrollHeight - body.scrollTop - body.clientHeight < 120;
  if (msg.ref) {
    const waiting = body.querySelector(`[data-ref="${msg.ref}"]`);
    if (waiting) {
      waiting.replaceWith(messageRow(entry, msg, waiting.classList.contains('cont')));
      return;
    }
  }
  const empty = body.querySelector('.gsys:only-child');
  if (empty) empty.remove();
  const list = shownMessages(entry).filter((m) => m !== msg);
  body.append(...messageNodes(entry, msg, list[list.length - 1] || null));
  if (atEnd || msg.from === entry.group.you) body.scrollTop = body.scrollHeight;
  markSeen(entry);
}

// A message changed (its ticks, edited, deleted): its bubble again, in place (a voice note playing goes on)
function refreshMessage(entry, msg, whole = false) {
  const row = $('grbody').querySelector(`[data-id="${msg.id}"]`);
  if (!row) return;
  if (!whole && !msg.edited && msg.kind !== 'deleted') {
    // only the ticks
    const tick = row.querySelector('.tick');
    if (tick) tick.replaceWith(tickOf(entry, msg));
    const once = row.querySelector('.bonce small');
    if (once && msg.viewOnce && msg.from === entry.group.you) once.textContent = onceWords(entry, msg);
    return;
  }
  row.replaceWith(messageRow(entry, msg, row.classList.contains('cont')));
}

// "12:21"
const clock = (iso) => new Date(iso).toLocaleTimeString(undefined, {hour: '2-digit', minute: '2-digit'});
// "0:12"
const minutes = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

// The elements of one message: the day's line when the day changes, then its row
function messageNodes(entry, msg, last) {
  const nodes = [];
  const when = new Date(msg.at);
  const day = when.toDateString();
  if (!last || new Date(last.at).toDateString() !== day) {
    nodes.push(el('div', {class: 'gday'}, el('span', {}, day === new Date().toDateString() ? 'Today' :
      when.toLocaleDateString(undefined, {weekday: 'long', day: 'numeric', month: 'long'}))));
  }
  if (msg.kind === 'system') {
    nodes.push(el('div', {class: 'gsys'}, el('span', {}, msg.text)));
    return nodes;
  }
  const cont = !!last && last.from === msg.from && last.kind !== 'system' && new Date(last.at).toDateString() === day && when - new Date(last.at) < 5 * 60000;
  nodes.push(messageRow(entry, msg, cont));
  return nodes;
}

// The ticks of our message: sending (a clock), sent (one), delivered to everyone it is for (two), read by them all
// (two, coloured); not sent (red)
function tickOf(entry, msg) {
  if (msg.status === 'failed') return el('span', {class: 'tick failed'}, 'Not sent');
  if (msg.status === 'sending' || !msg.id) return el('span', {class: 'tick sending'}, '🕓 Sending…');
  const audience = msg.audience || [];
  const all = (list) => audience.length > 0 && audience.every((id) => (list || []).includes(id));
  if (all(msg.seen)) return el('span', {class: 'tick read'}, el('span', {class: 't'}, '✓✓'), 'Read');
  if (all(msg.got)) return el('span', {class: 'tick'}, el('span', {class: 't'}, '✓✓'), 'Delivered');
  return el('span', {class: 'tick'}, el('span', {class: 't'}, '✓'), 'Sent');
}

// What a message is, in a few words (for a reply's quote)
function gist(msg) {
  if (!msg) return '';
  if (msg.kind === 'deleted') return 'Deleted message';
  const kind = msg.note || (msg.file ? fileKind(msg.file.type, msg.file.name) : msg.kind);
  const label = {voice: '🎤 Voice message', video: '🎥 Video note', image: '📷 Photo', audio: '🎵 Audio', pdf: '📄 PDF', file: '📎 File', suggest: '🧭 A way suggested',
    gif: '🎞️ GIF', sticker: '🌟 Sticker'}[msg.sticker ? 'sticker' : kind] || (kind === 'poll' ? `📊 ${msg.poll.question}` : kind === 'event' ? `📅 ${msg.event.title}` : null);
  return msg.text ? (label ? `${label} · ${msg.text}` : msg.text) : label || '';
}

// A message's row: the person's picture, then the bubble (ours on the right, in our colour)
function messageRow(entry, msg, cont) {
  const g = entry.group;
  const mine = msg.from === g.you;
  const who = memberOf(entry, msg.from) || {name: 'Someone who left', colour: '#888', avatar: '👤'};
  const voice = !!msg.file && !msg.viewOnce && msg.kind !== 'deleted' && (msg.note === 'voice' || fileKind(msg.file.type || '') === 'audio');
  const sticker = msg.kind === 'sticker' || !!msg.sticker;
  const row = el('div', {class: `gmsg${mine ? ' mine' : ''}${cont ? ' cont' : ''}${voice ? ' voice' : ''}${sticker ? ' sticker' : ''}`, 'data-id': msg.id || '', 'data-ref': msg.ref || ''});
  const bubble = el('div', {class: `bub${msg.status === 'failed' ? ' failed' : ''}`});
  const name = el('b', {style: `color:${mine ? 'var(--text)' : who.colour}`}, mine ? 'You' : who.name);
  if (!mine) name.onclick = () => personInfo(entry, who);
  // the name on top (You, or theirs, on each message); the time and the ticks under the message
  bubble.append(el('div', {class: 'bhead'}, name));
  if (msg.to) {
    const to = memberOf(entry, msg.to);
    bubble.append(el('div', {class: 'bpriv'}, icon('lock'), mine ? `Privately to ${to ? to.name : 'someone'}` : 'Privately to you'));
  }
  if (msg.reply) {
    const quoted = memberOf(entry, msg.reply.from);
    bubble.append(el('div', {class: 'bquote', style: `--qc:${quoted ? quoted.colour : 'var(--accent)'}`, onclick: () => {
      const target = $('grbody').querySelector(`[data-id="${msg.reply.id}"]`);
      if (!target) return say('That message is no longer here');
      target.scrollIntoView({block: 'center', behavior: 'smooth'});
      target.classList.add('flash');
      setTimeout(() => target.classList.remove('flash'), 1200);
    }}, el('b', {}, msg.reply.from === g.you ? 'You' : quoted ? quoted.name : 'Someone'),
    el('span', {}, msg.reply.text || {voice: '🎤 Voice message', video: '🎥 Video note', image: '📷 Photo', audio: '🎵 Audio', file: '📎 File'}[msg.reply.kind] || '…')));
  }
  if (msg.kind === 'deleted') {
    bubble.append(el('div', {class: 'bdel'}, mine ? '🚫 You deleted this message' : '🚫 This message was deleted'));
  } else if (msg.kind === 'suggest') {
    bubble.append(suggestCard(entry, msg));
  } else if (msg.kind === 'poll') {
    bubble.append(pollCard(entry, msg));
  } else if (msg.kind === 'event') {
    bubble.append(eventCard(entry, msg));
  } else if (msg.kind === 'gif') {
    bubble.append(el('div', {class: 'bgif'}, el('img', {src: msg.gif.preview, alt: msg.gif.title || 'GIF', loading: 'lazy', onclick: () => openViewer(el('img', {src: msg.gif.url, alt: ''}), 'Via Tenor')}), el('small', {}, 'GIF · via Tenor')));
  } else if (msg.kind === 'sticker' || msg.sticker) {
    const sticker = el('div', {class: 'bsticker'}, msg.kind === 'sticker' ? msg.sticker : '');
    if (msg.file) (msg.localUrl ? Promise.resolve(msg.localUrl) : fileUrl(entry, msg.file)).then((u) => sticker.append(el('img', {src: u, alt: 'sticker'})), () => null);
    bubble.append(sticker);
  } else {
    if (msg.file) bubble.append(mediaNode(entry, msg, who, mine));
    if (msg.text) {
      const text = withMentions(entry, msg);
      // a place in the message (as Location writes it): a button to see it
      const m = String(msg.text).match(/\((-?\d{1,2}\.\d+), (-?\d{1,3}\.\d+)\)/);
      if (m) {
        text.append(el('br'), el('button', {type: 'button', class: 'gplace', onclick: () => {
          $('groups').hidden = true;
          goTo(+m[1], +m[2], 17);
          setDest({lat: +m[1], lon: +m[2], name: `${mine ? 'My' : `${who.name}'s`} place`});
        }}, icon('pin'), 'Show on the map'));
      }
      bubble.append(text);
    }
  }
  bubble.append(el('div', {class: 'bfoot'}, el('small', {}, `${clock(msg.at)}${msg.edited ? ' · edited' : ''}`), mine ? tickOf(entry, msg) : null));
  const reactions = reactionChips(entry, msg);
  const avatar = face(who);
  avatar.onclick = () => personInfo(entry, who);
  row.append(avatar, el('div', {style: 'display:flex;flex-direction:column;min-width:0;max-width:100%;' + (mine ? 'align-items:flex-end' : '')}, bubble, reactions,
    msg.status === 'failed' ? el('div', {class: 'gfail', onclick: () => msg.retry && msg.retry()}, '! Not sent · Tap to retry') : null),
  el('span', {class: 'swipe'}, icon('reply')));
  if (msg.id && msg.kind !== 'deleted') gestures(row, entry, msg, mine);
  else if (msg.id) gestures(row, entry, msg, mine, true);
  return row;
}

// A way suggested, in the chat: to see it, and to take it (when it is for us)
function suggestCard(entry, msg) {
  const to = memberOf(entry, msg.to);
  const mine = msg.to === entry.group.you;
  return el('div', {class: 'gcard'}, el('b', {}, icon('route'), `A way for ${mine ? 'you' : to ? to.name : 'someone'}`),
    el('p', {}, `${msg.text ? `"${msg.text}" · ` : ''}through ${msg.via.length} place${msg.via.length === 1 ? '' : 's'}`),
    el('div', {class: 'buttons'},
      el('button', {type: 'button', onclick: () => {
        suggested = {entry, suggestion: Object.assign({id: msg.sid}, msg)};
        $('groups').hidden = true;
        goTo(msg.via[0].lat, msg.via[0].lon, Math.max(state.zoom, 14));
      }}, icon('pin'), 'Show'),
      mine ? el('button', {type: 'button', class: 'primary', onclick: () => {
        $('groups').hidden = true;
        useWay(msg.via);
        groupLink.send(entry.id, {t: 'answer', to: msg.from, suggestion: msg.sid, ok: true});
      }}, icon('route'), 'Use it') : null));
}

// the files fetched: {file id: Promise of an object URL} (seen once: never kept)
const fileUrls = new Map();
function fileUrl(entry, file) {
  if (!fileUrls.has(file.id)) {
    const loading = groupLink.download(entry.id, file.id).then((blob) => URL.createObjectURL(blob));
    loading.catch(() => fileUrls.delete(file.id));
    fileUrls.set(file.id, loading);
  }
  return fileUrls.get(file.id);
}

// "2.4 MB"
const sizeOf = (bytes) => (bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} KB`);

// Words for a message seen once: ours (who opened it), or theirs (to open, or opened)
function onceWords(entry, msg) {
  const kind = msg.note === 'voice' ? 'Voice message' : msg.note === 'video' ? 'Video note' : fileKind(msg.file.type) === 'video' ? 'Video' : 'Photo';
  if (msg.from === entry.group.you) {
    const n = (msg.opened || []).length;
    return `${kind} · seen once · ${n ? `opened by ${n}` : 'not opened yet'}`;
  }
  return (msg.opened || []).includes(entry.group.you) ? `${kind} · opened` : `${kind} · seen once · tap to open`;
}

// What a message carries: a voice note, a video note, a photo, a video, a song, a PDF or a file
function mediaNode(entry, msg, who, mine) {
  const file = msg.file || {};
  const kind = fileKind(file.type || '', file.name || '');
  const local = msg.localUrl ? Promise.resolve(msg.localUrl) : null;
  // seen once: a card to open it, once
  if (msg.viewOnce) {
    const opened = (msg.opened || []).includes(entry.group.you);
    const card = el('div', {class: `bonce${mine || opened ? ' used' : ''}`}, el('span', {class: 'ic'}, icon('once')),
      el('div', {}, el('b', {}, msg.note === 'voice' ? 'Voice message' : msg.note === 'video' ? 'Video note' : kind === 'video' ? 'Video' : 'Photo'), el('small', {}, onceWords(entry, msg))));
    if (!mine && !opened && msg.id) card.onclick = () => openOnce(entry, msg);
    return card;
  }
  if (msg.note === 'voice' || kind === 'audio') return voiceNode(entry, msg, who, mine, local);
  if (msg.note === 'video') {
    const video = el('video', {playsinline: '', loop: '', preload: 'metadata'});
    const box = el('div', {class: 'bvnote', onclick: () => {
      video.muted = false;
      if (video.paused) video.play().catch(() => null);
      else video.pause();
    }}, video);
    (local || fileUrl(entry, file)).then((url) => {
      video.src = url;
    }, () => box.append(el('small', {}, 'Not on the server any more')));
    return box;
  }
  if (kind === 'image' || kind === 'video') {
    const media = el(kind === 'image' ? 'img' : 'video', kind === 'image' ? {alt: file.name || ''} : {controls: '', playsinline: '', preload: 'metadata'});
    const box = el('div', {class: 'bmedia'}, media);
    (local || fileUrl(entry, file)).then((url) => {
      media.src = url;
      if (kind === 'image') media.onclick = () => openViewer(el('img', {src: url, alt: ''}), '');
    }, () => box.replaceWith(el('div', {class: 'bfile'}, el('span', {class: 'ic'}, icon('image')), el('div', {}, el('b', {}, file.name), el('small', {}, 'No longer on the server')))));
    return box;
  }
  // a PDF or another file: its name and size, opened from the server when tapped
  return el('div', {class: 'bfile', onclick: () => {
    say(`Opening ${file.name}…`);
    (local || fileUrl(entry, file)).then((url) => {
      const link = el('a', {href: url, download: file.name, target: '_blank'});
      document.body.append(link);
      link.click();
      link.remove();
    }, (error) => say(error.message, 6000));
  }}, el('span', {class: 'ic'}, icon(kind === 'pdf' ? 'note' : 'file')), el('div', {}, el('b', {}, file.name || 'File'),
    el('small', {}, `${kind === 'pdf' ? 'PDF' : (String(file.name || '').split('.').pop() || 'file').toUpperCase()} · ${sizeOf(file.size || 0)}`)));
}

// A voice note (or a song): play, its sound's shape filling as it plays, its length, the person's picture
function voiceNode(entry, msg, who, mine, local, onceUrl = null) {
  const bars = (msg.wave && msg.wave.length ? msg.wave : pseudoWave(msg.file ? msg.file.id : 'x')).slice(0, 64);
  const wave = el('div', {class: 'vwave'}, ...bars.map(([loud, pitch]) => el('i', {style: `height:${Math.round(4 + loud * 26)}px;transform:translateY(${Math.round((0.5 - pitch) * 10)}px)`})));
  const length = el('small', {}, minutes(msg.duration || 0));
  const play = el('button', {type: 'button', class: 'vplay', 'aria-label': 'Play'}, icon('play'));
  const audio = el('audio', {preload: 'none'});
  let ready = null;
  const show = () => {
    const done = audio.duration && Number.isFinite(audio.duration) ? audio.currentTime / audio.duration : 0;
    const on = Math.round(done * bars.length);
    [...wave.children].forEach((bar, i) => bar.classList.toggle('on', i < on));
    length.textContent = minutes(audio.paused && !audio.currentTime ? (msg.duration || audio.duration || 0) : audio.currentTime);
  };
  audio.ontimeupdate = show;
  audio.onplay = () => {
    play.textContent = '';
    play.append(icon('pause'));
  };
  audio.onpause = audio.onended = () => {
    play.textContent = '';
    play.append(icon('play'));
    show();
  };
  play.onclick = async () => {
    if (!audio.paused) return audio.pause();
    if (!ready) ready = onceUrl || local || fileUrl(entry, msg.file);
    try {
      if (!audio.src) audio.src = await ready;
      // (other voice notes stop)
      for (const other of document.querySelectorAll('#grbody audio')) if (other !== audio) other.pause();
      await audio.play();
    } catch (error) {
      ready = null;
      say(error.message || 'This voice message can\'t be played', 6000);
    }
  };
  // a tap on the shape: from there
  wave.onclick = (e) => {
    if (!audio.duration) return;
    const box = wave.getBoundingClientRect();
    audio.currentTime = Math.max(0, Math.min(1, (e.clientX - box.left) / box.width)) * audio.duration;
  };
  return el('div', {class: 'bvoice'}, play, wave, face(mine ? memberOf(entry, entry.group.you) : who), length, audio);
}

// A shape for a sound without one (a song): steady, from its id
function pseudoWave(seed) {
  let h = 0;
  for (const c of String(seed)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return Array.from({length: 40}, (_, i) => {
    h = (h * 1103515245 + 12345) >>> 0;
    return [0.25 + ((h >>> 8) % 100) / 160, 0.5 + Math.sin(i / 4) * 0.25];
  });
}

// Opens a message seen once: it comes from the server this one time
async function openOnce(entry, msg) {
  let url;
  try {
    say('Opening…', 2000);
    url = URL.createObjectURL(await groupLink.download(entry.id, msg.file.id));
  } catch (error) {
    say(error.message, 6000);
    return;
  }
  msg.opened = (msg.opened || []).concat(entry.group.you);
  refreshMessage(entry, msg, true);
  const kind = fileKind(msg.file.type);
  const who = memberOf(entry, msg.from);
  let content;
  if (msg.note === 'voice' || kind === 'audio') content = voiceNode(entry, Object.assign({}, msg, {viewOnce: false}), who, false, null, Promise.resolve(url));
  else if (kind === 'video') content = el('video', {src: url, controls: '', autoplay: '', playsinline: ''});
  else content = el('img', {src: url, alt: ''});
  openViewer(content, 'Seen once: when you close it, it can\'t be opened again', () => URL.revokeObjectURL(url));
}

// Full screen: a photo, a video or a message seen once
let viewerClosed = null;
function openViewer(content, note = '', onClose = null) {
  $('viewerbody').textContent = '';
  $('viewerbody').append(content);
  $('viewernote').textContent = note;
  $('viewer').hidden = false;
  viewerClosed = onClose;
}
$('viewerclose').onclick = () => {
  for (const media of $('viewerbody').querySelectorAll('audio, video')) media.pause();
  $('viewerbody').textContent = '';
  $('viewer').hidden = true;
  if (viewerClosed) viewerClosed();
  viewerClosed = null;
};

// A bubble's gestures: a swipe (right on theirs, left on ours) replies; a long press offers what can be done with it
function gestures(row, entry, msg, mine, menuOnly = false) {
  let start = null;
  let timer = null;
  let dx = 0;
  const sign = mine ? -1 : 1;
  const reset = () => {
    row.style.transition = 'transform 0.2s';
    row.style.transform = '';
    row.querySelector('.swipe').style.opacity = 0;
    setTimeout(() => {
      row.style.transition = '';
    }, 220);
  };
  let lastTap = 0;
  row.addEventListener('pointerdown', (e) => {
    if (e.button > 0 || e.target.closest('button, a, video, audio, .vwave')) return;
    // a double tap: like, love, any emoji, or pin
    if (!menuOnly && Date.now() - lastTap < 320) {
      lastTap = 0;
      clearTimeout(timer);
      start = null;
      return reactBar(entry, msg, row);
    }
    lastTap = Date.now();
    start = {x: e.clientX, y: e.clientY};
    dx = 0;
    timer = setTimeout(() => {
      start = null;
      if (navigator.vibrate) navigator.vibrate(20);
      messageMenu(entry, msg, mine);
    }, 550);
  });
  row.addEventListener('pointermove', (e) => {
    if (!start) return;
    const mx = e.clientX - start.x;
    const my = e.clientY - start.y;
    if (Math.hypot(mx, my) > 8) clearTimeout(timer);
    if (Math.abs(my) > 14 && Math.abs(my) > Math.abs(mx)) {
      start = null;
      return reset();
    }
    if (menuOnly) return;
    dx = Math.max(0, Math.min(80, mx * sign));
    row.style.transform = `translateX(${dx * sign}px)`;
    row.querySelector('.swipe').style.opacity = Math.min(1, dx / 55);
  });
  const end = () => {
    clearTimeout(timer);
    if (start && dx > 55) {
      if (navigator.vibrate) navigator.vibrate(12);
      startReply(entry, msg);
    }
    start = null;
    if (dx) reset();
    dx = 0;
  };
  row.addEventListener('pointerup', end);
  row.addEventListener('pointercancel', end);
  row.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    clearTimeout(timer);
    start = null;
    messageMenu(entry, msg, mine);
  });
}

// how long a message can be deleted for everyone (as the server: as WhatsApp)
const UNSEND_HOURS = 60;

// What can be done with a message: reply (to everyone, or privately), copy, edit, see who got it, delete
// The quick reactions and Pin, over a message (double tap)
const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];
function reactBar(entry, msg, row) {
  closeReactBar();
  const g = entry.group;
  if (!g || !g.inChat || !msg.id || msg.kind === 'deleted') return;
  if (navigator.vibrate) navigator.vibrate(12);
  const mineNow = (msg.reactions || {})[g.you];
  const react = (emoji) => {
    closeReactBar();
    groupLink.send(entry.id, {t: 'react', id: msg.id, emoji});
  };
  const pinned = (g.pinned || []).includes(msg.id);
  const bar = el('div', {id: 'reactbar', class: 'glass'},
    ...QUICK_REACTIONS.map((emoji) => el('button', {type: 'button', class: emoji === mineNow ? 'sel' : '', 'aria-label': `React ${emoji}`, onclick: () => react(emoji)}, emoji)),
    el('button', {type: 'button', class: 'more', 'aria-label': 'Another emoji', onclick: () => {
      closeReactBar();
      emojiChooser((emoji) => react(emoji));
    }}, icon('plus')),
    // (as on WhatsApp: an answer only its writer sees, the message quoted)
    msg.from !== g.you && !msg.to && (memberOf(entry, msg.from) || {}).inChat ? el('button', {type: 'button', class: 'more', 'aria-label': 'Reply privately', onclick: () => {
      closeReactBar();
      startReply(entry, msg, msg.from);
    }}, icon('lock')) : null,
    !msg.to ? el('button', {type: 'button', class: 'pin', 'aria-label': pinned ? 'Unpin' : 'Pin', onclick: () => {
      closeReactBar();
      // (the pinned bar at the top shows it)
      groupLink.send(entry.id, {t: 'pin', id: msg.id, on: !pinned});
    }}, pinned ? '📍' : '📌') : null);
  document.body.append(bar);
  // over the message (under it when there is no room above), inside the screen
  const box = row.querySelector('.bub').getBoundingClientRect();
  const w = bar.offsetWidth;
  bar.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, box.left + box.width / 2 - w / 2))}px`;
  bar.style.top = `${box.top > 80 ? box.top - bar.offsetHeight - 8 : box.bottom + 8}px`;
  setTimeout(() => document.addEventListener('pointerdown', outsideReactBar, true), 0);
}
function outsideReactBar(e) {
  if (!e.target.closest('#reactbar')) closeReactBar();
}
function closeReactBar() {
  const bar = document.getElementById('reactbar');
  if (bar) bar.remove();
  document.removeEventListener('pointerdown', outsideReactBar, true);
}

// Any emoji of the phone, in a sheet (for a reaction)
function emojiChooser(done) {
  const grid = el('div', {class: 'emojisheet'});
  const recent = recentEmojis();
  for (const emoji of [...recent, ...emojisOf('🔣').filter((e) => !recent.includes(e))]) {
    grid.append(el('button', {type: 'button', onclick: () => {
      $('info').hidden = true;
      done(emoji);
    }}, emoji));
  }
  openInfo('React with', grid);
}

// The reactions on a message, as chips (ours stands out): a tap says who, or takes ours away
function reactionChips(entry, msg) {
  const all = Object.entries(msg.reactions || {});
  if (!all.length || msg.kind === 'deleted') return null;
  const g = entry.group;
  const by = new Map();
  for (const [id, emoji] of all) by.set(emoji, [...(by.get(emoji) || []), id]);
  return el('div', {class: 'breact'}, ...[...by.entries()].map(([emoji, ids]) => el('button', {type: 'button', class: ids.includes(g.you) ? 'mine' : '',
    'aria-label': `${emoji} ${ids.length}`, onclick: () => {
      const names = ids.map((id) => (id === g.you ? 'you' : (memberOf(entry, id) || {}).name || 'someone'));
      // (ours: a tap takes it away)
      if (ids.includes(g.you)) {
        groupLink.send(entry.id, {t: 'react', id: msg.id, emoji});
        return say(`Your ${emoji} is taken away${names.length > 1 ? ` · also ${names.filter((n) => n !== 'you').join(', ')}` : ''}`, 4000);
      }
      say(`${emoji} ${names.join(', ')}`, 5000);
    }}, emoji, ids.length > 1 ? el('small', {}, String(ids.length)) : null)));
}

// The pinned messages, at the top of the chat: the newest shown, a tap goes to it (and then to the next)
let pinnedAt = 0;
function renderPinned(entry) {
  let bar = $('grpinned');
  if (!bar) {
    bar = el('div', {id: 'grpinned'});
    $('grbanner').after(bar);
  }
  const g = entry && entry.group;
  const pins = g && g.inChat ? (g.pinned || []).map((id) => entry.messages.find((x) => x.id === id)).filter((x) => x && x.kind !== 'deleted') : [];
  bar.hidden = !pins.length;
  bar.textContent = '';
  if (!pins.length) return;
  const msg = pins[pinnedAt % pins.length];
  const who = memberOf(entry, msg.from);
  bar.append(el('span', {class: 'ppin'}, '📌'), el('div', {class: 'text', onclick: () => {
    const target = $('grbody').querySelector(`[data-id="${msg.id}"]`);
    if (target) {
      target.scrollIntoView({block: 'center', behavior: 'smooth'});
      target.classList.add('flash');
      setTimeout(() => target.classList.remove('flash'), 1200);
    }
    pinnedAt++;
    renderPinned(entry);
  }}, el('b', {}, `${pins.length > 1 ? `Pinned ${(pinnedAt % pins.length) + 1} of ${pins.length}` : 'Pinned'} · ${who ? (who.id === g.you ? 'You' : who.name) : ''}`),
  el('span', {}, msg.text || gist(msg))),
  el('button', {type: 'button', 'aria-label': 'Unpin', onclick: () => groupLink.send(entry.id, {t: 'pin', id: msg.id, on: false})}, icon('close')));
}

function messageMenu(entry, msg, mine) {
  const g = entry.group;
  const who = memberOf(entry, msg.from);
  const age = Date.now() - Date.parse(msg.at);
  const go = (fn) => () => {
    $('info').hidden = true;
    fn();
  };
  const action = (picture, label, fn, danger = false) => el('div', {class: 'row', style: `cursor:pointer${danger ? ';color:#f87171' : ''}`, onclick: go(fn)},
    el('span', {class: 'hicon'}, icon(picture)), el('div', {class: 'text'}, label));
  const rows = [];
  if (msg.kind !== 'deleted') {
    rows.push(action('reply', 'Reply', () => startReply(entry, msg)));
    if (g.inChat) rows.push(action('smile', 'React', () => emojiChooser((emoji) => groupLink.send(entry.id, {t: 'react', id: msg.id, emoji}))));
    if (g.inChat && !msg.to) {
      const pinned = (g.pinned || []).includes(msg.id);
      rows.push(action('pin', pinned ? 'Unpin' : 'Pin', () => groupLink.send(entry.id, {t: 'pin', id: msg.id, on: !pinned})));
    }
    if (!mine && who && who.inChat) rows.push(action('lock', `Reply privately to ${who.name}`, () => startReply(entry, msg, who.id)));
    if (msg.text) {
      rows.push(action('copy', 'Copy', () => {
        if (navigator.clipboard) navigator.clipboard.writeText(msg.text).then(() => say('Copied'), () => null);
      }));
    }
    if (mine && msg.kind === 'text' && age < 15 * 60000) rows.push(action('note', 'Edit', () => startEdit(entry, msg)));
    if (msg.file && !msg.viewOnce) {
      rows.push(action('dl', 'Save the file', () => fileUrl(entry, msg.file).then((url) => {
        const link = el('a', {href: url, download: msg.file.name});
        document.body.append(link);
        link.click();
        link.remove();
      }, (error) => say(error.message, 6000))));
    }
  }
  if (mine) rows.push(action('info', 'Message info', () => messageInfo(entry, msg)));
  if (!mine && who) rows.push(action('contacts', `About ${who.name}`, () => personInfo(entry, who)));
  rows.push(action('trash', 'Delete for me', () => {
    hideMessage(entry.id, msg.id);
    renderMessages(entry);
  }, true));
  if ((mine || g.admin) && msg.kind !== 'deleted' && age < UNSEND_HOURS * 3600000) {
    rows.push(action('trash', 'Delete for everyone', () => {
      if (confirm('Delete this message for everyone?')) groupLink.send(entry.id, {t: 'unsend', id: msg.id});
    }, true));
  }
  if ((mine || g.admin) && msg.kind !== 'deleted' && age >= UNSEND_HOURS * 3600000) rows.push(el('p', {}, 'Older than two and a half days: it can only be deleted for you.'));
  openInfo(gist(msg).slice(0, 60) || 'Message', ...rows);
}

// Who got and read our message (and opened it, when seen once)
function messageInfo(entry, msg) {
  const names = (ids) => (ids || []).map((id) => (memberOf(entry, id) || {name: 'someone who left'}).name).join(', ');
  const audience = msg.audience || [];
  const waiting = audience.filter((id) => !(msg.got || []).includes(id));
  const got = (msg.got || []).filter((id) => !(msg.seen || []).includes(id));
  openInfo('Message info', el('p', {}, gist(msg)),
    el('div', {class: 'kv'}, el('b', {}, el('span', {class: 'tick read'}, el('span', {class: 't'}, '✓✓')), ' Read by'), el('div', {}, names(msg.seen) || 'no one yet')),
    el('div', {class: 'kv'}, el('b', {}, '✓✓ Delivered to'), el('div', {}, names(got) || '–')),
    el('div', {class: 'kv'}, el('b', {}, '✓ Not yet'), el('div', {}, names(waiting) || '–')),
    msg.viewOnce ? el('div', {class: 'kv'}, el('b', {}, 'Opened by'), el('div', {}, names(msg.opened) || 'no one yet')) : null,
    el('p', {}, `Sent ${new Date(msg.at).toLocaleString()}${msg.to ? `, privately to ${names([msg.to])}` : ''}`));
}

// About someone of the group: their picture, bio, where they are; write to them privately, call, see them on the map
function personInfo(entry, m) {
  if (!m || !m.id) return;
  const g = entry.group;
  const content = [el('div', {class: 'row'}, face(m), el('div', {class: 'text'}, m.name, el('small', {}, `${m.id === g.you ? 'you' : lastActive(m)}${m.admin ? ' · admin' : ''}`)))];
  if (m.thought) content.push(el('div', {class: 'gthought big'}, `${m.thought.mood || '💭'} ${m.thought.text}`, el('small', {}, ` · for ${until(m.thought.until)}`)));
  if (m.bio) content.push(el('p', {}, m.bio));
  if (m.position) content.push(el('div', {class: 'kv'}, el('b', {}, 'Where'), el('div', {}, `${me ? `${formatKm(distanceKm(me, m.position))} from you, ` : ''}seen ${ago(m.position.at)}`)));
  if (m.id !== g.you) {
    content.push(el('div', {class: 'buttons'},
      g.inChat && m.inChat ? el('button', {class: 'primary', onclick: () => {
        $('info').hidden = true;
        startPrivate(entry, m);
      }}, icon('lock'), 'Message privately') : null,
      g.inChat ? el('button', {onclick: () => {
        $('info').hidden = true;
        joinCall('audio');
      }}, icon('phone'), 'Call') : null,
      g.inChat ? el('button', {'aria-label': 'Video call', onclick: () => {
        $('info').hidden = true;
        joinCall('video');
      }}, icon('video')) : null,
      m.position ? el('button', {onclick: () => {
        $('info').hidden = true;
        $('groups').hidden = true;
        goTo(m.position.lat, m.position.lon, Math.max(state.zoom, 15));
      }}, icon('pin'), 'On the map') : null));
  }
  openInfo(m.name, ...content);
}

// ---- you, your thought, and the statuses ----

// "3 h", "2 days": how long until a time
function until(ms) {
  const hours = Math.max(0, (ms - Date.now()) / 3600000);
  return hours < 1 ? `${Math.max(1, Math.round(hours * 60))} min` : hours < 36 ? `${Math.round(hours)} h` : `${Math.round(hours / 24)} days`;
}

// Our card at the top of the groups: the photo (tap to change it), the name, the thought
function meCard() {
  const user = groupLink.account.user;
  const thought = user.thought && user.thought.until > Date.now() ? user.thought : null;
  const picture = face({avatar: user.picture, colour: 'var(--accent)'}, 'gav big');
  picture.onclick = () => pickPhoto(async (url) => {
    try {
      await groupLink.update({picture: url});
      say('Your photo is changed');
      renderGroups();
    } catch (error) {
      say(error.message, 6000);
    }
  });
  picture.setAttribute('role', 'button');
  picture.setAttribute('aria-label', 'Change your photo');
  return el('div', {class: 'mecard', id: 'mecard'}, picture,
    el('div', {class: 'text'}, el('b', {}, user.username),
      el('button', {type: 'button', class: `thoughtbtn${thought ? ' has' : ''}`, onclick: thoughtSheet}, thought ? `${thought.mood || '💭'} ${thought.text}` : '💭 Share your thought'),
      thought ? el('small', {}, `for ${until(thought.until)} more`) : null),
    el('button', {type: 'button', class: 'round', 'aria-label': 'Your profile', onclick: () => profileSheet()}, icon('contacts')));
}

// A thought: a few words the people of your groups see with your name, for an hour to a week, with a mood
const MOODS = ['💭', '😊', '😎', '🤔', '😴', '🚗', '🏍️', '🎉', '🙏', '😤', '😢', '❤️'];
const THOUGHT_HOURS = [['1', 'An hour'], ['4', '4 hours'], ['8', '8 hours'], ['24', 'A day'], ['72', '3 days'], ['168', 'A week']];
function thoughtSheet() {
  const user = groupLink.account.user;
  const current = user.thought && user.thought.until > Date.now() ? user.thought : null;
  let mood = (current && current.mood) || '💭';
  const text = el('textarea', {maxlength: '140', rows: '4', placeholder: 'Heading to Bamenda · the road at Mile 4 is flooded · happy today…', 'aria-label': 'Your thought'});
  text.value = current ? current.text : '';
  const left = el('small', {class: 'count'}, '');
  const lasts = el('select', {'aria-label': 'Show it for'}, ...THOUGHT_HOURS.map(([value, label]) => el('option', {value}, label)));
  lasts.value = '24';
  const preview = el('div', {class: 'thoughtpreview'});
  const moods = el('div', {class: 'moods'});
  const draw = () => {
    left.textContent = `${text.value.length} / 140`;
    moods.textContent = '';
    for (const m of MOODS) moods.append(el('button', {type: 'button', class: m === mood ? 'sel' : '', 'aria-label': `Mood ${m}`, onclick: () => {
      mood = m;
      draw();
    }}, m));
    preview.textContent = '';
    preview.append(face({avatar: user.picture, colour: 'var(--accent)'}), el('div', {class: 'text'}, el('b', {}, user.username),
      el('span', {class: 'gthought'}, `${mood} ${text.value.trim() || 'Your words come here'}`),
      el('small', {}, `for ${THOUGHT_HOURS.find(([v]) => v === lasts.value)[1].toLowerCase()}`)));
  };
  text.oninput = draw;
  lasts.onchange = draw;
  draw();
  const save = async (value) => {
    try {
      await groupLink.update({thought: value});
      $('info').hidden = true;
      say(value ? `Your thought shows for ${until(Date.now() + value.hours * 3600000)}` : 'Your thought is cleared');
      renderGroups();
    } catch (error) {
      say(error.message, 6000);
    }
  };
  openInfo('Your thought', el('form', {class: 'grform thoughtform', id: 'thoughtform', onsubmit: (e) => {
    e.preventDefault();
    if (!text.value.trim()) return say('Write your thought first');
    save({text: text.value, hours: +lasts.value, mood});
  }}, el('small', {}, 'How you feel'), moods, el('div', {class: 'twrap'}, text, left),
  el('label', {class: 'row'}, el('div', {class: 'text'}, 'Show it for', el('small', {}, 'Then it goes by itself')), lasts),
  el('small', {}, 'How the others see it'), preview,
  el('div', {class: 'buttons'}, el('button', {type: 'submit', class: 'primary'}, current ? 'Change it' : 'Share it'),
    current ? el('button', {type: 'button', onclick: () => save(null)}, 'Clear it') : null)));
  setTimeout(() => text.focus(), 50);
}

// the statuses seen last: [{user, mine, statuses}]
let statusPeople = [];
let statusTimer = null;
// The row of statuses: yours (to add one), then the others', a coloured ring for those not seen yet
function statusStrip() {
  const strip = el('div', {class: 'statusstrip', id: 'statusstrip'}, el('div', {class: 'stitle'}, el('b', {}, 'Status'), el('small', {}, 'Photos, videos, music and words for a day')),
    el('div', {class: 'srow'}));
  setTimeout(fillStatusStrip, 0);
  return strip;
}
async function fillStatusStrip() {
  try {
    statusPeople = await groupLink.statuses();
  } catch (error) {
    statusPeople = [];
  }
  const row = document.querySelector('#statusstrip .srow');
  if (!row) return;
  row.textContent = '';
  const user = groupLink.account.user;
  const mine = statusPeople.find((p) => p.mine);
  const add = el('button', {type: 'button', class: 'sitem mine', 'aria-label': 'Add to your status', onclick: () => (mine ? viewStatuses(statusPeople.indexOf(mine), true) : statusComposer())},
    el('span', {class: `sring${mine ? ' seen' : ''}`}, face({avatar: user.picture}, 'gav'), el('span', {class: 'splus'}, icon('plus'))), el('small', {}, mine ? 'My status' : 'Add status'));
  row.append(add, el('button', {type: 'button', class: 'sitem', 'aria-label': 'An instant: a photo now, seen once', onclick: instantStatus},
    el('span', {class: 'sring instant'}, icon('camera')), el('small', {}, 'Instant')));
  const list = document.getElementById('statuslist');
  if (list) {
    list.textContent = '';
    const others = statusPeople.map((p, i) => [p, i]).filter(([p]) => !p.mine);
    const fresh = others.filter(([p]) => p.statuses.some((st) => !st.seen));
    const seen = others.filter(([p]) => !p.statuses.some((st) => !st.seen));
    const rowOf = ([p, i]) => el('button', {type: 'button', class: 'gchat', onclick: () => viewStatuses(i)},
      el('span', {class: `sring small${p.statuses.some((st) => !st.seen) ? '' : ' seen'}`}, face({avatar: p.user.picture}, 'gav')),
      el('span', {class: 'text'}, el('span', {class: 'top'}, el('b', {}, p.user.username), el('small', {}, shortWhen(Date.parse(p.statuses[p.statuses.length - 1].at)))),
        el('span', {class: 'bottom'}, el('small', {}, `${p.statuses.length} update${p.statuses.length === 1 ? '' : 's'}${p.user.thought ? ` · ${p.user.thought.mood || '💭'} ${p.user.thought.text}` : ''}`))));
    if (fresh.length) list.append(el('h4', {}, 'Recent updates'), ...fresh.map(rowOf));
    if (seen.length) list.append(el('h4', {}, 'Seen'), ...seen.map(rowOf));
    if (!others.length) list.append(el('p', {class: 'dim', style: 'text-align:center;margin:18px'}, 'The statuses of the people of your groups come here.'));
  }
  renderTabs();
  statusPeople.forEach((p, i) => {
    if (p.mine) return;
    const fresh = p.statuses.some((st) => !st.seen);
    row.append(el('button', {type: 'button', class: 'sitem', 'aria-label': `${p.user.username}'s status`, onclick: () => viewStatuses(i)},
      el('span', {class: `sring${fresh ? '' : ' seen'}${p.statuses.some((st) => st.instant && !st.seen) ? ' instant' : ''}`}, face({avatar: p.user.picture}, 'gav')),
      el('small', {}, p.user.username)));
  });
}

// colours for a status of words
const STATUS_COLOURS = ['#0f766e', '#1d4ed8', '#7c3aed', '#be185d', '#c2410c', '#15803d', '#334155', '#000000'];

// A new status: photos, videos and music from the phone, and words on a colour, in any mix, with a caption
function statusComposer() {
  const items = [];
  const list = el('div', {class: 'sitems'});
  const caption = el('input', {type: 'text', maxlength: '300', placeholder: 'A caption (optional)', 'aria-label': 'Caption'});
  const share = el('button', {type: 'submit', class: 'primary', disabled: ''}, icon('send'), 'Share');
  let reshare = false;
  const reshareRow = switchRow('Others may reshare it', 'The people of your groups can put it in their own status, with your name on it', false, (on) => {
    reshare = on;
  });
  const draw = () => {
    list.textContent = '';
    items.forEach((item, i) => {
      const preview = item.kind === 'text' ? el('span', {class: 'swords', style: `background:${item.bg}`}, item.text.slice(0, 40)) :
        item.blob.type.startsWith('image/') ? el('img', {src: item.url, alt: ''}) :
          item.blob.type.startsWith('video/') ? el('video', {src: item.url, muted: '', playsinline: ''}) : el('span', {class: 'smusic'}, '🎵', el('small', {}, item.name));
      list.append(el('div', {class: 'sthumb'}, preview, el('button', {type: 'button', 'aria-label': 'Take it out', onclick: () => {
        items.splice(i, 1);
        draw();
      }}, icon('close'))));
    });
    share.disabled = !items.length;
  };
  const pick = (accept) => {
    const input = el('input', {type: 'file', accept, multiple: ''});
    input.onchange = () => {
      for (const file of [...(input.files || [])].slice(0, 10 - items.length)) {
        if (file.size > 25e6) {
          say(`${file.name} is too big (25 MB at most)`, 5000);
          continue;
        }
        items.push({blob: file, name: file.name, url: URL.createObjectURL(file)});
      }
      draw();
    };
    input.click();
  };
  const words = () => {
    const text = el('textarea', {rows: '3', maxlength: '700', placeholder: 'Your words', 'aria-label': 'Words for the status'});
    let bg = STATUS_COLOURS[0];
    const colours = el('div', {class: 'swatches'}, ...STATUS_COLOURS.map((c) => el('button', {type: 'button', class: c === bg ? 'sel' : '', style: `background:${c}`, 'aria-label': c, onclick: (e) => {
      bg = c;
      for (const b of colours.children) b.classList.toggle('sel', b === e.currentTarget);
      text.style.background = c;
    }})));
    text.style.background = bg;
    text.classList.add('swordsin');
    const box = el('div', {class: 'grform'}, text, colours, el('div', {class: 'buttons'}, el('button', {type: 'button', class: 'primary', onclick: () => {
      if (!text.value.trim()) return say('Write something first');
      items.push({kind: 'text', text: text.value.trim(), bg});
      box.remove();
      draw();
    }}, 'Add the words')));
    form.insertBefore(box, list);
    text.focus();
  };
  const form = el('form', {class: 'grform', id: 'statusform'},
    el('div', {class: 'sadd'},
      el('button', {type: 'button', onclick: () => pick('image/*,video/*')}, icon('image'), 'Photos, videos'),
      el('button', {type: 'button', onclick: () => pick('audio/*')}, icon('music'), 'Music'),
      el('button', {type: 'button', onclick: words}, el('b', {}, 'Aa'), 'Words')),
    list, caption, reshareRow, el('small', {}, 'Everyone in your groups sees it for 24 hours.'),
    el('div', {class: 'buttons'}, share));
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (!items.length) return;
    share.disabled = true;
    say('Sharing your status…', 30000);
    try {
      await groupLink.postStatus({items: items.map((x) => (x.kind === 'text' ? x : {blob: x.blob, name: x.name})), caption: caption.value, reshare});
      $('info').hidden = true;
      say('Your status is shared, for 24 hours');
      fillStatusStrip();
    } catch (error) {
      share.disabled = false;
      say(error.message, 6000);
    }
  };
  openInfo('New status', form);
  draw();
}

// An instant: the camera opens, the photo goes at once, and each person sees it once
function instantStatus() {
  const input = el('input', {type: 'file', accept: 'image/*', capture: 'environment'});
  input.onchange = async () => {
    const file = input.files && input.files[0];
    if (!file) return;
    say('Sending your instant…', 30000);
    try {
      await groupLink.postStatus({items: [{blob: file, name: file.name || 'instant.jpg'}], instant: true});
      say('Instant sent: each person sees it once, today');
      fillStatusStrip();
    } catch (error) {
      say(error.message, 6000);
    }
  };
  input.click();
}

// Shows the statuses, person after person from this one (own: who saw each, and taking one away)
function viewStatuses(start, own = false) {
  const people = own ? [statusPeople[start]] : statusPeople.slice(start).filter((p) => !p.mine);
  if (!people.length) return;
  closeStory();
  const box = el('div', {id: 'story'});
  document.body.append(box);
  let pi = 0;
  // (a person's: from the first not seen)
  let si = Math.max(0, people[0].statuses.findIndex((st) => !st.seen));
  let ii = 0;
  let timer = null;
  let media = null;
  let paused = false;
  let left = 0;
  let startedAt = 0;
  const urls = [];
  const next = () => {
    const p = people[pi];
    const st = p.statuses[si];
    if (ii < st.items.length - 1) ii++;
    else if (si < p.statuses.length - 1) {
      si++;
      ii = 0;
    } else if (pi < people.length - 1) {
      pi++;
      si = Math.max(0, people[pi].statuses.findIndex((x) => !x.seen));
      ii = 0;
    } else return closeStory(true);
    show();
  };
  const back = () => {
    if (ii > 0) ii--;
    else if (si > 0) {
      si--;
      ii = people[pi].statuses[si].items.length - 1;
    } else if (pi > 0) {
      pi--;
      si = people[pi].statuses.length - 1;
      ii = people[pi].statuses[si].items.length - 1;
    }
    show();
  };
  const run = (ms) => {
    clearTimeout(timer);
    left = ms;
    startedAt = Date.now();
    timer = setTimeout(next, ms);
    const bar = box.querySelector('.sbars i.now b');
    if (bar) {
      bar.style.transition = 'none';
      bar.style.width = '0%';
      requestAnimationFrame(() => requestAnimationFrame(() => {
        bar.style.transition = `width ${ms}ms linear`;
        bar.style.width = '100%';
      }));
    }
  };
  const show = async () => {
    clearTimeout(timer);
    if (media) media.pause();
    media = null;
    const p = people[pi];
    const st = p.statuses[si];
    const item = st.items[ii];
    box.textContent = '';
    const bars = el('div', {class: 'sbars'}, ...st.items.map((_, k) => el('i', {class: k < ii ? 'done' : k === ii ? 'now' : ''}, el('b'))));
    const head = el('div', {class: 'shead'}, face({avatar: p.user.picture}, 'gav'),
      el('div', {class: 'text'}, el('b', {}, p.mine ? 'My status' : p.user.username), el('small', {}, `${st.from ? `shared from ${st.from.username} · ` : ''}${ago(st.at)}${st.instant ? ' · instant, seen once' : ''}${people[pi].statuses.length > 1 ? ` · ${si + 1} of ${p.statuses.length}` : ''}`)),
      !p.mine && st.reshare ? el('button', {type: 'button', class: 'round', 'aria-label': 'Reshare in my status', onclick: async (e) => {
        e.stopPropagation();
        try {
          await groupLink.reshareStatus(st.id);
          say(`Shared in your status, with ${p.user.username}'s name on it`);
        } catch (error) {
          say(error.message, 5000);
        }
      }}, icon('share')) : null,
      p.mine ? el('button', {type: 'button', class: 'round', 'aria-label': 'Take this status away', onclick: async (e) => {
        e.stopPropagation();
        if (!confirm('Take this status away?')) return;
        await groupLink.deleteStatus(st.id).catch(() => null);
        closeStory(true);
      }}, icon('trash')) : null,
      el('button', {type: 'button', class: 'round', 'aria-label': 'Close', onclick: (e) => {
        e.stopPropagation();
        closeStory(true);
      }}, icon('close')));
    const stage = el('div', {class: 'sstage'});
    box.append(stage, bars, head);
    if (st.caption) box.append(el('div', {class: 'scaption'}, st.caption));
    if (p.mine) box.append(el('button', {type: 'button', class: 'sviews', onclick: (e) => {
      e.stopPropagation();
      say(st.viewers && st.viewers.length ? `Seen by ${st.viewers.join(', ')}` : 'Nobody has seen it yet', 6000);
    }}, icon('eye'), `${(st.viewers || []).length}`));
    // seen: told once
    if (!p.mine && !st.seen) {
      st.seen = true;
      groupLink.statusSeen(st.id).catch(() => null);
    }
    if (item.kind === 'text') {
      stage.append(el('div', {class: 'swordsbig', style: `background:${item.bg}`}, item.text));
      return run(Math.min(12000, 3000 + item.text.length * 50));
    }
    stage.append(el('div', {class: 'sload'}, 'Loading…'));
    let url;
    try {
      url = URL.createObjectURL(await groupLink.statusFile(item.file.id));
      urls.push(url);
    } catch (error) {
      stage.textContent = '';
      stage.append(el('div', {class: 'sload'}, error.message));
      return run(2500);
    }
    if (people[pi] !== p || p.statuses[si] !== st || st.items[ii] !== item || !document.getElementById('story')) return;
    stage.textContent = '';
    if (item.kind === 'image') {
      stage.append(el('img', {src: url, alt: ''}));
      run(5000);
    } else {
      // a video, or music (with a moving picture of the sound): as long as it lasts, a minute at most
      media = el(item.kind === 'video' ? 'video' : 'audio', {src: url, playsinline: '', autoplay: ''});
      if (item.kind === 'audio') stage.append(el('div', {class: 'smusicbig'}, el('div', {class: 'eq'}, ...Array.from({length: 7}, () => el('i'))), el('b', {}, item.file.name.replace(/\.[a-z0-9]+$/i, ''))), media);
      else stage.append(media);
      media.onloadedmetadata = () => run(Math.min(60000, (Number.isFinite(media.duration) ? media.duration : 15) * 1000));
      media.onerror = () => run(2500);
      media.play().catch(() => null);
    }
  };
  // tap the right to go on, the left to go back; hold to pause
  let downAt = 0;
  box.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    downAt = Date.now();
    paused = true;
    clearTimeout(timer);
    left -= Date.now() - startedAt;
    if (media) media.pause();
    const bar = box.querySelector('.sbars i.now b');
    if (bar) {
      bar.style.width = getComputedStyle(bar).width;
      bar.style.transition = 'none';
    }
  });
  box.addEventListener('pointerup', (e) => {
    if (e.target.closest('button') || !paused) return;
    paused = false;
    if (Date.now() - downAt < 250) return e.clientX < window.innerWidth / 3 ? back() : next();
    if (media) media.play().catch(() => null);
    startedAt = Date.now();
    timer = setTimeout(next, Math.max(300, left));
    const bar = box.querySelector('.sbars i.now b');
    if (bar) {
      bar.style.transition = `width ${Math.max(300, left)}ms linear`;
      bar.style.width = '100%';
    }
  });
  box.closeStory = () => {
    clearTimeout(timer);
    if (media) media.pause();
    for (const u of urls) URL.revokeObjectURL(u);
  };
  show();
}

// Closes the statuses (then the strip shows what is new)
function closeStory(refresh = false) {
  const box = document.getElementById('story');
  if (!box) return;
  box.closeStory();
  box.remove();
  if (refresh) fillStatusStrip();
}

// ---- the chats home: Chats (groups and conversations of two), Status, You; a tab bar at the bottom ----

// the tab shown: 'chats', 'status' or 'you'; the chats shown: 'all', 'groups' or 'direct'
let homeTab = 'chats';
let chatFilter = 'all';

// The home of the groups (no chat open)
function renderStart(join = pendingJoin) {
  const body = $('grbody');
  body.textContent = '';
  if (join) homeTab = 'chats';
  const titles = {chats: 'Chats', status: 'Status', you: 'You'};
  body.append(el('div', {class: 'ghead'},
    el('button', {type: 'button', class: 'round', 'aria-label': 'Back to the map', onclick: () => $('grclose').click()}, icon('back')),
    el('h2', {}, titles[homeTab]),
    homeTab === 'chats' ? el('button', {type: 'button', class: 'round', 'aria-label': 'New chat', onclick: () => newChatSheet()}, icon('plus')) : el('span', {class: 'round'})));
  const page = el('div', {class: 'gpage', id: `home-${homeTab}`});
  body.append(page);
  if (homeTab === 'chats') chatsPage(page, join);
  else if (homeTab === 'status') statusPage(page);
  else youPage(page);
  renderTabs();
}

// The tab bar: Chats (with the unread count), Status (a dot when something is new), You
function renderTabs() {
  let bar = $('grtabs');
  if (!bar) {
    bar = el('nav', {id: 'grtabs', 'aria-label': 'Chats, status and you'});
    $('grmain').append(bar);
  }
  bar.hidden = !!groupOpen || !groupLink.account;
  bar.textContent = '';
  const unread = groupLink.list().reduce((n, e) => n + (e.unread || 0), 0);
  const freshStatus = statusPeople.some((p) => !p.mine && p.statuses.some((st) => !st.seen));
  for (const [tab, label, picture, badge] of [['chats', 'Chats', 'chat', unread ? String(Math.min(99, unread)) : ''], ['status', 'Status', 'album', freshStatus ? '•' : ''],
    ['you', 'You', 'contacts', '']]) {
    bar.append(el('button', {type: 'button', class: tab === homeTab ? 'sel' : '', 'data-tab': tab, onclick: () => {
      homeTab = tab;
      renderStart(null);
    }}, el('span', {class: 'ticon'}, icon(picture), badge ? el('i', {class: badge === '•' ? 'dot' : ''}, badge === '•' ? '' : badge) : null), el('small', {}, label)));
  }
}

// a chat's name and picture: a group's, or the other person's in a conversation of two
function chatPerson(entry) {
  const g = entry.group;
  return entry.dm && g ? g.members.find((m) => m.id !== g.you) || null : null;
}
function chatName(entry) {
  const other = chatPerson(entry);
  return other ? other.name : entry.name || (entry.dm ? 'Direct message' : 'Group');
}
function chatFace(entry) {
  const other = chatPerson(entry);
  if (other) return face(other);
  const initials = (entry.name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => [...w][0]).join('').toUpperCase();
  return el('span', {class: 'gav ginit'}, initials || '#');
}
// when a chat last moved: its last message, else when it was made
function chatTime(entry) {
  const last = entry.messages && entry.messages[entry.messages.length - 1];
  return Date.parse((last && last.at) || (entry.group && entry.group.created) || 0) || 0;
}
// "14:32", "Yesterday", "Mon", "03/12"
function shortWhen(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  const today = new Date();
  const days = Math.floor((new Date(today.toDateString()) - new Date(d.toDateString())) / 86400000);
  if (days === 0) return clock(d.toISOString());
  if (days === 1) return 'Yesterday';
  if (days < 7) return d.toLocaleDateString(undefined, {weekday: 'short'});
  return d.toLocaleDateString(undefined, {day: '2-digit', month: '2-digit'});
}

// Chats: every group and conversation of two, the newest first
function chatsPage(page, join) {
  if (join) page.append(joinCard(join));
  page.append(el('div', {class: 'segment gfilter'}, ...[['all', 'All'], ['groups', 'Groups'], ['direct', 'Direct']].map(([value, label]) =>
    el('button', {type: 'button', class: value === chatFilter ? 'sel' : '', onclick: () => {
      chatFilter = value;
      renderStart(null);
    }}, label))));
  const list = groupLink.list().filter((e) => chatFilter === 'all' || (chatFilter === 'direct') === !!e.dm).sort((a, b) => chatTime(b) - chatTime(a));
  if (!list.length) {
    page.append(el('div', {class: 'gempty'}, el('div', {class: 'big'}, chatFilter === 'direct' ? '💬' : '🧭'),
      el('b', {}, chatFilter === 'direct' ? 'No direct messages yet' : 'No chats yet'),
      el('p', {}, chatFilter === 'direct' ? 'Write to someone of your groups: ＋, then "Message someone".' :
        'Make a group for a trip, your family or your team: everyone in it sees where the others are, chats and calls.'),
      el('div', {class: 'buttons', style: 'justify-content:center'},
        el('button', {type: 'button', class: 'primary', onclick: () => (chatFilter === 'direct' ? peopleSheet() : makeSheet())}, icon(chatFilter === 'direct' ? 'chat' : 'users'), chatFilter === 'direct' ? 'Message someone' : 'Make a group'),
        chatFilter === 'direct' ? null : el('button', {type: 'button', onclick: () => joinSheet()}, icon('userplus'), 'Join with a code'))));
    return;
  }
  const rows = el('div', {class: 'gchats'});
  for (const entry of list) {
    const g = entry.group;
    const last = entry.messages && [...entry.messages].reverse().find((m) => m.kind !== 'system' || !entry.dm);
    const who = last && last.from && memberOf(entry, last.from);
    const other = chatPerson(entry);
    const line = !last ? (other ? lastActive(other) : 'No messages yet') :
      `${last.kind === 'system' || entry.dm ? (last.from === (g && g.you) ? 'You: ' : '') : `${last.from === (g && g.you) ? 'You' : who ? who.name : 'Someone'}: `}${last.kind === 'deleted' ? 'deleted' : gist(last)}`;
    rows.append(el('button', {type: 'button', class: `gchat${entry.unread ? ' unread' : ''}`, 'data-id': entry.id, onclick: () => {
      groupOpen = entry.id;
      groupPanel = null;
      renderGroups();
    }}, el('span', {class: 'gchatface'}, chatFace(entry), other && other.online ? el('i', {class: 'on'}) : null),
    el('span', {class: 'text'}, el('span', {class: 'top'}, el('b', {}, chatName(entry)), el('small', {}, shortWhen(chatTime(entry)))),
      el('span', {class: 'bottom'}, el('small', {}, entry.connected === false ? 'Connecting…' : line),
        entry.unread ? el('i', {class: 'count'}, String(Math.min(99, entry.unread))) : null))));
  }
  page.append(rows);
}

// Status: yours and the instant first, then the others' (new ones, then those seen)
function statusPage(page) {
  page.append(statusStrip(), el('div', {id: 'statuslist'}));
}

// You: your photo, name and thought; your thought in full; sharing where you are; the chat's look; the account
function youPage(page) {
  const user = groupLink.account.user;
  const thought = user.thought && user.thought.until > Date.now() ? user.thought : null;
  page.append(meCard(),
    el('div', {class: 'gcardbig', id: 'thoughtcard'}, el('div', {class: 'gcardhead'}, el('b', {}, '💭 Your thought'), el('small', {}, 'The people of your groups see it with your name')),
      thought ? el('div', {class: 'thoughtview'}, el('span', {class: 'mood'}, thought.mood || '💭'), el('div', {}, el('p', {}, thought.text), el('small', {}, `Shows for ${until(thought.until)} more`))) :
        el('p', {class: 'dim'}, 'Nothing shared now. A thought is a few words for an hour, a day or up to a week: where you are heading, how the road is, what you feel.'),
      el('div', {class: 'buttons'}, el('button', {type: 'button', class: 'primary', onclick: thoughtSheet}, thought ? 'Change it' : 'Share a thought'),
        thought ? el('button', {type: 'button', onclick: async () => {
          await groupLink.update({thought: null}).catch((error) => say(error.message));
          renderGroups();
        }}, 'Clear it') : null)),
    el('div', {class: 'gcardbig'}, switchRow('Share my location live', 'Your groups see you move, and the route you follow', !!state.sharing, (on) => setSharing(on)),
      el('div', {class: 'row', style: 'cursor:pointer', onclick: () => chatLookSheet()}, el('span', {class: 'hicon'}, icon('sliders')), el('div', {class: 'text'}, 'The chat\'s look', el('small', {}, 'Background, bubbles and ticks'))),
      el('div', {class: 'row', style: 'cursor:pointer', onclick: () => profileSheet()}, el('span', {class: 'hicon'}, icon('contacts')), el('div', {class: 'text'}, 'Profile', el('small', {}, 'Name, picture and a few words')))),
    accountCard());
}

// ＋: message someone, make a group, join one
function newChatSheet() {
  const row = (picture, title, about, fn) => el('div', {class: 'row', style: 'cursor:pointer', onclick: () => {
    $('info').hidden = true;
    fn();
  }}, el('span', {class: 'hicon'}, icon(picture)), el('div', {class: 'text'}, title, el('small', {}, about)));
  openInfo('New chat',
    row('chat', 'Message someone', 'A conversation of two with someone of your groups', peopleSheet),
    row('users', 'New group', 'For a trip, your family or your team', makeSheet),
    row('userplus', 'Join a group', 'With the code of an invitation', () => joinSheet()));
}

// The people of all our groups, to write to one directly
function peopleSheet() {
  const seen = new Set();
  const people = [];
  for (const entry of groupLink.list()) {
    const g = entry.group;
    if (!g || entry.dm) continue;
    for (const m of g.members) {
      if (!m.joined || m.id === g.you || seen.has(m.name)) continue;
      seen.add(m.name);
      people.push({entry, m});
    }
  }
  if (!people.length) return openInfo('Message someone', el('p', {}, 'Nobody yet: the people of your groups come here. Make a group and invite someone first.'));
  openInfo('Message someone', ...people.map(({entry, m}) => el('div', {class: 'gperson', style: 'cursor:pointer', onclick: async () => {
    $('info').hidden = true;
    say(`Opening your chat with ${m.name}…`);
    try {
      const chat = await groupLink.directMessage(entry.id, m.id);
      groupOpen = chat.id;
      groupPanel = null;
      renderGroups();
    } catch (error) {
      say(error.message, 6000);
    }
  }}, face(m), el('div', {class: 'text'}, el('b', {}, m.name), m.thought ? el('span', {class: 'gthought'}, `${m.thought.mood || '💭'} ${m.thought.text}`) : null, el('small', {}, `${lastActive(m)} · in ${entry.name}`)))));
}

// Making and joining a group, in a sheet
function makeSheet() {
  openInfo('New group', makeForm());
  setTimeout(() => $('infobody').querySelector('input').focus(), 50);
}
function joinSheet(join = null) {
  openInfo('Join a group', joinCard(join));
  setTimeout(() => $('infobody').querySelector('input').focus(), 50);
}

// An invitation's code (or link), to join
function joinCard(join = null) {
  const user = groupLink.account.user;
  // join: the code from the invitation, sent to our email (its link fills it in)
  const code = el('input', {type: 'text', placeholder: 'The invitation\'s code or link', autocapitalize: 'characters', 'aria-label': 'Invitation code'});
  if (join) code.value = join.code;
  const joinForm = el('form', {class: 'grform'}, el('h3', {}, el('span', {class: 'hicon'}, icon('userplus')), 'Join a group'), code,
    el('small', {}, `An invitation works for the account of the email it was sent to (yours: ${user.email}).`),
    el('div', {class: 'buttons'}, el('button', {type: 'submit', class: 'primary'}, 'Join')));
  joinForm.onsubmit = async (e) => {
    e.preventDefault();
    let text = code.value.trim();
    // (a whole link pasted: its code)
    try {
      text = new URL(text).searchParams.get('join') || text;
    } catch (error) {
      void 0;
    }
    if (!text) return say('The code is in the invitation\'s email or message', 6000);
    try {
      say('Joining…');
      const entry = await groupLink.join(text);
      $('info').hidden = true;
      pendingJoin = null;
      askToNotify();
      say(`You joined "${entry.name}"`);
      openGroups(entry.id);
    } catch (error) {
      say(`Couldn't join: ${error.message}`, 7000);
    }
  };
  return joinForm;
}

// A new group, by its name
function makeForm() {
  const name = el('input', {type: 'text', placeholder: 'The group\'s name, e.g. Trip to Kumasi', maxlength: '60', 'aria-label': 'Group name'});
  const make = el('form', {class: 'grform'}, el('h3', {}, el('span', {class: 'hicon'}, icon('users')), 'Make a group'), name,
    el('small', {}, 'You are its admin: you invite people, choose who is in the chat, and can take anyone out.'),
    el('div', {class: 'buttons'}, el('button', {type: 'submit', class: 'primary'}, 'Make it')));
  make.onsubmit = async (e) => {
    e.preventDefault();
    try {
      say('Making the group…');
      const entry = await groupLink.create(name.value.trim() || 'Our group');
      $('info').hidden = true;
      askToNotify();
      openGroups(entry.id);
      groupPanel = 'invite';
      renderGroupPanel();
    } catch (error) {
      say(`Couldn't make the group: ${error.message}`, 7000);
    }
  };
  return make;
}

// Our account, small: picture, name, email; to change them, or log out
function accountCard() {
  const user = groupLink.account.user;
  return el('div', {class: 'grform'}, el('div', {class: 'gperson'}, face({avatar: user.picture || '🙂', colour: 'var(--accent)'}),
    el('div', {class: 'text'}, el('b', {}, user.username), el('small', {}, user.email))),
  user.bio ? el('small', {}, user.bio) : null,
  el('div', {class: 'buttons'},
    el('button', {type: 'button', onclick: () => profileSheet()}, icon('contacts'), 'Profile'),
    el('button', {type: 'button', onclick: async () => {
      if (!confirm('Log out? Your groups stay with your account: log in again to see them.')) return;
      if (state.sharing) setSharing(false);
      await groupLink.logout();
      accountStep = 'login';
      renderGroups();
    }}, 'Log out')));
}

// ---- accounts: logging in, signing up, the email's code, a new password ----

// an invitation opened before joining: {code, server}
let pendingJoin = null;

// whether the groups need Dotpath installed (off while the groups are tried in the browser; renderInstall says how)
const NEEDS_INSTALL = false;

// Whether Dotpath runs installed (from the home screen), or needn't; the tests run it in a browser
function installed() {
  return !NEEDS_INSTALL || local || !!debug || (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
}

// the browser's offer to install, kept for the Install button
let installOffer = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installOffer = e;
  if (!$('groups').hidden) renderGroups();
});

// Groups need Dotpath installed: how
function renderInstall() {
  const body = $('grbody');
  body.textContent = '';
  body.append(el('div', {class: 'grwelcome'}, el('div', {class: 'big'}, '📲'), el('h2', {}, 'Install Dotpath'),
    el('p', {}, 'Groups, chat and calls are available in the installed app.')),
  el('div', {class: 'grform'},
    installOffer ? el('div', {class: 'buttons'}, el('button', {type: 'button', class: 'primary', onclick: async () => {
      installOffer.prompt();
      await installOffer.userChoice.catch(() => null);
      installOffer = null;
      renderGroups();
    }}, icon('dl'), 'Install now')) : null,
    el('div', {class: 'steps'},
      el('div', {}, el('b', {}, 'Android'), el('span', {}, 'Chrome menu ⋮ → Install app')),
      el('div', {}, el('b', {}, 'iPhone'), el('span', {}, 'Safari Share → Add to Home Screen'))),
    el('small', {}, 'Then open Dotpath from your home screen.')));
}

// The account screens, as the rest: glass pieces over the blurred map. Written for someone who has never seen
// Dotpath: each field says what is wrong with it, under it, before anything is sent; the server's state shows at
// the top (and its address only under "Groups server", for those who need it); every wait says so.
function renderAccount() {
  const body = $('grbody');
  body.textContent = '';
  const join = pendingJoin;
  const draft = signupDraft;
  // the groups server: the invitation's, the one used last, else this site's own
  let serverText = (join && join.server) || lastServer();
  const head = (emoji, title, text) => el('div', {class: 'grwelcome'}, el('div', {class: 'big'}, emoji), el('h2', {}, title), el('p', {}, text));
  const below = (...links) => el('div', {class: 'buttons', style: 'justify-content:center'}, ...links);
  const step = (name) => {
    accountStep = name;
    renderAccount();
  };
  const link = (text, fn) => el('button', {type: 'button', class: 'ghost linkbtn', onclick: fn}, text);
  // a field: its input, and its own error line under it
  const field = (input, hint = '') => {
    const error = el('small', {class: 'fielderr', role: 'alert'});
    const help = hint ? el('small', {class: 'fieldhint'}, hint) : null;
    const box = el('div', {class: 'field'}, input, help, error);
    input.addEventListener('input', () => {
      box.classList.remove('bad');
      error.textContent = '';
    });
    // (the phone's keyboard mustn't hide the field being typed in)
    input.addEventListener('focus', () => setTimeout(() => input.scrollIntoView({block: 'center', behavior: 'smooth'}), 300));
    return {box, input, bad: (text) => {
      box.classList.add('bad');
      error.textContent = text;
    }};
  };
  const text = (placeholder, attrs = {}) => field(el('input', Object.assign({type: 'text', placeholder, 'aria-label': placeholder}, attrs)), attrs.hint);
  // a password, with an eye to show it
  const secret = (placeholder, auto) => {
    const input = el('input', {type: 'password', placeholder, 'aria-label': placeholder, autocomplete: auto});
    const eye = el('button', {type: 'button', class: 'eye', 'aria-label': 'Show the password', onclick: () => {
      const shown = input.type === 'password';
      input.type = shown ? 'text' : 'password';
      eye.textContent = '';
      eye.append(icon(shown ? 'eyeoff' : 'eye'));
      eye.setAttribute('aria-label', shown ? 'Hide the password' : 'Show the password');
    }}, icon('eye'));
    const f = field(input);
    f.box.classList.add('pw');
    f.box.insertBefore(eye, input.nextSibling);
    return f;
  };
  const emailField = () => {
    const f = text('Email', {type: 'email', autocomplete: 'email', inputmode: 'email', autocapitalize: 'off', spellcheck: 'false'});
    f.input.value = accountEmail || (draft && draft.email) || '';
    return f;
  };
  // checks, as the server does, said before sending
  const checks = {
    email: (v) => (!v ? 'Type your email' : !/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(v) ? 'That doesn\'t look like an email (name@example.com)' : v.length > 120 ? 'That email is too long' : ''),
    username: (v) => (!v ? 'Choose a username: it is how others see you' : v.length < 2 ? 'At least 2 letters' : v.length > 30 ? '30 letters at most' : /[<>&"@]/.test(v) ? 'No < > & " or @ in a username' : ''),
    password: (v) => (!v ? 'Choose a password' : v.length < 8 ? `At least 8 characters (${v.length} now)` : v.length > 200 ? 'That password is too long' : ''),
  };
  // the groups server, at the top of each form: reached, or not (with its address to change)
  const serverInput = el('input', {type: 'url', 'aria-label': 'Groups server address', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder: 'wss://example.com/groups'});
  serverInput.value = serverText;
  const status = el('div', {class: 'serverstate checking'}, el('span', {class: 'dot'}), el('span', {class: 'what'}, 'Connecting to the groups server…'));
  const advanced = el('details', {class: 'advanced'}, el('summary', {}, 'Groups server'), el('small', {}, 'Where the accounts and groups are kept. The app\'s owner gives this address; it comes in invitation links too.'),
    serverInput, el('div', {class: 'buttons'}, el('button', {type: 'button', onclick: () => {
      try {
        serverText = normalizeServer(serverInput.value);
        serverInput.value = serverText;
        rememberServer(serverText);
        probe(true);
      } catch (error) {
        say(error.message, 5000);
      }
    }}, 'Use this server')));
  let serverOk = null;
  const showStatus = (state, words) => {
    status.className = `serverstate ${state}`;
    status.querySelector('.what').textContent = words;
  };
  // (chosen: an address typed and "Use this server" pressed - said as it is, not replaced)
  const probe = async (chosen = false) => {
    serverOk = null;
    showStatus('checking', 'Connecting to the groups server…');
    let result = await probeServer(serverText);
    // the address kept from before can't be reached (e.g. "localhost" kept, the app now opened from another
    // address): the server the app was opened from, when there is one
    if (!result.ok && !chosen && GROUP_SERVER && serverText !== GROUP_SERVER) {
      const own = await probeServer(GROUP_SERVER);
      if (own.ok) {
        serverText = GROUP_SERVER;
        serverInput.value = serverText;
        rememberServer(serverText);
        result = own;
      }
    }
    serverOk = result.ok;
    serverInfo = result.info || {};
    if (result.ok) {
      showStatus('ok', serverInfo.openAccounts ? 'Connected to a test server' : 'Connected');
      if (serverInfo.openAccounts && accountStep === 'login' && status.isConnected) offerQuick();
    } else {
      showStatus('bad', result.reason);
      advanced.open = true;
    }
  };
  // a test server: in with a name alone (the usual login stays, under a link)
  const quickBox = el('div');
  const offerQuick = () => {
    const name = text('Your name', {maxlength: '30', autocomplete: 'nickname', autocapitalize: 'words', hint: 'How the others see you, e.g. Kofi'});
    const picture = facePicker('🙂');
    const form = el('form', {class: 'grform', id: 'quickform', novalidate: ''}, el('h3', {}, el('span', {class: 'hicon'}, icon('users')), 'Start testing'),
      el('div', {class: 'testnote'}, icon('info'), el('span', {}, 'This is a test server: no email or password. Type a name to come in; the same name later is the same account.')),
      name.box, el('small', {}, 'Your picture on the map:'), picture.box,
      el('div', {class: 'buttons'}, el('button', {type: 'submit', class: 'primary'}, 'Come in')));
    form.onsubmit = (e) => {
      e.preventDefault();
      const value = name.input.value.replace(/\s+/g, ' ').trim();
      if (firstBad([[name, checks.username(value)]])) return;
      busy(form, 'Coming in…', async () => {
        await groupLink.quick(needServer(), {username: value, picture: picture.value()});
        say(`Welcome, ${value}`);
        done();
      });
    };
    quickBox.textContent = '';
    quickBox.append(form);
    const login = body.querySelector('#loginform');
    if (login) {
      login.hidden = true;
      quickBox.append(below(link('Use an email and a password instead', () => {
        login.hidden = !login.hidden;
      })));
    }
    name.input.focus();
  };
  // what a form does, with its button saying it is busy; a refusal under the button, and on the field it is about
  const busy = async (form, label, fn) => {
    const button = form.querySelector('button[type=submit]');
    if (button.disabled) return;
    const words = button.textContent;
    button.disabled = true;
    button.textContent = label;
    button.classList.add('waiting');
    const old = form.querySelector('.formerr');
    if (old) old.remove();
    try {
      await fn();
    } catch (error) {
      const message = friendly(error);
      if (form.isConnected) form.querySelector('.buttons').before(el('div', {class: 'formerr', role: 'alert'}, message));
    }
    if (button.isConnected) {
      button.disabled = false;
      button.textContent = words;
      button.classList.remove('waiting');
    }
  };
  const needServer = () => {
    if (serverOk === false) throw new Error('The groups server can\'t be reached: see "Groups server" above.');
    try {
      serverText = normalizeServer(serverInput.value || serverText);
    } catch (error) {
      advanced.open = true;
      throw error;
    }
    rememberServer(serverText);
    return serverText;
  };
  const done = () => {
    accountStep = 'login';
    signupDraft = null;
    askToNotify();
    groupOpen = null;
    renderGroups();
  };
  const version = el('small', {class: 'buildstamp'}, `Dotpath, version of ${self.DOTPATH_BUILD || 'unknown date'}`);
  const firstBad = (list) => {
    // (what was wrong before and is right now goes: only what is wrong now shows)
    for (const [f] of list) {
      f.box.classList.remove('bad');
      f.box.querySelector('.fielderr').textContent = '';
    }
    for (const [f, problem] of list) {
      if (problem) {
        f.bad(problem);
        f.input.focus();
        return true;
      }
    }
    return false;
  };

  if (accountStep === 'signup') {
    const username = text('Username', {maxlength: '30', autocomplete: 'username', autocapitalize: 'words', hint: 'How the others see you, e.g. Kofi A.'});
    const email = emailField();
    const pass = secret('Password (8 characters or more)', 'new-password');
    const again = secret('The password again', 'new-password');
    const bio = text('A few words about you (optional)', {maxlength: '300'});
    const picture = facePicker((draft && draft.picture) || '🙂');
    if (draft) {
      username.input.value = draft.username || '';
      bio.input.value = draft.bio || '';
    }
    // (a password too short, or the two not the same, said as typed)
    pass.input.addEventListener('input', () => {
      const n = pass.input.value.length;
      if (n && n < 8) pass.box.querySelector('.fieldhint') || pass.box.append(el('small', {class: 'fieldhint'}));
      const hint = pass.box.querySelector('.fieldhint');
      if (hint) hint.textContent = n ? (n < 8 ? `${8 - n} more character${8 - n === 1 ? '' : 's'}` : 'Good length') : '';
    });
    again.input.addEventListener('input', () => {
      if (again.input.value && pass.input.value.startsWith(again.input.value)) return;
      if (again.input.value && again.input.value !== pass.input.value) again.bad('Not the same as the password above');
    });
    const form = el('form', {class: 'grform', id: 'signupform', novalidate: ''}, el('h3', {}, el('span', {class: 'hicon'}, icon('contacts')), 'Create your account'),
      username.box, email.box, pass.box, again.box, el('small', {}, 'Your picture on the map (optional):'), picture.box, bio.box,
      el('div', {class: 'buttons'}, el('button', {type: 'submit', class: 'primary'}, 'Create the account')),
      el('small', {}, 'Next, we send a 6-digit code to your email to check it is yours.'));
    form.onsubmit = (e) => {
      e.preventDefault();
      const values = {username: username.input.value.replace(/\s+/g, ' ').trim(), email: email.input.value.trim().toLowerCase(), password: pass.input.value};
      if (firstBad([[username, checks.username(values.username)], [email, checks.email(values.email)], [pass, checks.password(values.password)],
        [again, again.input.value !== values.password ? (again.input.value ? 'Not the same as the password above' : 'Type the password again') : '']])) return;
      signupDraft = {username: values.username, email: values.email, bio: bio.input.value, picture: picture.value()};
      busy(form, 'Creating your account…', async () => {
        try {
          const answer = await groupLink.signup(needServer(), Object.assign({}, values, {picture: picture.value(), bio: bio.input.value.trim()}));
          codeDelivery = answer && answer.delivery;
          accountEmail = values.email;
          codeSentAt = Date.now();
          step('verify');
        } catch (error) {
          if (error.status === 409 && /username/.test(error.message)) username.bad('This username is taken: try another');
          else if (error.status === 409) email.bad('There is already an account with this email');
          throw error;
        }
      });
    };
    body.append(head('👋', 'Welcome to Dotpath', 'With an account, the people you travel with see you on the map, chat and guide you. Only the groups you join see where you are.'),
      status, advanced, form, below(link('I have an account: log in', () => step('login'))), version);
    if (!draft) username.input.focus();
  } else if (accountStep === 'verify' || accountStep === 'reset') {
    const reset = accountStep === 'reset';
    const code = el('input', {type: 'text', inputmode: 'numeric', placeholder: '000000', maxlength: '9', autocomplete: 'one-time-code', 'aria-label': 'The 6-digit code', class: 'codebox'});
    const codeField = field(code);
    const pass = secret('New password (8 characters or more)', 'new-password');
    const resend = el('button', {type: 'button'}, 'Send it again');
    // (again only after 30 seconds, as the server allows)
    const tick = () => {
      if (!resend.isConnected) return;
      const left = Math.ceil((codeSentAt + 30000 - Date.now()) / 1000);
      resend.disabled = left > 0;
      resend.textContent = left > 0 ? `Send it again (${left} s)` : 'Send it again';
      if (left > 0) setTimeout(tick, 1000);
    };
    resend.onclick = async () => {
      resend.disabled = true;
      try {
        const answer = reset ? await groupLink.forgot(needServer(), accountEmail) : await groupLink.resend(needServer(), accountEmail);
        codeDelivery = answer && answer.delivery;
        codeSentAt = Date.now();
        say(codeDelivery === 'log' ? 'A new code: in the server\'s window' : `A new code is on its way to ${accountEmail}`);
      } catch (error) {
        say(friendly(error), 6000);
      }
      tick();
    };
    const where = codeDelivery === 'log' ?
      el('div', {class: 'testnote'}, icon('info'), el('span', {}, 'This is a test server: it sends no emails. The code is written in the window where the server runs (after "email to ', el('b', {}, accountEmail), '").')) :
      el('small', {}, 'It can take a minute. Look in spam or promotions too.');
    const form = el('form', {class: 'grform', id: 'codeform', novalidate: ''}, el('h3', {}, el('span', {class: 'hicon'}, icon('mail')), reset ? 'Set a new password' : 'Check your email'),
      el('p', {class: 'sentto'}, 'We sent a 6-digit code to ', el('b', {}, accountEmail || 'your email'), '. It works for 15 minutes.'), where,
      codeField.box, reset ? pass.box : null,
      el('div', {class: 'buttons'}, el('button', {type: 'submit', class: 'primary'}, reset ? 'Set the password' : 'Verify'), resend));
    const submit = () => {
      const digits = code.value.replace(/\D/g, '');
      if (digits.length !== 6) return codeField.bad(digits.length ? `The code has 6 digits (${digits.length} typed)` : 'Type the 6-digit code from the email');
      if (reset && checks.password(pass.input.value)) return pass.bad(checks.password(pass.input.value));
      busy(form, reset ? 'Setting it…' : 'Checking…', async () => {
        try {
          if (reset) await groupLink.reset(needServer(), accountEmail, digits, pass.input.value);
          else await groupLink.verify(needServer(), accountEmail, digits);
        } catch (error) {
          if (/code/.test(error.message)) codeField.bad(friendly(error));
          throw error;
        }
        say(reset ? 'Your new password is set: you are logged in' : 'Your email is verified: welcome to Dotpath!', 5000);
        done();
      });
    };
    form.onsubmit = (e) => {
      e.preventDefault();
      submit();
    };
    // six digits typed or pasted: checked at once (with a new password to type, on Set)
    code.addEventListener('input', () => {
      const digits = code.value.replace(/\D/g, '').slice(0, 6);
      if (code.value !== digits) code.value = digits;
      if (digits.length === 6 && !reset) submit();
    });
    body.append(head(reset ? '🔑' : '✉️', reset ? 'Check your email' : 'One more step', reset ? 'Type the code we sent, then your new password.' : 'Type the code we sent, to show the email is yours.'),
      status, advanced, form,
      below(link(reset ? 'Back to logging in' : 'Wrong email? Change it', () => step(reset ? 'login' : 'signup')), reset ? null : link('Log in instead', () => step('login'))), version);
    tick();
    code.focus();
  } else if (accountStep === 'forgot') {
    const email = emailField();
    const form = el('form', {class: 'grform', novalidate: ''}, el('h3', {}, el('span', {class: 'hicon'}, icon('mail')), 'Forgot your password?'), email.box,
      el('div', {class: 'buttons'}, el('button', {type: 'submit', class: 'primary'}, 'Send me a code')));
    form.onsubmit = (e) => {
      e.preventDefault();
      const value = email.input.value.trim().toLowerCase();
      if (firstBad([[email, checks.email(value)]])) return;
      busy(form, 'Sending…', async () => {
        const answer = await groupLink.forgot(needServer(), value);
        codeDelivery = answer && answer.delivery;
        accountEmail = value;
        codeSentAt = Date.now();
        step('reset');
      });
    };
    body.append(head('🔑', 'A new password', 'Type your account\'s email: we send a code to it, and with it you choose a new password.'), status, advanced, form,
      below(link('Back to logging in', () => step('login'))), version);
    email.input.focus();
  } else {
    const email = emailField();
    const pass = secret('Password', 'current-password');
    const noAccount = el('div', {class: 'buttons', hidden: ''}, link('Create an account with this email', () => {
      accountEmail = email.input.value.trim();
      step('signup');
    }));
    const form = el('form', {class: 'grform', id: 'loginform', novalidate: ''}, el('h3', {}, el('span', {class: 'hicon'}, icon('contacts')), 'Log in'), email.box, pass.box,
      el('div', {class: 'buttons'}, el('button', {type: 'submit', class: 'primary'}, 'Log in'), link('Forgot the password?', () => {
        accountEmail = email.input.value.trim();
        step('forgot');
      })), noAccount);
    form.onsubmit = (e) => {
      e.preventDefault();
      const value = email.input.value.trim().toLowerCase();
      if (firstBad([[email, checks.email(value)], [pass, pass.input.value ? '' : 'Type your password']])) return;
      noAccount.hidden = true;
      busy(form, 'Logging in…', async () => {
        try {
          await groupLink.login(needServer(), value, pass.input.value);
        } catch (error) {
          // not verified yet: a new code was sent
          if (error.status === 403) {
            accountEmail = value;
            codeSentAt = Date.now();
            say('Your email isn\'t verified yet: we sent a new code', 6000);
            step('verify');
            return;
          }
          if (error.status === 401) {
            pass.bad('The email or the password is wrong');
            noAccount.hidden = false;
          }
          throw error;
        }
        done();
      });
    };
    body.append(head('🧭', join ? 'You are invited' : 'Travel together', join ? 'Log in with the account of the email the invitation was sent to, or create that account, then join.' :
      'Log in to see the people you travel with on the map, chat and call them.'), status, advanced, quickBox, form,
    below(link('New here? Create an account', () => {
      accountEmail = email.input.value.trim();
      step('signup');
    })), version);
    if (!email.input.value) email.input.focus();
  }
  probe();
}

// what the groups server said it is: {openAccounts (a test server: a name is enough), delivery, lan (its address on
// the Wi-Fi, a test server's)}
let serverInfo = {};
let serverInfoAsked = false;
// Asks the account's server what it is, once (logged in from before, the login screen didn't)
function ensureServerInfo() {
  if (serverInfoAsked || !groupLink.account) return Promise.resolve();
  serverInfoAsked = true;
  return fetch(`${groupLink.account.server.replace(/^ws/, 'http').replace(/\/+$/, '')}/api/info`).then((r) => r.json()).then((info) => {
    serverInfo = Object.assign({}, serverInfo, info);
  }, () => {
    serverInfoAsked = false;
  });
}
// what was typed in the sign-up form, kept while going to the code and back (null: nothing yet)
let signupDraft = null;
// how the codes come: 'email', or 'log' (a test server writes them in its window)
let codeDelivery = null;
// when the last code was sent (for "send it again")
let codeSentAt = 0;

// A groups server's address from what was typed: ws:// or wss://, ending in /groups; throws when it can't be one
function normalizeServer(text) {
  let s = String(text || '').trim();
  if (!s) throw new Error('Type the groups server\'s address (the app\'s owner gives it)');
  if (/^https?:\/\//i.test(s)) s = s.replace(/^http/i, 'ws');
  else if (!/^wss?:\/\//i.test(s)) s = `wss://${s}`;
  let url;
  try {
    url = new URL(s);
  } catch (error) {
    throw new Error('That server address looks wrong (e.g. wss://example.com/groups)');
  }
  if (!url.hostname || /\s/.test(s)) throw new Error('That server address looks wrong (e.g. wss://example.com/groups)');
  if (url.pathname === '/' || !url.pathname) url.pathname = '/groups';
  return url.toString().replace(/\/$/, '');
}

function rememberServer(server) {
  try {
    localStorage.setItem('group-server', server);
  } catch (error) {
    void 0;
  }
}

// Whether a groups server answers there: {ok, reason}
async function probeServer(server) {
  let base;
  try {
    base = normalizeServer(server).replace(/^ws/, 'http');
  } catch (error) {
    return {ok: false, reason: 'No groups server is set: add its address below'};
  }
  try {
    const res = await fetch(`${base}/api/me`, {signal: AbortSignal.timeout ? AbortSignal.timeout(15000) : undefined});
    const data = await res.json().catch(() => null);
    // (no session: "log in again" - a Dotpath server; then what kind it is)
    if (res.status === 401 && data && data.error) {
      const info = await fetch(`${base}/api/info`).then((r) => (r.ok ? r.json() : {}), () => ({}));
      return {ok: true, info};
    }
    return {ok: false, reason: res.status === 404 || !data ? 'There is no groups server at this address' : `The groups server answered ${res.status}`};
  } catch (error) {
    return {ok: false, reason: isOffline() ? 'No internet: groups need a connection' : 'The groups server can\'t be reached (is it running?)'};
  }
}

// A refusal or failure, said for a person
function friendly(error) {
  const m = String((error && error.message) || error);
  if (/could not be reached|Failed to fetch|NetworkError|network/i.test(m)) return 'Can\'t reach the groups server. Check the internet, or the address under "Groups server".';
  if (/said 404/.test(m)) return 'There is no groups server at that address: check "Groups server" above.';
  if (/too many|wait/i.test(m) && error.status === 429) return m.charAt(0).toUpperCase() + m.slice(1);
  return m.charAt(0).toUpperCase() + m.slice(1);
}

// The pictures to choose from (emoji, or a photo): {box, value()}
function facePicker(current) {
  let avatar = current || '🙂';
  const box = el('div', {class: 'faces'});
  const draw = () => {
    box.textContent = '';
    for (const f of FACES) box.append(el('button', {type: 'button', class: f === avatar ? 'sel' : '', onclick: () => {
      avatar = f;
      draw();
    }}, f));
    box.prepend(el('button', {type: 'button', class: `photo${/^data:/.test(avatar) ? ' sel' : ''}`, 'aria-label': 'Choose a photo from your phone', onclick: () => pickPhoto((url) => {
      avatar = url;
      draw();
    })}, /^data:/.test(avatar) ? el('img', {src: avatar, alt: ''}) : icon('camera'), el('span', {}, /^data:/.test(avatar) ? 'Change photo' : 'Choose a photo')));
  };
  draw();
  return {box, value: () => avatar};
}

// The profile: username, picture and bio, changed on the account (everyone in the groups sees the change)
function profileSheet() {
  const user = groupLink.account.user;
  const username = el('input', {type: 'text', maxlength: '30', 'aria-label': 'Username'});
  username.value = user.username;
  const bio = el('input', {type: 'text', maxlength: '300', placeholder: 'A few words about you', 'aria-label': 'Bio'});
  bio.value = user.bio || '';
  const picture = facePicker(user.picture);
  const form = el('form', {class: 'grform'}, el('small', {}, 'Your picture: a photo from your phone, or an emoji'), picture.box, username, bio, el('small', {}, `Email: ${user.email}`),
    el('div', {class: 'buttons'}, el('button', {type: 'submit', class: 'primary'}, 'Save')));
  form.onsubmit = async (e) => {
    e.preventDefault();
    try {
      await groupLink.update({username: username.value, picture: picture.value(), bio: bio.value});
      $('info').hidden = true;
      say('Saved');
      renderGroups();
    } catch (error) {
      say(error.message, 6000);
    }
  };
  openInfo('Your profile', form);
}

// A photo for a picture: chosen, made small (96 px, a few KB) and given as a data: address
function pickPhoto(done) {
  const input = el('input', {type: 'file', accept: 'image/*'});
  input.onchange = () => {
    const file = input.files && input.files[0];
    if (!file) return;
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      // its middle, square, 256 px: sharp on any screen, and small enough for the account (under 60 KB)
      const side = Math.min(img.width, img.height);
      const canvas = el('canvas', {width: '256', height: '256'});
      canvas.getContext('2d').drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 256, 256);
      URL.revokeObjectURL(url);
      let quality = 0.85;
      let data = canvas.toDataURL('image/jpeg', quality);
      while (data.length > 58000 && quality > 0.3) data = canvas.toDataURL('image/jpeg', (quality -= 0.15));
      done(data);
    };
    img.onerror = () => say('That picture couldn\'t be read');
    img.src = url;
  };
  input.click();
}

// Asks once whether Dotpath may tell of messages and moves while it is in the background
function askToNotify() {
  if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => null);
}

// The panel beside the chat: the people (who shares, who is in the chat), inviting, and leaving
function renderGroupPanel() {
  const panel = $('grpanel');
  const entry = groupOpen ? groupLink.get(groupOpen) : null;
  panel.hidden = !groupPanel || !entry || !entry.group;
  $('grpeople').classList.toggle('live', !panel.hidden);
  if (panel.hidden) return;
  const g = entry.group;
  panel.textContent = '';
  panel.append(el('div', {class: 'buttons', style: 'justify-content:space-between;align-items:center'},
    el('b', {style: 'font-size:17px;padding-left:6px'}, groupPanel === 'invite' ? 'Invite' : 'People'),
    el('button', {type: 'button', class: 'round', 'aria-label': 'Close', onclick: () => {
      groupPanel = null;
      renderGroupPanel();
    }}, icon('close'))));
  if (groupPanel === 'invite') return inviteForm(panel, entry);
  // us: sharing where we are, and how we look
  panel.append(el('div', {class: 'gme'}, switchRow('Share my location live', 'Your groups see you move, and the route you follow', !!state.sharing, (on) => setSharing(on))));
  // (the admin, and anyone in the chat)
  if ((g.admin || g.inChat) && !entry.dm) panel.append(el('div', {class: 'buttons', style: 'margin-top:10px'}, el('button', {type: 'button', class: 'primary', onclick: () => {
    groupPanel = 'invite';
    renderGroupPanel();
  }}, icon('userplus'), 'Invite people')));
  const row = (m) => {
    const where = m.position && m.id !== g.you ? `${me ? `${formatKm(distanceKm(me, m.position))} away` : 'on the map'} · ${ago(m.position.at)}` : m.id === g.you ? 'you' : lastActive(m);
    const box = el('div', {class: 'gperson'}, face(m, `gav${m.online ? ' on' : ''}`),
      el('div', {class: 'text'}, el('b', {}, m.name, m.admin ? icon('crown') : null), m.thought ? el('span', {class: 'gthought'}, `${m.thought.mood || '💭'} ${m.thought.text}`) : null,
        el('small', {}, m.bio ? `${where} · ${m.bio}` : where)));
    // a message to them alone
    if (g.inChat && m.inChat && m.id !== g.you) box.append(el('button', {type: 'button', 'aria-label': `Message ${m.name} privately`, onclick: () => {
      groupPanel = null;
      renderGroupPanel();
      startPrivate(entry, m);
    }}, icon('chat')));
    if (m.position && m.id !== g.you) box.append(el('button', {type: 'button', 'aria-label': `Show ${m.name} on the map`, onclick: () => {
      $('groups').hidden = true;
      goTo(m.position.lat, m.position.lon, Math.max(state.zoom, 15));
    }}, icon('pin')));
    if (g.admin && m.id !== g.you) {
      // the admin chooses who is in the chat, and can take someone out of the group
      const chat = el('input', {type: 'checkbox', class: 'switch', 'aria-label': `${m.name} in the chat`});
      chat.checked = m.inChat;
      chat.onchange = () => groupLink.send(entry.id, {t: 'chat', id: m.id, on: chat.checked});
      box.append(chat, el('button', {type: 'button', 'aria-label': `Take ${m.name} out of the group`, onclick: () => {
        if (confirm(`Take ${m.name} out of "${entry.name}"?`)) groupLink.send(entry.id, {t: 'remove', id: m.id});
      }}, icon('trash')));
    }
    return box;
  };
  const joined = g.members.filter((m) => m.joined);
  const inChat = joined.filter((m) => m.inChat);
  const outside = joined.filter((m) => !m.inChat);
  panel.append(el('h4', {}, `In the chat · ${inChat.length}`), ...inChat.map(row));
  // (those not in the chat are not listed there; the admin sees them, and those invited not yet come)
  if (g.admin && outside.length) panel.append(el('h4', {}, `Sharing only, not in the chat · ${outside.length}`), ...outside.map(row));
  // the invitations not used yet: all of them for the admin, one's own for the others
  {
    const waiting = g.members.filter((m) => !m.joined && m.code);
    if (waiting.length) {
      panel.append(el('h4', {}, `Invited · ${waiting.length}`), ...waiting.map((m) => el('div', {class: 'gperson'}, face(m),
        el('div', {class: 'text'}, el('b', {}, m.name), el('small', {}, `${m.email}${m.phone ? ` · ${m.phone}` : ''} · code ${m.code}`)),
        el('button', {type: 'button', 'aria-label': 'Send the invitation again', onclick: () => sendInvitation(entry, m, null)}, icon('share')),
        el('button', {type: 'button', 'aria-label': 'Cancel the invitation', onclick: () => groupLink.send(entry.id, {t: 'remove', id: m.id})}, icon('trash')))));
    }
  }
  panel.append(el('h4', {}, 'You'), el('div', {class: 'buttons'},
    el('button', {type: 'button', onclick: () => profileSheet()}, icon('contacts'), 'My profile'),
    el('button', {type: 'button', class: 'danger', onclick: () => {
      const ending = g.admin && g.members.filter((m) => m.admin).length === 1;
      if (!confirm(ending ? `End "${entry.name}" for everyone?` : `Leave "${entry.name}"?`)) return;
      groupLink.leave(entry.id);
      groupOpen = null;
      groupPanel = null;
      setTimeout(renderGroups, 400);
    }}, g.admin ? 'End the group' : 'Leave')));
}

// Inviting: a name and an email (only the account of that email can join), and a phone number with its country's code
// to send it by SMS too, if wanted; it goes by the phone's own email or SMS app, with a link that opens Dotpath on it
function inviteForm(panel, entry) {
  const name = el('input', {type: 'text', placeholder: 'Their name', maxlength: '40', 'aria-label': 'Their name'});
  const email = el('input', {type: 'email', placeholder: serverInfo.openAccounts ? 'Their email (optional on this test server)' : 'Their email', 'aria-label': 'Their email', autocomplete: 'off'});
  const country = el('select', {'aria-label': 'Country code'});
  // the code chosen last time, else the phone's country (from its time zone, then its language)
  let zone = null;
  try {
    zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch (error) {
    void 0;
  }
  const kept = localStorage.getItem('dial-country');
  const iso = DialCodes.COUNTRIES.some((c) => c.iso === kept) ? kept : DialCodes.guess(navigator.language, 'GH', zone);
  for (const c of DialCodes.COUNTRIES) {
    const option = el('option', {value: c.iso}, `${DialCodes.flag(c.iso)} +${c.code} ${c.name}`);
    if (c.iso === iso) option.selected = true;
    country.append(option);
  }
  country.onchange = () => localStorage.setItem('dial-country', country.value);
  const number = el('input', {type: 'tel', placeholder: 'Phone (optional)', 'aria-label': 'Phone number, optional', autocomplete: 'off'});
  // (only the admin invites someone to share without chatting)
  const chat = switchRow('In the chat too', 'Off: they share where they are and guide, without seeing the chat', true, () => null);
  if (!entry.group.admin) chat.hidden = true;
  const form = el('form', {class: 'grform', id: 'inviteform'}, el('h3', {}, el('span', {class: 'hicon'}, icon('userplus')), `Invite to ${entry.name}`), name, email,
    el('small', {}, 'To send it by SMS too:'), el('div', {class: 'phone'}, country, number));
  // the phone's contacts, where the browser can open them (Chrome on Android)
  if (navigator.contacts && navigator.contacts.select) {
    form.append(el('button', {type: 'button', onclick: async () => {
      try {
        const [c] = await navigator.contacts.select(['name', 'email', 'tel'], {multiple: false});
        if (!c) return;
        if (c.name && c.name[0]) name.value = c.name[0];
        if (c.email && c.email[0]) email.value = c.email[0];
        if (c.tel && c.tel[0]) number.value = c.tel[0];
      } catch (error) {
        void 0;
      }
    }}, icon('contacts'), 'From my contacts'));
  }
  form.append(chat, el('div', {class: 'buttons'}, el('button', {type: 'submit', class: 'primary'}, icon('send'), 'Invite')));
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (!name.value.trim()) return say('Their name first');
    // (the server's addresses asked again: a public link may have come since Groups opened)
    serverInfoAsked = false;
    await ensureServerInfo();
    const address = email.value.trim();
    // (a test server invites by name alone)
    if (!(serverInfo.openAccounts && !address) && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address)) return say('Their email is needed, and that one looks wrong', 5000);
    let phone = '';
    if (number.value.trim()) {
      phone = DialCodes.international(number.value, country.value);
      if (!phone) return say('That phone number looks too short or too long', 5000);
    }
    const ref = Math.random().toString(36).slice(2);
    inviting.set(ref, {how: phone ? 'sms' : 'email'});
    groupLink.send(entry.id, {t: 'invite', name: name.value.trim(), email: address, phone, chat: chat.querySelector('input').checked, ref});
    name.value = '';
    number.value = '';
    email.value = '';
  };
  panel.append(form, el('p', {class: 'hint', style: 'color:var(--dim);font-size:12.5px;margin:8px 6px'},
    'Each person gets their own code, used once, by the account of their email. You can cancel an invitation, or take anyone out later: they then no longer see the group, even logged in.'));
}

// The invitation's words and link, sent by SMS or email (by the phone's apps), or shared another way
function sendInvitation(entry, member, sending) {
  // (the public link when there is one; else, opened here as localhost, this computer's address on the Wi-Fi, so
  // another phone can open it)
  const shared = serverInfo.lan && (/^https:/.test(serverInfo.lan) || /^(localhost|127\.)/.test(location.hostname)) ? serverInfo.lan : null;
  const origin = shared ? shared.replace(/\/+$/, '') : `${location.origin}${location.pathname}`.replace(/\/+$/, '');
  const server = shared ? `${shared.replace(/^http/, 'ws').replace(/\/+$/, '')}/groups` : entry.server;
  const link = `${origin}/?join=${member.code}&gs=${encodeURIComponent(server)}`;
  const mine = groupMe();
  const text = `${mine.name || 'A friend'} invites you to "${entry.name}" on Dotpath: see each other on the map, chat and find the way together. Open ${link} (code ${member.code})`;
  const sms = `sms:${member.phone || ''}?body=${encodeURIComponent(text)}`;
  const mail = `mailto:${member.email}?subject=${encodeURIComponent(`Join "${entry.name}" on Dotpath`)}&body=${encodeURIComponent(text)}`;
  const copy = () => {
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(() => say('Copied'), () => say(text, 9000));
    else say(text, 9000);
  };
  openInfo(`Invite ${member.name}`,
    el('p', {}, `${member.name}'s invitation is ready, for ${member.email}: only the Dotpath account of that email can use it. Send it with your phone's email${member.phone ? ' or messages' : ''} app, or share it another way.`),
    el('div', {class: 'big'}, member.code),
    el('div', {class: 'buttons'},
      el('a', {href: mail}, el('button', {class: 'primary', type: 'button'}, icon('mail'), 'Send by email')),
      member.phone ? el('a', {href: sms}, el('button', {type: 'button'}, icon('sms'), 'Send by SMS')) : null,
      el('button', {type: 'button', onclick: () => {
        if (navigator.share) navigator.share({text}).catch(() => null);
        else copy();
      }}, icon('share'), 'Share'),
      el('button', {type: 'button', onclick: copy}, icon('copy'), 'Copy')));
  // (the person chooses how to send it on the card: jumping into the messages app by itself left Dotpath behind)
  void sending;
}

// ---- the message bar: words, emoji, files, voice and video notes; replying, editing, writing privately ----

// what the bar is doing: null, {kind: 'reply', msg, to}, {kind: 'edit', msg} or {kind: 'private', to}
let composeCtx = null;

// The bar's state: the + and the microphone at each end; with words, the send arrow (a tick when editing)
function updateBar2() {
  const typing = !!$('grtext').value.trim();
  $('grbar').classList.toggle('typing', typing);
  const picture = composeCtx && composeCtx.kind === 'edit' ? 'check' : typing ? 'send' : 'mic';
  if ($('grsend').dataset.picture !== picture) {
    $('grsend').dataset.picture = picture;
    $('grsend').textContent = '';
    $('grsend').append(icon(picture));
    $('grsend').setAttribute('aria-label', picture === 'mic' ? 'Swipe up to record a voice note' : picture === 'check' ? 'Save the change' : 'Send');
  }
  const box = $('grtext');
  box.style.height = '44px';
  if (box.scrollHeight > 44) box.style.height = `${Math.min(130, box.scrollHeight)}px`;
}

// Shows what the bar does (a reply's quote, an edit, a private message), with ✕ to stop
function showContext() {
  const ctx = $('grctx');
  ctx.hidden = !composeCtx;
  updateBar2();
  if (!composeCtx) return;
  const entry = groupLink.get(groupOpen);
  const to = composeCtx.to && memberOf(entry, composeCtx.to);
  const from = composeCtx.msg && memberOf(entry, composeCtx.msg.from);
  const title = composeCtx.kind === 'edit' ? 'Edit message' : composeCtx.kind === 'private' ? `Privately to ${to ? to.name : 'someone'}` :
    `${to ? `Privately to ${to.name} · ` : ''}${composeCtx.msg.from === entry.group.you ? 'You' : from ? from.name : 'Someone'}`;
  ctx.style.setProperty('--qc', composeCtx.kind === 'edit' ? '#a78bfa' : to ? '#fbbf24' : from ? from.colour : 'var(--accent)');
  ctx.textContent = '';
  ctx.append(el('div', {}, el('b', {}, title), el('span', {}, composeCtx.msg ? gist(composeCtx.msg) : 'Only they see it')),
    el('button', {type: 'button', 'aria-label': 'Stop', onclick: () => {
      if (composeCtx && composeCtx.kind === 'edit') $('grtext').value = '';
      composeCtx = null;
      showContext();
    }}, icon('close')));
}

// Replying to a message (to = someone: privately)
function startReply(entry, msg, to = null) {
  composeCtx = {kind: 'reply', msg, to};
  showContext();
  $('grtext').focus();
}

// Writing to someone privately
function startPrivate(entry, member) {
  composeCtx = {kind: 'private', to: member.id};
  showContext();
  $('grtext').focus();
}

// Changing what we said
function startEdit(entry, msg) {
  composeCtx = {kind: 'edit', msg};
  $('grtext').value = msg.text;
  showContext();
  $('grtext').focus();
}

// what a message is for, from the bar: {reply, to}
function addressed() {
  if (!composeCtx) return {};
  return {reply: composeCtx.kind === 'reply' ? composeCtx.msg : undefined, to: composeCtx.to || undefined};
}

$('grtext').addEventListener('input', updateBar2);
$('grtext').addEventListener('keydown', (e) => {
  // Enter sends on a keyboard (Shift+Enter: a new line); a phone's Enter makes a new line
  if (e.key === 'Enter' && !e.shiftKey && matchMedia('(pointer: fine)').matches) {
    e.preventDefault();
    $('grbar').requestSubmit();
  }
});
$('grbar').onsubmit = (e) => {
  e.preventDefault();
  const text = $('grtext').value.trim();
  const entry = groupOpen && groupLink.get(groupOpen);
  if (!text || !entry) return;
  if (composeCtx && composeCtx.kind === 'edit') {
    groupLink.send(entry.id, {t: 'edit', id: composeCtx.msg.id, text});
  } else {
    const mentions = mentionsIn(entry, text);
    groupLink.say(entry.id, Object.assign({text}, mentions.length ? {mentions} : {}, addressed()));
    renderMessages(entry);
  }
  composeCtx = null;
  $('grtext').value = '';
  showContext();
  closeDrawers();
};

// The panels over the bar: the attach grid, the emoji, the preview of what is sent
function closeDrawers() {
  $('grattach').hidden = true;
  $('gremojis').hidden = true;
  $('grmention').hidden = true;
  $('grplus').classList.remove('open');
}
$('grplus').onclick = () => {
  const open = $('grattach').hidden;
  closeDrawers();
  $('grattach').hidden = !open;
  $('grplus').classList.toggle('open', open);
  $('grlivelabel').textContent = state.sharing ? 'Stop live' : 'Live location';
};
$('gremojibtn').onclick = () => {
  const open = $('gremojis').hidden;
  closeDrawers();
  $('gremojis').hidden = !open;
  if (open) showEmojis(emojiTab);
};
$('grcam').onclick = () => pickToSend('camera');

// emoji, by kind; the recent ones first
const EMOJI_SETS = {
  '🕘': null,
  '😀': '😀 😃 😄 😁 😆 😅 😂 🤣 🥲 😊 😇 🙂 🙃 😉 😌 😍 🥰 😘 😗 😙 😚 😋 😛 😝 😜 🤪 🤨 🧐 🤓 😎 🥸 🤩 🥳 😏 😒 😞 😔 😟 😕 🙁 😣 😖 😫 😩 🥺 😢 😭 😤 😠 😡 🤯 😳 🥵 🥶 😱 😨 😰 😥 😓 🤗 🤔 🫡 🤭 🤫 🤥 😶 😐 😑 😬 🙄 😯 😦 😧 😮 😲 🥱 😴 🤤 😪 😵 🤐 🥴 🤢 🤮 🤧 😷 🤒 🤕',
  '👍': '👍 👎 👌 🤌 ✌️ 🤞 🤟 🤘 🤙 👈 👉 👆 👇 ☝️ ✋ 🤚 🖐️ 🖖 👋 🤝 🙏 👏 🙌 👐 🤲 💪 🦾 ✍️ 💅 🤳 👀 🧠 🫶 ❤️ 🧡 💛 💚 💙 💜 🖤 🤍 🤎 💔 ❣️ 💕 💞 💓 💗 💖 💘 💝 🔥 ✨ ⭐ 🌟 💯 ✅ ❌ ⚠️ ❗ ❓',
  '🐶': '🐶 🐱 🐭 🐹 🐰 🦊 🐻 🐼 🐨 🐯 🦁 🐮 🐷 🐸 🐵 🐔 🐧 🐦 🦅 🦉 🐝 🦋 🐌 🐞 🐢 🐍 🦎 🐙 🐠 🐬 🐳 🐘 🦒 🦓 🐪 🐎 🌳 🌴 🌵 🌻 🌹 🌺 🌸 🍀 🍁 🌊 🌈 ☀️ 🌤️ ⛅ 🌧️ ⛈️ 🌙 ❄️',
  '🍲': '🍏 🍎 🍐 🍊 🍋 🍌 🍉 🍇 🍓 🍒 🍑 🥭 🍍 🥥 🥑 🍅 🌶️ 🌽 🥕 🥔 🍠 🥐 🍞 🧀 🥚 🍳 🍗 🍖 🍔 🍟 🍕 🌭 🥪 🌮 🍝 🍜 🍲 🍛 🍣 🍚 🍙 🥘 🍰 🎂 🍩 🍪 🍫 🍬 🍿 ☕ 🍵 🥤 🧃 🍺 🍷 🥂',
  '🚗': '🚗 🚕 🚙 🚌 🚎 🏎️ 🚓 🚑 🚒 🚐 🛻 🚚 🚛 🚜 🏍️ 🛵 🚲 🛴 🚨 🚦 🚧 ⛽ 🛣️ 🗺️ 🧭 📍 🚩 🏁 ✈️ 🚁 ⛵ 🚤 🚢 🚆 🚉 🏠 🏡 🏢 🏫 🏥 🏦 🏨 🏪 ⛪ 🕌 🏟️ 🏖️ ⛰️ 🌋 🏕️',
  '⚽': '⚽ 🏀 🏈 ⚾ 🎾 🏐 🏉 🎱 🏓 🏸 🥊 🎯 🎮 🎲 🎉 🎊 🎈 🎁 🏆 🥇 🎵 🎶 🎤 🎧 🎸 🥁 📷 📱 💻 ⌚ 📞 🔋 💡 🔦 📚 📖 ✏️ 📝 📅 📌 📎 🔑 🔒 💼 💰 💳 🧾 ✉️ 📦',
};
// the last two tabs: every emoji the phone has, and the flags (found once, then kept for this browser)
EMOJI_SETS['🔣'] = null;
EMOJI_SETS['🏁'] = null;
const allEmojis = {};
function emojisOf(tab) {
  if (allEmojis[tab]) return allEmojis[tab];
  const key = `emoji-${tab === '🏁' ? 'flags' : 'all'}`;
  try {
    const kept = JSON.parse(localStorage.getItem(key) || 'null');
    if (kept && kept.browser === navigator.userAgent && Array.isArray(kept.list)) return (allEmojis[tab] = kept.list);
  } catch (error) {
    void 0;
  }
  const list = EmojiCatalog.drawable(tab === '🏁' ? EmojiCatalog.flags(DialCodes.COUNTRIES.map((c) => c.iso)) : EmojiCatalog.candidates());
  try {
    localStorage.setItem(key, JSON.stringify({browser: navigator.userAgent, list}));
  } catch (error) {
    void 0;
  }
  return (allEmojis[tab] = list);
}
let emojiTab = '😀';
function recentEmojis() {
  try {
    const list = JSON.parse(localStorage.getItem('recent-emojis') || '[]');
    return Array.isArray(list) ? list : [];
  } catch (error) {
    return [];
  }
}
// what the emoji panel shows: 'emoji', 'gif' or 'sticker'
let emojiKind = 'emoji';
// the built-in stickers: big emoji
const STICKERS = '🦁 🐯 🐼 🦊 🐸 🐵 😂 😍 🥳 😎 🤩 😭 🥺 😱 🙏 👍 👏 💪 🔥 ❤️ 🎉 🏆 🚕 🏍️ 🚌 🗺️ 📍 🧭 ⛽ 🍲 ☕ ⚽ 🌍 🌴 🌧️ ☀️'.split(' ');

// The stickers made on this phone from photos: [data: addresses]
function myStickers() {
  try {
    const list = JSON.parse(localStorage.getItem('my-stickers') || '[]');
    return Array.isArray(list) ? list.filter((u) => /^data:image\//.test(u)) : [];
  } catch (error) {
    return [];
  }
}

// A sticker made from a photo: its middle, round, with a white edge, 256 px
function makeSticker(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const side = Math.min(img.width, img.height);
      const canvas = el('canvas', {width: '256', height: '256'});
      const ctx = canvas.getContext('2d');
      ctx.beginPath();
      ctx.arc(128, 128, 124, 0, Math.PI * 2);
      ctx.fillStyle = '#fff';
      ctx.fill();
      ctx.save();
      ctx.beginPath();
      ctx.arc(128, 128, 116, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 12, 12, 232, 232);
      ctx.restore();
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL('image/png'));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('not a picture'));
    };
    img.src = url;
  });
}

// The panel: emoji (by kind, the recent ones first), GIFs (searched on the groups server) or stickers
function showEmojis(tab = emojiTab) {
  $('grekind').textContent = '';
  for (const [kind, label] of [['emoji', 'Emoji'], ['gif', 'GIF'], ['sticker', 'Stickers']]) {
    $('grekind').append(el('button', {type: 'button', class: kind === emojiKind ? 'sel' : '', onclick: () => {
      emojiKind = kind;
      showEmojis();
    }}, label));
  }
  const grid = $('gregrid');
  grid.textContent = '';
  grid.className = emojiKind === 'emoji' ? '' : emojiKind === 'gif' ? 'gifs' : 'stickers';
  $('gretabs').hidden = emojiKind !== 'emoji';
  $('gresearch').hidden = emojiKind !== 'gif';
  if (emojiKind === 'gif') return showGifs($('gresearch').value);
  if (emojiKind === 'sticker') {
    for (const url of myStickers()) {
      grid.append(el('button', {type: 'button', 'aria-label': 'Your sticker', onclick: async () => {
        closeDrawers();
        const blob = await (await fetch(url)).blob();
        sendFile(groupLink.get(groupOpen), blob, 'sticker.png', Object.assign({sticker: true}, addressed()));
      }}, el('img', {src: url, alt: ''})));
    }
    grid.append(el('button', {type: 'button', 'aria-label': 'Make a sticker from a photo', style: 'font-size:14px;filter:none;flex-direction:column', onclick: () => {
      const input = el('input', {type: 'file', accept: 'image/*'});
      input.onchange = () => {
        const file = input.files && input.files[0];
        if (!file) return;
        makeSticker(file).then((url) => {
          try {
            localStorage.setItem('my-stickers', JSON.stringify([url, ...myStickers()].slice(0, 24)));
          } catch (error) {
            say('The phone\'s storage for this app is full');
          }
          showEmojis();
        }, () => say('That picture couldn\'t be read'));
      };
      input.click();
    }}, icon('plus'), 'From a photo'));
    for (const sticker of STICKERS) {
      grid.append(el('button', {type: 'button', 'aria-label': `Sticker ${sticker}`, onclick: () => {
        closeDrawers();
        groupLink.say(groupOpen, Object.assign({sticker}, addressed()));
        composeCtx = null;
        showContext();
        renderMessages(groupLink.get(groupOpen));
      }}, sticker));
    }
    return;
  }
  emojiTab = tab;
  $('gretabs').textContent = '';
  for (const key of Object.keys(EMOJI_SETS)) {
    $('gretabs').append(el('button', {type: 'button', class: key === tab ? 'sel' : '', 'aria-label': {'🕘': 'Recent', '🔣': 'All the emoji of this phone', '🏁': 'Flags'}[key] || key, onclick: () => showEmojis(key)}, key));
  }
  const list = tab === '🕘' ? recentEmojis() : EMOJI_SETS[tab] === null ? emojisOf(tab) : EMOJI_SETS[tab].split(' ');
  if (!list.length) grid.append(el('small', {}, 'The emoji you use come here'));
  for (const emoji of list) {
    grid.append(el('button', {type: 'button', onclick: () => {
      const box = $('grtext');
      const at = box.selectionStart === undefined ? box.value.length : box.selectionStart;
      box.value = box.value.slice(0, at) + emoji + box.value.slice(box.selectionEnd || at);
      box.selectionStart = box.selectionEnd = at + emoji.length;
      try {
        localStorage.setItem('recent-emojis', JSON.stringify([emoji, ...recentEmojis().filter((x) => x !== emoji)].slice(0, 32)));
      } catch (error) {
        void 0;
      }
      updateBar2();
    }}, emoji));
  }
}

// GIFs for some words (or those in fashion), from the groups server
let gifAsked = 0;
async function showGifs(words) {
  const asked = ++gifAsked;
  const grid = $('gregrid');
  grid.textContent = '';
  grid.append(el('small', {}, 'Looking for GIFs…'));
  const entry = groupLink.get(groupOpen);
  let gifs;
  try {
    ({gifs} = await groupLink.api(entry.server, `gifs?q=${encodeURIComponent(words || '')}`));
  } catch (error) {
    if (asked !== gifAsked) return;
    grid.textContent = '';
    grid.append(el('small', {}, error.message.charAt(0).toUpperCase() + error.message.slice(1)));
    return;
  }
  if (asked !== gifAsked) return;
  grid.textContent = '';
  if (!gifs.length) grid.append(el('small', {}, 'No GIFs for that'));
  for (const gif of gifs) {
    grid.append(el('button', {type: 'button', 'aria-label': gif.title || 'GIF', onclick: () => {
      closeDrawers();
      groupLink.say(groupOpen, Object.assign({gif}, addressed()));
      composeCtx = null;
      showContext();
      renderMessages(groupLink.get(groupOpen));
    }}, el('img', {src: gif.preview, alt: gif.title || '', loading: 'lazy'})));
  }
  grid.append(el('small', {}, 'Via Tenor'));
}
let gifTyping = null;
$('gresearch').addEventListener('input', () => {
  clearTimeout(gifTyping);
  gifTyping = setTimeout(() => showGifs($('gresearch').value), 400);
});

// ---- @mentions: typing @ offers the people of the chat ----

// Offers the people whose names start with what follows the @ before the cursor
function offerMentions() {
  const box = $('grtext');
  const entry = groupOpen && groupLink.get(groupOpen);
  const before = box.value.slice(0, box.selectionStart);
  const m = before.match(/(^|\s)@([^\s@]*)$/);
  const list = $('grmention');
  if (!m || !entry || !entry.group) {
    list.hidden = true;
    return;
  }
  const query = m[2].toLowerCase();
  const people = entry.group.members.filter((p) => p.joined && p.inChat && p.id !== entry.group.you && p.name.toLowerCase().startsWith(query)).slice(0, 8);
  list.hidden = !people.length;
  list.textContent = '';
  for (const p of people) {
    list.append(el('button', {type: 'button', onclick: () => {
      const start = before.length - m[2].length - 1;
      box.value = `${box.value.slice(0, start)}@${p.name} ${box.value.slice(box.selectionStart)}`;
      box.selectionStart = box.selectionEnd = start + p.name.length + 2;
      list.hidden = true;
      box.focus();
      updateBar2();
    }}, face(p), el('b', {style: `color:${p.colour}`}, `@${p.name}`), el('small', {}, 'Tap to mention')));
  }
}
$('grtext').addEventListener('input', offerMentions);
$('grtext').addEventListener('click', offerMentions);

// The people named with @ in a text
function mentionsIn(entry, text) {
  return entry.group.members.filter((p) => p.joined && p.inChat && p.id !== entry.group.you && text.includes(`@${p.name}`)).map((p) => p.id);
}

// A text with its @names standing out (ours brightest)
function withMentions(entry, msg) {
  const box = el('div', {class: 'btext'});
  const names = (msg.mentions || []).map((id) => memberOf(entry, id)).filter(Boolean);
  if (!names.length) {
    box.append(msg.text);
    return box;
  }
  const pattern = new RegExp(`(${names.map((p) => `@${p.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).join('|')})`);
  for (const part of String(msg.text).split(pattern)) {
    const who = names.find((p) => part === `@${p.name}`);
    box.append(who ? el('span', {class: `mention${who.id === entry.group.you ? ' me' : ''}`, onclick: () => personInfo(entry, who)}, part) : part);
  }
  return box;
}

// ---- polls and events ----

// A poll to make: a question, two answers or more (up to 12), one answer each or several
function pollForm() {
  const question = el('input', {type: 'text', placeholder: 'Ask a question', maxlength: '300', 'aria-label': 'Question'});
  const answers = el('div');
  const addAnswer = () => {
    if (answers.children.length >= 12) return;
    answers.append(el('input', {type: 'text', placeholder: `Answer ${answers.children.length + 1}`, maxlength: '100', 'aria-label': `Answer ${answers.children.length + 1}`}));
  };
  addAnswer();
  addAnswer();
  const multi = switchRow('Several answers', 'Each can choose more than one', false, () => null);
  const form = el('form', {class: 'pollform'}, question, answers,
    el('div', {class: 'buttons'}, el('button', {type: 'button', onclick: addAnswer}, icon('plus'), 'Add an answer')), multi,
    el('div', {class: 'buttons'}, el('button', {type: 'submit', class: 'primary'}, icon('send'), 'Send the poll')));
  form.onsubmit = (e) => {
    e.preventDefault();
    const options = [...answers.querySelectorAll('input')].map((i) => i.value.trim()).filter(Boolean);
    if (!question.value.trim() || options.length < 2) return say('A question, and two answers or more');
    groupLink.say(groupOpen, Object.assign({poll: {question: question.value.trim(), options, multi: multi.querySelector('input').checked}}, addressed()));
    $('info').hidden = true;
    composeCtx = null;
    showContext();
    renderMessages(groupLink.get(groupOpen));
  };
  openInfo('A poll', form);
  question.focus();
}

// An event to make: a title, a date and time, a place (yours, the map's middle, the pinned one) and a note
function eventForm() {
  const title = el('input', {type: 'text', placeholder: 'What, e.g. Lunch at the market', maxlength: '120', 'aria-label': 'Title'});
  const when = el('input', {type: 'datetime-local', 'aria-label': 'Date and time'});
  const next = new Date(Date.now() + 3600000);
  next.setMinutes(0, 0, 0);
  when.value = new Date(next - next.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  const note = el('input', {type: 'text', placeholder: 'A note (optional)', maxlength: '500', 'aria-label': 'Note'});
  const places = [['none', 'No place'], ['map', 'The map\'s middle']];
  if (me) places.push(['me', 'Where I am']);
  if (dest) places.push(['pin', 'The pinned place']);
  let where = dest ? 'pin' : 'map';
  const form = el('form', {class: 'eventform'}, title, when, segment(places, where, (value) => {
    where = value;
  }), el('div', {style: 'height:8px'}), note, el('div', {class: 'buttons'}, el('button', {type: 'submit', class: 'primary'}, icon('send'), 'Send the event')));
  form.onsubmit = (e) => {
    e.preventDefault();
    const at = new Date(when.value);
    if (!title.value.trim() || !Number.isFinite(at.getTime())) return say('A title and a date');
    const p = where === 'me' ? me : where === 'pin' ? dest : where === 'map' ? {lat: state.lat, lon: state.lon} : null;
    const place = p ? {lat: p.lat, lon: p.lon, name: (where === 'pin' && dest.name) || PlusCode.encode(p.lat, p.lon)} : undefined;
    groupLink.say(groupOpen, Object.assign({event: {title: title.value.trim(), when: at.toISOString(), note: note.value.trim(), place}}, addressed()));
    $('info').hidden = true;
    composeCtx = null;
    showContext();
    renderMessages(groupLink.get(groupOpen));
  };
  openInfo('An event', form);
  title.focus();
}

// A poll in the chat: each answer with its share of the votes; a tap votes (again: takes it back)
function pollCard(entry, msg) {
  const poll = msg.poll;
  const you = entry.group.you;
  const voters = new Set(poll.options.flatMap((o) => o.votes));
  const most = Math.max(1, ...poll.options.map((o) => o.votes.length));
  const box = el('div', {class: 'bpoll'}, el('b', {}, `📊 ${poll.question}`), el('small', {}, `${poll.multi ? 'Choose one or more' : 'Choose one'} · ${voters.size} voted`));
  poll.options.forEach((option, i) => {
    const mine = option.votes.includes(you);
    box.append(el('button', {type: 'button', class: `popt${mine ? ' mine' : ''}`, title: option.votes.map((id) => (memberOf(entry, id) || {name: '?'}).name).join(', '), onclick: () => {
      const chosen = poll.options.map((o, j) => (o.votes.includes(you) ? j : -1)).filter((j) => j >= 0);
      const choices = poll.multi ? (mine ? chosen.filter((j) => j !== i) : chosen.concat(i)) : mine ? [] : [i];
      groupLink.send(entry.id, {t: 'vote', id: msg.id, choices});
    }}, el('i', {style: `width:${Math.round(option.votes.length / most * 100)}%`}), el('span', {class: 'pcheck'}, mine ? '✓' : ''), el('span', {}, option.text),
    el('em', {}, String(option.votes.length))));
  });
  return box;
}

// An event in the chat: its day, time and place; going, maybe or not; into the phone's calendar
function eventCard(entry, msg) {
  const ev = msg.event;
  const at = new Date(ev.when);
  const you = entry.group.you;
  const counts = {yes: 0, maybe: 0, no: 0};
  for (const answer of Object.values(ev.answers || {})) counts[answer]++;
  const mine = (ev.answers || {})[you];
  const box = el('div', {class: 'bevent'}, el('div', {class: 'ehead'},
    el('div', {class: 'cal'}, el('span', {}, at.toLocaleDateString(undefined, {month: 'short'})), el('b', {}, String(at.getDate()))),
    el('div', {}, el('b', {}, ev.title), el('small', {}, at.toLocaleString(undefined, {weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'})),
      ev.place ? el('small', {}, `📍 ${ev.place.name || PlusCode.encode(ev.place.lat, ev.place.lon)}`) : null)));
  if (ev.note) box.append(el('div', {class: 'btext', style: 'margin-top:6px;font-size:14px'}, ev.note));
  box.append(el('div', {class: 'rsvp'}, ...[['yes', 'Going'], ['maybe', 'Maybe'], ['no', 'Can\'t']].map(([answer, label]) => el('button', {type: 'button', class: mine === answer ? 'sel' : '',
    onclick: () => groupLink.send(entry.id, {t: 'rsvp', id: msg.id, answer: mine === answer ? null : answer})}, label, el('small', {}, String(counts[answer]))))));
  box.append(el('div', {class: 'elinks'},
    ev.place ? el('button', {type: 'button', onclick: () => {
      $('groups').hidden = true;
      goTo(ev.place.lat, ev.place.lon, 16);
      setDest({lat: ev.place.lat, lon: ev.place.lon, name: ev.title});
    }}, icon('pin'), 'On the map') : null,
    el('button', {type: 'button', onclick: () => {
      // a calendar file the phone's calendar opens
      const stamp = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
      const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Dotpath//EN', 'BEGIN:VEVENT', `UID:${msg.id}@dotpath`, `DTSTAMP:${stamp(new Date())}`,
        `DTSTART:${stamp(at)}`, `DTEND:${stamp(new Date(at.getTime() + 3600000))}`, `SUMMARY:${ev.title.replace(/[,;\\]/g, (c) => `\\${c}`)}`,
        ev.place ? `GEO:${ev.place.lat};${ev.place.lon}` : null, ev.place ? `LOCATION:${(ev.place.name || '').replace(/[,;\\]/g, (c) => `\\${c}`)}` : null,
        ev.note ? `DESCRIPTION:${ev.note.replace(/\n/g, '\\n').replace(/[,;\\]/g, (c) => `\\${c}`)}` : null, 'END:VEVENT', 'END:VCALENDAR'].filter(Boolean).join('\r\n');
      share(`${ev.title.replace(/[^\w ]+/g, '').trim() || 'event'}.ics`, ics, 'text/calendar');
    }}, icon('calendar'), 'Add to calendar')));
  return box;
}

// the attach grid
for (const button of $('grattach').querySelectorAll('[data-do]')) {
  button.onclick = () => {
    closeDrawers();
    const what = button.dataset.do;
    if (what === 'live') return setSharing(!state.sharing);
    if (what === 'vnote') return openVideoNote();
    if (what === 'poll') return pollForm();
    if (what === 'event') return eventForm();
    if (['file', 'camera', 'gallery', 'audio'].includes(what)) return pickToSend(what);
    const p = what === 'here' ? me : {lat: state.lat, lon: state.lon};
    if (!p) {
      if (!watching) locateMe();
      return say('Finding your position first: try again in a moment');
    }
    groupLink.say(groupOpen, Object.assign({text: `📍 ${what === 'here' ? 'I am here' : 'Here'}: ${PlusCode.encode(p.lat, p.lon)} (${p.lat.toFixed(5)}, ${p.lon.toFixed(5)})`}, addressed()));
    composeCtx = null;
    showContext();
    renderMessages(groupLink.get(groupOpen));
  };
}

// Chooses files on the phone (a document, the camera, the gallery, audio), then shows them before they go
function pickToSend(what) {
  const input = el('input', {type: 'file'});
  input.multiple = what !== 'camera';
  input.accept = {file: '*/*', camera: 'image/*,video/*', gallery: 'image/*,video/*', audio: 'audio/*'}[what];
  if (what === 'camera') input.setAttribute('capture', 'environment');
  input.onchange = () => {
    const files = [...(input.files || [])];
    if (files.length) previewToSend(files);
  };
  input.click();
}

// What is about to be sent: the files, a caption, and "seen once" for photos and videos
function previewToSend(files) {
  const box = $('grpreview');
  const urls = [];
  let once = false;
  const visual = files.every((f) => /^(image|video)\//.test(f.type));
  const caption = el('input', {type: 'text', placeholder: 'Add a caption…', 'aria-label': 'Caption'});
  const onceButton = el('button', {type: 'button', 'aria-label': 'Seen once', 'aria-pressed': 'false', title: 'Seen once', onclick: () => {
    once = !once;
    onceButton.classList.toggle('on', once);
    onceButton.classList.toggle('primary', once);
    onceButton.setAttribute('aria-pressed', String(once));
    say(once ? 'Seen once: each can open it one time' : 'Kept in the chat');
  }}, icon('once'));
  const close = () => {
    for (const url of urls) URL.revokeObjectURL(url);
    box.hidden = true;
    box.textContent = '';
  };
  box.textContent = '';
  box.append(el('div', {class: 'pthumbs'}, ...files.map((f) => {
    if (/^image\//.test(f.type)) {
      const url = URL.createObjectURL(f);
      urls.push(url);
      return el('img', {src: url, alt: f.name});
    }
    return el('div', {}, icon(/^video\//.test(f.type) ? 'video' : /^audio\//.test(f.type) ? 'music' : 'file'), el('span', {}, f.name));
  })), el('div', {class: 'prow'},
    el('button', {type: 'button', 'aria-label': 'Cancel', onclick: close}, icon('close')), caption,
    visual ? onceButton : null,
    el('button', {type: 'button', class: 'primary', 'aria-label': 'Send', onclick: () => {
      const text = caption.value.trim();
      const extra = addressed();
      files.forEach((file, i) => sendFile(groupLink.get(groupOpen), file, file.name, Object.assign({text: i === 0 ? text : '', viewOnce: once}, extra)));
      composeCtx = null;
      showContext();
      close();
    }}, icon('send'))));
  box.hidden = false;
  caption.focus();
}

// Sends a file: shown at once as on its way, sent to the server, then said in the chat (not sent: tap to retry)
async function sendFile(entry, blob, name, details = {}) {
  if (!entry || !entry.group) return;
  if (blob.size > 25e6) return say(`${name} is too big to send (25 MB at most)`, 6000);
  const local = {ref: `u${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, from: entry.group.you, at: new Date().toISOString(), kind: 'file',
    status: 'sending', file: {name, type: blob.type, size: blob.size}, localUrl: details.viewOnce ? null : URL.createObjectURL(blob)};
  Object.assign(local, details);
  entry.pending.push(local);
  renderMessages(entry);
  const attempt = async () => {
    local.status = 'sending';
    renderMessages(entry);
    try {
      const file = await groupLink.upload(entry.id, blob, name);
      entry.pending = entry.pending.filter((p) => p !== local);
      const said = groupLink.say(entry.id, Object.assign({file}, details));
      if (said) said.localUrl = local.localUrl;
      if (local.localUrl) fileUrls.set(file.id, Promise.resolve(local.localUrl));
    } catch (error) {
      local.status = 'failed';
      local.retry = attempt;
      say(`${name} wasn't sent: ${error.message}`, 6000);
    }
    if (groupOpen === entry.id) renderMessages(entry);
  };
  attempt();
}

// ---- voice notes: hold the microphone; slide left to cancel, up to lock (then pause, listen, delete or send) ----

// the recording: {recorder, stream, parts, frames, started, paused, locked, timer, audio, analyser, cancelled, at}
let recording = null;

async function startRecording() {
  if (recording) return;
  if (!navigator.mediaDevices || !window.MediaRecorder) {
    $('grrec').hidden = true;
    return say('This browser can\'t record: attach a recording with ＋ instead', 6000);
  }
  const holding = {pending: true};
  recording = holding;
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({audio: {echoCancellation: true, noiseSuppression: true}});
  } catch (error) {
    if (recording === holding) recording = null;
    holdAt = null;
    // (the recording bar, swiped up, goes: back to the message bar)
    $('grrec').hidden = true;
    $('grlocked').hidden = true;
    $('grbar').hidden = false;
    return say(error.name === 'NotAllowedError' ? 'The microphone isn\'t allowed: allow it in the browser\'s site settings' : 'No microphone was found', 7000);
  }
  // (let go before the microphone was ready: nothing)
  if (recording !== holding || holding.cancelled) {
    stream.getTracks().forEach((t) => t.stop());
    if (recording === holding) recording = null;
    return;
  }
  const recorder = new MediaRecorder(stream);
  const rec = Object.assign(holding, {pending: false, recorder, stream, parts: [], frames: [], started: Date.now(), pausedFor: 0, pausedAt: 0});
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size) rec.parts.push(e.data);
  };
  // the sound's shape: loudness and (roughly) pitch, ten times a second
  try {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    rec.audio = new AudioContext();
    rec.analyser = rec.audio.createAnalyser();
    rec.analyser.fftSize = 1024;
    rec.audio.createMediaStreamSource(stream).connect(rec.analyser);
  } catch (error) {
    rec.analyser = null;
  }
  const samples = new Float32Array(1024);
  rec.timer = setInterval(() => {
    if (rec.recorder.state !== 'recording') return;
    let loud = 0.05;
    let pitch = 0.5;
    if (rec.analyser) {
      rec.analyser.getFloatTimeDomainData(samples);
      let sum = 0;
      let crossings = 0;
      for (let i = 0; i < samples.length; i++) {
        sum += samples[i] * samples[i];
        if (i && (samples[i] >= 0) !== (samples[i - 1] >= 0)) crossings++;
      }
      loud = Math.min(1, Math.sqrt(sum / samples.length) * 6);
      pitch = Math.min(1, crossings / 120);
    }
    rec.frames.push([loud, pitch]);
    const seconds = recordedSeconds();
    $('grrectime').textContent = minutes(seconds);
    $('grlocktime').textContent = minutes(seconds);
    const wave = $('grlockwave');
    wave.append(el('i', {style: `height:${Math.round(3 + loud * 26)}px`}));
    while (wave.children.length > 80) wave.firstChild.remove();
    if (seconds >= 600) finishRecording(true);
  }, 100);
  recorder.start(250);
  if (navigator.vibrate) navigator.vibrate(25);
}

// how long it recorded, less the pauses
function recordedSeconds() {
  if (!recording || !recording.started) return 0;
  const paused = recording.pausedFor + (recording.pausedAt ? Date.now() - recording.pausedAt : 0);
  return (Date.now() - recording.started - paused) / 1000;
}

// Ends the recording: sent (send), or dropped
function finishRecording(send) {
  const rec = recording;
  if (!rec) return;
  recording = null;
  $('grrec').hidden = true;
  $('grlocked').hidden = true;
  $('grbar').hidden = false;
  $('grlockwave').textContent = '';
  if (rec.pending) {
    rec.cancelled = true;
    return;
  }
  clearInterval(rec.timer);
  const seconds = (Date.now() - rec.started - rec.pausedFor - (rec.pausedAt ? Date.now() - rec.pausedAt : 0)) / 1000;
  rec.recorder.onstop = () => {
    rec.stream.getTracks().forEach((t) => t.stop());
    if (rec.audio) rec.audio.close().catch(() => null);
    if (!send) return;
    if (seconds < 0.8) return say('Too short: record a little longer');
    const type = rec.recorder.mimeType || 'audio/webm';
    const blob = new Blob(rec.parts, {type});
    // the shape in 40 bars
    const frames = rec.frames.length ? rec.frames : [[0.1, 0.5]];
    const n = Math.min(40, frames.length);
    const wave = Array.from({length: n}, (_, i) => {
      const part = frames.slice(Math.floor(i * frames.length / n), Math.max(Math.floor((i + 1) * frames.length / n), Math.floor(i * frames.length / n) + 1));
      return [Math.max(...part.map((f) => f[0])), part.reduce((s, f) => s + f[1], 0) / part.length];
    });
    const peak = Math.max(0.05, ...wave.map((w) => w[0]));
    sendFile(groupLink.get(groupOpen), blob, `Voice note ${new Date().toLocaleTimeString().slice(0, 5)}.${/ogg/.test(type) ? 'ogg' : /mp4/.test(type) ? 'm4a' : 'webm'}`,
      Object.assign({note: 'voice', duration: seconds, wave: wave.map(([l, p]) => [l / peak, p])}, addressed()));
    composeCtx = null;
    showContext();
  };
  if (rec.recorder.state !== 'inactive') rec.recorder.stop();
  else rec.recorder.onstop();
}

// the microphone: swiped up, it records (hands free); the send arrow at its place sends it, the bin drops it
let holdAt = null;
$('grsend').addEventListener('pointerdown', (e) => {
  if ($('grsend').dataset.picture !== 'mic') return;
  e.preventDefault();
  try {
    $('grsend').setPointerCapture(e.pointerId);
  } catch (error) {
    void 0;
  }
  holdAt = {x: e.clientX, y: e.clientY, at: Date.now()};
});
$('grsend').addEventListener('pointermove', (e) => {
  if (!holdAt) return;
  if (holdAt.y - e.clientY < 40) return;
  holdAt = null;
  startSwipedRecording();
});
// Records at once, in the bar with the bin, the time, pause and the send arrow
function startSwipedRecording() {
  closeDrawers();
  startRecording();
  if (!recording) return;
  recording.locked = true;
  $('grrec').hidden = true;
  $('grbar').hidden = true;
  $('grlocked').hidden = false;
  $('grlocked').classList.remove('paused');
  $('grrecplay').hidden = true;
  $('grlocktime').textContent = '0:00';
}
const letGo = () => {
  if (!holdAt) return;
  holdAt = null;
  say('Swipe the microphone up to record a voice note', 4000);
};
$('grsend').addEventListener('pointerup', letGo);
$('grsend').addEventListener('pointercancel', () => {
  holdAt = null;
});
$('grsend').addEventListener('click', (e) => {
  // (the microphone is held, not clicked)
  if ($('grsend').dataset.picture === 'mic') e.preventDefault();
});
$('grrecdel').onclick = () => finishRecording(false);
$('grrecsend').onclick = () => finishRecording(true);
$('grrecpause').onclick = () => {
  const rec = recording;
  if (!rec || rec.pending) return;
  if (rec.recorder.state === 'recording') {
    rec.recorder.pause();
    rec.recorder.requestData();
    rec.pausedAt = Date.now();
  } else if (rec.recorder.state === 'paused') {
    rec.pausedFor += Date.now() - rec.pausedAt;
    rec.pausedAt = 0;
    rec.recorder.resume();
  }
  const paused = rec.recorder.state === 'paused';
  $('grlocked').classList.toggle('paused', paused);
  $('grrecplay').hidden = !paused;
  $('grrecpause').textContent = '';
  $('grrecpause').append(icon(paused ? 'mic' : 'pause'));
};
// listening to it so far (while paused)
$('grrecplay').onclick = () => {
  if (!recording || !recording.parts.length) return;
  const url = URL.createObjectURL(new Blob(recording.parts, {type: recording.recorder.mimeType || 'audio/webm'}));
  const audio = new Audio(url);
  audio.onended = () => URL.revokeObjectURL(url);
  audio.play().catch(() => say('It can\'t be played here'));
};

// ---- video notes: a round picture of the front camera, up to a minute ----

let videoNote = null;
async function openVideoNote() {
  if (!navigator.mediaDevices || !window.MediaRecorder) return say('This browser can\'t record video', 6000);
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({audio: true, video: {facingMode: 'user', width: {ideal: 480}, height: {ideal: 480}}});
  } catch (error) {
    return say('The camera isn\'t allowed: allow it in the browser\'s site settings', 7000);
  }
  videoNote = {stream, recorder: null, parts: [], once: false, started: 0, timer: null};
  $('vnotelive').srcObject = stream;
  $('vnote').hidden = false;
  $('vnote').classList.remove('recording');
  $('vnoteonce').classList.remove('on');
  $('vnotetime').textContent = 'Tap to record · up to 60 s';
  $('vnote').querySelector('.vring circle').style.strokeDasharray = '0 100';
}
function closeVideoNote(send) {
  const note = videoNote;
  if (!note) return;
  videoNote = null;
  clearInterval(note.timer);
  $('vnote').hidden = true;
  $('vnotelive').srcObject = null;
  const done = () => {
    note.stream.getTracks().forEach((t) => t.stop());
    if (!send || !note.parts.length) return;
    const type = note.recorder.mimeType || 'video/webm';
    sendFile(groupLink.get(groupOpen), new Blob(note.parts, {type}), `Video note ${new Date().toLocaleTimeString().slice(0, 5)}.${/mp4/.test(type) ? 'mp4' : 'webm'}`,
      Object.assign({note: 'video', duration: (Date.now() - note.started) / 1000, viewOnce: note.once}, addressed()));
    composeCtx = null;
    showContext();
  };
  if (note.recorder && note.recorder.state !== 'inactive') {
    note.recorder.onstop = done;
    note.recorder.stop();
  } else {
    done();
  }
}
$('vnoteclose').onclick = () => closeVideoNote(false);
$('vnoteonce').onclick = () => {
  if (!videoNote) return;
  videoNote.once = !videoNote.once;
  $('vnoteonce').classList.toggle('on', videoNote.once);
  say(videoNote.once ? 'Seen once: each can open it one time' : 'Kept in the chat');
};
$('vnoterec').onclick = () => {
  const note = videoNote;
  if (!note) return;
  if (note.recorder) return closeVideoNote(true);
  note.recorder = new MediaRecorder(note.stream);
  note.recorder.ondataavailable = (e) => {
    if (e.data && e.data.size) note.parts.push(e.data);
  };
  note.recorder.start(500);
  note.started = Date.now();
  $('vnote').classList.add('recording');
  note.timer = setInterval(() => {
    const s = (Date.now() - note.started) / 1000;
    $('vnotetime').textContent = `${minutes(s)} · tap to send`;
    $('vnote').querySelector('.vring circle').style.strokeDasharray = `${Math.min(100, s / 60 * 100)} 100`;
    if (s >= 60) closeVideoNote(true);
  }, 250);
};

// ---- calls ----

// Starts a call in the open group, or joins the one going on
async function joinCall(kind) {
  const entry = groupOpen ? groupLink.get(groupOpen) : null;
  if (!entry || !entry.group || !entry.group.inChat) return;
  if (callGroup && callGroup !== entry.id) leaveCall(true);
  if (callGroup === entry.id) {
    callShown = true;
    renderCall();
    return;
  }
  const going = entry.group.call;
  try {
    await calls.start(entry.group.you, going ? going.kind : kind);
  } catch (error) {
    say(error.name === 'NotAllowedError' ? 'The microphone or camera isn\'t allowed: allow them in the browser\'s site settings' : `No call: ${error.message}`, 7000);
    return;
  }
  callGroup = entry.id;
  callShown = true;
  entry.ringing = false;
  groupLink.send(entry.id, {t: 'call', kind: going ? going.kind : kind});
  renderCall();
}

// Leaves the call (tell: the server is told; not when it ended there)
function leaveCall(tell = true) {
  if (tell && callGroup) groupLink.send(callGroup, {t: 'hangup'});
  callGroup = null;
  calls.stop();
  renderCall();
  renderGroups();
}

// The call's screen: a tile for each person (their picture, or their face for a voice call)
function renderCall() {
  const entry = callGroup ? groupLink.get(callGroup) : null;
  const on = !!entry && calls.on;
  $('call').hidden = !on || !callShown;
  $('callpill').hidden = !on || callShown;
  if (!on) {
    $('calltiles').textContent = '';
    return;
  }
  const people = (entry.group.call && entry.group.call.people) || [];
  $('calltitle').textContent = entry.name;
  $('callsub').textContent = `${calls.kind === 'video' ? 'Video' : 'Audio'} call · ${people.length} ${people.length === 1 ? 'person (waiting for the others)' : 'people'}`;
  $('callpill').textContent = `● In the call · ${people.length} · back to it`;
  $('callmute').classList.toggle('off', calls.muted);
  $('callmute').textContent = '';
  $('callmute').append(icon(calls.muted ? 'micoff' : 'mic'));
  $('callcam').hidden = calls.kind !== 'video';
  $('callcam').classList.toggle('off', calls.cameraOff);
  $('callcam').textContent = '';
  $('callcam').append(icon(calls.cameraOff ? 'camoff' : 'video'));
  // the tiles: kept while the same (a video restarted would flicker)
  const tiles = $('calltiles');
  const wanted = [['me', calls.local, memberOf(entry, entry.group.you)], ...calls.streams().map((s) => [s.id, s.stream, memberOf(entry, s.id)])];
  for (const tile of [...tiles.children]) if (!wanted.some(([id]) => id === tile.dataset.id)) tile.remove();
  for (const [id, stream, member] of wanted) {
    let tile = tiles.querySelector(`[data-id="${id}"]`);
    if (!tile) {
      tile = el('div', {class: `ctile${id === 'me' ? ' me' : ''}`, 'data-id': id});
      tile.append(face(member));
      const media = el(calls.kind === 'video' ? 'video' : 'audio', {autoplay: '', playsinline: ''});
      if (id === 'me') media.muted = true;
      media.srcObject = stream;
      tile.append(media, el('span', {class: 'cname'}, id === 'me' ? 'You' : member ? member.name : '…'));
      tiles.append(tile);
    }
  }
}
$('callmute').onclick = () => calls.mute();
$('callcam').onclick = () => calls.camera();
$('callend').onclick = () => leaveCall(true);
$('callmin').onclick = () => {
  callShown = false;
  renderCall();
};
$('callpill').onclick = () => {
  callShown = true;
  renderCall();
};

// An invitation's link (?join=CODE&gs=SERVER): the groups open on joining it
function joinFromLink() {
  if (!params.has('join')) return;
  pendingJoin = {code: params.get('join'), server: params.get('gs') || lastServer()};
  history.replaceState(null, '', location.pathname + location.search.replace(/[?&](join|gs)=[^&]*/g, '').replace(/^&/, '?'));
  // logged in elsewhere: the invitation's server needs its own account
  if (groupLink.account && groupLink.account.server !== pendingJoin.server) {
    say('This invitation is on another groups server: log out, then log in (or create an account) there', 9000);
  }
  groupOpen = null;
  $('groups').hidden = false;
  renderGroups();
}

// ---- archives: albums of places - photos, videos, songs, PDFs, files, notes, places and the way travelled ----

const archives = new AppArchives();
// the archive open (null: the list of them)
let archiveOpen = null;
// the archive shown on the map (its things where they were, its track), or null
let archiveShown = null;
// where the archive's things were drawn on the map, for taps: [{archive, item, x, y, w, h}]
let archiveSpots = [];
// the files' addresses, for pictures: {file id: Promise of an object URL}
const archiveUrls = new Map();

// The address of an archived file (kept while Dotpath is open)
function archiveUrl(file) {
  if (!file) return Promise.reject(new Error('no file'));
  if (!archiveUrls.has(file.id)) {
    const loading = AppFiles.get(file.id).then((kept) => {
      if (!kept) throw new Error(`${file.name} is no longer on this phone`);
      return URL.createObjectURL(kept.blob);
    });
    loading.catch(() => archiveUrls.delete(file.id));
    archiveUrls.set(file.id, loading);
  }
  return archiveUrls.get(file.id);
}

// What kind of archived thing a file is
function archiveKind(file) {
  const kind = fileKind(file.type, file.name);
  return kind === 'image' ? 'photo' : kind;
}

// "12 photos · 3 places · 4.2 km"
function archiveSummary(a) {
  const s = AppArchives.stats(a);
  const parts = [];
  const n = (count, one, many) => (count ? `${count} ${count === 1 ? one : many}` : null);
  parts.push(n(s.photos, 'photo', 'photos'), n(s.videos, 'video', 'videos'), n(s.sounds, 'song', 'songs'), n(s.documents, 'file', 'files'), n(s.notes, 'note', 'notes'),
    n(s.places, 'place', 'places'), s.km >= 0.05 ? formatKm(s.km) : null);
  return parts.filter(Boolean).join(' · ') || 'Empty for now';
}

// Opens the archives (on one of them)
function openArchives(id = null) {
  archiveOpen = id;
  $('archives').hidden = false;
  renderArchives();
}
$('archivesbtn').onclick = () => openArchives(null);
$('arback').onclick = () => {
  if (archiveOpen) {
    archiveOpen = null;
    renderArchives();
  } else {
    $('archives').hidden = true;
    requestDraw();
  }
};
$('arnew').onclick = () => newArchive();

// Makes an archive (asking its name); at: {place, where} of a place to start it with, or null
function newArchive(at = null) {
  const name = prompt('The new archive\'s name (a trip, a place, a time):', at ? `Around ${PlusCode.encode(at.place.lat, at.place.lon).slice(0, 4)}` : '');
  if (name === null) return null;
  let archive;
  try {
    archive = archives.create(name || 'My archive');
  } catch (error) {
    say(error.message, 6000);
    return null;
  }
  say(`"${archive.name}" is ready: add photos, notes, songs and files to it`);
  openArchives(archive.id);
  addToArchive(archive.id, at);
  return archive;
}

// The archives: their covers; or the one open, its things in a grid
function renderArchives() {
  const body = $('arbody');
  body.textContent = '';
  updateArchiveDot();
  const archive = archiveOpen && archives.get(archiveOpen);
  if (!archive) {
    archiveOpen = null;
    $('artitle').textContent = 'Archives';
    const list = archives.list();
    $('arsub').textContent = list.length ? `${list.length} archive${list.length === 1 ? '' : 's'} on this phone` : 'Keep the places you go';
    $('arnew').hidden = false;
    if (!list.length) {
      body.append(el('div', {class: 'archintro'}, el('div', {class: 'big'}, '🗂️'), el('h2', {}, 'Your archives'),
        el('p', {}, 'Keep the photos, videos, songs, notes and documents of a trip or a place, each where it was. Record the way you travel, then play it all back as a collage.')));
    }
    const grid = el('div', {class: 'archgrid'});
    for (const a of list) grid.append(archiveCard(a));
    grid.append(el('button', {type: 'button', class: 'archcard archnew', onclick: () => newArchive()}, el('span', {class: 'hicon'}, icon('plus')), 'New archive'));
    body.append(grid);
    return;
  }
  $('artitle').textContent = archive.name;
  $('arsub').textContent = archiveSummary(archive);
  $('arnew').hidden = true;
  const s = AppArchives.stats(archive);
  const media = archive.items.filter((i) => ['photo', 'video', 'note', 'place'].includes(i.kind));
  body.append(el('div', {class: 'archtools'},
    el('button', {type: 'button', class: 'primary', onclick: () => addToArchive(archive.id)}, icon('plus'), 'Add'),
    media.length ? el('button', {type: 'button', onclick: () => playCollage(archive.id)}, icon('play'), 'Play') : null,
    el('button', {type: 'button', class: archive.recording ? 'on' : '', onclick: () => {
      const on = !archive.recording;
      archives.setRecording(archive.id, on);
      if (on) watchPosition();
      say(on ? `Recording the way you travel into "${archive.name}"` : 'Stopped recording the way');
      renderArchives();
    }}, icon('track'), archive.recording ? 'Recording…' : 'Record the trip'),
    s.places || archive.track.length > 1 ? el('button', {type: 'button', class: archiveShown === archive.id ? 'primary' : '', onclick: () => {
      archiveShown = archiveShown === archive.id ? null : archive.id;
      if (archiveShown) {
        showArchiveOnMap(archive);
        $('archives').hidden = true;
      }
      renderArchives();
      requestDraw();
    }}, icon('map'), archiveShown === archive.id ? 'On the map' : 'Show on the map') : null,
    el('button', {type: 'button', onclick: () => {
      const name = prompt('The archive\'s name:', archive.name);
      if (name) archives.rename(archive.id, name);
      renderArchives();
    }}, icon('note'), 'Rename'),
    el('button', {type: 'button', onclick: () => {
      if (!confirm(`Delete "${archive.name}" and everything in it from this phone?`)) return;
      const gone = archives.remove(archive.id);
      for (const item of gone.items) if (item.file && !archives.list().some((a) => a.items.some((i) => i.file && i.file.id === item.file.id))) AppFiles.remove(item.file.id);
      if (archiveShown === archive.id) archiveShown = null;
      archiveOpen = null;
      renderArchives();
      requestDraw();
    }}, icon('trash'))));
  body.append(el('div', {class: 'archstats'}, el('span', {}, `${new Date(s.from).toLocaleDateString()}${s.to.slice(0, 10) !== s.from.slice(0, 10) ? ` – ${new Date(s.to).toLocaleDateString()}` : ''}`),
    archive.track.length > 1 ? el('span', {}, `🛤 ${formatKm(s.km)} travelled`) : null, s.places ? el('span', {}, `📍 ${s.places} place${s.places === 1 ? '' : 's'}`) : null));
  if (!archive.items.length) body.append(el('p', {class: 'gsys'}, 'Nothing yet: tap Add, or double-tap a place on the map and choose "Add to archive".'));
  const grid = el('div', {class: 'architems'});
  for (const item of archive.items.slice().sort((a, b) => (a.at || '').localeCompare(b.at || ''))) grid.append(itemTile(archive, item));
  body.append(grid);
}

// An archive's card: a collage of its first photos, its name and what it holds
function archiveCard(a) {
  const photos = a.items.filter((i) => i.kind === 'photo' && i.file).slice(0, 4);
  const cover = el('div', {class: `cover${photos.length === 1 ? ' one' : ''}`});
  if (!photos.length) cover.append(el('div', {class: 'empty'}, a.items.length ? '🗂️' : '✨'));
  for (const p of photos) {
    const img = el('img', {alt: ''});
    archiveUrl(p.file).then((u) => {
      img.src = u;
    }, () => null);
    cover.append(img);
  }
  if (a.recording) cover.append(el('span', {class: 'rec'}, '● REC'));
  return el('button', {type: 'button', class: 'archcard', onclick: () => openArchives(a.id)}, cover, el('b', {}, a.name), el('small', {}, archiveSummary(a)));
}

// One thing of an archive, as a square: a photo, a video, a song, a document, a note or a place
function itemTile(archive, item) {
  const tile = el('button', {type: 'button', class: `aitem ${item.kind}`, onclick: () => itemSheet(archive, item)});
  if (item.kind === 'photo' || item.kind === 'video') {
    const media = el(item.kind === 'photo' ? 'img' : 'video', item.kind === 'photo' ? {alt: item.title} : {muted: '', playsinline: '', preload: 'metadata'});
    archiveUrl(item.file).then((u) => {
      media.src = u;
    }, () => tile.append(el('span', {class: 'lbl'}, 'Missing')));
    tile.append(media);
    if (item.kind === 'video') tile.append(el('span', {class: 'badge'}, icon('play')));
  } else if (item.kind === 'note') {
    tile.append(el('span', {}, [item.title, item.text].filter(Boolean).join('\n')));
  } else {
    tile.append(el('span', {class: 'ic'}, icon({audio: 'music', pdf: 'note', file: 'file', place: 'pin'}[item.kind] || 'file')),
      el('span', {class: 'lbl'}, item.title || item.place || (item.file && item.file.name) || ''));
  }
  if (Number.isFinite(item.lat) && item.kind !== 'place') tile.append(el('span', {class: 'badge', style: 'left:6px;right:auto'}, icon('pin')));
  return tile;
}

// One thing, open: shown whole, when and where it was; to the map, or out of the archive
function itemSheet(archive, item) {
  const content = [];
  if (item.kind === 'photo' || item.kind === 'video' || item.kind === 'audio') {
    const media = el(item.kind === 'photo' ? 'img' : item.kind, item.kind === 'photo' ? {alt: item.title, style: 'width:100%;border-radius:20px;display:block'} :
      {controls: '', playsinline: '', style: 'width:100%;border-radius:20px;display:block'});
    archiveUrl(item.file).then((u) => {
      media.src = u;
    }, (error) => say(error.message, 6000));
    content.push(el('div', {style: 'margin-bottom:10px'}, media));
  }
  if (item.kind === 'note' && item.text) content.push(el('p', {style: 'white-space:pre-wrap'}, item.text));
  content.push(el('div', {class: 'kv'}, el('b', {}, 'When'), el('div', {}, new Date(item.at).toLocaleString())));
  if (Number.isFinite(item.lat)) content.push(el('div', {class: 'kv'}, el('b', {}, 'Where'), el('div', {}, item.place || PlusCode.encode(item.lat, item.lon))));
  content.push(el('div', {class: 'buttons'},
    Number.isFinite(item.lat) ? el('button', {class: 'primary', onclick: () => {
      $('info').hidden = true;
      $('archives').hidden = true;
      archiveShown = archive.id;
      goTo(item.lat, item.lon, Math.max(state.zoom, 16));
    }}, icon('map'), 'On the map') : null,
    Number.isFinite(item.lat) ? el('button', {onclick: () => {
      $('info').hidden = true;
      $('archives').hidden = true;
      setDest({lat: item.lat, lon: item.lon, name: item.title || item.place || null});
    }}, icon('navigate'), 'Go there') : null,
    ['pdf', 'file'].includes(item.kind) ? el('button', {onclick: () => archiveUrl(item.file).then((u) => {
      const link = el('a', {href: u, download: item.file.name, target: '_blank'});
      document.body.append(link);
      link.click();
      link.remove();
    }, (error) => say(error.message, 6000))}, icon('dl'), 'Open') : null,
    el('button', {class: 'danger', onclick: () => {
      if (!confirm('Take this out of the archive?')) return;
      const gone = archives.removeItem(archive.id, item.id);
      if (gone && gone.file && !archives.list().some((a) => a.items.some((i) => i.file && i.file.id === gone.file.id))) AppFiles.remove(gone.file.id);
      $('info').hidden = true;
      renderArchives();
      requestDraw();
    }}, icon('trash'))));
  openInfo(item.title || {photo: 'Photo', video: 'Video', audio: 'Song', pdf: 'PDF', file: 'File', note: 'Note', place: 'Place'}[item.kind], ...content);
}

// Adding to an archive: photos (with where they were taken), videos, songs, documents, a note, the sticky notes,
// the place itself. at: {place, where} (a place pinned on the map), else the photo's own GPS, your position, the map's middle
function addToArchive(id, at = null) {
  const archive = archives.get(id);
  if (!archive) return;
  const here = () => (at ? at.place : me ? {lat: me.lat, lon: me.lon} : {lat: state.lat, lon: state.lon});
  const placeName = (p) => {
    let town = null;
    try {
      town = placeIndex.nearestTown ? placeIndex.nearestTown(p) : null;
    } catch (error) {
      town = null;
    }
    return town ? PlusCode.address(p.lat, p.lon, town) : PlusCode.encode(p.lat, p.lon);
  };
  // keeps files on the phone, then in the archive, each where it was taken
  const keep = async (files) => {
    let added = 0;
    for (const file of files) {
      try {
        let where = here();
        let when = null;
        if (/jpe?g$/i.test(file.name) || file.type === 'image/jpeg') {
          // (the photo's own GPS, when the camera wrote it, unless a place was pinned)
          const exif = Exif.read(await file.slice(0, 256 * 1024).arrayBuffer());
          if (!at && Number.isFinite(exif.lat)) where = {lat: exif.lat, lon: exif.lon};
          when = exif.at || null;
        }
        const meta = await AppFiles.put(file);
        archives.add(id, {kind: archiveKind(file), title: file.name.replace(/\.[^.]+$/, ''), file: meta, lat: where.lat, lon: where.lon, place: placeName(where),
          at: when || (file.lastModified ? new Date(file.lastModified).toISOString() : undefined)});
        added++;
      } catch (error) {
        say(`${file.name}: ${error.message}`, 6000);
      }
    }
    if (added) say(`${added} added to "${archive.name}"`);
    renderArchives();
    requestDraw();
  };
  const pick = (accept, camera = false) => () => {
    $('info').hidden = true;
    const input = el('input', {type: 'file', accept});
    input.multiple = !camera;
    if (camera) input.setAttribute('capture', 'environment');
    input.onchange = () => keep([...(input.files || [])]);
    input.click();
  };
  const row = (picture, colour, title, about, fn) => el('div', {class: 'row', style: 'cursor:pointer', onclick: fn},
    el('span', {class: 'hicon', style: `color:${colour}`}, icon(picture)), el('div', {class: 'text'}, title, el('small', {}, about)));
  const note = el('textarea', {rows: '3', placeholder: 'Write a note: what happened here, who you met…', 'aria-label': 'Note',
    style: 'width:100%;min-height:80px;padding:12px 16px;border-radius:20px;border:1px solid var(--line);background:var(--glass-strong);color:var(--text);font:inherit;resize:vertical;outline:0'});
  const mine = notes.list();
  openInfo(`Add to ${archive.name}`,
    el('p', {}, at ? `At ${placeName(at.place)}: what you add is kept there.` : 'Photos keep the place the camera saved; the rest is kept where you are.'),
    row('camera', '#f472b6', 'Take a photo or video', 'With the camera, now', pick('image/*,video/*', true)),
    row('image', '#a78bfa', 'Photos & videos', 'From the gallery', pick('image/*,video/*')),
    row('music', '#fbbf24', 'Songs & sounds', 'Music, recordings, voice notes', pick('audio/*')),
    row('file', '#818cf8', 'Documents & PDFs', 'Tickets, maps, anything', pick('*/*')),
    row('pin', '#34d399', 'This place', 'Keep the spot itself', () => {
      const p = here();
      archives.add(id, {kind: 'place', title: placeName(p), lat: p.lat, lon: p.lon, place: placeName(p)});
      $('info').hidden = true;
      say('Place added');
      renderArchives();
      requestDraw();
    }),
    mine.length ? row('note', '#fde68a', `Your sticky notes (${mine.length})`, 'Copy one of your notes in', () => {
      openInfo('Your sticky notes', ...mine.map((n) => el('div', {class: 'row', style: 'cursor:pointer', onclick: () => {
        archives.add(id, {kind: 'note', title: n.title, text: n.text, lat: n.lat, lon: n.lon, place: placeName(n), at: n.created || undefined});
        say(`"${n.title}" added`);
        $('info').hidden = true;
        renderArchives();
        requestDraw();
      }}, el('span', {class: 'hicon'}, n.mark || '📍'), el('div', {class: 'text'}, n.title, el('small', {}, n.text || PlusCode.encode(n.lat, n.lon))))));
    }) : null,
    el('h4', {}, icon('note'), 'Write a note'), note,
    el('div', {class: 'buttons'}, el('button', {class: 'primary', onclick: () => {
      const text = note.value.trim();
      if (!text) return say('Write something first');
      const p = here();
      const [title, ...rest] = text.split('\n');
      archives.add(id, {kind: 'note', title, text: rest.join('\n').trim(), lat: p.lat, lon: p.lon, place: placeName(p)});
      $('info').hidden = true;
      say('Note added');
      renderArchives();
      requestDraw();
    }}, icon('plus'), 'Add the note')));
}

// From a place pinned on the map: a new archive, or one of those already made
function archivePlace(place) {
  const at = {place, where: 'at the place pinned'};
  const list = archives.list();
  openInfo('Archive this place',
    el('div', {class: 'row', style: 'cursor:pointer', onclick: () => {
      $('info').hidden = true;
      newArchive(at);
    }}, el('span', {class: 'hicon'}, icon('plus')), el('div', {class: 'text'}, 'Create new archive', el('small', {}, 'A trip, a place, a time'))),
    list.length ? el('h4', {}, icon('album'), 'Add to archive') : el('p', {}, 'You have no archive yet.'),
    ...list.map((a) => el('div', {class: 'row', style: 'cursor:pointer', onclick: () => {
      $('info').hidden = true;
      openArchives(a.id);
      addToArchive(a.id, at);
    }}, el('span', {class: 'hicon'}, a.recording ? '⏺' : '🗂️'), el('div', {class: 'text'}, a.name, el('small', {}, archiveSummary(a))))));
}

// The dot on the Archives chip while an archive records the way
function updateArchiveDot() {
  $('archivesrec').hidden = !archives.recording();
}

// Moves the map to show an archive's places and track
function showArchiveOnMap(archive) {
  const points = archive.items.filter((i) => Number.isFinite(i.lat)).map((i) => [i.lat, i.lon]).concat(archive.track.map((p) => [p[0], p[1]]));
  if (!points.length) return;
  const lats = points.map((p) => p[0]);
  const lons = points.map((p) => p[1]);
  const span = Math.max(Math.max(...lats) - Math.min(...lats), (Math.max(...lons) - Math.min(...lons)) / 2, 0.002);
  goTo((Math.min(...lats) + Math.max(...lats)) / 2, (Math.min(...lons) + Math.max(...lons)) / 2, Math.max(2, Math.min(17, Math.log2(180 / span) - 1)));
}

// The archive shown: its things where they were (their photos small, framed in amber), on the map
function archiveMarks(place, toScreen, box) {
  archiveSpots = [];
  const archive = archiveShown && archives.get(archiveShown);
  if (!archive) return;
  for (const item of archive.items) {
    if (!Number.isFinite(item.lat)) continue;
    const [x, y] = toScreen(item);
    if (x < -50 || y < -60 || x > box.width + 50 || y > box.height + 20) continue;
    place(`a|${archive.id}|${item.id}`, () => {
      const faceBox = el('span', {class: 'aface'}, {photo: '📷', video: '🎬', audio: '🎵', pdf: '📄', file: '📎', note: '📝', place: '📍'}[item.kind] || '📍');
      if (item.kind === 'photo') {
        archiveUrl(item.file).then((u) => {
          faceBox.textContent = '';
          faceBox.append(el('img', {src: u, alt: ''}));
        }, () => null);
      }
      return el('div', {class: 'mark amark'}, faceBox, el('i', {class: 'astem'}), el('i', {class: 'adot'}));
    }, x, y);
    archiveSpots.push({archive, item, x: x - 22, y: y - 48, w: 44, h: 52});
  }
}

// The archive thing drawn at a point of the screen, or null
function archiveAt(at) {
  const box = $('map').getBoundingClientRect();
  const x = at.x - box.left;
  const y = at.y - box.top;
  return archiveSpots.slice().reverse().find((s) => x >= s.x && x <= s.x + s.w && y >= s.y && y <= s.y + s.h) || null;
}

// The way travelled of the archive shown: amber, dashed
function drawArchiveTrack(ctx, toScreen) {
  const archive = archiveShown && archives.get(archiveShown);
  if (!archive || archive.track.length < 2) return;
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.setLineDash([8, 6]);
  for (const [width, colour] of [[7, 'rgba(0, 0, 0, 0.45)'], [4, '#f59e0b']]) {
    ctx.lineWidth = width;
    ctx.strokeStyle = colour;
    ctx.beginPath();
    archive.track.forEach(([lat, lon], i) => {
      const [px, py] = toScreen({lat, lon});
      if (i) ctx.lineTo(px, py);
      else ctx.moveTo(px, py);
    });
    ctx.stroke();
  }
  ctx.restore();
}

// ---- an archive played as a collage: its photos and videos a few at a time, moving slowly, with its notes and places
// between them and its first song playing ----

let collage = null;
function playCollage(id) {
  const archive = archives.get(id);
  if (!archive) return;
  const items = archive.items.slice().sort((a, b) => (a.at || '').localeCompare(b.at || ''));
  // the slides: photos and videos in groups of 3, 1, 2 (then again); a note or a place on its own
  const slides = [];
  let group = [];
  const sizes = [3, 1, 2];
  const flush = () => {
    if (group.length) slides.push({media: group});
    group = [];
  };
  for (const item of items) {
    if (item.kind === 'photo' || item.kind === 'video') {
      group.push(item);
      if (group.length >= sizes[slides.length % sizes.length]) flush();
    } else if (item.kind === 'note' || item.kind === 'place') {
      flush();
      slides.push({text: item});
    }
  }
  flush();
  if (!slides.length) return say('Add photos, videos or notes to play the archive');
  const song = items.find((i) => i.kind === 'audio');
  const music = el('audio', {loop: ''});
  if (song) archiveUrl(song.file).then((u) => {
    music.src = u;
    music.play().catch(() => null);
  }, () => null);
  collage = {archive, slides, at: -1, timer: null, paused: false, music, muted: !song};
  $('cmusic').hidden = !song;
  $('cmusic').classList.remove('off');
  $('cbars').textContent = '';
  for (let i = 0; i < slides.length; i++) $('cbars').append(el('i', {}, el('b')));
  $('collage').hidden = false;
  $('collage').classList.remove('paused');
  showSlide(0);
}

function showSlide(n) {
  const c = collage;
  if (!c) return;
  if (n >= c.slides.length) return closeCollage();
  c.at = Math.max(0, n);
  clearTimeout(c.timer);
  const slide = c.slides[c.at];
  const old = $('cstage').firstChild;
  if (old) {
    old.classList.add('out');
    setTimeout(() => old.remove(), 800);
  }
  let node;
  let first;
  if (slide.text) {
    first = slide.text;
    node = el('div', {class: 'cslide n1'}, el('div', {class: 'ctile2 ctext'}, el('div', {}, slide.text.kind === 'place' ? `📍 ${slide.text.title}` : slide.text.title,
      slide.text.text ? el('small', {}, slide.text.text) : null)));
  } else {
    first = slide.media[0];
    node = el('div', {class: `cslide n${slide.media.length}`}, ...slide.media.map((item) => {
      const media = el(item.kind === 'photo' ? 'img' : 'video', item.kind === 'photo' ? {alt: ''} : {muted: '', autoplay: '', playsinline: '', loop: ''});
      archiveUrl(item.file).then((u) => {
        media.src = u;
      }, () => null);
      return el('div', {class: 'ctile2'}, media);
    }));
  }
  $('cstage').append(node);
  $('cplace').textContent = first.place || (Number.isFinite(first.lat) ? PlusCode.encode(first.lat, first.lon) : c.archive.name);
  $('cwhen').textContent = new Date(first.at).toLocaleDateString(undefined, {weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'});
  const seconds = slide.text ? 4 : 3 + slide.media.length * 1.5;
  [...$('cbars').children].forEach((bar, i) => {
    bar.className = i < c.at ? 'done' : i === c.at ? 'now' : '';
    bar.style.setProperty('--t', `${seconds}s`);
    // (the bar's animation starts again)
    const b = bar.firstChild;
    b.style.animation = 'none';
    void b.offsetWidth;
    b.style.animation = '';
  });
  if (!c.paused) c.timer = setTimeout(() => showSlide(c.at + 1), seconds * 1000);
}

function closeCollage() {
  if (!collage) return;
  clearTimeout(collage.timer);
  collage.music.pause();
  collage = null;
  $('collage').hidden = true;
  $('cstage').textContent = '';
}
$('cclose').onclick = () => closeCollage();
$('cnext').onclick = () => collage && showSlide(collage.at + 1);
$('cprev').onclick = () => collage && showSlide(collage.at - 1);
$('cplay').onclick = () => {
  if (!collage) return;
  collage.paused = !collage.paused;
  $('collage').classList.toggle('paused', collage.paused);
  $('cplay').textContent = '';
  $('cplay').append(icon(collage.paused ? 'play' : 'pause'));
  if (collage.paused) {
    clearTimeout(collage.timer);
    collage.music.pause();
  } else {
    if (!collage.muted) collage.music.play().catch(() => null);
    showSlide(collage.at + 1);
  }
};
$('cmusic').onclick = () => {
  if (!collage) return;
  collage.muted = !collage.muted;
  $('cmusic').classList.toggle('off', collage.muted);
  if (collage.muted) collage.music.pause();
  else collage.music.play().catch(() => null);
};

// ---- drop-down lists, in the glass look: a list that opens under its button, inside the app's screen, at a
// moderate size (the browser's own list can open outside it), with a search box when it is long ----

// Gives a <select> a glass button and list in its place (it stays, hidden, for its value and its change)
function glassSelect(select) {
  if (select.dataset.glass) return;
  select.dataset.glass = '1';
  const button = el('button', {type: 'button', class: 'selectbtn', 'aria-haspopup': 'listbox', 'aria-label': select.getAttribute('aria-label') || ''});
  const label = el('span');
  button.append(label, icon('down'));
  const show = () => {
    const option = select.options[select.selectedIndex];
    label.textContent = option ? option.textContent : '';
  };
  show();
  select.addEventListener('change', show);
  // (a value set from code)
  new MutationObserver(show).observe(select, {childList: true, subtree: true, attributes: true});
  button.onclick = (e) => {
    e.stopPropagation();
    openPicker(select, button);
  };
  select.style.display = 'none';
  select.after(button);
}

// The list of a drop-down, under (or over) its button, never wider or taller than the screen allows
function openPicker(select, button) {
  closePicker();
  const box = button.getBoundingClientRect();
  const options = [...select.options].filter((o) => !o.hidden);
  const list = el('div', {class: 'picklist', role: 'listbox'});
  const fill = (words = '') => {
    const q = words.trim().toLowerCase();
    list.textContent = '';
    for (const option of options.filter((o) => !q || o.textContent.toLowerCase().includes(q))) {
      const chosen = option.value === select.value;
      list.append(el('button', {type: 'button', role: 'option', class: chosen ? 'sel' : '', 'aria-selected': String(chosen), onclick: () => {
        select.value = option.value;
        select.dispatchEvent(new Event('change', {bubbles: true}));
        closePicker();
      }}, el('span', {}, option.textContent), chosen ? icon('check') : null));
    }
    if (!list.children.length) list.append(el('small', {}, 'Nothing matches'));
  };
  const panel = el('div', {class: 'pickpanel glass'});
  if (options.length > 10) {
    const search = el('input', {type: 'search', placeholder: 'Search', 'aria-label': 'Search the list'});
    search.oninput = () => fill(search.value);
    panel.append(search);
    setTimeout(() => search.focus(), 50);
  }
  fill();
  panel.append(list);
  const layer = el('div', {id: 'picker', onclick: (e) => {
    if (e.target === layer) closePicker();
  }}, panel);
  document.body.append(layer);
  // its place: as wide as the button (or a little more), under it if there is room, else over it
  const W = window.innerWidth;
  const H = window.innerHeight;
  const width = Math.min(W - 24, Math.max(box.width, 240));
  const below = H - box.bottom - 12;
  const above = box.top - 12;
  const height = Math.min(Math.max(below, above), Math.max(200, H * 0.5), 380);
  panel.style.width = `${width}px`;
  panel.style.left = `${Math.max(12, Math.min(W - width - 12, box.right - width))}px`;
  panel.style.maxHeight = `${height}px`;
  if (panel.querySelector('input')) {
    // a list to search: the keyboard comes up for it, so it stands at the top of the screen, as tall as the room
    // above the keyboard leaves (the country codes)
    panel.style.left = '12px';
    panel.style.width = `${W - 24}px`;
    panel.style.top = 'calc(12px + env(safe-area-inset-top))';
    const fitList = () => {
      const room = (window.visualViewport ? window.visualViewport.height : window.innerHeight) - 24;
      panel.style.maxHeight = `${Math.max(160, room)}px`;
    };
    fitList();
    if (window.visualViewport) window.visualViewport.addEventListener('resize', fitList);
    layer.fit = fitList;
  } else if (below >= Math.min(height, 260) || below >= above) panel.style.top = `${box.bottom + 6}px`;
  else panel.style.bottom = `${H - box.top + 6}px`;
  const chosen = list.querySelector('.sel');
  if (chosen) chosen.scrollIntoView({block: 'center'});
}

function closePicker() {
  const layer = document.getElementById('picker');
  if (!layer) return;
  if (layer.fit && window.visualViewport) window.visualViewport.removeEventListener('resize', layer.fit);
  layer.remove();
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closePicker();
});
// the drop-downs of the panels, sheets and groups, as they come
for (const id of ['panelbody', 'infobody', 'layersbody', 'grbody', 'grpanel']) {
  new MutationObserver(() => {
    for (const select of $(id).querySelectorAll('select:not([data-glass])')) glassSelect(select);
  }).observe($(id), {childList: true, subtree: true});
}

// ---- remembered between visits ----

// The map's state from last time
function loadState() {
  try {
    const saved = JSON.parse(localStorage.getItem('map-state') || '{}');
    return saved && typeof saved === 'object' ? saved : {};
  } catch (error) {
    return {};
  }
}

let saveTimer = null;
// Saves the map's state a moment later
function saveState() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      localStorage.setItem('map-state', JSON.stringify(state));
    } catch (error) {
      void 0;
    }
  }, 500);
}

// ---- start ----

if (isLight() || state.theme === 'amber') applyColours();

// ?local tests run without it unless ?sw asks for it
if ('serviceWorker' in navigator && (!local || params.has('sw'))) {
  navigator.serviceWorker.register('sw.js').catch(() => null);
}

// the browser releases the wake lock when the app is hidden
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  requestDraw();
  if (nav) {
    wakeLock = null;
    keepScreenOn(true);
  }
});

placeIndex.open();
layers.restoreSaved();
if (debug) {
  window.app = {state, notes, track, layers, placeIndex, tileSource, renderer, overlays, reports, places, mapEdits, netStatus: Net.status, netBytes: () => Net.meter.sessionBytes(), showNote: (note) => showNote(note), noteSpots: () => noteSpots, openSide: (open) => openSide(open), exploreAt: (at) => exploreAt(at), startExplore: () => startExplore(),
    attach: (file) => {
      composing.files.push(file);
      renderAttachments();
      composerReady();
    }, share: (...args) => share(...args), groups: groupLink, GroupLink, calls, archives, openArchives: (id) => openArchives(id), archiveSpots: () => archiveSpots, playCollage: (id) => playCollage(id), openGroups: (id) => openGroups(id), personSpots: () => personSpots};
  Object.defineProperty(window.app, 'nav', {get: () => nav});
  Object.defineProperty(window.app, 'dest', {get: () => dest});
  Object.defineProperty(window.app, 'startPin', {get: () => startPin});
  Object.defineProperty(window.app, 'me', {get: () => me});
  Object.defineProperty(window.app, 'debug', {get: () => debug});
}
// retried every 15 s while unreachable, e.g. a first start offline
function startSources() {
  Promise.all([tileSource.init(), sharpSource.init()]).then(() => requestDraw(), (error) => {
    say(`${error.message} - trying again`, 14000);
    setTimeout(startSources, 15000);
  });
}
startSources();
updateBar();
welcome();
groupLink.connectAll();
joinFromLink();
