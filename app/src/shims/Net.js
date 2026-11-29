/* Net with the browser's fetch, counting the bytes downloaded */
'use strict';
let bytes = 0;
// ms before a download is given up: long, for slow links
const TIMEOUT = 45000;
// when a download last worked, and when one last found no connection (the app tells the person it's offline)
const status = {lastOk: 0, lastFail: 0};
const meter = {
  sessionBytes: () => bytes,
  watch: () => null,
  save: () => null,
};

// Fetches a URL into a Buffer
async function fetchBuffer(url, headers = {}) {
  let res;
  try {
    // (a download that stalls gives up, so it doesn't hold one of the few download slots for ever)
    res = await fetch(url, {headers, signal: AbortSignal.timeout ? AbortSignal.timeout(TIMEOUT) : undefined});
  } catch (caught) {
    status.lastFail = Date.now();
    throw Object.assign(new Error(`no connection for ${url}`), {type: 'system', retry: caught && caught.name === 'TimeoutError'});
  }
  status.lastOk = Date.now();
  if (!res.ok) {
    throw Object.assign(new Error(`could not load ${url}: HTTP ${res.status}`), {status: res.status, retry: res.status >= 500});
  }
  let data;
  try {
    // a Buffer, as Node's fetch gives: the picture decoders use its methods
    data = Buffer.from(await res.arrayBuffer());
  } catch (caught) {
    throw Object.assign(new Error(`the download of ${url} broke off`), {type: 'system', retry: true});
  }
  bytes += data.length;
  return data;
}

// Fetches JSON
async function fetchJson(url, headers = {}) {
  return JSON.parse(new TextDecoder().decode(await fetchBuffer(url, headers)));
}

// Fetches text
async function fetchText(url, headers = {}) {
  return new TextDecoder().decode(await fetchBuffer(url, headers));
}

module.exports = {fetchBuffer, fetchJson, fetchText, meter, status, agents: {}};
