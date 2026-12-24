// Kinds of places people ask for ("pharmacy near me", "station service"), in English, French and Pidgin,
// matched against the POI types of the map tiles.
'use strict';
const utils = require('./utils');

// [name, words people use, the tiles' POI types it covers (short words whole: a barber isn't a bar, nor a
// business a bus)]
const CATEGORIES = [
  ['pharmacy', ['pharmacy', 'pharmacie', 'chemist', 'drug store', 'drugstore', 'medicine'], /pharmac|chemist|drug/],
  ['hospital', ['hospital', 'hopital', 'clinic', 'clinique', 'health centre', 'health center', 'doctor', 'medical', 'dispensary'], /hospital|clinic|doctor|dentist|health/],
  ['fuel', ['fuel', 'petrol', 'gas station', 'filling station', 'petrol station', 'station service', 'essence', 'carburant', 'gas', 'fuel station'], /fuel|petrol|\bgas station|filling/],
  ['bank', ['bank', 'banque', 'atm', 'cash', 'cash point', 'distributeur', 'money'], /bank|atm|bureau de change/],
  ['market', ['market', 'marche', 'supermarket', 'supermarche', 'shop', 'shops', 'boutique', 'grocery', 'mall'], /market|grocery|supermarket|\bmall|convenience/],
  ['food', ['restaurant', 'food', 'chop bar', 'chop', 'eat', 'manger', 'cafe', 'fast food', 'maquis', 'buka'], /restaurant|cafe|fast food|food|\b(bar|pub|biergarten)\b/],
  ['lodging', ['hotel', 'hostel', 'guest house', 'guesthouse', 'lodge', 'motel', 'auberge', 'sleep', 'room'], /hotel|hostel|guest|motel|lodging/],
  ['police', ['police', 'gendarmerie', 'commissariat', 'police station'], /police/],
  ['school', ['school', 'ecole', 'college', 'university', 'universite', 'lycee'], /school|college|university|kindergarten/],
  ['worship', ['church', 'eglise', 'mosque', 'mosquee', 'chapel', 'temple', 'place of worship'], /worship|church|mosque|chapel/],
  ['transport', ['bus station', 'bus stop', 'motor park', 'lorry park', 'gare routiere', 'taxi', 'bus', 'trotro', 'tro tro'], /\bbus(es)?\b|taxi|terminal|ferry|\btram\b/],
  ['toilets', ['toilet', 'toilets', 'wc', 'restroom', 'latrine'], /toilet/],
  ['post', ['post office', 'poste', 'post'], /\bpost\b|post office/],
];

const strip = (text) => String(text).toLowerCase().normalize('NFKD').replace(/\p{M}+/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// The category a POI type belongs to ("Pharmacy" -> 'pharmacy'), or null
function ofType(type) {
  const t = strip(type || '');
  if (!t) return null;
  const found = CATEGORIES.find(([, , types]) => types.test(t));
  return found ? found[0] : null;
}

// A search for a kind of place: {category, near: 'me' | a place's text | null}, or null for other searches.
// "pharmacy near me", "fuel near Makola", "pharmacies", "station service a cote de Bastos"
function parse(text) {
  const t = strip(text);
  if (!t) return null;
  const m = t.match(/^(.*?)(?:\s+(?:near|around|close to|by|next to|pres de|a cote de|vers|for|nearby|around me|near me)(?:\s+(.*))?)?$/);
  let what = m[1];
  let near = m[2] || null;
  if (!near && (/\s(near|nearby|around)$/.test(t) || /\b(near me|around me|nearby|close by)$/.test(t))) near = 'me';
  // "pharmacy near Makola near me": the named place counts
  if (near) near = near.replace(/\s+(near|around)\s+me$/, '').trim() || 'me';
  if (near && /^(me|here|my place)$/.test(near)) near = 'me';
  what = what.replace(/\b(nearest|closest|a|an|the|le|la|les|un|une|des|find|where is|where s|wey|which)\b/g, ' ').replace(/\s+/g, ' ').trim();
  for (const [name, words] of CATEGORIES) {
    // plurals: "pharmacies", "hotels", "banques"
    if (words.some((w) => what === w || what === `${w}s` || what === `${w}es` || (w.endsWith('y') && what === `${w.slice(0, -1)}ies`))) {
      return {category: name, near};
    }
  }
  // a typo in a longer word: "hospitl", "pharmacie" misspelt
  if (what.length >= 5) {
    for (const [name, words] of CATEGORIES) {
      if (words.some((w) => w.length >= 5 && utils.editDistance(what, w, what.length >= 8 ? 2 : 1) <= (what.length >= 8 ? 2 : 1))) {
        return {category: name, near};
      }
    }
  }
  return null;
}

module.exports = {CATEGORIES, ofType, parse};
