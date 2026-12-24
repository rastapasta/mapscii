// What the navigation voice says and when: each turn ahead of it and as it comes, and the route's events once.
'use strict';
const Phrases = require('./Phrases');

// km before a turn to announce it: early enough to change lanes by car, late enough on foot to know which corner
const CUES = {
  car: {ahead: 0.3, now: 0.06},
  moto: {ahead: 0.2, now: 0.04},
  bike: {ahead: 0.15, now: 0.03},
  foot: {ahead: 0.08, now: 0.02},
};

class Guidance {
  // language: a code of Phrases.LANGUAGES ('en', 'fr', 'pcm'...)
  constructor(mode = 'car', destinationName = null, language = 'en') {
    this.cues = CUES[mode] || CUES.car;
    this.language = Phrases.LANGUAGES[language] ? language : 'en';
    this.say = (key, values) => Phrases.say(this.language, key, values);
    this.lowerFirst = Phrases.lang(this.language).lowerFirst;
    this.destinationName = destinationName;
    this.route = null;
    this.said = new Map();
    this.status = null;
  }

  // The sentence to say for the navigator's new state, or null. What it was is kept in this.lastSaid
  // ({event, step, km, now, prefix}), for recorded voices (see Recordings)
  update(state, route = null) {
    this.lastSaid = null;
    if (!state) return null;
    const before = this.status;
    this.status = state.status;
    if (route !== this.route) {
      const first = this.route === null;
      this.route = route;
      this.said.clear();
      this.upcoming = null;
      if (route && (state.status === 'on route' || state.status === 'off route')) {
        const found = first ? this.say('found', {distance: spokenDistance(route.km, this.language), time: spokenTime(route.minutes, this.language)}) : this.say('newRoute');
        const turn = this._turn(state, true);
        if (turn) this.lastSaid.prefix = first ? 'route_found' : 'new_route';
        else this.lastSaid = {event: first ? 'found' : 'newRoute'};
        return `${found} ${turn || ''}`.trim();
      }
    }
    if (state.status !== before) {
      if (['arrived', 'rerouting', 'failed'].includes(state.status)) this.lastSaid = {event: state.status};
      if (state.status === 'arrived') return this.destinationName ? this.say('arrivedAt', {name: this.destinationName}) : this.say('arrived');
      if (state.status === 'rerouting') return this.say('off');
      if (state.status === 'failed') return this.say('none');
    }
    if (state.status === 'on route') return this._turn(state, false);
    return null;
  }

  // The last stretch: once, within 150 m of the destination, what the field notes there say (an entrance, a
  // landmark at the door), or null. notes: [{lat, lon, title, text}]
  lastStretch(state, destination, notes) {
    if (this.toldNotes || !state || !destination || !(state.left <= 0.15) || state.status === 'arrived') return null;
    this.toldNotes = true;
    const near = (notes || []).filter((n) => Math.hypot(n.lat - destination.lat, (n.lon - destination.lon) * Math.cos(destination.lat * Math.PI / 180)) * 111320 <= 60);
    if (!near.length) return null;
    return this.say('notesHere', {notes: near.slice(0, 2).map((n) => `${n.title}${n.text ? `, ${n.text}` : ''}`).join('; ')});
  }

  // The next turn, if it is time to announce it
  _turn(state, first) {
    if (state.step === undefined || !state.next) return null;
    const said = Phrases.step(state.next, this.language);
    const action = this.lowerFirst ? lower(said) : said;
    if (/^head /i.test(state.next)) {
      if (this.said.has(state.step)) return null;
      this.said.set(state.step, 'now');
      this.lastSaid = {event: 'turn', step: state.next};
      return `${said}.`;
    }
    const straightOn = /^continue/i.test(state.next);
    if (state.in <= this.cues.now) {
      if (straightOn) return null;
      if (this.said.get(state.step) === 'now') return null;
      this.said.set(state.step, 'now');
      if (/^arrive/i.test(state.next)) return null;
      this.lastSaid = {event: 'turn', step: state.next, now: true};
      return this.say('now', {action});
    }
    // repeated close to the turn if the first notice was from far away
    const toldAt = this.said.get(state.step);
    const due = first || (state.in <= this.cues.ahead && (toldAt === undefined || (!straightOn && typeof toldAt === 'number' && toldAt > this.cues.ahead * 2)));
    if (due && toldAt !== 'now') {
      this.said.set(state.step, state.in);
      this.lastSaid = {event: 'turn', step: state.next, km: state.in};
      // what will be said at the turn, so a voice can make it ready
      this.upcoming = straightOn || /^arrive/i.test(state.next) ? null : this.say('now', {action});
      if (/^arrive/i.test(state.next)) return this.say('arriveIn', {distance: spokenDistance(state.in, this.language)});
      return this.say('inDistance', {distance: spokenDistance(state.in, this.language), action});
    }
    return null;
  }
}

// The text with its first letter in lower case
function lower(text) {
  return text.charAt(0).toLowerCase() + text.slice(1);
}

// Distances and times as said aloud, in English unless a language is given
const spokenDistance = Phrases.spokenDistance;
const spokenTime = Phrases.spokenTime;

Guidance.CUES = CUES;
Guidance.spokenDistance = spokenDistance;
Guidance.spokenTime = spokenTime;
module.exports = Guidance;
