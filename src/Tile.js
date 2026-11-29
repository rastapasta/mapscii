/*
  termap - Terminal Map Viewer
  by Michael Strassburger <codepoet@cpan.org>

  Handling of and access to single VectorTiles
*/
'use strict';
const VectorTile = require('@mapbox/vector-tile').VectorTile;
const Protobuf = require('pbf');
const zlib = require('zlib');
const {performance} = require('perf_hooks');
const RBush = require('rbush');
const x256 = require('x256');

const config = require('./config');
const utils = require('./utils');
const Categories = require('./Categories');
const OpenMapTiles = require('./OpenMapTiles');

const schemas = {
  openmaptiles: OpenMapTiles.translate,
};

class Tile {
  // anything but osm2vectortiles is translated into it, as the styles expect
  constructor(styler, schema) {
    this.styler = styler;
    this.translate = schemas[schema] || null;
  }

  // Reads a tile from its (maybe gzipped) data
  load(buffer) {
    return this._unzipIfNeeded(buffer).then((buffer) => {
      return this._loadTile(buffer);
    }).then(() => {
      return this._loadLayers();
    }).then(() => {
      return this;
    });
  }

  // Parses the vector tile
  _loadTile(buffer) {
    this.tile = new VectorTile(new Protobuf(buffer));
  }

  // Unzips gzipped data, else passes it on
  _unzipIfNeeded(buffer) {
    return new Promise((resolve, reject) => {
      if (this._isGzipped(buffer)) {
        zlib.gunzip(buffer, (err, data) => {
          if (err) {
            reject(err);
          }
          resolve(data);
        });
      } else {
        resolve(buffer);
      }
    });
  }

  // Whether data starts with the gzip header
  _isGzipped(buffer) {
    return buffer.slice(0, 2).indexOf(Buffer.from([0x1f, 0x8b])) === 0;
  }

  // big tiles take a few hundred ms to read: yield so keys and drawing get through
  async _loadLayers() {
    let sliceStart = performance.now();
    const takeBreak = async () => {
      if (performance.now() - sliceStart > config.tileLoadSlice) {
        await new Promise((resolve) => setImmediate(resolve));
        sliceStart = performance.now();
      }
    };
    const nodesByLayer = {};
    const extents = {};
    const colorCache = {};
    for (const sourceLayer in this.tile.layers) {
      const layer = this.tile.layers[sourceLayer];
      for (let i = 0; i < layer.length; i++) {
        if ((i & 15) === 0) {
          await takeBreak();
        }
        const feature = layer.feature(i);
        const type = [undefined, 'Point', 'LineString', 'Polygon'][feature.type];
        let name = sourceLayer;
        if (this.translate) {
          const translated = this.translate(sourceLayer, feature.properties, type);
          if (!translated) {
            continue;
          }
          name = translated.layer;
          feature.properties = translated.properties;
        }
        feature.properties.$type = type;
        let style;
        if (this.styler) {
          style = this.styler.getStyleFor(name, feature);
          if (!style) {
            continue;
          }
        }
        let color = (
          style.paint['line-color'] ||
          style.paint['fill-color'] ||
          style.paint['text-color']
        );
        // TODO: style zoom stops handling
        if (color instanceof Object) {
          color = color.stops[0][1];
        }
        const colorCode = colorCache[color] || (colorCache[color] = x256(utils.hex2rgb(color)));
        // TODO: monkey patching test case for tiles with a reduced extent 4096 / 8 -> 512
        // use feature.loadGeometry() again as soon as we got a 512 extent tileset
        const geometries = feature.loadGeometry(); //@_reduceGeometry feature, 8
        const sort = feature.properties.localrank || feature.properties.scalerank;
        const label = style.type === 'symbol' ? cleanLabel(labelOf(feature.properties)) : void 0;
        const nodes = nodesByLayer[name] || (nodesByLayer[name] = []);
        extents[name] = layer.extent;
        if (style.type === 'fill') {
          for (const polygon of classifyRings(geometries)) {
            nodes.push(this._addBoundaries(true, {
              //            id: feature.id
              layer: name,
              style,
              label,
              sort,
              points: polygon,
              color: colorCode,
            }));
          }
        } else {
          for (const points of geometries) {
            const node = {
              //id: feature.id,
              layer: name,
              style,
              label,
              sort,
              points,
              color: colorCode,
            };
            // 1 along the line, -1 against it (OpenMapTiles: 1 / -1, osm2vectortiles: true / false)
            if (name === 'poi_label') node.category = Categories.ofType(feature.properties.type || feature.properties.maki);
            if (name === 'road') {
              const oneway = feature.properties.oneway;
              if (oneway === 1 || oneway === '1' || oneway === true || oneway === 'true') node.oneway = 1;
              else if (oneway === -1 || oneway === '-1') node.oneway = -1;
            }
            nodes.push(this._addBoundaries(false, node));
          }
        }
      }
    }

    const layers = {};
    let features = 0;
    for (const name in nodesByLayer) {
      features += nodesByLayer[name].length;
    }
    this.memoryEstimate = features * config.tileFeatureBytes;
    for (const name in nodesByLayer) {
      await takeBreak();
      const tree = new RBush(18);
      tree.load(nodesByLayer[name]);
      layers[name] = {
        extent: extents[name],
        tree,
      };
    }
    return this.layers = layers;
  }

  // Adds a feature's bounding box to the data for the spatial index
  _addBoundaries(deep, data) {
    let minX = 2e308;
    let maxX = -2e308;
    let minY = 2e308;
    let maxY = -2e308;
    const points = (deep ? data.points[0] : data.points);
    for (const p of points) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    data.minX = minX;
    data.maxX = maxX;
    data.minY = minY;
    data.maxY = maxY;
    return data;
  }

  // A feature's geometry divided by factor, without repeated points
  _reduceGeometry(feature, factor) {
    const results = [];
    const geometries = feature.loadGeometry();
    for (const points of geometries) {
      const reduced = [];
      let last;
      for (const point of points) {
        const p = {
          x: Math.floor(point.x / factor),
          y: Math.floor(point.y / factor)
        };
        if (last && last.x === p.x && last.y === p.y) {
          continue;
        }
        reduced.push(last = p);
      }
      results.push(reduced);
    }
    return results;
  }
}

// The name of a feature in the language of config.language ('local': as written there): that language's
// name, else the English one, else the name in Latin letters, else the local one - the same in every style
function labelOf(p) {
  if (config.language === 'local') return p.name || p.name_en || p.house_num;
  return p['name_' + config.language] || p.name_en || p.name_latin || p.name || p.house_num;
}

// control characters occur in the map data and would move the cursor
function cleanLabel(name) {
  if (name === undefined || name === null) {
    return undefined;
  }
  // eslint-disable-next-line no-control-regex
  const text = String(name).replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').trim();
  return text || undefined;
}

// Splits rings into polygons by winding order, like classifyRings in @mapbox/vector-tile.
function classifyRings(rings) {
  if (rings.length <= 1) {
    return [rings];
  }
  const polygons = [];
  let polygon = null;
  let outerIsNegative;
  for (const ring of rings) {
    const area = signedArea(ring);
    if (area === 0) {
      continue;
    }
    if (outerIsNegative === undefined) {
      outerIsNegative = area < 0;
    }
    if (outerIsNegative === area < 0) {
      if (polygon) {
        polygons.push(polygon);
      }
      polygon = [ring];
    } else if (polygon) {
      polygon.push(ring);
    }
  }
  if (polygon) {
    polygons.push(polygon);
  }
  return polygons;
}

// Twice the signed area of a ring (shoelace formula)
function signedArea(ring) {
  let sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    sum += (ring[j].x - ring[i].x) * (ring[i].y + ring[j].y);
  }
  return sum;
}

Tile.prototype.layers = {};
Tile.classifyRings = classifyRings;
Tile.cleanLabel = cleanLabel;
Tile.labelOf = labelOf;

module.exports = Tile;
