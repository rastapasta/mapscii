// What a route means for the trip: how long, when you arrive, the fuel it takes, and how far to trust it.
'use strict';
const utils = require('./utils');

// litres per 100 km, by way of travelling (typical; a car in town, a 125 cc motorcycle)
const FUEL = {car: 9, moto: 3};
const BY = {car: 'car', moto: 'motorcycle', bike: 'bike', foot: 'foot'};

// "12 min", "1 h 20 min"
function duration(minutes) {
  // (whole minutes first, so 119.7 is "2 h 0 min", not "1 h 60 min")
  const m = Math.max(1, Math.round(minutes));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

// "14:32": the local time after this many minutes from now
function arrival(minutes, now = new Date()) {
  const at = new Date(now.getTime() + minutes * 60000);
  return `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
}

// {litres, cost} of fuel for a trip, cost only with a price per litre; null for bikes and walking
function fuel(km, mode, pricePerLitre = null) {
  if (!FUEL[mode]) return null;
  const litres = km * FUEL[mode] / 100;
  return {litres, cost: pricePerLitre > 0 ? litres * pricePerLitre : null};
}

// The year of a tile source's map data, or null if unknown
function dataYear(source, now = new Date()) {
  const url = String(source || '');
  if (/mapscii\.me/.test(url)) return 2016;
  if (/openfreemap/.test(url)) return now.getFullYear();
  return null;
}

// How far to trust a route: {level: 'high' | 'medium' | 'low', why} from how old the map data is,
// how much of it is missing, and how many of the roads on the way have names (unnamed ones are often
// tracks or not well mapped)
function confidence(route, {source = null, now = new Date()} = {}) {
  const reasons = [];
  let score = 3;
  const year = dataYear(source, now);
  if (year !== null && now.getFullYear() - year >= 3) {
    score -= 1;
    reasons.push(`the map data is from ${year}`);
  }
  if (route.missing) {
    score -= 1;
    reasons.push(`${route.missing} map tile${route.missing === 1 ? ' is' : 's are'} missing`);
  }
  const named = route.steps.filter((s) => / (on|onto) /.test(s.action || s.text)).length;
  const turns = route.steps.filter((s) => !/^(Arrive|Stop)/.test(s.action || '')).length;
  if (turns >= 3 && named / turns < 0.5) {
    score -= 1;
    reasons.push('many roads on the way have no name in the map');
  }
  const level = score >= 3 ? 'high' : score === 2 ? 'medium' : 'low';
  return {level, why: reasons.length ? reasons.join('; ') : 'recent, complete map data with named roads'};
}

// One line about a route: "3.1 km, about 6 min by car, arriving about 14:32, fuel about 0.3 L"
function summary(route, {fuelPrice = null, currency = '', now = new Date()} = {}) {
  const parts = [`${utils.formatKm(route.km)}, about ${duration(route.minutes)} by ${BY[route.mode] || route.mode || 'car'}`];
  parts.push(`arriving about ${arrival(route.minutes, now)}`);
  const f = fuel(route.km, route.mode, fuelPrice);
  if (f) parts.push(`fuel about ${f.litres < 1 ? f.litres.toFixed(2) : f.litres.toFixed(1)} L${f.cost !== null ? ` (${currency ? `${currency} ` : ''}${f.cost.toFixed(2)})` : ''}`);
  if (route.stops) parts.push(`${route.stops} stop${route.stops === 1 ? '' : 's'}`);
  return parts.join(', ');
}

module.exports = {duration, arrival, fuel, dataYear, confidence, summary, FUEL};
