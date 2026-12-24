// Dotpath's side of the groups (see tools/groups): one connection per group, opened again whenever it drops (a weak
// line drops often), with what was said while it was down sent when it is back. Everything is as an account of the
// server, logged in: the phone keeps the account's session ({server, session, user}) and each group as {server, id,
// name}; the rest (its people, the chat, the routes, the call) comes from the server.
'use strict';

const KEY = 'groups';
const ACCOUNT = 'dotpath-account';
// what the chat keeps on the phone, per group
const KEEP = 500;

class GroupLink {
  // WebSocket: the browser's (or ws, in tests); fetch: for the account's requests; storage: localStorage or alike;
  // onEvent(kind, entry, ...details)
  constructor({WebSocket, fetch = (typeof window !== 'undefined' ? window.fetch.bind(window) : null), storage = null, onEvent = () => null} = {}) {
    this.WebSocket = WebSocket;
    this.fetch = fetch;
    this.storage = storage;
    this.onEvent = onEvent;
    this.account = this._read(ACCOUNT, null);
    if (!this.account || typeof this.account.session !== 'string' || typeof this.account.server !== 'string') this.account = null;
    this.entries = this._load().map((saved) => this._entry(saved));
  }

  // The groups: [{server, id, name, group (as the server shows it to us, once connected), messages, connected, unread}]
  list() {
    return this.entries.filter((e) => e.id);
  }

  // ---- the account ----

  // A request about accounts to a server (its address as for the groups: ws(s)://host/groups)
  async api(server, op, body = null, session = this.account && this.account.session) {
    const base = String(server).replace(/^ws/, 'http').replace(/\/+$/, '');
    let res;
    try {
      res = await this.fetch(`${base}/api/${op}`, {method: body ? 'POST' : 'GET', headers: Object.assign({'Content-Type': 'application/json'},
        session ? {Authorization: `Bearer ${session}`} : {}), body: body ? JSON.stringify(body) : undefined});
    } catch (error) {
      throw new Error('the server could not be reached');
    }
    let data = {};
    try {
      data = await res.json();
    } catch (error) {
      data = {};
    }
    if (!res.ok) {
      if (res.status === 401 && session && op !== 'login') this._loggedOut();
      throw Object.assign(new Error(data.error || `the server said ${res.status}`), {status: res.status});
    }
    return data;
  }

  // A new account: a code goes to its email (then verify)
  signup(server, details) {
    return this.api(server, 'signup', details, null);
  }

  // The email's code: the account is ready, and logged in
  async verify(server, email, code) {
    return this._loggedIn(server, await this.api(server, 'verify', {email, code}, null));
  }

  resend(server, email) {
    return this.api(server, 'resend', {email}, null);
  }

  // A test server's way in: a username only (see GroupServer's openAccounts)
  async quick(server, details) {
    return this._loggedIn(server, await this.api(server, 'quick', details, null));
  }

  async login(server, email, password) {
    return this._loggedIn(server, await this.api(server, 'login', {email, password}, null));
  }

  forgot(server, email) {
    return this.api(server, 'forgot', {email}, null);
  }

  async reset(server, email, code, password) {
    return this._loggedIn(server, await this.api(server, 'reset', {email, code, password}, null));
  }

  // Changes our username, picture or bio
  async update(changes) {
    const {user} = await this.api(this.account.server, 'update', changes);
    this.account.user = user;
    this._write(ACCOUNT, this.account);
    return user;
  }

  // ---- status: pictures, videos, music and words shown to the people of one's groups for a day ----

  // The statuses we see: [{user, mine, statuses: [{id, at, until, instant, caption, items, seen, viewers (ours)}]}]
  async statuses() {
    return (await this.api(this.account.server, 'statuses')).people;
  }

  // A new status: items are {kind: 'text', text, bg} or {blob, name} (sent first); instant: seen once by each;
  // reshare: the others may share it in their own status
  async postStatus({items, caption = '', instant = false, reshare = false}) {
    const sent = [];
    for (const item of items) {
      if (item.blob) sent.push({file: (await this._send('statusup', item.blob, item.name)).id});
      else sent.push(item);
    }
    return (await this.api(this.account.server, 'status', {items: sent, caption, instant, reshare})).status;
  }

  // A conversation of two with someone of a group (made the first time); resolves with its entry
  directMessage(groupId, memberId) {
    const ref = Math.random().toString(36).slice(2);
    this.dmWaiting = this.dmWaiting || new Map();
    return new Promise((resolve, reject) => {
      this.dmWaiting.set(ref, {resolve, reject});
      this.send(groupId, {t: 'dm', with: memberId, ref});
      setTimeout(() => {
        if (this.dmWaiting.delete(ref)) reject(new Error('the server didn\'t answer'));
      }, 10000);
    });
  }

  // Shares someone's status (they allowed it) in ours
  async reshareStatus(id) {
    return (await this.api(this.account.server, 'statusreshare', {id})).status;
  }

  statusSeen(id) {
    return this.api(this.account.server, 'statusseen', {id});
  }

  deleteStatus(id) {
    return this.api(this.account.server, 'statusdelete', {id});
  }

  // A status's picture, video or music, as a Blob
  async statusFile(fileId) {
    const base = String(this.account.server).replace(/^ws/, 'http').replace(/\/+$/, '');
    let res;
    try {
      res = await this.fetch(`${base}/api/statusfile?id=${encodeURIComponent(fileId)}`, {headers: {Authorization: `Bearer ${this.account.session}`}});
    } catch (error) {
      throw new Error('the server could not be reached');
    }
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw Object.assign(new Error(data.error || `the server said ${res.status}`), {status: res.status});
    }
    return res.blob();
  }

  // Sends a file's bytes to the account's server (op: its request); resolves with {id, name, type, size}
  async _send(op, blob, name) {
    const base = String(this.account.server).replace(/^ws/, 'http').replace(/\/+$/, '');
    let res;
    try {
      res = await this.fetch(`${base}/api/${op}`, {method: 'POST', body: blob,
        headers: {'Content-Type': blob.type || 'application/octet-stream', 'X-Name': encodeURIComponent(name || 'file'), Authorization: `Bearer ${this.account.session}`}});
    } catch (error) {
      throw new Error('the server could not be reached');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `the server said ${res.status}`);
    return data.file;
  }

  // Logs out: the session ends on the server too, and the groups are forgotten on this phone
  async logout() {
    if (this.account) await this.api(this.account.server, 'logout', {}).catch(() => null);
    this._loggedOut();
  }

  // Logged in: the groups of the account come (from any phone it used)
  async _loggedIn(server, {session, user}) {
    if (this.account && this.account.server !== server) this._loggedOut();
    this.account = {server, session, user};
    this._write(ACCOUNT, this.account);
    await this.refresh().catch(() => null);
    this.onEvent('account', null);
    return user;
  }

  // The account's groups, from the server: new ones are added, those it is no longer in forgotten
  async refresh() {
    if (!this.account) return;
    const {groups} = await this.api(this.account.server, 'mine');
    const ids = new Set(groups.map((g) => g.id));
    for (const entry of this.list()) if (!ids.has(entry.id)) this.forget(entry.id);
    for (const g of groups) {
      if (this.get(g.id)) continue;
      const entry = this._entry({server: this.account.server, id: g.id, name: g.name});
      entry.dm = !!g.dm;
      this.entries.push(entry);
      this._connect(entry);
    }
    this._save();
  }

  _loggedOut() {
    this.close();
    this.entries = [];
    this.account = null;
    this._write(ACCOUNT, null);
    this._save();
    this.onEvent('account', null);
  }

  // The group with this id, or null
  get(id) {
    return this.entries.find((e) => e.id === id) || null;
  }

  // Opens the connections of the groups kept (logged in), and asks for the account's groups
  connectAll() {
    if (!this.account) return;
    for (const entry of this.entries) {
      entry.gone = false;
      if (!entry.ws) this._connect(entry);
    }
    this.refresh().catch(() => null);
  }

  // Makes a group, with us its admin; resolves with its entry
  create(name) {
    if (!this.account) return Promise.reject(new Error('log in first'));
    return this._first(this.account.server, {t: 'create', name});
  }

  // Joins a group with an invitation's code (sent to our email); resolves with its entry
  join(code) {
    if (!this.account) return Promise.reject(new Error('log in first'));
    return this._first(this.account.server, {t: 'join', code});
  }

  // Sends a message to a group's server (said while offline: sent when back; a position: only the latest)
  send(id, message) {
    const entry = this.get(id);
    if (!entry) return false;
    if (entry.ws && entry.ws.readyState === 1 && entry.connected) {
      entry.ws.send(JSON.stringify(message));
      return true;
    }
    if (['where', 'route'].includes(message.t)) entry.outbox = entry.outbox.filter((m) => m.t !== message.t);
    // (a call's details are of no use later)
    if (!['signal', 'call'].includes(message.t)) entry.outbox = entry.outbox.concat(message).slice(-50);
    return false;
  }

  // Says something in a group's chat: {text, file, note, duration, wave, viewOnce, reply, to}. It shows at once as
  // waiting (entry.pending, with its ref), until the server has it.
  say(id, message) {
    const entry = this.get(id);
    if (!entry) return null;
    const ref = `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const pending = Object.assign({ref, from: entry.group && entry.group.you, at: new Date().toISOString(), kind: message.file ? 'file' : 'text', status: 'sending'}, message);
    entry.pending.push(pending);
    this.send(id, Object.assign({t: 'say', ref}, message, message.file ? {file: {id: message.file.id}} : {}, message.reply ? {reply: message.reply.id || message.reply} : {}));
    return pending;
  }

  // Sends a file to a group's server (first, then said with say); resolves with {id, name, type, size}
  async upload(id, blob, name) {
    const entry = this.get(id);
    const base = String(entry.server).replace(/^ws/, 'http').replace(/\/+$/, '');
    let res;
    try {
      res = await this.fetch(`${base}/api/upload?group=${encodeURIComponent(id)}`, {method: 'POST', body: blob,
        headers: {'Content-Type': blob.type || 'application/octet-stream', 'X-Name': encodeURIComponent(name || 'file'), Authorization: `Bearer ${this.account.session}`}});
    } catch (error) {
      throw new Error('the server could not be reached');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `the server said ${res.status}`);
    return data.file;
  }

  // A file of a chat, as a Blob (one seen once: only the first time)
  async download(id, fileId) {
    const entry = this.get(id);
    const base = String(entry.server).replace(/^ws/, 'http').replace(/\/+$/, '');
    let res;
    try {
      res = await this.fetch(`${base}/api/file?group=${encodeURIComponent(id)}&id=${encodeURIComponent(fileId)}`, {headers: {Authorization: `Bearer ${this.account.session}`}});
    } catch (error) {
      throw new Error('the server could not be reached');
    }
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw Object.assign(new Error(data.error || `the server said ${res.status}`), {status: res.status});
    }
    return res.blob();
  }

  // Tells the writers that their messages were read here (the chat is open)
  seen(id) {
    const entry = this.get(id);
    if (!entry || !entry.group) return;
    const me = entry.group.you;
    const ids = entry.messages.filter((m) => m.audience && m.audience.includes(me) && !(m.seen || []).includes(me) && !m.viewOnce).map((m) => m.id);
    if (!ids.length) return;
    for (const m of entry.messages) if (ids.includes(m.id)) m.seen = (m.seen || []).concat(me);
    this.send(id, {t: 'seen', ids});
  }

  // Tells the writers that their messages came to this phone
  _got(entry, list) {
    const me = entry.group && entry.group.you;
    const ids = list.filter((m) => m.audience && m.audience.includes(me) && !(m.got || []).includes(me)).map((m) => m.id);
    if (!ids.length) return;
    for (const m of list) if (ids.includes(m.id)) m.got = (m.got || []).concat(me);
    this.send(entry.id, {t: 'got', ids});
  }

  // Sends to every group (e.g. where we are)
  sendAll(message) {
    for (const entry of this.list()) this.send(entry.id, message);
  }

  // Leaves a group (an admin who is its only one ends it) and forgets it
  leave(id) {
    const entry = this.get(id);
    if (!entry) return;
    this.send(id, {t: 'leave'});
    // (a moment for the message to go)
    setTimeout(() => this.forget(id), 300);
  }

  // Forgets a group on this phone
  forget(id) {
    const entry = this.get(id);
    if (!entry) return;
    entry.gone = true;
    clearTimeout(entry.retry);
    if (entry.ws) entry.ws.close();
    this.entries = this.entries.filter((e) => e !== entry);
    this._save();
  }

  // Stops every connection (they are not opened again)
  close() {
    for (const entry of this.entries) {
      entry.gone = true;
      clearTimeout(entry.retry);
      if (entry.ws) entry.ws.close();
    }
  }

  // ---- inside ----

  _read(key, otherwise) {
    try {
      const text = this.storage && this.storage.getItem(key);
      return text ? JSON.parse(text) : otherwise;
    } catch (error) {
      return otherwise;
    }
  }

  _write(key, value) {
    if (!this.storage) return;
    try {
      this.storage.setItem(key, JSON.stringify(value));
    } catch (error) {
      void 0;
    }
  }

  _load() {
    const list = this._read(KEY, []);
    // (only the groups of the account logged in)
    return this.account && Array.isArray(list) ? list.filter((g) => g && g.server === this.account.server && g.id) : [];
  }

  _save() {
    this._write(KEY, this.list().map(({server, id, name}) => ({server, id, name})));
  }

  _entry(saved) {
    return {server: saved.server, id: saved.id || null, name: saved.name || '', group: null, messages: [],
      connected: false, unread: 0, outbox: [], pending: [], wait: 2000, ws: null, retry: null, gone: false, first: null};
  }

  // A new group's first connection: resolves once the server welcomes us, rejects when it refuses
  _first(server, hello) {
    const entry = this._entry({server});
    entry.first = hello;
    this.entries.push(entry);
    return new Promise((resolve, reject) => {
      entry.done = {resolve, reject};
      this._connect(entry);
    });
  }

  _connect(entry) {
    if (entry.gone) return;
    let ws;
    try {
      ws = new this.WebSocket(entry.server);
    } catch (error) {
      return this._failed(entry, `the server's address is wrong (${error.message})`);
    }
    entry.ws = ws;
    ws.onopen = () => {
      if (!this.account) return ws.close();
      ws.send(JSON.stringify(Object.assign({session: this.account.session}, entry.first || {t: 'hello', group: entry.id})));
    };
    ws.onmessage = (event) => {
      let m;
      try {
        m = JSON.parse(String(event.data));
      } catch (error) {
        return;
      }
      this._receive(entry, m);
    };
    ws.onerror = () => null;
    ws.onclose = () => {
      if (entry.ws !== ws) return;
      const was = entry.connected;
      entry.connected = false;
      entry.ws = null;
      if (entry.gone) return;
      // a new group the server never welcomed: it can't be reached
      if (entry.first) return this._failed(entry, 'the server could not be reached');
      if (was) this.onEvent('connection', entry);
      // tried again, waiting longer each time (up to a minute)
      entry.retry = setTimeout(() => this._connect(entry), entry.wait);
      entry.wait = Math.min(60000, entry.wait * 2);
    };
  }

  // A new group that failed: forgotten, with why
  _failed(entry, why) {
    entry.gone = true;
    this.entries = this.entries.filter((e) => e !== entry);
    if (entry.done) entry.done.reject(new Error(why));
    entry.done = null;
  }

  _receive(entry, m) {
    const g = entry.group;
    const member = (id) => (g ? g.members.find((x) => x.id === id) : null);
    switch (m.t) {
      case 'welcome': {
        entry.group = m.group;
        entry.id = m.group.id;
        entry.name = m.group.name;
        entry.dm = !!m.group.dm;
        entry.messages = (m.history || []).slice(-KEEP);
        // (what waited is either in the history now, or still on its way in the outbox)
        entry.pending = entry.pending.filter((p) => !entry.messages.some((x) => x.ref === p.ref));
        entry.connected = true;
        entry.wait = 2000;
        entry.first = null;
        this._save();
        // what was said while the line was down
        const waiting = entry.outbox;
        entry.outbox = [];
        for (const message of waiting) this.send(entry.id, message);
        if (entry.done) entry.done.resolve(entry);
        entry.done = null;
        this._got(entry, entry.messages);
        return this.onEvent('group', entry);
      }
      case 'group':
        entry.group = m.group;
        entry.name = m.group.name;
        this._save();
        return this.onEvent('group', entry);
      case 'msg':
        entry.messages.push(m.msg);
        if (entry.messages.length > KEEP) entry.messages.splice(0, entry.messages.length - KEEP);
        if (m.msg.ref) entry.pending = entry.pending.filter((p) => p.ref !== m.msg.ref);
        if (m.msg.from && m.msg.from !== (g && g.you)) entry.unread++;
        this._got(entry, [m.msg]);
        return this.onEvent('msg', entry, m.msg);
      case 'update': {
        const i = entry.messages.findIndex((x) => x.id === m.msg.id);
        if (i >= 0) entry.messages[i] = m.msg;
        return this.onEvent('update', entry, m.msg);
      }
      case 'receipt': {
        const msg = entry.messages.find((x) => x.id === m.id);
        if (!msg) return;
        Object.assign(msg, {got: m.got, seen: m.seen, opened: m.opened});
        return this.onEvent('receipt', entry, msg);
      }
      case 'where': {
        const who = member(m.id);
        if (!who) return;
        const before = who.position;
        who.position = m.position;
        return this.onEvent('where', entry, who, before);
      }
      case 'route':
        if (!g) return;
        if (m.route) g.routes[m.id] = m.route;
        else delete g.routes[m.id];
        return this.onEvent('route', entry, member(m.id), m.route);
      case 'online': {
        const who = member(m.id);
        if (who) who.online = m.on;
        if (who && m.at) who.lastActive = m.at;
        return this.onEvent('online', entry, who);
      }
      case 'call':
        if (g) g.call = m.call;
        return this.onEvent('call', entry, m.call);
      case 'signal':
        return this.onEvent('signal', entry, m.from, m.data);
      case 'suggest':
        return this.onEvent('suggest', entry, m.suggestion);
      case 'answer':
        return this.onEvent('answer', entry, member(m.id), m.ok);
      case 'invited':
        return this.onEvent('invited', entry, m.member, m.ref);
      case 'removed':
        // the session ended (logged out elsewhere, or a new password): log in again
        if (m.why === 'login') {
          if (entry.first) this._failed(entry, 'log in again');
          return this._loggedOut();
        }
        if (entry.first) return this._failed(entry, 'the group is not known');
        this.forget(entry.id);
        return this.onEvent('removed', entry, m.why);
      // a new conversation of ours (someone wrote to us directly): the list again
      case 'groups':
        return this.refresh().then(() => this.onEvent('groups', entry), () => null);
      case 'dmready': {
        const waiting = this.dmWaiting && this.dmWaiting.get(m.ref);
        if (waiting) {
          this.dmWaiting.delete(m.ref);
          this.refresh().then(() => waiting.resolve(this.get(m.id)), waiting.reject);
        }
        return null;
      }
      // someone's statuses changed (a new one, or ours seen)
      case 'status':
        return this.onEvent('status', entry, m.from);
      case 'error':
        if (entry.first && entry.done) {
          const done = entry.done;
          entry.done = null;
          this._failed(entry, m.error);
          return done.reject(new Error(m.error));
        }
        return this.onEvent('error', entry, m.error);
      default:
        return null;
    }
  }
}

module.exports = GroupLink;
