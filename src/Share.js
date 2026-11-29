// Sharing where you are, or calling for help: a short message anyone can read on any phone (a plus code with
// the town, coordinates and a map link), copied to the clipboard, and sent to the fleet server with an SOS flag.
'use strict';
/* global fetch, AbortSignal */
const childProcess = require('child_process');
const PlusCode = require('./PlusCode');

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

// The message for a place {lat, lon, accuracy, speed, heading}: sos says it is a call for help;
// town: {name, lat, lon} nearby, for the short plus code; who: a name to sign with
function message(place, {sos = false, town = null, who = '', now = new Date(), gps = true} = {}) {
  const lat = +place.lat.toFixed(5);
  const lon = +place.lon.toFixed(5);
  const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const details = [];
  if (Number.isFinite(place.accuracy)) details.push(`±${Math.round(place.accuracy)} m`);
  if (Number.isFinite(place.speed) && place.speed >= 3) details.push(`moving ${Math.round(place.speed)} km/h${Number.isFinite(place.heading) ? ` ${COMPASS[((Math.round(place.heading / 45) % 8) + 8) % 8]}` : ''}`);
  if (!gps) details.push('from the map, not a GPS');
  return [
    sos ? `SOS - I need help${who ? ` (${who})` : ''}.` : `${who ? `${who}: ` : ''}I am here`,
    `${PlusCode.address(place.lat, place.lon, town)} (${lat}, ${lon}) at ${time}${details.length ? `, ${details.join(', ')}` : ''}`,
    `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=17/${lat}/${lon}`,
  ].join('\n');
}

// Copies text to the clipboard with the first clipboard program found; resolves with its name, or null
function copy(text, spawn = childProcess.spawn) {
  const programs = process.platform === 'darwin' ? [['pbcopy', []]] : process.platform === 'win32' ? [['clip', []]] :
    [['wl-copy', []], ['xclip', ['-selection', 'clipboard']], ['xsel', ['--clipboard', '--input']]];
  return programs.reduce((tried, [program, args]) => tried.then((done) => done || new Promise((resolve) => {
    let child;
    try {
      child = spawn(program, args, {stdio: ['pipe', 'ignore', 'ignore']});
    } catch (error) {
      resolve(null);
      return;
    }
    child.on('error', () => resolve(null));
    child.on('exit', (code) => resolve(code === 0 ? program : null));
    child.stdin.on('error', () => null);
    child.stdin.end(text);
  })), Promise.resolve(null));
}

// Sends the position to a fleet server as this device, flagged as SOS if it is one; resolves with true when
// the server took it, false when it refused it (e.g. a token is needed), null when it couldn't be reached
async function toFleet(url, place, {id, sos = false, token = null}) {
  const target = `${String(url).replace(/\/+$/, '')}/report?id=${encodeURIComponent(id)}${token ? `&token=${encodeURIComponent(token)}` : ''}`;
  try {
    const res = await fetch(target, {
      method: 'POST', headers: {'Content-Type': 'application/json'},
      // (a slow link mustn't keep an SOS waiting for ever: it is said as not reached, to try again)
      signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(20000) : undefined,
      body: JSON.stringify({lat: place.lat, lon: place.lon, accuracy: place.accuracy, speed: place.speed, course: place.heading, sos}),
    });
    return res.ok;
  } catch (error) {
    return null;
  }
}

module.exports = {message, copy, toFleet};
