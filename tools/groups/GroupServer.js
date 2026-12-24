// Groups of people who travel together: each shares where they are, a chat (with voice and video calls, whose
// connections it passes on), the routes they follow, and the ways the others suggest for them. One person makes the
// group and is its admin: they invite others by their email (a code each, sent by email or SMS), and choose who is
// in the chat. Everyone has an account (see Accounts.js): joining needs one, verified, with the invitation's email,
// and every connection says whose it is with the account's session - so someone taken out of a group, even logged
// in, no longer sees its people or its chat.
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const http = require('http');
const WebSocket = require('ws');
const Accounts = require('./Accounts');

const LIMITS = {groups: 2000, members: 50, messages: 500, text: 4000, frame: 256 * 1024, route: 600, via: 8, file: 25e6, wave: 64};
// a message can be deleted for everyone this long after it was sent (after: only on one's own phone), edited this long
// (as WhatsApp: about two and a half days)
const UNSEND_MINUTES = 60 * 60;
const EDIT_MINUTES = 15;
// the colours people are drawn in, in the order they join
const COLOURS = ['#34d399', '#f472b6', '#60a5fa', '#fbbf24', '#a78bfa', '#f87171', '#22d3ee', '#fb923c', '#a3e635', '#e879f9'];
// codes without letters that look alike (no 0/O, 1/I/L)
const CODE_LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

// Escapes text for HTML
const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;'})[c]);
// A random code of n letters
const code = (n) => Array.from(crypto.randomBytes(n), (b) => CODE_LETTERS[b % CODE_LETTERS.length]).join('');
// Text cut to a length, on one line or not
const clip = (text, n, oneLine = false) => {
  const s = String(text === undefined || text === null ? '' : text);
  return (oneLine ? s.replace(/\s+/g, ' ').trim() : s).slice(0, n);
};
const num = (v) => typeof v === 'number' && Number.isFinite(v);

// A position from a message, checked: {lat, lon, accuracy, heading, speed, at}, or null
function readPosition(m) {
  if (!m || !num(m.lat) || !num(m.lon) || Math.abs(m.lat) > 90 || Math.abs(m.lon) > 180) return null;
  const p = {lat: +m.lat.toFixed(6), lon: +m.lon.toFixed(6), at: new Date().toISOString()};
  if (num(m.accuracy) && m.accuracy >= 0) p.accuracy = Math.round(m.accuracy);
  if (num(m.heading)) p.heading = Math.round(((m.heading % 360) + 360) % 360);
  if (num(m.speed) && m.speed >= 0) p.speed = Math.round(m.speed * 10) / 10;
  return p;
}

// Emails, when no way to send them is given: written in the server's log (its admin passes the codes on)
function logMail(to, subject, text) {
  console.log(`--- email to ${to}: ${subject}\n${text}`);
  return Promise.resolve();
}

class GroupServer {
  // folder: where the groups and accounts are kept (null: nowhere); mail(to, subject, text): sends an email
  // gifKey: a Tenor key, for the chats' GIFs; fetch: how the server reaches Tenor
  // mailDelivery: 'log' when mail only writes the codes down (as without a mail command), for the app to say so
  // openAccounts: a test server, where a username is enough to log in (no email, password or code) and an
  // invitation works for anyone with its code
  // lan: the address other phones on the Wi-Fi open the app at (a test server's), for invitation links
  constructor({folder = null, mail = logMail, mailDelivery = null, gifKey = null, openAccounts = false, lan = null, fetch = typeof global.fetch === 'function' ? global.fetch : null} = {}) {
    this.openAccounts = openAccounts;
    this.lan = lan;
    this.folder = folder;
    this.gifKey = gifKey;
    this.fetch = fetch;
    this.groups = new Map();
    this.accounts = new Accounts({mail, onChange: () => this._saveSoon(), delivery: mailDelivery || (mail === logMail ? 'log' : 'email')});
    // the files sent in the chats, kept in memory when there is no folder: {group-file: Buffer}
    this.blobs = new Map();
    // an invitation's code -> {group, member}
    this.byCode = new Map();
    // member id -> Set of sockets
    this.sockets = new Map();
    // status: account id -> [{id, at, until, instant, caption, items, seen}]; the files of statuses: id -> {owner, ...}
    this.statuses = new Map();
    this.statusFiles = {};
    this.wss = new WebSocket.Server({noServer: true, maxPayload: LIMITS.frame});
    this.wss.on('connection', (ws) => this._connected(ws));
    if (folder) this._load();
  }

  // ---- the groups kept ----

  _load() {
    let data = {};
    try {
      data = JSON.parse(fs.readFileSync(path.join(this.folder, 'groups.json'), 'utf8'));
    } catch (error) {
      data = {};
    }
    this.accounts.load(data);
    for (const [id, list] of Array.isArray(data.statuses) ? data.statuses : []) if (Array.isArray(list)) this.statuses.set(id, list);
    this.statusFiles = data.statusFiles && typeof data.statusFiles === 'object' ? data.statusFiles : {};
    for (const group of Array.isArray(data.groups) ? data.groups : []) {
      if (!group || !group.id || !Array.isArray(group.members)) continue;
      group.messages = Array.isArray(group.messages) ? group.messages : [];
      group.routes = group.routes && typeof group.routes === 'object' ? group.routes : {};
      group.files = group.files && typeof group.files === 'object' ? group.files : {};
      group.call = null;
      this._index(group);
    }
  }

  // Adds a group to the list, its invitations by code
  _index(group) {
    this.groups.set(group.id, group);
    for (const member of group.members) if (member.code) this.byCode.set(member.code, {group, member});
  }

  // Saves the groups a little later
  _saveSoon() {
    if (!this.folder || this.saveTimer) return;
    this.saveTimer = setTimeout(() => this._save(), 2000);
  }

  _save() {
    clearTimeout(this.saveTimer);
    this.saveTimer = null;
    if (!this.folder) return;
    fs.mkdirSync(this.folder, {recursive: true});
    const file = path.join(this.folder, 'groups.json');
    const groups = [...this.groups.values()].map((g) => Object.assign({}, g, {call: undefined}));
    this._pruneStatuses();
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(Object.assign({groups, statuses: [...this.statuses.entries()], statusFiles: this.statusFiles}, this.accounts.toJSON())), {mode: 0o600});
    fs.renameSync(`${file}.tmp`, file);
  }

  // ---- what each person sees ----

  // The group as a member sees it: its people (the admin also sees who is invited and their codes), the routes,
  // the call; the chat's history only for those in the chat
  view(group, me) {
    const visible = group.members.filter((m) => m.joined || me.admin || m.invitedBy === me.id);
    return {
      id: group.id, name: group.name, dm: !!group.dm, created: group.created, you: me.id, admin: !!me.admin, inChat: !!me.inChat,
      members: visible.map((m) => this.person(m, me)),
      routes: group.routes, call: group.call, pinned: me.inChat ? (group.pinned || []) : [],
    };
  }

  // One person, as another sees them
  person(m, viewer) {
    const account = m.account ? this.accounts.byId.get(m.account) : null;
    const out = {id: m.id, name: account ? account.username : m.name, avatar: (account && account.picture) || '🙂', bio: account ? account.bio : '',
      thought: account ? Accounts.liveThought(account) : null, lastActive: (account && account.lastActive) || null,
      colour: m.colour, admin: !!m.admin, inChat: !!m.inChat, joined: !!m.joined,
      online: (this.sockets.get(m.id) || new Set()).size > 0, position: m.position || null};
    if (viewer && (viewer.admin || m.invitedBy === viewer.id) && !m.joined) Object.assign(out, {code: m.code, email: m.email, phone: m.phone || '', invitedBy: m.invitedBy || null});
    return out;
  }

  // Sends a message to some of a group's people (all by default)
  _tell(group, message, who = () => true) {
    for (const m of group.members) {
      if (!who(m)) continue;
      for (const ws of this.sockets.get(m.id) || []) send(ws, message);
    }
  }

  // Sends each person their own view of the group (after a change of its people)
  _tellGroup(group) {
    for (const m of group.members) {
      for (const ws of this.sockets.get(m.id) || []) send(ws, {t: 'group', group: this.view(group, m)});
    }
  }

  // Whether a person sees a message (a private one: its writer and the one it is for)
  static sees(msg, member) {
    return !msg.to || msg.to === member.id || msg.from === member.id;
  }

  // The chat's last messages a person sees
  _history(group, member) {
    return member.inChat ? group.messages.filter((msg) => GroupServer.sees(msg, member)).slice(-200) : [];
  }

  // A line in the chat; returns it. Who it is for (its audience) is kept, and who got and read it: the ticks.
  _post(group, message) {
    const msg = Object.assign({id: code(10), at: new Date().toISOString()}, message);
    if (msg.from) {
      msg.audience = msg.to ? [msg.to] : group.members.filter((m) => m.inChat && m.joined && m.id !== msg.from).map((m) => m.id);
      msg.got = [];
      msg.seen = [];
    }
    group.messages.push(msg);
    if (group.messages.length > LIMITS.messages) {
      for (const old of group.messages.splice(0, group.messages.length - LIMITS.messages)) if (old.file) this._dropFile(group, old.file.id);
    }
    this._tell(group, {t: 'msg', group: group.id, msg}, (m) => m.inChat && GroupServer.sees(msg, m));
    this._saveSoon();
    return msg;
  }

  // A message changed (edited, deleted for everyone): told to those who see it
  _update(group, msg) {
    this._tell(group, {t: 'update', group: group.id, msg}, (m) => m.inChat && GroupServer.sees(msg, m));
    this._saveSoon();
  }

  // Who got, read and opened a message: told to its writer
  _receipt(group, msg) {
    const writer = group.members.find((m) => m.id === msg.from);
    if (!writer) return;
    for (const ws of this.sockets.get(writer.id) || []) send(ws, {t: 'receipt', group: group.id, id: msg.id, got: msg.got, seen: msg.seen, opened: msg.opened || []});
  }

  // ---- the files sent in the chats ----

  _blobPath(group, id) {
    return path.join(this.folder, 'files', `${group.id}-${id}`);
  }

  _keepFile(group, id, data) {
    if (!this.folder) return this.blobs.set(`${group.id}-${id}`, data);
    fs.mkdirSync(path.join(this.folder, 'files'), {recursive: true});
    fs.writeFileSync(this._blobPath(group, id), data, {mode: 0o600});
  }

  _readFile(group, id) {
    if (!this.folder) return this.blobs.get(`${group.id}-${id}`) || null;
    try {
      return fs.readFileSync(this._blobPath(group, id));
    } catch (error) {
      return null;
    }
  }

  _dropFile(group, id) {
    delete group.files[id];
    if (!this.folder) return this.blobs.delete(`${group.id}-${id}`);
    fs.rm(this._blobPath(group, id), {force: true}, () => null);
  }

  // A poll, an event, a GIF or a sticker in a message (checked), or null
  static special(m) {
    if (m.poll && typeof m.poll === 'object') {
      const question = clip(m.poll.question, 300, true);
      const options = (Array.isArray(m.poll.options) ? m.poll.options : []).map((o) => clip(o, 100, true)).filter(Boolean).slice(0, 12);
      if (!question || options.length < 2) throw new Error('a poll needs a question and two answers or more');
      return {kind: 'poll', poll: {question, multi: !!m.poll.multi, options: options.map((text) => ({text, votes: []}))}};
    }
    if (m.event && typeof m.event === 'object') {
      const title = clip(m.event.title, 120, true);
      const when = Date.parse(m.event.when);
      if (!title || !Number.isFinite(when)) throw new Error('an event needs a title and a date');
      const event = {title, when: new Date(when).toISOString(), note: clip(m.event.note, 500).trim(), answers: {}};
      const place = m.event.place && readPosition(m.event.place);
      if (place) event.place = {lat: place.lat, lon: place.lon, name: clip(m.event.place.name, 80, true)};
      return {kind: 'event', event};
    }
    if (m.gif && typeof m.gif === 'object') {
      // only GIFs from Tenor's or GIPHY's servers
      const ok = (u) => typeof u === 'string' && /^https:\/\/(media\d*\.tenor\.com|media\d*\.giphy\.com|i\.giphy\.com)\/[\w./%-]+$/.test(u);
      if (!ok(m.gif.url) || (m.gif.preview && !ok(m.gif.preview))) throw new Error('that GIF can\'t be sent');
      return {kind: 'gif', gif: {url: m.gif.url, preview: m.gif.preview || m.gif.url, w: num(m.gif.w) ? Math.round(m.gif.w) : null, h: num(m.gif.h) ? Math.round(m.gif.h) : null, title: clip(m.gif.title, 80, true)}};
    }
    if (typeof m.sticker === 'string' && !m.file) {
      const sticker = m.sticker.trim();
      if (!sticker || sticker.length > 16 || /[<>&"]/.test(sticker)) throw new Error('that sticker can\'t be sent');
      return {kind: 'sticker', sticker};
    }
    return null;
  }

  // GIFs to choose from (Tenor's, with the server's key): those for some words, or those in fashion
  async gifs(words) {
    if (!this.gifKey) throw Object.assign(new Error('GIFs need a Tenor key on the groups server (--gif-key)'), {status: 503});
    const q = String(words || '').trim().slice(0, 60);
    const url = `https://tenor.googleapis.com/v2/${q ? 'search' : 'featured'}?key=${encodeURIComponent(this.gifKey)}&client_key=dotpath&limit=24&media_filter=gif,tinygif&contentfilter=medium${q ? `&q=${encodeURIComponent(q)}` : ''}`;
    let data;
    try {
      const res = await this.fetch(url);
      if (!res.ok) throw new Error(`Tenor said ${res.status}`);
      data = await res.json();
    } catch (error) {
      throw Object.assign(new Error(`GIFs couldn't be found: ${error.message}`), {status: 502});
    }
    return (data.results || []).map((r) => {
      const f = r.media_formats || {};
      const gif = f.gif || f.tinygif;
      const tiny = f.tinygif || f.gif;
      return gif && tiny ? {url: gif.url, preview: tiny.url, w: (gif.dims || [])[0], h: (gif.dims || [])[1], title: r.content_description || ''} : null;
    }).filter(Boolean);
  }

  // ---- a group's life ----

  // The member an account is in a group, or null
  memberOf(group, account) {
    return group.members.find((m) => m.account === account.id) || null;
  }

  // The groups an account is in: [{id, name}]
  groupsOf(account) {
    return [...this.groups.values()].filter((g) => this.memberOf(g, account)).map((g) => ({id: g.id, name: g.name, dm: !!g.dm}));
  }

  // A conversation of two (a direct message): found, or made, between two accounts that share a group. It is a
  // chat like a group's (files, voice notes, calls...), with no admin and no invitations
  dm(account, other) {
    const ids = [account.id, other.id].sort().join(' ');
    for (const g of this.groups.values()) {
      if (g.dm && g.members.map((m) => m.account).sort().join(' ') === ids) return g;
    }
    if (this.groups.size >= LIMITS.groups) throw new Error('this server has too many groups');
    const group = {id: code(12), name: '', dm: true, created: new Date().toISOString(), members: [], messages: [], routes: {}, files: {}, call: null};
    this._member(group, {account, inChat: true});
    this._member(group, {account: other, inChat: true});
    this._index(group);
    this._saveSoon();
    return group;
  }

  // Tells an account's phones that its list of groups changed (a new conversation)
  _tellAccount(accountId, message) {
    const told = new Set();
    for (const g of this.groups.values()) {
      for (const m of g.members) {
        if (m.account !== accountId) continue;
        for (const ws of this.sockets.get(m.id) || []) {
          if (told.has(ws)) continue;
          told.add(ws);
          send(ws, message);
        }
      }
    }
  }

  // Makes a group with an account as its admin; returns {group, member}
  create(name, account) {
    if (this.groups.size >= LIMITS.groups) throw new Error('this server has too many groups');
    const group = {id: code(12), name: clip(name, 60, true) || 'Our group', created: new Date().toISOString(), members: [], messages: [], routes: {}, files: {}, call: null};
    const member = this._member(group, {account, admin: true, inChat: true});
    this._index(group);
    this._post(group, {kind: 'system', text: `${member.name} made the group`});
    return {group, member};
  }

  // A new person of a group: an account (who made it), or someone invited by their email
  _member(group, {account = null, name = '', email = '', phone = '', admin = false, inChat = false}) {
    if (group.members.length >= LIMITS.members) throw new Error(`a group has at most ${LIMITS.members} people`);
    const member = {id: code(8), account: account ? account.id : null, name: account ? account.username : clip(name, 40, true) || 'Someone',
      email: account ? account.email : email, phone: clip(phone, 20, true), colour: COLOURS[group.members.length % COLOURS.length],
      code: account ? null : code(10), admin, inChat, joined: account ? new Date().toISOString() : null, position: null};
    group.members.push(member);
    if (member.code) this.byCode.set(member.code, {group, member});
    this._saveSoon();
    return member;
  }

  // Joins with an invitation's code, as an account with the email it was sent to; returns {group, member}
  join(inviteCode, account) {
    const found = this.byCode.get(String(inviteCode || '').toUpperCase().replace(/[^A-Z0-9]/g, ''));
    if (!found) throw new Error('this invitation is not known (it was used, or cancelled)');
    const {group, member} = found;
    if (!this.openAccounts && member.email && member.email !== account.email) throw new Error('this invitation is for another email: log in with the account of the email it was sent to');
    if (this.memberOf(group, account)) throw new Error('you are in this group already');
    this.byCode.delete(member.code);
    member.code = null;
    member.account = account.id;
    member.name = account.username;
    member.joined = new Date().toISOString();
    this._post(group, {kind: 'system', text: `${member.name} joined${member.inChat ? '' : ' (not in the chat)'}`});
    this._tellGroup(group);
    return found;
  }

  // Takes a person out of a group (the last admin leaving ends the group)
  _remove(group, member, why) {
    group.members = group.members.filter((m) => m !== member);
    if (member.code) this.byCode.delete(member.code);
    delete group.routes[member.id];
    if (group.call) this._leaveCall(group, member);
    for (const ws of this.sockets.get(member.id) || []) {
      send(ws, {t: 'removed', group: group.id, why});
      ws.close();
    }
    this.sockets.delete(member.id);
    if (!group.members.some((m) => m.admin)) return this._delete(group);
    this._post(group, {kind: 'system', text: `${member.name} ${why === 'left' ? 'left' : 'is no longer in the group'}`});
    this._tellGroup(group);
    this._saveSoon();
  }

  // Ends a group
  _delete(group) {
    for (const id of Object.keys(group.files || {})) this._dropFile(group, id);
    for (const m of group.members) {
      if (m.code) this.byCode.delete(m.code);
      for (const ws of this.sockets.get(m.id) || []) {
        send(ws, {t: 'removed', group: group.id, why: 'ended'});
        ws.close();
      }
      this.sockets.delete(m.id);
    }
    this.groups.delete(group.id);
    this._saveSoon();
  }

  _leaveCall(group, member) {
    if (!group.call) return;
    group.call.people = group.call.people.filter((id) => id !== member.id);
    if (!group.call.people.length) group.call = null;
    this._tell(group, {t: 'call', group: group.id, call: group.call}, (m) => m.inChat);
  }

  // ---- the connections ----

  _connected(ws) {
    ws.alive = true;
    ws.on('pong', () => {
      ws.alive = true;
    });
    ws.counted = {since: Date.now(), n: 0};
    ws.on('message', (data) => {
      // (a flood is dropped: 60 messages in 10 s)
      const now = Date.now();
      if (now - ws.counted.since > 10000) ws.counted = {since: now, n: 0};
      if (++ws.counted.n > 60) return;
      let m;
      try {
        m = JSON.parse(String(data));
      } catch (error) {
        return send(ws, {t: 'error', error: 'not JSON'});
      }
      // (the last time this person did something, kept on their account; a minute is near enough)
      if (ws.who) this._active(ws.who.member);
      try {
        this._handle(ws, m || {});
      } catch (error) {
        send(ws, {t: 'error', error: error.message, about: m && m.t});
      }
    });
    ws.on('close', () => {
      if (!ws.who) return;
      const {group, member} = ws.who;
      const set = this.sockets.get(member.id);
      if (set) set.delete(ws);
      if (set && !set.size) {
        this.sockets.delete(member.id);
        if (group.call && group.call.people.includes(member.id)) this._leaveCall(group, member);
        const at = this._active(member, true);
        this._tell(group, {t: 'online', group: group.id, id: member.id, on: false, at});
      }
    });
  }

  // Notes that a person is active now (on their account, seen in all their groups); gives the time
  _active(member, now = false) {
    const account = member.account && this.accounts.byId.get(member.account);
    if (!account) return null;
    const at = Date.now();
    if (now || !account.lastActive || at - Date.parse(account.lastActive) > 60000) {
      account.lastActive = new Date(at).toISOString();
      this._saveSoon();
    }
    return account.lastActive;
  }

  // The socket now speaks for this person
  _welcome(ws, group, member) {
    ws.who = {group, member};
    if (!this.sockets.has(member.id)) this.sockets.set(member.id, new Set());
    const first = !this.sockets.get(member.id).size;
    this.sockets.get(member.id).add(ws);
    this._active(member, true);
    send(ws, {t: 'welcome', group: this.view(group, member), history: this._history(group, member)});
    if (first) this._tell(group, {t: 'online', group: group.id, id: member.id, on: true}, (m) => m !== member);
  }

  _handle(ws, m) {
    if (['create', 'join', 'hello'].includes(m.t)) {
      // every connection is an account's, logged in
      const account = this.accounts.bySession(m.session);
      if (!account) return send(ws, {t: 'removed', why: 'login'});
      ws.session = m.session;
      if (m.t === 'create') {
        const {group, member} = this.create(m.name, account);
        return this._welcome(ws, group, member);
      }
      if (m.t === 'join') {
        const {group, member} = this.join(m.code, account);
        return this._welcome(ws, group, member);
      }
      const group = this.groups.get(String(m.group || ''));
      const member = group && this.memberOf(group, account);
      if (!member) return send(ws, {t: 'removed', group: m.group, why: group ? 'removed' : 'ended'});
      return this._welcome(ws, group, member);
    }
    if (!ws.who) throw new Error('say hello first');
    const {group, member} = ws.who;
    // (the group may have ended, the person been removed, or logged out, on another connection)
    if (!this.groups.has(group.id) || !group.members.includes(member) || !this.accounts.bySession(ws.session)) return ws.close();
    const others = (fn) => (x) => x !== member && fn(x);
    const admin = () => {
      if (!member.admin) throw new Error('only the group\'s admin can do that');
    };
    const target = () => {
      const other = group.members.find((x) => x.id === m.id);
      if (!other) throw new Error('no such person in the group');
      return other;
    };
    switch (m.t) {
      case 'say': {
        // words, a file (a photo, video, voice note, PDF...: sent first, see api), a reply, privately to one person
        if (!member.inChat) throw new Error('you are not in the chat');
        const text = clip(m.text, LIMITS.text).trim();
        const file = m.file && group.files[m.file.id];
        if (m.file && (!file || file.by !== member.id || file.used)) throw new Error('that file was not sent here');
        // or a poll, an event, a GIF or a sticker
        const extra = GroupServer.special(m);
        if (!text && !file && !extra) return;
        const msg = Object.assign({kind: file ? 'file' : 'text', from: member.id, text}, extra || {});
        if (file && m.sticker) msg.sticker = true;
        // the people named with @: only those in the chat
        if (Array.isArray(m.mentions)) {
          const ids = m.mentions.filter((id) => group.members.some((x) => x.id === id && x.inChat && x.joined)).slice(0, LIMITS.members);
          if (ids.length) msg.mentions = [...new Set(ids)];
        }
        if (file) {
          file.used = true;
          msg.file = {id: file.id, name: file.name, type: file.type, size: file.size};
          // a voice or video note: its length, and its sound's shape ([loudness, pitch] from 0 to 1)
          if (m.note === 'voice' || m.note === 'video') msg.note = m.note;
          if (num(m.duration) && m.duration >= 0) msg.duration = Math.round(m.duration * 10) / 10;
          if (Array.isArray(m.wave)) msg.wave = m.wave.slice(0, LIMITS.wave).map((b) => (Array.isArray(b) ? b.slice(0, 2) : [b, 0.5]).map((v) => (num(v) ? Math.max(0, Math.min(1, +v.toFixed(2))) : 0)));
          // seen once: each opens it one time; its writer can't open it again
          if (m.viewOnce) {
            msg.viewOnce = true;
            file.viewOnce = true;
            msg.opened = [];
          }
        }
        const replied = m.reply && group.messages.find((x) => x.id === m.reply && GroupServer.sees(x, member));
        if (replied) msg.reply = {id: replied.id, from: replied.from, text: clip(replied.kind === 'deleted' ? '' : replied.text, 120), kind: replied.note || (replied.file ? fileKind(replied.file.type) : replied.kind)};
        if (m.to) {
          const to = group.members.find((x) => x.id === m.to && x.inChat);
          if (!to || to === member) throw new Error('a private message is for someone else in the chat');
          msg.to = to.id;
        }
        if (typeof m.ref === 'string') msg.ref = m.ref.slice(0, 24);
        return this._post(group, msg);
      }
      case 'dm': {
        // a conversation of two with someone of this group
        const target = group.members.find((x) => x.id === m.with && x.joined && x.account);
        const other = target && this.accounts.byId.get(target.account);
        if (!other || target === member) throw new Error('a direct message is for someone else in the group');
        const account = this.accounts.byId.get(member.account);
        const conversation = this.dm(account, other);
        this._tellAccount(other.id, {t: 'groups'});
        return send(ws, {t: 'dmready', group: group.id, id: conversation.id, ref: m.ref});
      }
      case 'react': {
        // an emoji on a message, one per person (the same again takes it away)
        if (!member.inChat) throw new Error('you are not in the chat');
        const msg = group.messages.find((x) => x.id === m.id && x.from && x.kind !== 'deleted' && GroupServer.sees(x, member));
        if (!msg) throw new Error('that message is no longer here');
        const emoji = String(m.emoji || '').trim();
        if (emoji && (emoji.length > 16 || /[<>&"\w]/.test(emoji))) throw new Error('a reaction is an emoji');
        msg.reactions = msg.reactions || {};
        if (!emoji || msg.reactions[member.id] === emoji) delete msg.reactions[member.id];
        else msg.reactions[member.id] = emoji;
        return this._update(group, msg);
      }
      case 'pin': {
        // a message kept at the top of the chat, for everyone in it (three at most: the oldest goes)
        if (!member.inChat) throw new Error('you are not in the chat');
        const msg = group.messages.find((x) => x.id === m.id && x.from && !x.to && x.kind !== 'deleted');
        if (!msg) throw new Error('that message can\'t be pinned');
        group.pinned = (group.pinned || []).filter((id) => id !== msg.id && group.messages.some((x) => x.id === id));
        if (m.on !== false) {
          group.pinned.unshift(msg.id);
          group.pinned = group.pinned.slice(0, 3);
          this._post(group, {kind: 'system', text: `${member.name} pinned a message`});
        }
        return this._tellGroup(group);
      }
      case 'got':
      case 'seen': {
        // the ticks: delivered to this person's phone, read by them
        for (const id of (Array.isArray(m.ids) ? m.ids : []).slice(0, 300)) {
          const msg = group.messages.find((x) => x.id === id);
          if (!msg || !msg.audience || !msg.audience.includes(member.id)) continue;
          const before = msg.got.length + msg.seen.length;
          if (!msg.got.includes(member.id)) msg.got.push(member.id);
          if (m.t === 'seen' && !msg.seen.includes(member.id)) msg.seen.push(member.id);
          if (msg.got.length + msg.seen.length !== before) this._receipt(group, msg);
        }
        return this._saveSoon();
      }
      case 'vote': {
        // a poll's answer: the options chosen (one, unless it allows several); choosing none takes the vote back
        const msg = group.messages.find((x) => x.id === m.id && x.kind === 'poll' && GroupServer.sees(x, member));
        if (!msg) throw new Error('no such poll');
        let choices = (Array.isArray(m.choices) ? m.choices : []).filter((i) => Number.isInteger(i) && i >= 0 && i < msg.poll.options.length);
        choices = [...new Set(choices)];
        if (!msg.poll.multi) choices = choices.slice(0, 1);
        msg.poll.options.forEach((option, i) => {
          option.votes = option.votes.filter((id) => id !== member.id);
          if (choices.includes(i)) option.votes.push(member.id);
        });
        return this._update(group, msg);
      }
      case 'rsvp': {
        // an event's answer: going, maybe, or not
        const msg = group.messages.find((x) => x.id === m.id && x.kind === 'event' && GroupServer.sees(x, member));
        if (!msg) throw new Error('no such event');
        if (!['yes', 'maybe', 'no'].includes(m.answer)) delete msg.event.answers[member.id];
        else msg.event.answers[member.id] = m.answer;
        return this._update(group, msg);
      }
      case 'edit': {
        const msg = group.messages.find((x) => x.id === m.id);
        if (!msg || msg.from !== member.id || msg.kind !== 'text') throw new Error('only your own words can be edited');
        if (Date.now() - Date.parse(msg.at) > EDIT_MINUTES * 60000) throw new Error(`a message can be edited for ${EDIT_MINUTES} minutes`);
        const text = clip(m.text, LIMITS.text).trim();
        if (!text) throw new Error('nothing to say');
        msg.text = text;
        msg.edited = true;
        return this._update(group, msg);
      }
      case 'unsend': {
        // deleted for everyone: by its writer (or the admin) while it is fresh; after, only on one's own phone
        const msg = group.messages.find((x) => x.id === m.id);
        if (!msg || !msg.from || (msg.from !== member.id && !member.admin)) throw new Error('only your own messages can be deleted for everyone');
        if (Date.now() - Date.parse(msg.at) > UNSEND_MINUTES * 60000) throw new Error(`a message can be deleted for everyone for ${UNSEND_MINUTES / 60} hours; after, delete it for you`);
        if (msg.file) this._dropFile(group, msg.file.id);
        for (const key of ['text', 'file', 'note', 'wave', 'duration', 'viewOnce', 'opened', 'reply', 'edited']) delete msg[key];
        msg.kind = 'deleted';
        msg.text = '';
        return this._update(group, msg);
      }
      case 'where': {
        const position = readPosition(m);
        if (!position) throw new Error('expected lat and lon');
        member.position = position;
        this._saveSoon();
        return this._tell(group, {t: 'where', group: group.id, id: member.id, position}, others(() => true));
      }
      case 'hide':
        member.position = null;
        delete group.routes[member.id];
        this._saveSoon();
        this._tell(group, {t: 'route', group: group.id, id: member.id, route: null}, others(() => true));
        return this._tell(group, {t: 'where', group: group.id, id: member.id, position: null}, others(() => true));
      case 'route': {
        // the route someone follows: where to, and its line (at most LIMITS.route points)
        let route = null;
        if (m.route && m.route.dest && Array.isArray(m.route.points)) {
          const dest = readPosition(m.route.dest);
          const points = m.route.points.slice(0, LIMITS.route).map((p) => (Array.isArray(p) && num(p[0]) && num(p[1]) ? [+p[0].toFixed(5), +p[1].toFixed(5)] : null)).filter(Boolean);
          if (dest && points.length > 1) {
            route = {dest: {lat: dest.lat, lon: dest.lon, name: clip(m.route.dest.name, 80, true)}, points, mode: clip(m.route.mode, 8, true),
              km: num(m.route.km) ? m.route.km : null, minutes: num(m.route.minutes) ? m.route.minutes : null, at: new Date().toISOString()};
          }
        }
        if (route) group.routes[member.id] = route;
        else delete group.routes[member.id];
        this._saveSoon();
        return this._tell(group, {t: 'route', group: group.id, id: member.id, route}, others(() => true));
      }
      case 'suggest': {
        // a way for someone else: the places to pass through, and a word
        const to = group.members.find((x) => x.id === m.to);
        if (!to || to === member) throw new Error('suggest a way to someone else in the group');
        const via = (Array.isArray(m.via) ? m.via : []).slice(0, LIMITS.via).map(readPosition).filter(Boolean).map(({lat, lon}) => ({lat, lon}));
        if (!via.length) throw new Error('a suggestion needs a place to pass through');
        const suggestion = {id: code(10), kind: 'suggest', from: member.id, to: to.id, via, text: clip(m.text, 300).trim(), at: new Date().toISOString()};
        this._tell(group, {t: 'suggest', group: group.id, suggestion}, (x) => x === to || x === member);
        // (in the chat too, as a card the one it is for can take from there)
        if (member.inChat) this._post(group, {kind: 'suggest', from: member.id, to: to.id, via, text: suggestion.text, sid: suggestion.id});
        return;
      }
      case 'answer': {
        // the one a way was suggested for took it, or not
        const from = group.members.find((x) => x.id === m.to);
        if (!from) return;
        this._tell(group, {t: 'answer', group: group.id, id: member.id, suggestion: clip(m.suggestion, 20), ok: !!m.ok}, (x) => x === from);
        if (member.inChat) this._post(group, {kind: 'system', text: `${member.name} ${m.ok ? 'took' : 'didn\'t take'} the way ${from.name} suggested`});
        return;
      }
      case 'invite': {
        // by their email: only an account with that email can use the code. The admin, or anyone in the chat (who
        // brings them into the chat: only the admin invites someone to share without chatting)
        if (!member.admin && !member.inChat) throw new Error('only people in the chat can invite');
        if (group.dm) throw new Error('a direct conversation is for two: make a group to invite people');
        // (a test server invites by name alone too)
        const email = this.openAccounts && !m.email ? `invited.${code(8).toLowerCase()}@test.local` : Accounts.email(m.email);
        if (group.members.some((x) => x.email === email)) throw new Error(`${email} is in the group, or invited, already`);
        const invited = this._member(group, {name: m.name, email, phone: m.phone, inChat: member.admin ? m.chat !== false : true});
        invited.invitedBy = member.id;
        send(ws, {t: 'invited', group: group.id, member: this.person(invited, member), ref: m.ref});
        return this._tellGroup(group);
      }
      case 'chat': {
        // who is in the chat: the admin chooses (an invited person may share where they are without being in it)
        admin();
        const other = target();
        other.inChat = !!m.on;
        if (!other.inChat && group.call) this._leaveCall(group, other);
        if (other.joined) this._post(group, {kind: 'system', text: `${other.name} ${other.inChat ? 'is now in' : 'left'} the chat`});
        for (const ws2 of this.sockets.get(other.id) || []) send(ws2, {t: 'welcome', group: this.view(group, other), history: this._history(group, other)});
        return this._tellGroup(group);
      }
      case 'remove':
        // (the one who invited someone may cancel the invitation, before it is used)
        if (!member.admin && !(target() && !target().joined && target().invitedBy === member.id)) admin();
        if (target() === member) throw new Error('to leave, end the group');
        return this._remove(group, target(), 'removed');
      case 'leave':
        return member.admin && group.members.filter((x) => x.admin).length === 1 ? this._delete(group) : this._remove(group, member, 'left');
      case 'end':
        admin();
        return this._delete(group);
      case 'rename':
        admin();
        group.name = clip(m.name, 60, true) || group.name;
        this._saveSoon();
        return this._tellGroup(group);
      case 'call': {
        // starts a call, or joins the one going on
        if (!member.inChat) throw new Error('you are not in the chat');
        if (!group.call) {
          group.call = {kind: m.kind === 'video' ? 'video' : 'audio', from: member.id, people: [], since: new Date().toISOString()};
          this._post(group, {kind: 'system', text: `${member.name} started a${group.call.kind === 'video' ? ' video' : 'n audio'} call`});
        }
        if (!group.call.people.includes(member.id)) group.call.people.push(member.id);
        return this._tell(group, {t: 'call', group: group.id, call: group.call}, (x) => x.inChat);
      }
      case 'hangup':
        return this._leaveCall(group, member);
      case 'signal': {
        // a call's connection details, passed on to one other person in the call
        const to = group.members.find((x) => x.id === m.to);
        if (!to || !group.call || !group.call.people.includes(member.id)) return;
        for (const ws2 of this.sockets.get(to.id) || []) send(ws2, {t: 'signal', group: group.id, from: member.id, data: m.data});
        return;
      }
      default:
        throw new Error(`unknown message ${String(m.t).slice(0, 20)}`);
    }
  }

  // ---- accounts, over HTTP: POST /groups/api/{signup, verify, resend, login, forgot, reset, update, logout},
  // GET /groups/api/{me, mine}; the session as "Authorization: Bearer <session>" ----

  // Answers an account's request; true when it was one
  api(req, res) {
    let url;
    try {
      url = new URL(req.url, 'http://localhost');
    } catch (error) {
      return false;
    }
    const m = url.pathname.match(/\/api\/([a-z]+)$/);
    if (!m) return false;
    const headers = {'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS'};
    const answer = (status, body) => {
      res.writeHead(status, headers);
      res.end(JSON.stringify(body));
    };
    if (req.method === 'OPTIONS') return answer(204, {}) || true;
    if (m[1] === 'upload' || m[1] === 'file') {
      this._fileRequest(m[1], url, req, res, answer, headers);
      return true;
    }
    if (m[1] === 'statusup' || m[1] === 'statusfile') {
      this._statusFileRequest(m[1], url, req, res, answer, headers);
      return true;
    }
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 100000) req.destroy();
    });
    req.on('end', async () => {
      try {
        const input = body ? JSON.parse(body) : {};
        const session = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
        const account = () => {
          const found = this.accounts.bySession(session);
          if (!found) throw Object.assign(new Error('log in again'), {status: 401});
          return found;
        };
        const op = m[1];
        let out;
        if (op === 'signup') out = await this.accounts.signup(input);
        else if (op === 'verify') out = this.accounts.verify(input);
        else if (op === 'resend') out = await this.accounts.resend(input);
        else if (op === 'login') out = await this.accounts.login(input);
        else if (op === 'forgot') out = await this.accounts.forgot(input);
        else if (op === 'reset') out = await this.accounts.reset(input);
        else if (op === 'me') out = {user: Accounts.public(account(), true)};
        // what kind of server this is: open accounts (a test server), and how codes are sent
        else if (op === 'info') out = {openAccounts: this.openAccounts, delivery: this.accounts.delivery, lan: this.lan || null};
        else if (op === 'quick') {
          if (!this.openAccounts) throw Object.assign(new Error('this server needs an email and a password'), {status: 403});
          out = await this.accounts.quick(input);
        }
        else if (op === 'mine') out = {groups: this.groupsOf(account())};
        else if (op === 'statuses') out = {people: this.statusList(account())};
        else if (op === 'status') out = {status: this.postStatus(account(), input)};
        else if (op === 'statusseen') out = this.statusSeen(account(), input);
        else if (op === 'statusdelete') out = this.deleteStatus(account(), input);
        else if (op === 'statusreshare') out = {status: this.reshareStatus(account(), input)};
        else if (op === 'gifs') {
          account();
          out = {gifs: await this.gifs(url.searchParams.get('q'))};
        }
        else if (op === 'update') {
          const who = account();
          out = {user: this.accounts.update(who, input)};
          // the new name and picture, everywhere they are
          for (const group of this.groups.values()) {
            const member = this.memberOf(group, who);
            if (!member) continue;
            member.name = who.username;
            this._tellGroup(group);
          }
        } else if (op === 'logout') {
          account();
          this.accounts.logout(session);
          // (its connections end too)
          for (const ws of this.wss.clients) if (ws.session === session) ws.close();
          out = {};
        } else return answer(404, {error: 'no such request'});
        answer(200, out);
      } catch (error) {
        answer(error.status || (error instanceof SyntaxError ? 400 : 500), {error: error.status || error instanceof SyntaxError ? error.message : 'the server failed'});
        if (!error.status && !(error instanceof SyntaxError)) console.error(error);
      }
    });
    return true;
  }

  // A file of a chat: sent (POST upload?group=, its bytes, X-Name and Content-Type), or fetched (GET file?group=&id=), by
  // someone in the chat; one seen once only once by each, never again by its writer
  _fileRequest(op, url, req, res, answer, headers) {
    const account = this.accounts.bySession(String(req.headers.authorization || '').replace(/^Bearer\s+/i, ''));
    const group = this.groups.get(url.searchParams.get('group') || '');
    const member = account && group && this.memberOf(group, account);
    if (!account) return answer(401, {error: 'log in again'});
    if (!member || !member.inChat) return answer(403, {error: 'you are not in this group\'s chat'});
    if (op === 'upload') {
      if (+req.headers['content-length'] > LIMITS.file) return answer(413, {error: `a file can be ${LIMITS.file / 1e6} MB at most`});
      const parts = [];
      let size = 0;
      req.on('data', (chunk) => {
        size += chunk.length;
        if (size > LIMITS.file) return req.destroy();
        parts.push(chunk);
      });
      req.on('end', () => {
        if (size > LIMITS.file) return;
        const id = code(12);
        let name = 'file';
        try {
          name = decodeURIComponent(String(req.headers['x-name'] || 'file'));
        } catch (error) {
          name = 'file';
        }
        const type = /^[\w.+-]+\/[\w.+-]+$/.test(String(req.headers['content-type'] || '')) ? req.headers['content-type'] : 'application/octet-stream';
        group.files[id] = {id, name: clip(name, 120, true).replace(/[\\/]/g, '_') || 'file', type, size, by: member.id, at: new Date().toISOString()};
        this._keepFile(group, id, Buffer.concat(parts));
        this._saveSoon();
        answer(200, {file: {id, name: group.files[id].name, type, size}});
      });
      return;
    }
    const file = group.files[url.searchParams.get('id') || ''];
    const msg = file && group.messages.find((x) => x.file && x.file.id === file.id);
    if (!file || !msg || !GroupServer.sees(msg, member)) return answer(404, {error: 'this file is no longer here'});
    if (msg.viewOnce) {
      if (msg.from === member.id) return answer(403, {error: 'sent to be seen once: not for you to open again'});
      if (msg.opened.includes(member.id)) return answer(410, {error: 'seen once, already opened'});
    }
    const data = this._readFile(group, file.id);
    if (!data) return answer(404, {error: 'this file is no longer here'});
    if (msg.viewOnce) {
      msg.opened.push(member.id);
      if (!msg.seen.includes(member.id)) msg.seen.push(member.id);
      if (!msg.got.includes(member.id)) msg.got.push(member.id);
      this._receipt(group, msg);
      this._saveSoon();
    }
    res.writeHead(200, Object.assign({}, headers, {'Content-Type': file.type, 'Content-Length': data.length, 'Cache-Control': 'private, no-store'}));
    res.end(data);
  }

  // ---- status: what each person shows the people of their groups for a day (pictures, videos, music, words, or
  // several of them); an instant is seen once by each, then gone for them ----

  // The accounts that share a group with this one (it too)
  _sharers(account) {
    const out = new Set([account.id]);
    for (const group of this.groups.values()) {
      if (!group.members.some((m) => m.account === account.id && m.joined)) continue;
      for (const m of group.members) if (m.joined && m.account) out.add(m.account);
    }
    return out;
  }

  // Tells the people who share a group with this account that its statuses changed
  _tellStatus(account) {
    const sharers = this._sharers(account);
    const told = new Set();
    for (const group of this.groups.values()) {
      for (const m of group.members) {
        if (!m.account || !sharers.has(m.account)) continue;
        for (const ws of this.sockets.get(m.id) || []) {
          if (told.has(ws)) continue;
          told.add(ws);
          send(ws, {t: 'status', from: account.id});
        }
      }
    }
  }

  // The statuses gone (a day old), and their files
  _pruneStatuses() {
    const now = Date.now();
    const gone = [];
    for (const [id, list] of this.statuses) {
      const kept = list.filter((st) => st.until > now);
      gone.push(...list.filter((st) => st.until <= now));
      if (kept.length) this.statuses.set(id, kept);
      else this.statuses.delete(id);
    }
    for (const st of gone) this._releaseFiles(st);
  }

  // The live statuses that show a file: [[owner, status]]
  _holders(fileId) {
    const now = Date.now();
    const out = [];
    for (const [owner, list] of this.statuses) {
      for (const st of list) if (st.until > now && st.items.some((item) => item.file && item.file.id === fileId)) out.push([owner, st]);
    }
    return out;
  }

  // The files of a status taken away, dropped when no other status shows them (a reshare does)
  _releaseFiles(st) {
    for (const item of st.items) if (item.file && !this._holders(item.file.id).length) this._dropStatusFile(item.file.id);
  }

  _dropStatusFile(id) {
    delete this.statusFiles[id];
    this._dropFile({id: 'status', files: {}}, id);
  }

  // A new status: {items: [{kind: 'text', text, bg} or {file: id}], caption, instant}; lasts a day
  postStatus(account, input) {
    const items = [];
    for (const item of (Array.isArray(input.items) ? input.items : []).slice(0, 10)) {
      if (item && item.kind === 'text') {
        const text = clip(item.text, 700);
        if (text) items.push({kind: 'text', text, bg: /^#[0-9a-f]{6}$/i.test(item.bg) ? item.bg : '#0f766e'});
      } else if (item && item.file) {
        const file = this.statusFiles[item.file];
        if (!file || file.owner !== account.id) throw Object.assign(new Error('that file is no longer here: send it again'), {status: 400});
        items.push({kind: fileKind(file.type), file: {id: file.id, type: file.type, name: file.name, size: file.size}});
      }
    }
    if (!items.length) throw Object.assign(new Error('a status needs a picture, a video, music or some words'), {status: 400});
    this._pruneStatuses();
    const now = Date.now();
    const status = {id: code(10), at: new Date(now).toISOString(), until: now + 24 * 3600000, instant: !!input.instant, caption: clip(input.caption || '', 300, true), items, seen: [],
      reshare: !!input.reshare && !input.instant};
    const list = this.statuses.get(account.id) || [];
    list.push(status);
    this.statuses.set(account.id, list.slice(-30));
    this._saveSoon();
    this._tellStatus(account);
    return status;
  }

  // The statuses this account sees: its own first (with who saw them), then the others', those not seen yet first
  statusList(viewer) {
    const now = Date.now();
    const people = [];
    for (const id of this._sharers(viewer)) {
      const owner = this.accounts.byId.get(id);
      if (!owner) continue;
      const mine = id === viewer.id;
      const list = (this.statuses.get(id) || []).filter((st) => st.until > now && (mine || !(st.instant && st.seen.includes(viewer.id))));
      if (!list.length) continue;
      people.push({user: Accounts.public(owner), mine, statuses: list.map((st) => Object.assign({id: st.id, at: st.at, until: st.until, instant: st.instant, caption: st.caption,
        reshare: !!st.reshare, from: st.from || null,
        items: st.items, seen: mine || st.seen.includes(viewer.id)}, mine ? {viewers: st.seen.map((v) => (this.accounts.byId.get(v) || {}).username).filter(Boolean)} : {}))});
    }
    const newest = (p) => p.statuses[p.statuses.length - 1].at;
    return people.sort((a, b) => (b.mine - a.mine) || (a.statuses.every((st) => st.seen) - b.statuses.every((st) => st.seen)) || newest(b).localeCompare(newest(a)));
  }

  // Seen: told to its owner (an instant is then gone for this person)
  statusSeen(viewer, {id}) {
    for (const [owner, list] of this.statuses) {
      const st = list.find((x) => x.id === id);
      if (!st) continue;
      if (owner !== viewer.id && this._sharers(viewer).has(owner) && !st.seen.includes(viewer.id)) {
        st.seen.push(viewer.id);
        this._saveSoon();
        const account = this.accounts.byId.get(owner);
        if (account) this._tellStatus(account);
      }
      return {};
    }
    return {};
  }

  // Takes a status of one's own away, with its files
  deleteStatus(account, {id}) {
    const list = this.statuses.get(account.id) || [];
    const st = list.find((x) => x.id === id);
    if (!st) return {};
    this.statuses.set(account.id, list.filter((x) => x !== st));
    this._releaseFiles(st);
    this._saveSoon();
    this._tellStatus(account);
    return {};
  }

  // Shares someone's status in one's own, when they allowed it (the same pictures, and whose it was)
  reshareStatus(account, {id}) {
    for (const [owner, list] of this.statuses) {
      const st = list.find((x) => x.id === id && x.until > Date.now());
      if (!st) continue;
      if (owner === account.id || !this._sharers(account).has(owner)) break;
      if (!st.reshare || st.instant) throw Object.assign(new Error('its owner keeps this status to themselves'), {status: 403});
      const by = st.from || {id: owner, username: (this.accounts.byId.get(owner) || {}).username || 'someone'};
      const now = Date.now();
      const copy = {id: code(10), at: new Date(now).toISOString(), until: now + 24 * 3600000, instant: false, caption: st.caption, items: st.items.map((item) => Object.assign({}, item)),
        seen: [], reshare: false, from: by};
      const mine = this.statuses.get(account.id) || [];
      mine.push(copy);
      this.statuses.set(account.id, mine.slice(-30));
      this._saveSoon();
      this._tellStatus(account);
      return copy;
    }
    throw Object.assign(new Error('this status is no longer here'), {status: 404});
  }

  // A status's file: sent by its owner (POST statusup, its bytes, X-Name and Content-Type), or fetched (GET
  // statusfile?id=) by its owner or someone who shares a group with them (an instant: until they have seen it)
  _statusFileRequest(op, url, req, res, answer, headers) {
    const account = this.accounts.bySession(String(req.headers.authorization || '').replace(/^Bearer\s+/i, ''));
    if (!account) return answer(401, {error: 'log in again'});
    if (op === 'statusup') {
      if (+req.headers['content-length'] > LIMITS.file) return answer(413, {error: `a file can be ${LIMITS.file / 1e6} MB at most`});
      const parts = [];
      let size = 0;
      req.on('data', (chunk) => {
        size += chunk.length;
        if (size > LIMITS.file) return req.destroy();
        parts.push(chunk);
      });
      req.on('end', () => {
        if (size > LIMITS.file) return;
        const type = /^(image|video|audio)\/[\w.+-]+$/.test(String(req.headers['content-type'] || '')) ? req.headers['content-type'] : null;
        if (!type) return answer(415, {error: 'a status takes pictures, videos and music'});
        let name = 'file';
        try {
          name = decodeURIComponent(String(req.headers['x-name'] || 'file'));
        } catch (error) {
          name = 'file';
        }
        const id = code(12);
        this.statusFiles[id] = {id, owner: account.id, type, name: clip(name, 120, true).replace(/[\\/]/g, '_') || 'file', size, at: Date.now()};
        this._keepFile({id: 'status'}, id, Buffer.concat(parts));
        this._saveSoon();
        answer(200, {file: {id, name: this.statusFiles[id].name, type, size}});
      });
      return;
    }
    const id = url.searchParams.get('id') || '';
    const file = this.statusFiles[id];
    // (any live status showing it, the owner's or a reshare, that this person sees)
    const sharers = this._sharers(account);
    const allowed = file && this._holders(id).some(([owner, st]) => owner === account.id || (sharers.has(owner) && !(st.instant && st.seen.includes(account.id))));
    if (!allowed) return answer(404, {error: 'this status is no longer here'});
    const data = this._readFile({id: 'status'}, id);
    if (!data) return answer(404, {error: 'this status is no longer here'});
    res.writeHead(200, Object.assign({}, headers, {'Content-Type': file.type, 'Content-Length': data.length, 'Cache-Control': 'private, no-store'}));
    res.end(data);
  }

  // ---- serving ----

  // Takes WebSocket connections on a path of an HTTP server (also one that serves other things)
  attach(server, at = '/groups') {
    server.on('upgrade', (req, socket, head) => {
      let url;
      try {
        url = new URL(req.url, 'http://localhost');
      } catch (error) {
        return socket.destroy();
      }
      if (url.pathname !== at && url.pathname !== `${at}/`) return;
      this.wss.handleUpgrade(req, socket, head, (ws) => this.wss.emit('connection', ws, req));
    });
    // connections that went silent are closed
    if (!this.pinger) {
      this.pinger = setInterval(() => {
        for (const ws of this.wss.clients) {
          if (!ws.alive) {
            ws.terminate();
            continue;
          }
          ws.alive = false;
          ws.ping();
        }
      }, 30000);
    }
    return this;
  }

  // Starts its own HTTP server; resolves with the port
  listen(port = 2960, host = '0.0.0.0') {
    this.server = http.createServer((req, res) => {
      if (this.api(req, res)) return;
      res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'});
      const people = this.accounts.byId.size;
      res.end(`<!doctype html><meta charset="utf-8"><title>Dotpath groups</title><body style="font:15px system-ui;margin:2em">
<h1>Dotpath groups</h1><p>${this.groups.size} group${this.groups.size === 1 ? '' : 's'}, ${people} account${people === 1 ? '' : 's'}.</p>
<p>In Dotpath, the server's address is <code>${esc(`ws://${req.headers.host || 'this-computer:2960'}/groups`)}</code> (or <code>wss://</code> behind HTTPS).</p>`);
    });
    this.attach(this.server);
    return new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(port, host, () => resolve(this.server.address().port));
    });
  }

  // Stops, keeping the groups
  stop() {
    clearInterval(this.pinger);
    this.pinger = null;
    for (const ws of this.wss.clients) ws.terminate();
    if (this.saveTimer) this._save();
    return this.server ? new Promise((resolve) => this.server.close(resolve)) : Promise.resolve();
  }
}

// What a file is, by its type: 'image', 'video', 'audio' or 'file'
function fileKind(type) {
  const m = String(type).match(/^(image|video|audio)\//);
  return m ? m[1] : 'file';
}

// Sends a message to a socket that is open
function send(ws, message) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
}

GroupServer.LIMITS = LIMITS;
module.exports = GroupServer;
