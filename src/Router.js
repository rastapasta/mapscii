// Offline routing on the map tiles' road lines. No turn restrictions or traffic, so routes are estimates.
'use strict';
const fs = require('fs');
const path = require('path');
const utils = require('./utils');
const Gpx = require('./Gpx');
const Styler = require('./Styler');
const Categories = require('./Categories');

// km/h by road class; null: not allowed
const SPEEDS = {
  car: {motorway: 90, trunk: 70, primary: 55, secondary: 45, tertiary: 40, street: 25, service: 15, path: null, oneway: true},
  // town main roads have pavements and cycle lanes; only motorways are out
  bike: {motorway: null, trunk: 16, primary: 18, secondary: 18, tertiary: 18, street: 16, service: 14, path: 12},
  foot: {motorway: null, trunk: 4.5, primary: 4.5, secondary: 4.5, tertiary: 4.5, street: 4.5, service: 4.5, path: 4.5},
  // motorcycles (and motorcycle taxis) also take tracks and paths, slowly; in town they pass the queues of cars
  moto: {motorway: 80, trunk: 60, primary: 52, secondary: 45, tertiary: 40, street: 30, service: 20, path: 10, oneway: true},
};
const MODES = {car: 'car', bike: 'bike', foot: 'foot', moto: 'moto', motorcycle: 'moto', motorbike: 'moto', okada: 'moto', walk: 'foot', bicycle: 'bike'};

// what a landmark of a category is called in directions ("at Total filling station")
const LANDMARK_NOUNS = {fuel: 'filling station', pharmacy: 'pharmacy', bank: 'bank', hospital: 'hospital', market: 'market',
  food: 'restaurant', lodging: 'hotel', police: 'police station', school: 'school', worship: 'place of worship',
  transport: 'station', post: 'post office', toilets: 'toilets'};
// the landmarks people see best come first when two are as close
const LANDMARK_ORDER = ['fuel', 'market', 'bank', 'hospital', 'pharmacy', 'worship', 'police', 'transport', 'school', 'lodging', 'food', 'post'];

// A feature's road class, by its style id, or null if it isn't a road
function roadClass(feature) {
  const id = (feature.style && feature.style.id) || '';
  if (/rail|ferry|aeroway|runway|taxiway/.test(id)) return null;
  if (/motorway/.test(id) && !/link/.test(id)) return 'motorway';
  if (/trunk|primary/.test(id)) return /trunk/.test(id) ? 'trunk' : 'primary';
  if (/secondary|tertiary/.test(id)) return 'secondary';
  if (/path|pedestrian|footway|cycleway|steps/.test(id)) return 'path';
  if (/service|track/.test(id)) return 'service';
  return 'street';
}

class Router {
  constructor(tileSource) {
    this.tileSource = tileSource;
    if (!tileSource.styler) {
      tileSource.useStyler(new Styler(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'styles', 'bright.json'), 'utf8'))));
    }
  }

  // street level for short trips, main roads only for long ones
  static zoomFor(km) {
    return km < 12 ? 14 : km < 35 ? 13 : km < 100 ? 12 : km < 300 ? 10 : km < 800 ? 8 : 6;
  }

  // The tiles around a trip through all the places at zoom z: [{z, x, y}]
  static tilesAround(places, z) {
    const north = Math.max(...places.map((p) => p.lat));
    const south = Math.min(...places.map((p) => p.lat));
    const west = Math.min(...places.map((p) => p.lon));
    const east = Math.max(...places.map((p) => p.lon));
    return Router.tilesFor({lat: north, lon: west}, {lat: south, lon: east}, z);
  }

  // The tiles around a trip from a to b at zoom z: [{z, x, y}]
  static tilesFor(a, b, z) {
    const margin = Math.max(1, Gpx.length([a, b]) * 0.25);
    const dLat = margin / 111.32;
    const dLon = margin / (111.32 * Math.max(0.05, Math.cos((a.lat + b.lat) / 2 * Math.PI / 180)));
    const nw = utils.ll2tile(Math.min(a.lon, b.lon) - dLon, Math.min(85, Math.max(a.lat, b.lat) + dLat), z);
    const se = utils.ll2tile(Math.max(a.lon, b.lon) + dLon, Math.max(-85, Math.min(a.lat, b.lat) - dLat), z);
    const tiles = [];
    for (let y = Math.floor(nw.y); y <= Math.floor(se.y); y++) {
      for (let x = Math.floor(nw.x); x <= Math.floor(se.x); x++) {
        tiles.push({z, x, y});
      }
    }
    return tiles;
  }

  // options: {mode (car, moto, bike, foot), prefer ('fastest' or 'shortest'), via: [stops], avoid: [{lat, lon, km,
  // blocked, factor}] (blocked ways are left out, others cost factor (default 3) times as much), roads: [{points, class,
  // name}] (roads people added to the map), alternatives (how many more routes),
  // download, maxTiles}. Returns {km, minutes, points, steps, stops, alternatives, tiles, missing, note}
  async route(a, b, {mode = 'car', prefer = 'fastest', via = [], avoid = [], roads = [], alternatives = 0, download = true, maxTiles = 150, onProgress = () => null} = {}) {
    mode = MODES[mode];
    if (!mode) throw new Error('travel by car, moto, bike or foot');
    this.mode = mode;
    const stops = [a, ...via, b];
    const straight = stops.slice(1).reduce((sum, p, i) => sum + Gpx.length([stops[i], p]), 0);
    let z = Math.min(Router.zoomFor(straight), this.tileSource.maxZoom());
    let tiles = Router.tilesAround(stops, z);
    // too many tiles at that zoom (a trip long and wide, or far north): coarser ones, main roads only
    while (tiles.length > maxTiles && z > 6) {
      z--;
      tiles = Router.tilesAround(stops, z);
    }
    if (tiles.length > maxTiles) {
      throw new Error(`that is too far to route (${tiles.length} map tiles; at most ${maxTiles})`);
    }
    // a long trip reads coarse tiles (main roads only): around its stops, the streets too, so it starts and ends
    // on the streets the person is in
    const street = Math.min(14, this.tileSource.maxZoom());
    const near = z < street ? [].concat(...stops.map((p) => Router.tilesFor(p, p, street))) : [];
    const total = tiles.length + near.length;
    const graph = new Graph();
    let missing = 0;
    let done = 0;
    // (a few downloads at once: on a slow link each one waits mostly for the far end)
    const load = async ({z, x, y}) => {
      let tile = null;
      // a tile the server doesn't have is empty land or sea, not a download failure
      let empty = this.tileSource.isEmpty ? this.tileSource.isEmpty(z, x, y) : false;
      try {
        if (!empty && (download || await this._cached(z, x, y))) {
          tile = await this.tileSource.getTile(z, x, y);
        }
      } catch (error) {
        tile = null;
        if (error.status === 404) empty = true;
      }
      if (tile) graph.addTile(z, x, y, tile, SPEEDS[mode]);
      else if (!empty) missing++;
      onProgress(++done, total);
    };
    const loadAll = async (list) => {
      let next = 0;
      const worker = async () => {
        while (next < list.length) await load(list[next++]);
      };
      await Promise.all(Array.from({length: Math.min(6, list.length)}, worker));
    };
    await loadAll(tiles);
    // the roads that touch without sharing a point, joined: coarse tiles simplify more, so their gaps are wider
    graph.weld(Math.min(120, 6 * Math.pow(2, Math.max(0, Math.min(street, 14) - z))));
    if (near.length) {
      const coarse = graph.lat.length;
      // (each tile once: two stops near each other share theirs)
      await loadAll(near.filter((t, i) => near.findIndex((o) => o.x === t.x && o.y === t.y) === i));
      graph.joinLevels(coarse);
    }
    if (roads.length) graph.addLines(roads, SPEEDS[mode]);
    // the roads that touch without sharing a point, joined (see weld)
    graph.weld();
    // every stop on the same connected network: small pieces lead nowhere
    const part = graph.partNear(stops);
    const ends = stops.map((p) => graph.nearest(p, part));
    const far = ends.findIndex((node, i) => node === -1 || Gpx.length([graph.place(node), stops[i]]) > 1.5);
    if (far !== -1) {
      throw new Error(missing === tiles.length ? 'the map tiles for this trip are not here (offline?)' :
        part === -1 ? `no roads connecting ${stops.length > 2 ? 'all the stops' : 'both places'} were found in the map data${missing ? ` (${missing} of its ${tiles.length} tiles are missing)` : ''}` :
          `there is no road near the ${far === 0 ? 'start' : far === stops.length - 1 ? 'destination' : `stop ${far}`} in the map data`);
    }
    // join any road within 150 m: the nearest may be a dead end with a long way round
    const nodes = stops.map((p, i) => graph.connect(p, part, ends[i]));
    const top = Math.max(...Object.values(SPEEDS[mode]).filter((v) => typeof v === 'number'));
    const avoided = graph.avoidance(avoid);
    const options = {byDistance: prefer === 'shortest', penalty: avoided};
    const legs = [];
    for (let i = 0; i + 1 < nodes.length; i++) {
      const found = graph.shortest(nodes[i], nodes[i + 1], top, options);
      if (!found) {
        throw new Error(avoid.length ? 'no way along the roads avoids the reported places' :
          'no way along the roads was found (the roads in the map data may not connect there)');
      }
      legs.push(found.nodes);
    }
    const result = this._result(graph, stops, legs, {tiles: tiles.length, missing, zoom: z, mode, prefer});
    // other routes: the ways of the routes found cost more, so another way is taken where there is one
    result.alternatives = [];
    // (not for a few streets: there, another way is no real choice)
    if (alternatives && stops.length === 2 && result.km >= 1) {
      const used = new Map();
      let path = legs[0];
      // the ways of the routes kept, to tell a new one from each
      const kept = [{nodes: legs[0], km: result.km}];
      for (let n = 0; n < alternatives + 2 && result.alternatives.length < alternatives; n++) {
        for (let i = 1; i < path.length; i++) used.set(`${path[i - 1]}>${path[i]}`, (used.get(`${path[i - 1]}>${path[i]}`) || 1) * 1.6);
        const penalty = (from, edge) => (avoided ? avoided(from, edge) : 1) * (used.get(`${from}>${edge.to}`) || 1);
        const found = graph.shortest(nodes[0], nodes[1], top, {byDistance: prefer === 'shortest', penalty});
        if (!found) break;
        path = found.nodes;
        const other = this._result(graph, stops, [path], {tiles: tiles.length, missing, zoom: z, mode, prefer});
        // only routes that really differ, and aren't much slower
        const tooSimilar = kept.some((r) => !(sharedKm(graph, r.nodes, path) / Math.min(r.km, other.km) < 0.8));
        if (!tooSimilar && other.minutes < result.minutes * 1.5) {
          result.alternatives.push(other);
          kept.push({nodes: path, km: other.km});
        }
      }
    }
    return result;
  }

  // A route's result from its legs (paths of nodes between the stops)
  _result(graph, stops, legs, {tiles, missing, zoom, mode, prefer}) {
    const points = [stops[0]];
    const steps = [];
    let km = 0;
    let hours = 0;
    legs.forEach((leg, i) => {
      const inner = leg.slice(1, -1);
      const legPoints = [stops[i], ...inner.map((n) => graph.place(n)), stops[i + 1]];
      const legKm = Gpx.length(legPoints);
      const legSteps = directions(graph, inner);
      const lead = Gpx.length(legPoints.slice(0, 2));
      for (const step of legSteps) step.at += lead + km;
      if (i + 1 < legs.length) {
        // the leg's arrival is a stop on the way
        legSteps.pop();
        const name = stops[i + 1].name;
        steps.push(...legSteps, {text: `Stop ${i + 1}${name ? `: ${name}` : ''}`, action: `Stop ${i + 1}${name ? `: ${name}` : ''}`, km: 0, at: km + legKm, stop: i + 1});
      } else {
        for (const step of legSteps) if (step.action === 'Arrive') step.at = km + legKm;
        steps.push(...legSteps);
      }
      points.push(...legPoints.slice(1));
      km += legKm;
      hours += graph.hours(leg);
    });
    return {
      km, minutes: hours * 60, points, steps, stops: stops.length - 2, tiles, missing, zoom, mode, prefer,
      note: mode === 'car' || mode === 'moto' ?
        'An estimate from the map\'s roads: it follows the one-way streets the map data marks; turn restrictions and traffic are not known.' :
        'An estimate from the map\'s roads: traffic and closed ways are not known.',
    };
  }

  // Whether a tile is on the computer (in the pack or the disk cache)
  async _cached(z, x, y) {
    const source = this.tileSource;
    if (source.mbtiles) return true;
    if (source.peekTile(z, x, y)) return true;
    try {
      return fs.existsSync(source._persistPath(z, x, y));
    } catch (error) {
      return false;
    }
  }
}

class Graph {
  constructor() {
    this.lat = [];
    this.lon = [];
    this.edges = [];
    this.grid = new Map();
    this.nodeName = new Map();
    this.landmarks = [];
    this.landmarkIds = new Set();
  }

  // The node within ~1.5 m of a place, or -1
  find(lat, lon) {
    const cell = 1.5 / 111320;
    const gx = Math.floor(lat / cell);
    const gy = Math.floor(lon / cell);
    const cos = Math.cos(lat * Math.PI / 180);
    let best = -1;
    let bestD = 2;
    for (let i = -2; i <= 2; i++) {
      for (let j = -2; j <= 2; j++) {
        for (const n of this.grid.get(`${gx + i}:${gy + j}`) || []) {
          const d = Math.hypot(this.lat[n] - lat, (this.lon[n] - lon) * cos) * 111320;
          if (d < bestD) {
            bestD = d;
            best = n;
          }
        }
      }
    }
    return best;
  }

  // A node's {lat, lon}
  place(node) {
    return {lat: this.lat[node], lon: this.lon[node]};
  }

  // reuses a node within ~1.5 m, so lines meeting across tile borders connect
  node(lat, lon) {
    const cell = 1.5 / 111320;
    const gx = Math.floor(lat / cell);
    const gy = Math.floor(lon / cell);
    const cos = Math.cos(lat * Math.PI / 180);
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) {
        for (const n of this.grid.get(`${gx + i}:${gy + j}`) || []) {
          if (Math.hypot(this.lat[n] - lat, (this.lon[n] - lon) * cos) * 111320 < 1.5) return n;
        }
      }
    }
    const n = this.lat.length;
    this.lat.push(lat);
    this.lon.push(lon);
    this.edges.push([]);
    const key = `${gx}:${gy}`;
    if (!this.grid.has(key)) this.grid.set(key, []);
    this.grid.get(key).push(n);
    return n;
  }

  // Adds a tile's roads to the network
  addTile(z, x, y, tile, speeds) {
    const n = Math.pow(2, z);
    const toPlace = (layer) => (p) => {
      const lon = (x + p.x / layer.extent) / n * 360 - 180;
      const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + p.y / layer.extent) / n))) * 180 / Math.PI;
      return [lat, lon];
    };
    const road = tile.layers.road;
    if (road) {
      const place = toPlace(road);
      for (const feature of road.tree.all()) {
        const cls = roadClass(feature);
        const speed = cls && speeds[cls];
        if (!speed || !feature.points || feature.points.length < 2 || Array.isArray(feature.points[0])) continue;
        // one-way only by car
        const oneway = speeds.oneway ? feature.oneway || 0 : 0;
        let previous = null;
        for (const p of feature.points) {
          const [lat, lon] = place(p);
          const node = this.node(lat, lon);
          if (previous !== null && previous !== node) {
            const km = Gpx.length([this.place(previous), this.place(node)]);
            if (oneway !== -1) this.edges[previous].push({to: node, km, speed});
            if (oneway !== 1) this.edges[node].push({to: previous, km, speed});
          }
          previous = node;
        }
      }
    }
    // named places along the way, for directions ("at Total filling station")
    const pois = tile.layers.poi_label;
    if (pois) {
      const place = toPlace(pois);
      for (const feature of pois.tree.all()) {
        if (!feature.label || !feature.category || !feature.points || Array.isArray(feature.points[0])) continue;
        const [lat, lon] = place(feature.points[0]);
        // (tiles overlap at their edges: one landmark once)
        const id = `${feature.label}|${lat.toFixed(4)}|${lon.toFixed(4)}`;
        if (this.landmarkIds.has(id)) continue;
        this.landmarkIds.add(id);
        this.landmarks.push({lat, lon, name: feature.label, category: feature.category});
      }
    }
    // a name line's points lie on its road's points
    const labels = tile.layers.road_label;
    if (labels) {
      const place = toPlace(labels);
      for (const feature of labels.tree.all()) {
        if (!feature.label || !feature.points || Array.isArray(feature.points[0])) continue;
        for (const p of feature.points) {
          const node = this.find(...place(p));
          if (node !== -1 && !this.nodeName.has(node)) this.nodeName.set(node, feature.label);
        }
      }
    }
  }

  // Adds roads given as lines of places ([{points, class, name}], e.g. ones people added), both ways; their ends
  // are joined to the nearest road within 30 m
  addLines(lines, speeds) {
    for (const line of lines) {
      const speed = speeds[line.class] || speeds.street;
      if (!speed || !line.points || line.points.length < 2) continue;
      const nodes = [];
      for (const p of line.points) {
        const before = this.lat.length;
        const node = this.node(p.lat, p.lon);
        nodes.push({node, made: node >= before});
      }
      for (let i = 1; i < nodes.length; i++) {
        const a = nodes[i - 1].node;
        const b = nodes[i].node;
        if (a === b) continue;
        const km = Gpx.length([this.place(a), this.place(b)]);
        this.edges[a].push({to: b, km, speed});
        this.edges[b].push({to: a, km, speed});
        if (line.name) {
          if (!this.nodeName.has(a)) this.nodeName.set(a, line.name);
          if (!this.nodeName.has(b)) this.nodeName.set(b, line.name);
        }
      }
      const own = new Set(nodes.map((n) => n.node));
      for (const end of [nodes[0], nodes[nodes.length - 1]]) {
        if (!end.made) continue;
        const join = this._nearestOnRoad(this.place(end.node), own, 0.03);
        if (join === -1) continue;
        const km = Gpx.length([this.place(end.node), this.place(join)]);
        this.edges[end.node].push({to: join, km, speed});
        this.edges[join].push({to: end.node, km, speed});
      }
    }
    this.partOf = null;
  }

  // The node on a road nearest a place within maxKm (outside the nodes of skip): an existing node, or a new one
  // where the nearest road segment passes, splitting it; -1 if no road is that close
  _nearestOnRoad(place, skip, maxKm) {
    let best = null;
    this.edges.forEach((list, from) => {
      if (skip.has(from)) return;
      for (const edge of list) {
        if (skip.has(edge.to)) continue;
        const a = this.place(from);
        const b = this.place(edge.to);
        const km = segmentKm(a, b, place);
        if (km <= maxKm && (!best || km < best.km)) best = {km, from, edge, a, b};
      }
    });
    if (!best) return -1;
    // where on the segment: near an end, that end; else a new node there, the segment split in two
    const along = Gpx.length([best.a, best.b]);
    const t = along ? Math.max(0, Math.min(1, (Gpx.length([best.a, place]) ** 2 - best.km ** 2) ** 0.5 / along)) : 0;
    if (t * along < 0.005) return best.from;
    if ((1 - t) * along < 0.005) return best.edge.to;
    const node = this.node(best.a.lat + (best.b.lat - best.a.lat) * t, best.a.lon + (best.b.lon - best.a.lon) * t);
    const speed = best.edge.speed;
    const back = this.edges[best.edge.to].some((e) => e.to === best.from);
    // (the new node is on the street it splits, for the directions)
    const name = this.nameOf(best.from, best.edge.to);
    if (name) this.nodeName.set(node, name);
    for (const [x, y] of [[best.from, node], [node, best.edge.to]]) {
      const km = Gpx.length([this.place(x), this.place(y)]);
      this.edges[x].push({to: y, km, speed});
      if (back) this.edges[y].push({to: x, km, speed});
    }
    return node;
  }

  // Joins the streets read at street level (points from firstFine on) to the main roads of the coarse tiles they
  // came with: the same roads drawn twice, simplified differently, so each coarse point is joined to the nearest
  // street point within `metres`
  joinLevels(firstFine, metres = 25) {
    const cell = 0.0003;
    const grid = new Map();
    for (let n = firstFine; n < this.lat.length; n++) {
      if (!this.edges[n].length) continue;
      const key = `${Math.floor(this.lat[n] / cell)}:${Math.floor(this.lon[n] / cell)}`;
      if (!grid.has(key)) grid.set(key, []);
      grid.get(key).push(n);
    }
    let joined = 0;
    for (let c = 0; c < firstFine; c++) {
      if (!this.edges[c].length) continue;
      const cos = Math.cos(this.lat[c] * Math.PI / 180);
      const gy = Math.floor(this.lat[c] / cell);
      const gx = Math.floor(this.lon[c] / cell);
      let best = -1;
      let bestD = metres;
      for (let i = -1; i <= 1; i++) {
        for (let j = -1; j <= 1; j++) {
          for (const n of grid.get(`${gy + i}:${gx + j}`) || []) {
            const d = Math.hypot(this.lat[n] - this.lat[c], (this.lon[n] - this.lon[c]) * cos) * 111320;
            if (d < bestD) {
              bestD = d;
              best = n;
            }
          }
        }
      }
      if (best === -1) continue;
      const speed = this.edges[c][0].speed;
      this.edges[c].push({to: best, km: bestD / 1000, speed});
      this.edges[best].push({to: c, km: bestD / 1000, speed});
      joined++;
    }
    this.partOf = null;
    return joined;
  }

  // Joins roads that touch without sharing a point. Map tiles simplify their lines (the point where a street meets
  // another often goes) and cut them at their edges, so a street can end on another road, or a road stop just short
  // of its continuation in the next tile, without meeting one of its points: the network falls into pieces and
  // routes aren't found. Each loose end (a point with one neighbour) within `metres` of another road is joined to
  // it: to its nearest point there, the road split at that spot. Returns how many ends were joined.
  weld(metres = 6) {
    const count = this.lat.length;
    // the distinct neighbours of each point, either way
    const neighbours = Array.from({length: count}, () => new Set());
    for (let a = 0; a < count; a++) {
      for (const e of this.edges[a]) {
        neighbours[a].add(e.to);
        neighbours[e.to].add(a);
      }
    }
    // the road segments (each pair of neighbours once), in a grid of ~50 m cells
    const cell = 0.0005;
    const segs = [];
    const grid = new Map();
    const file = (s) => {
      const [a, b] = segs[s];
      for (let y = Math.floor(Math.min(this.lat[a], this.lat[b]) / cell); y <= Math.floor(Math.max(this.lat[a], this.lat[b]) / cell); y++) {
        for (let x = Math.floor(Math.min(this.lon[a], this.lon[b]) / cell); x <= Math.floor(Math.max(this.lon[a], this.lon[b]) / cell); x++) {
          const key = `${y}:${x}`;
          if (!grid.has(key)) grid.set(key, []);
          grid.get(key).push(s);
        }
      }
    };
    for (let a = 0; a < count; a++) {
      for (const b of neighbours[a]) {
        if (a < b) {
          segs.push([a, b, true]);
          file(segs.length - 1);
        }
      }
    }
    let joined = 0;
    for (let e = 0; e < count; e++) {
      if (neighbours[e].size !== 1) continue;
      const [own] = neighbours[e];
      const cos = Math.cos(this.lat[e] * Math.PI / 180);
      // the nearest spot on another segment, in metres on a flat local map
      let best = null;
      const reach = metres / 111320;
      const seen = new Set();
      for (let y = Math.floor((this.lat[e] - reach) / cell); y <= Math.floor((this.lat[e] + reach) / cell); y++) {
        for (let x = Math.floor((this.lon[e] - reach / Math.max(0.05, cos)) / cell); x <= Math.floor((this.lon[e] + reach / Math.max(0.05, cos)) / cell); x++) {
          for (const s of grid.get(`${y}:${x}`) || []) {
            if (seen.has(s) || !segs[s][2]) continue;
            seen.add(s);
            const [a, b] = segs[s];
            if (a === e || b === e || (a === own && b === own)) continue;
            // (not back onto its own road's next segment)
            if ((a === own || b === own) && neighbours[own].size <= 2) continue;
            const ax = (this.lon[a] - this.lon[e]) * cos * 111320;
            const ay = (this.lat[a] - this.lat[e]) * 111320;
            const bx = (this.lon[b] - this.lon[e]) * cos * 111320;
            const by = (this.lat[b] - this.lat[e]) * 111320;
            const dx = bx - ax;
            const dy = by - ay;
            const length2 = dx * dx + dy * dy;
            const t = length2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / length2)) : 0;
            const d = Math.hypot(ax + t * dx, ay + t * dy);
            if (d <= metres && (!best || d < best.d)) best = {s, t, d, length: Math.sqrt(length2)};
          }
        }
      }
      if (!best) continue;
      const [a, b] = segs[best.s];
      // the spot: one of the segment's ends when it is that close, else a new point splitting it
      let spot;
      if (best.t * best.length < 1.5) spot = a;
      else if ((1 - best.t) * best.length < 1.5) spot = b;
      else {
        spot = this.lat.length;
        this.lat.push(this.lat[a] + (this.lat[b] - this.lat[a]) * best.t);
        this.lon.push(this.lon[a] + (this.lon[b] - this.lon[a]) * best.t);
        this.edges.push([]);
        neighbours.push(new Set([a, b]));
        // each way the segment went, through the new point (one-way roads stay one-way)
        for (const [from, to, part] of [[a, b, best.t], [b, a, 1 - best.t]]) {
          const list = this.edges[from];
          for (let i = 0; i < list.length; i++) {
            if (list[i].to !== to) continue;
            const edge = list[i];
            list[i] = {to: spot, km: edge.km * part, speed: edge.speed};
            this.edges[spot].push({to, km: edge.km * (1 - part), speed: edge.speed});
          }
        }
        neighbours[a].delete(b);
        neighbours[b].delete(a);
        neighbours[a].add(spot);
        neighbours[b].add(spot);
        segs[best.s][2] = false;
        for (const pair of [[a, spot], [spot, b]]) {
          segs.push([...pair, true]);
          file(segs.length - 1);
        }
      }
      // the end and the spot, both ways, at the end's road speed
      const speed = (this.edges[e][0] || this.edges[own].find((edge) => edge.to === e) || {speed: 5}).speed;
      const km = best.d / 1000;
      this.edges[e].push({to: spot, km, speed});
      this.edges[spot].push({to: e, km, speed});
      neighbours[e].add(spot);
      neighbours[spot].add(e);
      joined++;
    }
    // (the network's pieces change)
    this.partOf = null;
    return joined;
  }

  // The street name of the way from node a to node b, if known
  nameOf(a, b) {
    const na = this.nodeName.get(a);
    const nb = this.nodeName.get(b);
    return na && nb ? (na === nb ? na : nb) : na || nb || null;
  }

  // The connected parts of the network: {part[node], size[part]}
  parts() {
    if (this.partOf) return this.partOf;
    const part = new Int32Array(this.lat.length).fill(-1);
    const size = [];
    // undirected: one-way edges would split one network into pieces
    const touching = this.edges.map((list) => list.map((e) => e.to));
    this.edges.forEach((list, from) => {
      for (const e of list) touching[e.to].push(from);
    });
    for (let s = 0; s < this.lat.length; s++) {
      if (part[s] >= 0 || !touching[s].length) continue;
      const stack = [s];
      part[s] = size.length;
      let count = 0;
      while (stack.length) {
        const v = stack.pop();
        count++;
        for (const to of touching[v]) {
          if (part[to] < 0) {
            part[to] = size.length;
            stack.push(to);
          }
        }
      }
      size.push(count);
    }
    this.partOf = {part, size};
    return this.partOf;
  }

  // The biggest part with nodes within ~1.5 km of every place (or of a and b)
  partNear(places, b = null) {
    if (b) places = [places, b];
    const {part, size} = this.parts();
    const near = (place) => {
      const found = new Set();
      const cos = Math.cos(place.lat * Math.PI / 180);
      for (let n = 0; n < this.lat.length; n++) {
        if (part[n] >= 0 && Math.hypot(this.lat[n] - place.lat, (this.lon[n] - place.lon) * cos) * 111.32 < 1.5) found.add(part[n]);
      }
      return found;
    };
    const sets = places.map(near);
    let best = -1;
    for (const p of sets[0]) {
      if (sets.every((set) => set.has(p)) && (best === -1 || size[p] > size[best])) best = p;
    }
    return best;
  }

  // A cost factor for the ways passing near places to avoid ([{lat, lon, km, blocked, factor}]): blocked ones
  // can't be used, others cost factor (3) times as much; null if no way passes near any of them. The places are
  // kept in a grid, so thousands (a city's traffic jams) stay quick.
  avoidance(avoid) {
    if (!avoid || !avoid.length) return null;
    const cell = 0.002;
    const grid = new Map();
    let reach = 0;
    let farthest = 0;
    for (const spot of avoid) {
      farthest = Math.max(farthest, Math.abs(spot.lat));
      const key = `${Math.floor(spot.lat / cell)}:${Math.floor(spot.lon / cell)}`;
      if (!grid.has(key)) grid.set(key, []);
      grid.get(key).push(spot);
      reach = Math.max(reach, spot.km || 0.05);
    }
    // how many cells around a point can hold a spot within reach of it
    // (more cells east and west away from the equator, where a degree of longitude is shorter)
    const ring = Math.ceil(reach / 111.32 / cell) + 1;
    const ringLon = Math.ceil(reach / (111.32 * Math.max(0.05, Math.cos(Math.min(89, farthest) * Math.PI / 180))) / cell) + 1;
    const factor = new Map();
    this.edges.forEach((list, from) => {
      for (const edge of list) {
        const a = {lat: this.lat[from], lon: this.lon[from]};
        const b = {lat: this.lat[edge.to], lon: this.lon[edge.to]};
        // the cells along the edge, about every cell's width
        const steps = Math.max(1, Math.ceil(Math.max(Math.abs(b.lat - a.lat), Math.abs(b.lon - a.lon)) / cell));
        const seen = new Set();
        let cost = 1;
        for (let i = 0; i <= steps; i++) {
          const lat = a.lat + (b.lat - a.lat) * i / steps;
          const lon = a.lon + (b.lon - a.lon) * i / steps;
          const gy = Math.floor(lat / cell);
          const gx = Math.floor(lon / cell);
          for (let dy = -ring; dy <= ring; dy++) {
            for (let dx = -ringLon; dx <= ringLon; dx++) {
              const key = `${gy + dy}:${gx + dx}`;
              if (seen.has(key)) continue;
              seen.add(key);
              for (const spot of grid.get(key) || []) {
                if (segmentKm(a, b, spot) <= (spot.km || 0.05)) cost = Math.max(cost, spot.blocked ? Infinity : spot.factor || 3);
              }
            }
          }
        }
        if (cost > 1) factor.set(`${from}>${edge.to}`, cost);
      }
    });
    if (!factor.size) return null;
    return (from, edge) => factor.get(`${from}>${edge.to}`) || 1;
  }

  // The node nearest a place, in a part of the network or any; -1 if none
  nearest(place, inPart = -1) {
    const part = inPart >= 0 ? this.parts().part : null;
    let best = -1;
    let bestD = Infinity;
    for (let n = 0; n < this.lat.length; n++) {
      if (!this.edges[n].length || (part && part[n] !== inPart)) continue;
      const d = (this.lat[n] - place.lat) ** 2 + ((this.lon[n] - place.lon) * Math.cos(place.lat * Math.PI / 180)) ** 2;
      if (d < bestD) {
        bestD = d;
        best = n;
      }
    }
    return best;
  }

  // joins a place on foot (4.5 km/h) to the part's nodes within 150 m, and always to fallback
  connect(place, part, fallback) {
    const {part: partOf} = this.parts();
    const n = this.lat.length;
    this.lat.push(place.lat);
    this.lon.push(place.lon);
    this.edges.push([]);
    const cos = Math.cos(place.lat * Math.PI / 180);
    const near = [];
    for (let i = 0; i < n; i++) {
      if (partOf[i] !== part) continue;
      const km = Math.hypot(this.lat[i] - place.lat, (this.lon[i] - place.lon) * cos) * 111.32;
      if (km < 0.15 || i === fallback) near.push([i, km]);
    }
    for (const [i, km] of near) {
      this.edges[n].push({to: i, km, speed: 4.5});
      this.edges[i].push({to: n, km, speed: 4.5});
    }
    return n;
  }

  // A*: {nodes, hours}, or null. byDistance: the shortest way instead of the fastest; penalty(from, edge):
  // a factor on an edge's cost (Infinity: not to be used)
  shortest(start, end, maxSpeed, {byDistance = false, penalty = null} = {}) {
    const target = this.place(end);
    const h = (n) => Gpx.length([this.place(n), target]) / (byDistance ? 1 : maxSpeed);
    const cost = new Map([[start, 0]]);
    const from = new Map();
    const heap = new Heap();
    heap.push(start, h(start));
    const done = new Set();
    while (heap.size) {
      const node = heap.pop();
      if (node === end) {
        const nodes = [end];
        while (from.has(nodes[nodes.length - 1])) nodes.push(from.get(nodes[nodes.length - 1]));
        nodes.reverse();
        return {nodes, hours: this.hours(nodes)};
      }
      if (done.has(node)) continue;
      done.add(node);
      for (const edge of this.edges[node]) {
        const factor = penalty ? penalty(node, edge) : 1;
        if (factor === Infinity) continue;
        const c = cost.get(node) + (byDistance ? edge.km : edge.km / edge.speed) * factor;
        if (c < (cost.has(edge.to) ? cost.get(edge.to) : Infinity)) {
          cost.set(edge.to, c);
          from.set(edge.to, node);
          heap.push(edge.to, c + h(edge.to));
        }
      }
    }
    return null;
  }

  // The hours to travel along a path of nodes
  hours(nodes) {
    let hours = 0;
    for (let i = 1; i < nodes.length; i++) {
      let best = Infinity;
      for (const edge of this.edges[nodes[i - 1]]) if (edge.to === nodes[i]) best = Math.min(best, edge.km / edge.speed);
      if (best < Infinity) hours += best;
    }
    return hours;
  }

  // The best landmark within 100 m of a place: {name, category, m (metres away)}, or null
  landmarkAt(place) {
    const cos = Math.cos(place.lat * Math.PI / 180);
    let best = null;
    let bestScore = Infinity;
    for (const mark of this.landmarks) {
      const m = Math.hypot(mark.lat - place.lat, (mark.lon - place.lon) * cos) * 111320;
      if (m > 100) continue;
      const order = LANDMARK_ORDER.indexOf(mark.category);
      const score = m + (order === -1 ? 30 : order * 2);
      if (score < bestScore) {
        bestScore = score;
        best = Object.assign({m}, mark);
      }
    }
    return best;
  }
}

// km from a place to the segment from a to b
function segmentKm(a, b, p) {
  const cos = Math.cos(p.lat * Math.PI / 180);
  const ax = (a.lon - p.lon) * cos * 111.32;
  const ay = (a.lat - p.lat) * 111.32;
  const dx = (b.lon - a.lon) * cos * 111.32;
  const dy = (b.lat - a.lat) * 111.32;
  const t = dx || dy ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy))) : 0;
  return Math.hypot(ax + t * dx, ay + t * dy);
}

// km two paths have in common
function sharedKm(graph, a, b) {
  const edges = new Set();
  for (let i = 1; i < a.length; i++) edges.add(`${a[i - 1]}>${a[i]}`);
  let km = 0;
  for (let i = 1; i < b.length; i++) {
    if (edges.has(`${b[i - 1]}>${b[i]}`)) km += Gpx.length([graph.place(b[i - 1]), graph.place(b[i])]);
  }
  return km;
}

// "Total filling station", "Fidelity Bank" (the name says what it is), "Ridge Hospital"
function landmarkName(mark) {
  const noun = LANDMARK_NOUNS[mark.category];
  return noun && Categories.ofType(mark.name) !== mark.category ? `${mark.name} ${noun}` : mark.name;
}

class Heap {
  constructor() {
    this.items = [];
  }
  // How many items are queued
  get size() {
    return this.items.length;
  }
  // Adds a value with a priority
  push(value, priority) {
    const items = this.items;
    items.push([priority, value]);
    let i = items.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (items[parent][0] <= items[i][0]) break;
      [items[parent], items[i]] = [items[i], items[parent]];
      i = parent;
    }
  }
  // Removes and returns the value with the lowest priority
  pop() {
    const items = this.items;
    const top = items[0];
    const last = items.pop();
    if (items.length) {
      items[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < items.length && items[l][0] < items[m][0]) m = l;
        if (r < items.length && items[r][0] < items[m][0]) m = r;
        if (m === i) break;
        [items[m], items[i]] = [items[i], items[m]];
        i = m;
      }
    }
    return top[1];
  }
}

// The compass bearing from a to b, in degrees
function bearing(a, b) {
  const rad = Math.PI / 180;
  const y = Math.sin((b.lon - a.lon) * rad) * Math.cos(b.lat * rad);
  const x = Math.cos(a.lat * rad) * Math.sin(b.lat * rad) - Math.sin(a.lat * rad) * Math.cos(b.lat * rad) * Math.cos((b.lon - a.lon) * rad);
  return (Math.atan2(y, x) / rad + 360) % 360;
}

const HEADINGS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];

// "120 m", "1.4 km"
function distance(km) {
  return km < 1 ? `${Math.max(10, Math.round(km * 100) * 10)} m` : `${km < 10 ? km.toFixed(1) : Math.round(km)} km`;
}

// A step where the way turns more than ~35° over ~30 m or the street name changes
function directions(graph, nodes) {
  if (nodes.length < 2) return [{text: 'Arrive', action: 'Arrive', km: 0, at: 0}];
  const places = nodes.map((n) => graph.place(n));
  const ahead = (i) => {
    let j = i + 1;
    while (j < places.length - 1 && Gpx.length([places[i], places[j]]) < 0.03) j++;
    return bearing(places[i], places[j]);
  };
  const steps = [];
  let name = graph.nameOf(nodes[0], nodes[1]);
  let km = 0;
  let direction = ahead(0);
  steps.push({text: `Head ${HEADINGS[Math.round(direction / 45) % 8]}${name ? ` on ${name}` : ''}`, km: 0});
  for (let i = 1; i < places.length - 1; i++) {
    km += Gpx.length([places[i - 1], places[i]]);
    const next = ahead(i);
    const turn = ((next - direction + 540) % 360) - 180;
    const here = graph.nameOf(nodes[i], nodes[i + 1]);
    const renamed = here && here !== name;
    if (Math.abs(turn) > 35 || (renamed && km > 0.05)) {
      const how = Math.abs(turn) <= 35 ? 'Continue' : Math.abs(turn) < 60 ? `Bear ${turn > 0 ? 'right' : 'left'}` :
        Math.abs(turn) < 135 ? `Turn ${turn > 0 ? 'right' : 'left'}` : `Turn sharp ${turn > 0 ? 'right' : 'left'}`;
      steps[steps.length - 1].km = km;
      const mark = Math.abs(turn) > 35 ? graph.landmarkAt(places[i]) : null;
      const at = mark ? ` ${mark.m <= 35 ? 'at' : 'near'} ${landmarkName(mark)}` : '';
      steps.push({text: `${how}${at}${here ? (here === name ? ` to stay on ${here}` : ` onto ${here}`) : ''}`, km: 0, landmark: mark ? landmarkName(mark) : undefined});
      km = 0;
      name = here || name;
    }
    direction = next;
  }
  km += Gpx.length([places[places.length - 2], places[places.length - 1]]);
  steps[steps.length - 1].km = km;
  // merge steps of a few metres (e.g. a jog at a junction) into the one before
  const merged = [];
  for (const step of steps) {
    if (merged.length && step.km < 0.02 && !/onto|stay on/.test(step.text)) {
      merged[merged.length - 1].km += step.km;
    } else {
      merged.push(step);
    }
  }
  let at = 0;
  const out = merged.map((step) => {
    const result = {text: `${step.text}, for ${distance(step.km)}`, action: step.text, km: step.km, at};
    if (step.landmark) result.landmark = step.landmark;
    at += step.km;
    return result;
  });
  return out.concat({text: 'Arrive', action: 'Arrive', km: 0, at});
}

Router.roadClass = roadClass;
Router.directionsFor = directions;
Router.Graph = Graph;
Router.SPEEDS = SPEEDS;
Router.MODES = MODES;
// (the road network too, for the tests)
Router.Graph = Graph;
module.exports = Router;
