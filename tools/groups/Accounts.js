// The accounts of the groups server: each person has one (an email, verified with a code sent to it, a username and
// a password; a picture and a few words about them if they like). Logging in gives a session, a secret the phone
// keeps; the server keeps only its hash, and the passwords' (scrypt, with a salt each).
'use strict';
const crypto = require('crypto');

const SESSION_DAYS = 90;
const CODE_MINUTES = 15;
// tries before a wait: a password (per email, in 15 minutes), a code (per code)
const PASSWORD_TRIES = 8;
const CODE_TRIES = 5;

const sha = (text) => crypto.createHash('sha256').update(String(text)).digest('hex');
// A six-digit code
const sixDigits = () => String(crypto.randomInt(0, 1000000)).padStart(6, '0');

// Throws a refusal the person can read
function refuse(message, status = 400) {
  throw Object.assign(new Error(message), {status});
}

class Accounts {
  // mail(to, subject, text): sends an email (resolves when sent); onChange(): something to keep changed;
  // delivery: 'email', or 'log' when the codes are only written in the server's window (a test server)
  constructor({mail, onChange = () => null, delivery = 'email'} = {}) {
    this.mail = mail;
    this.delivery = delivery;
    this.onChange = onChange;
    this.byId = new Map();
    this.byEmail = new Map();
    // hash of a session's secret -> {account, expires}
    this.sessions = new Map();
    // email -> [times of wrong passwords]
    this.failures = new Map();
  }

  // ---- kept on disk ----

  toJSON() {
    return {accounts: [...this.byId.values()], sessions: [...this.sessions.entries()].map(([hash, s]) => ({hash, account: s.account, expires: s.expires}))};
  }

  load(data) {
    for (const a of (data && Array.isArray(data.accounts) ? data.accounts : [])) {
      if (!a || !a.id || !a.email) continue;
      this.byId.set(a.id, a);
      this.byEmail.set(a.email, a);
    }
    for (const s of (data && Array.isArray(data.sessions) ? data.sessions : [])) {
      if (s && s.hash && this.byId.has(s.account) && s.expires > Date.now()) this.sessions.set(s.hash, {account: s.account, expires: s.expires});
    }
  }

  // ---- checking what people type ----

  static email(text) {
    const email = String(text || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 120) refuse('that email address looks wrong');
    return email;
  }

  static username(text) {
    const name = String(text || '').replace(/\s+/g, ' ').trim();
    if (name.length < 2 || name.length > 30) refuse('a username has 2 to 30 letters');
    if (/[<>&"@]/.test(name)) refuse('a username has no < > & " or @');
    return name;
  }

  static password(text) {
    const password = String(text || '');
    if (password.length < 8) refuse('a password has at least 8 characters');
    if (password.length > 200) refuse('that password is too long');
    return password;
  }

  // A picture: a small JPEG, PNG or WebP as a data: address (or an emoji), else none
  static picture(value) {
    if (value === null || value === undefined || value === '') return null;
    if (typeof value !== 'string') refuse('that picture can\'t be used');
    if (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(value)) {
      if (value.length > 60000) refuse('that picture is too big (make it smaller)');
      return value;
    }
    const text = value.trim();
    if (text.length <= 16 && !/[<>&"]/.test(text)) return text;
    refuse('that picture can\'t be used');
  }

  // ---- signing up, verifying, logging in ----

  // A new account, not verified: a code goes to its email
  async signup({email, username, password, picture, bio}) {
    const address = Accounts.email(email);
    const name = Accounts.username(username);
    Accounts.password(password);
    const old = this.byEmail.get(address);
    // (an account never verified can be made again, e.g. with a typo fixed in the password)
    if (old && old.verified) refuse('there is already an account with this email: log in instead', 409);
    if (this._nameTaken(name, old)) refuse('this username is taken', 409);
    if (old) this._forget(old);
    const salt = crypto.randomBytes(16).toString('hex');
    const account = {id: crypto.randomBytes(8).toString('hex'), email: address, username: name, salt, hash: await hash(password, salt),
      picture: Accounts.picture(picture), bio: String(bio || '').trim().slice(0, 300), verified: false, created: new Date().toISOString(), code: null};
    this.byId.set(account.id, account);
    this.byEmail.set(address, account);
    await this._sendCode(account, 'verify');
    return {email: address, delivery: this.delivery};
  }

  _nameTaken(name, except) {
    const key = name.toLowerCase();
    return [...this.byId.values()].some((a) => a !== except && a.username.toLowerCase() === key && a.verified);
  }

  _forget(account) {
    this.byId.delete(account.id);
    this.byEmail.delete(account.email);
    for (const [h, s] of this.sessions) if (s.account === account.id) this.sessions.delete(h);
  }

  // Sends a six-digit code (to verify the email, or to set a new password)
  async _sendCode(account, purpose) {
    if (account.code && Date.now() - account.code.sent < 30000) refuse('a code was sent less than 30 seconds ago: wait a little', 429);
    const code = sixDigits();
    account.code = {hash: sha(code), purpose, expires: Date.now() + CODE_MINUTES * 60000, tries: 0, sent: Date.now()};
    this.onChange();
    const subject = purpose === 'verify' ? `Your Dotpath code: ${code}` : `Your Dotpath code for a new password: ${code}`;
    const text = `${purpose === 'verify' ? `Welcome to Dotpath, ${account.username}.\n\nYour code to verify your email is` : 'Your code to set a new password is'}\n\n    ${code}\n\n` +
      `It works for ${CODE_MINUTES} minutes. If you didn't ask for it, ignore this email.\n`;
    await this.mail(account.email, subject, text);
  }

  // Checks a code; throws when wrong
  _checkCode(account, code, purpose) {
    const c = account.code;
    if (!c || c.purpose !== purpose || c.expires < Date.now()) refuse('this code has expired: ask for a new one');
    if (c.tries >= CODE_TRIES) refuse('too many wrong codes: ask for a new one', 429);
    if (sha(String(code || '').replace(/\D/g, '')) !== c.hash) {
      c.tries++;
      this.onChange();
      refuse('that code is wrong');
    }
    account.code = null;
  }

  // A test server's way in (open accounts): a username only, no email, password or code. The same name logs in to
  // the same account again; gives a session. Only for testing - anyone can be anyone.
  async quick({username, picture, bio}) {
    const name = Accounts.username(username);
    const slug = name.toLowerCase().normalize('NFKD').replace(/[^\w]+/g, '.').replace(/^\.+|\.+$/g, '') || 'someone';
    const address = `${slug}@test.local`;
    let account = this.byEmail.get(address);
    if (!account) {
      if (this._nameTaken(name, null)) refuse('this username is taken', 409);
      const salt = crypto.randomBytes(16).toString('hex');
      account = {id: crypto.randomBytes(8).toString('hex'), email: address, username: name, salt, hash: await hash(crypto.randomBytes(16).toString('hex'), salt),
        picture: Accounts.picture(picture), bio: String(bio || '').trim().slice(0, 300), verified: true, created: new Date().toISOString(), code: null, quick: true};
      this.byId.set(account.id, account);
      this.byEmail.set(address, account);
    } else if (picture !== undefined) {
      account.picture = Accounts.picture(picture);
    }
    return this._session(account);
  }

  // Verifies the email with its code; gives a session
  verify({email, code}) {
    const account = this.byEmail.get(Accounts.email(email));
    if (!account) refuse('no account with this email');
    if (account.verified) refuse('this email is verified already: log in');
    this._checkCode(account, code, 'verify');
    account.verified = true;
    if (this._nameTaken(account.username, account)) account.username = `${account.username}-${account.id.slice(0, 4)}`;
    return this._session(account);
  }

  // Sends the verification code again
  async resend({email}) {
    const account = this.byEmail.get(Accounts.email(email));
    if (!account || account.verified) return {delivery: this.delivery};
    await this._sendCode(account, 'verify');
    return {delivery: this.delivery};
  }

  // Logs in; gives a session (an account not verified yet gets a new code instead)
  async login({email, password}) {
    const address = Accounts.email(email);
    const recent = (this.failures.get(address) || []).filter((t) => Date.now() - t < 15 * 60000);
    if (recent.length >= PASSWORD_TRIES) refuse('too many wrong passwords: try again in 15 minutes', 429);
    const account = this.byEmail.get(address);
    // (the same answer whether the email or the password is wrong)
    if (!account || await hash(String(password || ''), account.salt) !== account.hash) {
      this.failures.set(address, recent.concat(Date.now()));
      refuse('the email or the password is wrong (no account yet? create one)', 401);
    }
    this.failures.delete(address);
    if (!account.verified) {
      await this._sendCode(account, 'verify').catch(() => null);
      refuse('verify your email first: a new code was sent to it', 403);
    }
    return this._session(account);
  }

  // Asks for a new password: a code goes to the email (said the same whether there is an account or not)
  async forgot({email}) {
    const account = this.byEmail.get(Accounts.email(email));
    if (account && account.verified) await this._sendCode(account, 'reset');
    return {delivery: this.delivery};
  }

  // A new password, with the code; every other session ends
  async reset({email, code, password}) {
    const account = this.byEmail.get(Accounts.email(email));
    if (!account || !account.verified) refuse('no account with this email');
    Accounts.password(password);
    this._checkCode(account, code, 'reset');
    account.salt = crypto.randomBytes(16).toString('hex');
    account.hash = await hash(password, account.salt);
    for (const [h, s] of this.sessions) if (s.account === account.id) this.sessions.delete(h);
    return this._session(account);
  }

  _session(account) {
    const secret = crypto.randomBytes(24).toString('hex');
    this.sessions.set(sha(secret), {account: account.id, expires: Date.now() + SESSION_DAYS * 86400000});
    this.onChange();
    return {session: secret, user: Accounts.public(account, true)};
  }

  // The account of a session, or null (an expired one is ended)
  bySession(secret) {
    const s = this.sessions.get(sha(String(secret || '')));
    if (!s) return null;
    if (s.expires < Date.now()) {
      this.sessions.delete(sha(secret));
      return null;
    }
    const account = this.byId.get(s.account);
    return account && account.verified ? account : null;
  }

  logout(secret) {
    this.sessions.delete(sha(String(secret || '')));
    this.onChange();
  }

  // A thought: a few words shown with the name for 1 hour to a week ({text, hours, mood}); none when empty
  static thought(value) {
    const text = String((value && value.text) || '').replace(/\s+/g, ' ').trim().slice(0, 140);
    if (!text) return null;
    const hours = Math.max(1, Math.min(168, Math.round(+value.hours) || 24));
    // (its mood: an emoji)
    const mood = String(value.mood || '').trim();
    return Object.assign({text, until: Date.now() + hours * 3600000}, mood && mood.length <= 8 && !/[\w<>&"]/.test(mood) ? {mood} : {});
  }

  // The thought, while it lasts
  static liveThought(account) {
    return account.thought && account.thought.until > Date.now() ? account.thought : null;
  }

  // Changes the username, picture, bio or thought
  update(account, {username, picture, bio, thought}) {
    if (username !== undefined) {
      const name = Accounts.username(username);
      if (this._nameTaken(name, account)) refuse('this username is taken', 409);
      account.username = name;
    }
    if (picture !== undefined) account.picture = Accounts.picture(picture);
    if (bio !== undefined) account.bio = String(bio || '').trim().slice(0, 300);
    if (thought !== undefined) account.thought = Accounts.thought(thought);
    this.onChange();
    return Accounts.public(account, true);
  }

  // What others see of an account (own: its email too)
  static public(account, own = false) {
    const out = {id: account.id, username: account.username, picture: account.picture, bio: account.bio, thought: Accounts.liveThought(account)};
    if (own) out.email = account.email;
    return out;
  }
}

// A password's hash (scrypt)
function hash(password, salt) {
  return new Promise((resolve, reject) => crypto.scrypt(password, salt, 32, (error, key) => (error ? reject(error) : resolve(key.toString('hex')))));
}

module.exports = Accounts;
