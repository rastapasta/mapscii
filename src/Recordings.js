// Voices recorded by people: about 60 short phrases ("turn left", "in", "300 metres", "you have arrived") in their
// own language and accent, put together into the navigation sentences. Street names and landmarks can't be
// recorded beforehand, so a recorded voice leaves them out; a sentence with a phrase not recorded is spoken by
// Piper or the system voice instead. Recordings are kept as <key>.wav (or .ogg) in a folder per language.
'use strict';
const fs = require('fs');
const path = require('path');
const Phrases = require('./Phrases');

// distances recorded: 10-90 m, 100-950 m, then kilometres
const METRES = [10, 20, 30, 40, 50, 60, 70, 80, 90, ...Array.from({length: 18}, (_, i) => 100 + i * 50)];
const KILOMETRES = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 7, 8, 9, 10];

// [key, what to say (in English: the recorder says it in their language)]
const PHRASES = [
  ['route_found', 'Route found.'], ['new_route', 'New route.'], ['off_route', 'Off the route. Finding a new one.'],
  ['arrived', 'You have arrived.'], ['no_route', 'No route found.'],
  ['in', 'In (as in "in 300 metres")'], ['now', 'Now'], ['arrive_in', 'you arrive (as in "in 300 metres, you arrive")'],
  ['turn_left', 'turn left'], ['turn_right', 'turn right'], ['sharp_left', 'turn sharp left'], ['sharp_right', 'turn sharp right'],
  ['bear_left', 'bear left'], ['bear_right', 'bear right'], ['continue', 'continue straight on'], ['stop', 'you reach a stop on the way'],
  ...Phrases.DIRS.map((d) => [`head_${d.replace('-', '_')}`, `Head ${d}`]),
  ...METRES.map((m) => [`m${m}`, `${m} metres`]),
  ...KILOMETRES.map((k) => [`km${String(k).replace('.', '_')}`, `${k} kilometre${k === 1 ? '' : 's'}`]),
];

// The recorded distance nearest km: its key
function distanceKey(km) {
  if (km < 0.95) {
    const m = km * 1000;
    const near = METRES.reduce((best, v) => (Math.abs(v - m) < Math.abs(best - m) ? v : best), METRES[0]);
    return `m${near}`;
  }
  const near = KILOMETRES.reduce((best, v) => (Math.abs(v - km) < Math.abs(best - km) ? v : best), KILOMETRES[0]);
  return km > 10.5 ? null : `km${String(near).replace('.', '_')}`;
}

// The phrase key of a step's action ('turn_left', 'head_north_east', 'continue'), or null
function actionKey(step) {
  const p = Phrases.parse(step);
  if (p.kind === 'turn' || p.kind === 'sharp' || p.kind === 'bear') return `${p.kind}_${p.side}`;
  if (p.kind === 'continue') return 'continue';
  if (p.kind === 'head') return Phrases.DIRS.includes(p.dir) ? `head_${p.dir.replace('-', '_')}` : null;
  if (p.kind === 'stop') return 'stop';
  if (p.kind === 'arrive') return 'arrive_in';
  return null;
}

class Recordings {
  // folder: where the languages' folders of recordings are
  constructor(folder) {
    this.folder = folder;
    this.cache = new Map();
  }

  // The recordings of a language: {key: file}, read again at most every 10 s (new ones may come in)
  files(language) {
    const kept = this.cache.get(language);
    if (kept && Date.now() - kept.at < 10000) return kept.files;
    const files = {};
    const dir = path.join(this.folder, language);
    try {
      for (const name of fs.readdirSync(dir)) {
        const m = name.match(/^([a-z0-9_]+)\.(wav|ogg)$/);
        if (m) files[m[1]] = path.join(dir, name);
      }
    } catch (error) {
      void 0;
    }
    this.cache.set(language, {at: Date.now(), files});
    return files;
  }

  // The order of the pieces of "in 300 metres, turn left" in a language: its folder's order.json may say
  // e.g. ["{distance}", "in", "{action}"]; else as in English
  order(language) {
    try {
      const order = JSON.parse(fs.readFileSync(path.join(this.folder, language, 'order.json'), 'utf8'));
      if (Array.isArray(order) && order.includes('{distance}') && order.includes('{action}')) return order;
    } catch (error) {
      void 0;
    }
    return ['in', '{distance}', '{action}'];
  }

  // The recordings for a sentence of the navigation ({event, step, km, now, prefix}, see Guidance), in order, or null when
  // one of them isn't recorded
  clips(language, said) {
    if (!said) return null;
    const files = this.files(language);
    let keys;
    if (said.event === 'turn') {
      const action = actionKey(said.step);
      const distance = said.km !== undefined ? distanceKey(said.km) : null;
      if (!action) return null;
      if (said.now) keys = ['now', action];
      else if (said.km === undefined || /^head/.test(action)) keys = [action];
      else keys = distance ? this.order(language).map((k) => (k === '{distance}' ? distance : k === '{action}' ? action : k)) : null;
      if (keys && said.prefix) keys.unshift(said.prefix);
    } else {
      keys = [{arrived: 'arrived', rerouting: 'off_route', failed: 'no_route', newRoute: 'new_route', found: 'route_found'}[said.event]];
    }
    if (!keys || keys.some((k) => !k || !files[k])) return null;
    return keys.map((k) => files[k]);
  }

  // Which phrases of a language are recorded, and which not: {done: [keys], missing: [keys]}
  progress(language) {
    const files = this.files(language);
    const done = PHRASES.filter(([key]) => files[key]).map(([key]) => key);
    return {done, missing: PHRASES.filter(([key]) => !files[key]).map(([key]) => key)};
  }
}

Recordings.PHRASES = PHRASES;
Recordings.distanceKey = distanceKey;
Recordings.actionKey = actionKey;
module.exports = Recordings;
