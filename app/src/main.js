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
const brightStyle = require('../../styles/bright.json');
const Terrain3D = require('../../src/Terrain3D');
const Router = require('../../src/Router');
const Navigator = require('../../src/Navigator');
const Guidance = require('../../src/Guidance');
const AppPlaceIndex = require('./AppPlaceIndex');
const {makeLayers} = require('./AppLayers');
const AppNotes = require('./AppNotes');
const AppTrack = require('./AppTrack');
const Gpx = require('../../src/Gpx');
const Net = require('../../src/Net');
const AppFiles = require('./AppFiles');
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
const MIN_ZOOM = 1;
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
const DEFAULTS = {lat: 5.6037, lon: -0.187, zoom: 12, view: 'map', look: 'terminal', heading: 0, photo: false, mode: 'car', voice: true,
  prefer: 'fastest', language: 'en', theme: 'dark', saver: false, side: false, labels: 'balanced', voiceName: '', names: 'en'};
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
  if (['dark', 'light', 'auto'].includes(s.theme)) out.theme = s.theme;
  if (NAME_LANGUAGES.some(([code]) => code === s.names)) out.names = s.names;
  // (settings kept before themes: day colours on or off)
  else if (typeof s.day === 'boolean') out.theme = s.day ? 'light' : 'dark';
  if (typeof s.saver === 'boolean') out.saver = s.saver;
  if (typeof s.side === 'boolean') out.side = s.side;
  if (['few', 'balanced', 'all'].includes(s.labels)) out.labels = s.labels;
  if (typeof s.voiceName === 'string') out.voiceName = s.voiceName.slice(0, 200);
  if (typeof s.photo === 'boolean') out.photo = s.photo;
  if (typeof s.voice === 'boolean') out.voice = s.voice;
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
  drawStickyNotes(ctx, toScreen, box);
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
  ctx.fillStyle = '#4285f4';
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(x, y, 8, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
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
  const {svg} = await SvgMap.render(sharpNow, {center: {lat: state.lat, lon: state.lon}, zoom: state.zoom + 2, width, height, markers: markers(), overlays: overlays(), style: brightStyle});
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
  const code = PlusCode.encode(state.lat, state.lon);
  const loading = (state.look === 'sharp' && state.view === 'map' ? sharpSource.pending() : state.view === '3d' ? 0 : tileSource.pending()) +
    (state.view === 'map' ? 0 : pictures.pendingPictures());
  const credits = [];
  if (state.view === 'satellite' || state.view === 'hybrid' || (state.view === '3d' && state.photo)) credits.push('Imagery: Esri, Maxar, Earthstar Geographics');
  if (state.view === 'relief' || state.view === '3d') credits.push('Terrain: Mapzen/AWS');
  if (state.view !== '3d' && state.view !== 'satellite') credits.push(MAP_CREDIT);
  // (for the tests: what loads, kept on the credits button)
  if (debug) $('credits').dataset.debug = JSON.stringify(Object.assign({}, debug, {cached: tileSource.cache.size, loading: tileSource.loading.size, failed: tileSource.failed.size, queue: tileSource.queue.length, template: tileSource.template}));
  currentCredits = credits;
  $('where').textContent = code;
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
  $('trackbtn').classList.toggle('recording', track.recording);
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
    } else {
      askPin(placeAt(at), at);
    }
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
      $('locate').onclick();
    }}, icon('locate'), 'Try again')));
}

// asked for the first time ◎ is pressed
let watching = false;
// Follows the phone's position, asking for it the first time
$('locate').onclick = () => {
  if (!('geolocation' in navigator)) return say('This browser gives no position');
  follow = true;
  if (me) {
    state.lat = me.lat;
    state.lon = me.lon;
    state.zoom = Math.max(state.zoom, 15);
    requestDraw();
  } else {
    say('Finding your position…', 10000);
  }
  if (watching) return;
  watching = true;
  navigator.geolocation.watchPosition((pos) => {
    const first = !me;
    const before = me;
    me = {lat: pos.coords.latitude, lon: pos.coords.longitude, accuracy: pos.coords.accuracy,
      speed: Number.isFinite(pos.coords.speed) ? pos.coords.speed * 3.6 : undefined};
    // the heading: the phone's while moving, else the way from the last position 8 m or more away
    if (Number.isFinite(pos.coords.heading) && me.speed >= 3) me.heading = pos.coords.heading;
    else if (before && distanceKm(before, me) >= 0.008) me.heading = utils.bearing(before, me);
    else if (before) me.heading = before.heading;
    track.add({lat: me.lat, lon: me.lon, altitude: pos.coords.altitude === null ? undefined : pos.coords.altitude, time: new Date(pos.timestamp || Date.now()).toISOString()});
    if (follow) {
      state.lat = me.lat;
      state.lon = me.lon;
      if (first) state.zoom = Math.max(state.zoom, 15);
    }
    if (first) say(`Found you (within ${Math.round(me.accuracy)} m)`);
    // (a route from a pinned start is a plan to look at, not navigation from here)
    if (nav && !startPin) {
      if (first) follow = true;
      nav.update(me);
      guide();
      updateNav();
    }
    if (dest) updateDest();
    requestDraw();
  }, (error) => {
    // only a refused permission stops watching; a lost signal keeps the last position
    if (error.code === 1) {
      watching = false;
      follow = false;
      locationHelp();
    } else {
      say(me ? 'GPS signal lost: showing the last position' : 'No position yet (is location on?)', 5000);
    }
  }, {enableHighAccuracy: true, maximumAge: 5000});
};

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
      if ($('query').value.trim() !== text || !online.length) return;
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
  }}, icon(picture), el('span', {}, el('b', {}, name), el('small', {}, place ? formatKm(distanceKm({lat: state.lat, lon: state.lon}, place)) : 'Set address')));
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

// Places of the world matching a text, from Photon (OpenStreetMap's data, by Komoot): the nearest to the map
// first. [] offline, in the tests (?local) or when it can't be reached.
let onlineAsked = 0;
async function searchOnline(text) {
  if (local || isOffline()) return [];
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
  // a trip being looked at is planned again for the new way of travelling
  if (previewing && dest) startRoute();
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
    say('Where from? Press ◎ to start from your position, or move the map, press and hold the start, and choose "Start here".', 9000);
    return;
  }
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
    routeOptions: () => ({prefer: state.prefer, avoid: reports.avoid(mode), roads: mapEdits.roads(), alternatives: 2}),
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

// Start: navigation along the way chosen (from your position: ◎ is asked for when it isn't known)
function startNavigation() {
  previewing = false;
  if (me) follow = true;
  else if (!startPin && !watching) $('locate').onclick();
  keepScreenOn(true);
  if (guidance) guidance.said.clear();
  guide();
  updateNav();
  updateDest();
  requestDraw();
}

// Ends the route and navigation
function stopRoute() {
  startPin = null;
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
  const rows = weather && weather.on && weather.details ? weather.details() : [];
  card.textContent = '';
  card.append(...rows.map(([label, text]) => (label ? el('div', {class: 'kv'}, el('b', {}, label), el('div', {}, text)) : el('p', {}, text))),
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
  const code = PlusCode.encode(state.lat, state.lon);
  let town = null;
  try {
    town = placeIndex.nearestTown ? placeIndex.nearestTown({lat: state.lat, lon: state.lon}) : null;
  } catch (error) {
    town = null;
  }
  const short = town ? PlusCode.address(state.lat, state.lon, town) : null;
  const copy = (text) => {
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(() => say('Copied'), () => say(text, 8000));
    else say(text, 8000);
  };
  openInfo('This spot',
    el('div', {class: 'big'}, short || code),
    el('p', {}, `${short ? `${code} · ` : ''}${state.lat.toFixed(5)}, ${state.lon.toFixed(5)} - the middle of the map`),
    el('div', {class: 'buttons'},
      el('button', {class: 'primary', onclick: () => copy(short || code)}, icon('copy'), 'Copy'),
      el('button', {onclick: () => {
        const text = `${short || code}\nhttps://www.openstreetmap.org/?mlat=${state.lat.toFixed(5)}&mlon=${state.lon.toFixed(5)}#map=17/${state.lat.toFixed(5)}/${state.lon.toFixed(5)}`;
        if (navigator.share) navigator.share({text}).catch(() => null);
        else copy(text);
      }}, icon('share'), 'Share'),
      el('button', {onclick: () => {
        $('info').hidden = true;
        setDest({lat: state.lat, lon: state.lon, name: short || code});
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
    const box = el('section', {id: `sec-${id}`}, el('h3', {}, icon(picture), title));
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
  guideSection(section('guide', 'info', 'How to use Dotpath'));
  offlineSection(section('offline', 'dl', 'Offline maps'));
  renderShare(section('share', 'share', 'Share and SOS'));
  savedSection(section('saved', 'note', 'Saved on this phone'));
  filesSection(section('files', 'folder', 'Files'));
  const about = section('about', 'info', 'About');
  about.append(el('p', {style: 'color:var(--text);font-weight:650;font-size:15px'}, ABOUT_DOTPATH),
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
  ['layers', 'Change the map', 'The layers button: map, satellite, hybrid or relief, dots or sharp, and live layers such as the weather.'],
];

// The guide, as rows
function guideSection(body) {
  for (const [picture, what, how] of GUIDE) {
    body.append(el('div', {class: 'row'}, el('div', {class: 'badge', style: 'width:36px;height:36px;border-radius:50%;display:grid;place-items:center;flex:none;background:var(--hover);color:var(--accent)'}, icon(picture)),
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
  openInfo('Welcome to Dotpath', body, el('p', {}, 'This guide stays in Settings (the gear), under "How to use Dotpath".'),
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
        if (!watching) $('locate').onclick();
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
function isOffline() {
  if (navigator.onLine === false) return true;
  return Net.status.lastFail > Net.status.lastOk && Date.now() - Net.status.lastFail < 30000;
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
  return segment([['dark', 'Dark', 'moon'], ['light', 'Light', 'sun'], ['auto', 'Auto', 'auto']], state.theme, (value) => {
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
  document.body.classList.toggle('day', light);
  renderer.setStyle(light ? brightStyle : darkStyle);
  const meta = document.querySelector('meta[name=theme-color]');
  if (meta) meta.setAttribute('content', light ? '#eef1ec' : '#0a0f0d');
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
const EMOJIS = '😀 😂 🥰 😍 😎 🤩 😢 😮 🙏 👍 👏 💪 🎉 ❤️ 💛 💚 💙 🔥 ⭐ ✨ 📍 🏠 🏫 🏥 ⛪ 🕌 🛒 🍲 ☕ 🍺 🚗 🚌 🏍️ 🚲 🚶 ✈️ 🌳 🌊 ⛰️ 🌅 📷 🎵 📚 💼 ⚠️ 🚧 ✅ ❌'.split(' ');

// Opens the composer: a new note at the pin, your position or the middle, or more for a note
function openComposer(note) {
  const {place, where} = notePlace();
  composing = {note, place: note || place, files: [], recorder: null};
  $('composetitle').textContent = note ? note.title : 'New note';
  $('composewhere').textContent = note ? 'Add words, photos, videos, songs or files to it' : `${where.replace(/^at /, 'At ').replace(/^in /, 'In ')} - its first line is its title`;
  $('notetext').value = note ? '' : '';
  $('notetext').placeholder = note ? 'Add to the note…' : 'Write a note…';
  $('attachmenu').hidden = true;
  $('emojis').hidden = true;
  $('attachbtn').classList.remove('open');
  renderAttachments();
  composerReady();
  $('composer').hidden = false;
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

// The send button: on when there is something to keep
function composerReady() {
  $('savenote').disabled = !composing || (!$('notetext').value.trim() && !composing.files.length);
  // (the box grows with the text)
  const box = $('notetext');
  box.style.height = 'auto';
  box.style.height = `${box.scrollHeight}px`;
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
$('composer').addEventListener('click', (e) => {
  if (e.target === $('composer')) closeComposer();
});
$('notetext').addEventListener('input', composerReady);
$('attachbtn').onclick = () => {
  $('attachmenu').hidden = !$('attachmenu').hidden;
  $('attachbtn').classList.toggle('open', !$('attachmenu').hidden);
  $('emojis').hidden = true;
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
      notes.update(now.note.id, {text: [now.note.text, text].filter(Boolean).join('\n'), files: [...(now.note.files || []), ...kept]});
      say(`Added to "${now.note.title}"`);
    } else {
      const title = lines[0] || (kept[0] ? kept[0].name : 'Note');
      notes.add({lat: now.place.lat, lon: now.place.lon, title, text: lines.slice(1).join('\n').trim(), files: kept});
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
  card.append(el('div', {class: 'title'}, note.title), note.text ? el('div', {class: 'text'}, note.text) : null,
    el('div', {class: 'meta'}, `${PlusCode.encode(note.lat, note.lon)}${note.created ? ` · ${new Date(note.created).toLocaleDateString()}` : ''}`), media,
    el('div', {class: 'actions'},
      el('button', {onclick: () => openComposer(note)}, icon('clip'), 'Add'),
      el('button', {onclick: () => {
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

// where the sticky notes were drawn: [{note, x, y, w, h}], for taps
let noteSpots = [];

// Draws the notes on the map as little sticky notes, their title on them
function drawStickyNotes(ctx, toScreen, box) {
  noteSpots = [];
  const mine = notes.list();
  if (!mine.length) return;
  ctx.save();
  ctx.font = '600 11px system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  for (const note of mine) {
    const [x, y] = toScreen(note);
    if (x < -100 || y < -60 || x > box.width + 20 || y > box.height + 60) continue;
    const clip = attachedCount(note) ? ' 📎' : '';
    let title = note.title;
    while (title.length > 1 && ctx.measureText(title + clip).width > 96) title = title.slice(0, -1);
    if (title !== note.title) title = `${title.trimEnd()}…`;
    const w = Math.max(30, ctx.measureText(title + clip).width + 16);
    const h = 26;
    // (the note's corner on the place)
    const left = x - 4;
    const top = y - h - 6;
    ctx.save();
    ctx.translate(left, top);
    ctx.rotate(-0.05);
    ctx.shadowColor = 'rgba(0, 0, 0, 0.35)';
    ctx.shadowBlur = 6;
    ctx.shadowOffsetY = 2;
    ctx.fillStyle = '#fde68a';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(w, 0);
    ctx.lineTo(w, h - 7);
    ctx.lineTo(w - 7, h);
    ctx.lineTo(0, h);
    ctx.closePath();
    ctx.fill();
    ctx.shadowColor = 'transparent';
    // the folded corner
    ctx.fillStyle = '#f5c84c';
    ctx.beginPath();
    ctx.moveTo(w, h - 7);
    ctx.lineTo(w - 7, h - 7);
    ctx.lineTo(w - 7, h);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#3a2e05';
    ctx.fillText(title + clip, 8, h / 2 + 1);
    ctx.restore();
    // the pin under it
    ctx.fillStyle = '#d97706';
    ctx.beginPath();
    ctx.arc(x, y, 3.5, 0, Math.PI * 2);
    ctx.fill();
    noteSpots.push({note, x: left - 6, y: top - 6, w: w + 12, h: h + 18});
  }
  ctx.restore();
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

if (isLight()) applyColours();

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
    }, share: (...args) => share(...args)};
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
