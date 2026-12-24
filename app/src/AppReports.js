// Road reports kept in local storage (see Reports): the same kinds, lifetimes and votes as MapSCII.
'use strict';
const Reports = require('../../src/Reports');

const KEY = 'road-reports';

class AppReports extends Reports {
  constructor() {
    super(null);
  }

  // All reports kept, expired ones too (list() leaves those out)
  _all() {
    try {
      return Reports.fromGeoJSON(JSON.parse(localStorage.getItem(KEY) || 'null'));
    } catch (error) {
      return [];
    }
  }

  // Saves the reports, dropping those expired for a week
  _write(reports, now = Date.now()) {
    const kept = reports.filter((r) => Date.parse(r.expires) > now - 7 * 86400000);
    try {
      localStorage.setItem(KEY, JSON.stringify(Reports.toGeoJSON(kept)));
    } catch (error) {
      throw new Error('the phone\'s storage for this app is full');
    }
  }
}

module.exports = AppReports;
