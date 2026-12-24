// Map additions kept in local storage (see MapEdits): places and roads the map lacks.
'use strict';
const MapEdits = require('../../src/MapEdits');

const KEY = 'map-additions';

class AppMapEdits extends MapEdits {
  constructor() {
    super(null);
  }

  // All additions kept
  _all() {
    try {
      return MapEdits.fromGeoJSON(JSON.parse(localStorage.getItem(KEY) || 'null'));
    } catch (error) {
      return [];
    }
  }

  // Saves the additions
  _write(edits) {
    try {
      localStorage.setItem(KEY, JSON.stringify(MapEdits.toGeoJSON(edits)));
    } catch (error) {
      throw new Error('the phone\'s storage for this app is full');
    }
  }
}

module.exports = AppMapEdits;
