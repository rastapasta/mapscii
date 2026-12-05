// Serves app/ at http://localhost:8765/; with ?local, tiles and pictures come from MapSCII's disk cache.
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const envPaths = require('env-paths');
const GroupServer = require('../tools/groups/GroupServer');

const port = +(process.argv.slice(2).find((a) => /^\d+$/.test(a)) || 8765);
const APP = path.join(__dirname, '..', 'app');
// the app is built first, so what is served is always the code as it is now (--no-build: as it was last built)
if (!process.argv.includes('--no-build')) {
  require('child_process').execFileSync(process.execPath, [path.join(__dirname, 'build-app.js')], {stdio: 'inherit'});
}
const CACHE = envPaths('mapscii').cache;
const TYPES = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.jpg': 'image/jpeg', '.pbf': 'application/x-protobuf',
  '.txt': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml'};

// Sends a response
function send(res, status, body, type = 'text/plain; charset=utf-8') {
  res.writeHead(status, {'Content-Type': type, 'Cache-Control': 'no-store'});
  res.end(body);
}

// Sends a file, or 404
function sendFile(res, file) {
  fs.readFile(file, (error, data) => {
    if (error) return send(res, 404, 'not found');
    send(res, 200, data, TYPES[path.extname(file)] || 'application/octet-stream');
  });
}

// a groups server at /groups, kept nowhere; its emails (the codes) are not sent: they are written here, and kept for
// the tests to read at /groups/test/mail
const mails = [];
// (a test server: open accounts - a username is enough to log in)
// this computer on the Wi-Fi (not Waydroid's bridge): where another phone opens the app, in invitation links
const lanAddress = Object.entries(require('os').networkInterfaces()).filter(([name]) => !/waydroid|docker|virbr|veth|br-/.test(name))
  .flatMap(([, list]) => list || []).find((a) => a.family === 'IPv4' && !a.internal);
const groups = new GroupServer({openAccounts: true, mailDelivery: 'log', lan: lanAddress ? `http://${lanAddress.address}:${port}/` : null, mail: (to, subject, text) => {
  mails.push({to, subject, text});
  // (no email is sent from here: the code is written for the one testing)
  console.log(`email to ${to}: ${subject}`);
  return Promise.resolve();
}});

const server = http.createServer((req, res) => {
  if (req.url.startsWith('/groups/api/') && groups.api(req, res)) return;
  if (req.url === '/groups/test/mail') return send(res, 200, JSON.stringify(mails), 'application/json');
  let url;
  try {
    url = new URL(req.url, 'http://localhost');
  } catch (error) {
    return send(res, 400, 'bad request');
  }
  // LOG=1 logs each request
  if (process.env.LOG) console.log(req.method, req.url);
  let p;
  try {
    p = decodeURIComponent(url.pathname);
  } catch (error) {
    return send(res, 400, 'bad request');
  }
  let m;
  if (p === '/local/tilejson.json') {
    return send(res, 200, JSON.stringify({
      tilejson: '2.0.0', tiles: ['/local/{z}/{x}/{y}.pbf'], minzoom: 0, maxzoom: 14,
      attribution: '© OpenStreetMap contributors (MapSCII disk cache)',
      vector_layers: [{id: 'road'}, {id: 'water'}, {id: 'place_label'}],
    }), 'application/json');
  }
  if ((m = p.match(/^\/local\/(\d+)\/(\d+)\/(\d+)\.pbf$/))) {
    return sendFile(res, path.join(CACHE, m[1], `${m[2]}-${m[3]}.pbf`));
  }
  if ((m = p.match(/^\/local\/pictures\/(imagery|terrain)\/(\d+)\/(\d+)-(\d+)\.(jpg|png)$/))) {
    return sendFile(res, path.join(CACHE, 'pictures', m[1], m[2], `${m[3]}-${m[4]}.${m[5]}`));
  }
  // only files inside app/
  const file = path.normalize(path.join(APP, p.endsWith('/') ? `${p}index.html` : p));
  if (!file.startsWith(APP + path.sep)) return send(res, 403, 'no');
  sendFile(res, file);
});
groups.attach(server);
// a port in use (often this server, started before and still running): said plainly, not as a crash
server.on('error', (error) => {
  if (error.code !== 'EADDRINUSE') throw error;
  console.error(`Port ${port} is already in use - the app server is probably running already (open http://localhost:${port}/).\n` +
    `To start another: node scripts/serve-app.js ${port + 1}   To find what holds it: lsof -i :${port}`);
  process.exit(1);
});
server.listen(port, () => {
  const built = (fs.readFileSync(path.join(APP, 'dist', 'app.js'), 'utf8').match(/DOTPATH_BUILD = "([^"]+)"/) || [])[1];
  console.log(`the app: http://localhost:${port}/   (no internet: http://localhost:${port}/?local)`);
  console.log(`  version of ${built || '?'} - the app shows it under the login, and in Settings, About`);
  // the other addresses it answers on: Waydroid (waydroid0), phones on the same Wi-Fi
  for (const [name, list] of Object.entries(require('os').networkInterfaces())) {
    for (const a of list || []) {
      if (a.family === 'IPv4' && !a.internal) console.log(`  also http://${a.address}:${port}/  (${name}${/waydroid/.test(name) ? ': open this one in Waydroid' : ''})`);
    }
  }
  console.log('groups: test mode - log in with just a name, no password; sign-up codes are printed here');
  waydroid();
  if (process.argv.includes('--public')) publicLink();
});

// --public: an https address anyone can open (a friend far away, by a WhatsApp link), through a free tunnel
// (localhost.run, over ssh: nothing to install). Invitation links then carry it. While it runs, anyone with the
// address can open this test server, where a name is enough to log in: for testing with people you trust.
function publicLink() {
  const {spawn} = require('child_process');
  let said = null;
  const start = () => {
    const ssh = spawn('ssh', ['-o', 'StrictHostKeyChecking=accept-new', '-o', 'ServerAliveInterval=30', '-o', 'ExitOnForwardFailure=yes',
      '-R', `80:localhost:${port}`, 'nokey@localhost.run'], {stdio: ['ignore', 'pipe', 'pipe']});
    const read = (chunk) => {
      // (the tunnel's own address, on lhr.life; not the service's pages it also names, e.g. admin.localhost.run)
      const m = String(chunk).match(/https:\/\/[a-z0-9-]+\.lhr\.life/);
      if (!m || m[0] === said) return;
      said = m[0];
      groups.lan = `${said}/`;
      console.log(`public: ${said}/  - send this (invitations carry it); anyone with it can open this test server`);
    };
    ssh.stdout.on('data', read);
    ssh.stderr.on('data', read);
    ssh.on('exit', () => {
      console.log('public: the tunnel closed - opening it again in 10 s');
      setTimeout(start, 10000).unref();
    });
    process.on('exit', () => ssh.kill());
  };
  start();
}

// Waydroid running: "localhost" in it is made this server (adb reverse), so Chrome there treats the app as secure
// (positions, the camera); tried again every 10 s, as Waydroid restarts. Said only when it changes.
function waydroid() {
  const {execFile} = require('child_process');
  const run = (args) => new Promise((resolve) => execFile('adb', args, {timeout: 8000}, (error, out, err) => resolve({error, text: `${out}${err}`})));
  let said = '';
  const say = (words) => {
    if (words !== said) console.log(`waydroid: ${(said = words)}`);
  };
  const tick = async () => {
    const at = Object.entries(require('os').networkInterfaces()).find(([name]) => /waydroid/.test(name));
    if (!at) return say('not running');
    // the container's address: the bridge's, ending in .112 (Waydroid's usual one)
    const bridge = (at[1].find((a) => a.family === 'IPv4') || {}).address;
    if (!bridge) return;
    const device = `${bridge.replace(/\.\d+$/, '')}.112:5555`;
    const check = await run(['-s', device, 'reverse', '--list']);
    if (!check.error && check.text.includes(`tcp:${port}`)) return say(`ready - in Waydroid's Chrome open http://localhost:${port}/`);
    const connect = await run(['connect', device]);
    if (connect.error && /ENOENT/.test(String(connect.error.code))) return say('adb is not installed (sudo apt install adb)');
    const reverse = await run(['-s', device, 'reverse', `tcp:${port}`, `tcp:${port}`]);
    if (!reverse.error) return say(`ready - in Waydroid's Chrome open http://localhost:${port}/`);
    if (/unauthorized|authenticate/.test(reverse.text + connect.text)) {
      return say('Waydroid doesn\'t trust this computer yet: in Waydroid, allow "USB debugging" (tick "Always allow"), or run once: bash scripts/waydroid-trust.sh');
    }
    say(`adb can't reach Waydroid yet (${(reverse.text || connect.text).trim().split('\n').pop()}) - trying again`);
  };
  tick();
  setInterval(tick, 10000).unref();
}
