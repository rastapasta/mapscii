// Directions and navigation sentences in many languages. The router writes its steps in a fixed English form
// ("Turn left at Total filling station onto Kojo Thompson Avenue"); these read them and say them in the language
// chosen. Each language is a file of phrases in src/languages (more can be added in the user's languages folder),
// so native speakers can correct and add them without touching code. Languages marked draft need checking.
'use strict';
const fs = require('fs');
const path = require('path');

const DIRS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];

// A language's phrases: those of its file over the English ones, so a missing phrase is said in English
function load(data, english) {
  return Object.assign({}, english, data, {dirs: Object.assign({}, english && english.dirs, data.dirs), nouns: Object.assign({}, data.nouns)});
}

const BUILT_IN = require('./languages');
const ENGLISH = BUILT_IN.en;
const LANGUAGES = {};
for (const [code, data] of Object.entries(BUILT_IN)) LANGUAGES[code] = load(data, ENGLISH);

// Adds the languages in a folder (one <code>.json each, like those in src/languages); returns their codes
function addFolder(folder) {
  const added = [];
  let files = [];
  try {
    files = fs.readdirSync(folder).filter((f) => /^[a-z]{2,3}(-[A-Za-z0-9]+)?\.json$/.test(f));
  } catch (error) {
    return added;
  }
  for (const file of files) {
    try {
      const data = JSON.parse(fs.readFileSync(path.join(folder, file), 'utf8'));
      if (!data || typeof data.name !== 'string') continue;
      LANGUAGES[file.slice(0, -5)] = load(data, ENGLISH);
      added.push(file.slice(0, -5));
    } catch (error) {
      void 0;
    }
  }
  return added;
}

// A phrase with its {placeholders} filled in
function fill(template, values) {
  return String(template || '').replace(/\{(\w+)\}/g, (m, key) => (values[key] !== undefined ? values[key] : m));
}

const lang = (code) => LANGUAGES[code] || LANGUAGES.en;

// The parts of an English step: {kind, side, dir, mark, markHow, street, streetHow, n, name}, or {kind: 'other', text}
function parse(text) {
  const t = String(text || '').replace(/, for [\d.,]+ k?m$/, '');
  let m = t.match(/^Head (\S+)(?: on (.+))?$/);
  if (m) return {kind: 'head', dir: m[1], street: m[2], streetHow: m[2] ? 'on' : null};
  if (/^Arrive$/.test(t)) return {kind: 'arrive'};
  m = t.match(/^Stop (\d+)(?:: (.+))?$/);
  if (m) return {kind: 'stop', n: +m[1], name: m[2]};
  m = t.match(/^(Continue|Bear (left|right)|Turn sharp (left|right)|Turn (left|right))(?: (at|near) (.+?))?(?: (onto|to stay on) (.+))?$/);
  if (m) {
    const kind = m[1] === 'Continue' ? 'continue' : m[2] ? 'bear' : m[3] ? 'sharp' : 'turn';
    return {kind, side: m[2] || m[3] || m[4], markHow: m[5], mark: m[6], streetHow: m[7] === 'onto' ? 'onto' : m[7] ? 'stay' : null, street: m[8]};
  }
  return {kind: 'other', text: t};
}

// A landmark ("Total filling station") with its noun in the language ("station-service Total", "Total加油站")
function landmark(mark, L) {
  for (const [en, other] of Object.entries(L.nouns || {})) {
    if (mark.endsWith(` ${en}`)) {
      const name = mark.slice(0, -en.length - 1);
      const join = L.nounJoin !== undefined ? L.nounJoin : ' ';
      return L.nounFirst ? `${other}${join}${name}` : `${name}${join}${other}`;
    }
  }
  return mark;
}

// A step of the router's directions in a language ("Tournez à gauche au niveau de station-service Total")
function step(text, code = 'en') {
  const L = lang(code);
  const p = parse(text);
  if (p.kind === 'other') return p.text;
  if (p.kind === 'arrive') return L.arrive;
  if (p.kind === 'stop') return fill(p.name ? L.stopNamed : L.stop, {n: p.n, name: p.name});
  let out = p.kind === 'head' ? fill(L.head, {dir: L.dirs[p.dir] || p.dir}) : p.kind === 'continue' ? L.continue :
    fill(L[p.kind], {side: L[p.side]});
  if (p.mark) {
    const mark = fill(L[p.markHow], {landmark: landmark(p.mark, L)});
    out = L.markFirst ? `${mark}${L.lowerFirst ? out.charAt(0).toLowerCase() + out.slice(1) : out}` : `${out}${mark}`;
  }
  if (p.street) out += fill(L[p.streetHow], {street: p.street});
  return out;
}

// A number as the language writes it (decimal comma)
const number = (n, L) => String(n).replace('.', L.decimal || '.');

// Distances as said aloud: "300 metres", "1,5 kilomètre"
function spokenDistance(km, code = 'en') {
  const L = lang(code);
  if (km < 1) {
    const m = km < 0.1 ? Math.max(10, Math.round(km * 100) * 10) : Math.round(km * 20) * 50;
    return m >= 1000 ? L.kilometre : fill(L.metres, {n: m});
  }
  const k = km < 10 ? Math.round(km * 10) / 10 : Math.round(km);
  return k === 1 ? L.kilometre : fill(k < 2 && L.kilometresFew ? L.kilometresFew : L.kilometres, {n: number(k, L)});
}

// Times as said aloud: "12 minutes", "1 hour 20 minutes"
function spokenTime(minutes, code = 'en') {
  const L = lang(code);
  const mins = (m) => (m === 1 ? L.minute : fill(L.minutes, {n: m}));
  // (whole minutes first: 119.7 is "2 hours", not "1 hour 60 minutes")
  const total = Math.max(1, Math.round(minutes));
  if (total < 60) return mins(total);
  const h = Math.floor(total / 60);
  const m = total % 60;
  const hours = h === 1 ? L.hour : fill(L.hours, {n: h});
  return m ? fill(L.hoursMinutes, {hours, minutes: mins(m)}) : hours;
}

// A sentence of the language ('found', 'inDistance'...) with its values
function say(code, key, values = {}) {
  return fill(lang(code)[key], values);
}

module.exports = {LANGUAGES, DIRS, parse, step, spokenDistance, spokenTime, say, fill, addFolder, lang};
