// Speaks offline. With Piper (a free neural voice, https://github.com/rhasspy/piper) and a voice of the language
// installed, it sounds natural; else the system's speech program (spd-say, espeak, say, PowerShell) speaks.
// Only the newest waiting sentence is kept.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const childProcess = require('child_process');
const Phrases = require('./Phrases');

// programs and their arguments for a sentence in a language (its Phrases entry: voice code and espeak voice)
const ENGINES = {
  linux: [['spd-say', (text, L) => ['-w', '-l', L.voice.split('-')[0], text]], ['espeak-ng', (text, L) => ['-v', L.espeak, text]], ['espeak', (text, L) => ['-v', L.espeak, text]]],
  darwin: [['say', (text) => [text]]],
  // the text goes in an environment variable, never into the command
  win32: [['powershell', () => ['-NoProfile', '-Command',
    'Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; ' +
    'try { $s.SelectVoiceByHints(0, 0, 0, [Globalization.CultureInfo]$env:MAPSCII_LANG) } catch {}; $s.Speak($env:MAPSCII_SAY)']]],
};
// programs that play a sound file
const PLAYERS = {linux: [['paplay', []], ['aplay', ['-q']], ['pw-play', []]], darwin: [['afplay', []]],
  win32: [['powershell', ['-NoProfile', '-Command', '(New-Object Media.SoundPlayer $env:MAPSCII_WAV).PlaySync()']]]};

// Whether a program is on the PATH
function onPath(program) {
  const dirs = (process.env.PATH || '').split(path.delimiter);
  const names = process.platform === 'win32' ? [`${program}.exe`, program] : [program];
  return dirs.some((dir) => names.some((name) => {
    try {
      fs.accessSync(path.join(dir, name), fs.constants.X_OK);
      return true;
    } catch (error) {
      return false;
    }
  }));
}

// The Piper voices in a folder: {model file name: path}, e.g. 'fr_FR-siwis-medium.onnx'
function piperVoices(folder) {
  try {
    return fs.readdirSync(folder).filter((f) => f.endsWith('.onnx') && fs.existsSync(path.join(folder, `${f}.json`)));
  } catch (error) {
    return [];
  }
}

// high-quality voices first
const quality = (file) => ({high: 0, medium: 1, low: 2, x_low: 3}[(file.match(/-(high|medium|low|x_low)\.onnx$/) || [])[1]] || 4);

class Voice {
  // options: {engine: [program, args(text, L)], spawn (for tests), voicesDir: where Piper and its voices are}
  constructor({engine = undefined, spawn = childProcess.spawn, platform = process.platform, voicesDir = null} = {}) {
    this.engine = engine !== undefined ? engine : (ENGINES[platform] || ENGINES.linux).find(([program]) => onPath(program)) || null;
    this.spawn = spawn;
    this.speaking = false;
    this.waiting = null;
    this.on = true;
    // the language of the sentences, a code of Phrases.LANGUAGES
    this.language = 'en';
    this.voicesDir = voicesDir;
    const local = voicesDir ? path.join(voicesDir, 'piper', platform === 'win32' ? 'piper.exe' : 'piper') : null;
    this.piper = engine !== undefined ? null : local && fs.existsSync(local) ? local : onPath('piper') ? 'piper' : null;
    this.player = (PLAYERS[platform] || PLAYERS.linux).find(([program]) => onPath(program)) || null;
  }

  // Whether anything can speak
  get available() {
    return !!(this.engine || this._piperModel());
  }

  // What speaks the current language: "Piper (fr_FR-siwis-medium)", or the speech program's name
  get name() {
    const model = this._piperModel();
    return model ? `Piper (${path.basename(model, '.onnx')})` : this.engine ? this.engine[0] : null;
  }

  // The Piper voice for the current language, or null: the one chosen for it (--use-voice), else one named like
  // its voice code (fr_FR, then fr), the best quality first
  _piperModel() {
    if (!this.piper || !this.player || !this.voicesDir) return null;
    const code = Phrases.lang(this.language).voice.replace('-', '_');
    const voices = piperVoices(this.voicesDir).sort((a, b) => quality(a) - quality(b));
    const chosen = Voice.chosen(this.voicesDir)[this.language];
    if (chosen && voices.includes(`${chosen}.onnx`)) return path.join(this.voicesDir, `${chosen}.onnx`);
    const found = voices.find((f) => f.startsWith(`${code}-`)) || voices.find((f) => f.startsWith(`${code.split('_')[0]}_`));
    return found ? path.join(this.voicesDir, found) : null;
  }

  // Says a sentence, or keeps it as the next one; returns whether it will be said. clips: recordings of the
  // sentence in a person's voice (see Recordings), played in order instead when there is a player
  say(text, clips = null) {
    const recorded = clips && clips.length && this.player ? clips : null;
    if (!this.on || !text || (!this.available && !recorded)) return false;
    if (this.speaking) {
      this.waiting = {text, clips: recorded};
      return true;
    }
    this._speak({text, clips: recorded});
    return true;
  }

  // Speaks a sentence ({text, clips}) with the recordings, Piper or the speech program, then the waiting one
  _speak({text, clips}) {
    this.speaking = true;
    let finished = false;
    const done = () => {
      // (a program may report both an error and its exit: the next sentence once)
      if (finished) return;
      finished = true;
      this.speaking = false;
      const next = this.waiting;
      this.waiting = null;
      if (next && this.on) this._speak(next);
    };
    if (clips) {
      this._play(clips, done);
      return;
    }
    const model = this._piperModel();
    if (model) {
      this._piper(text, model, done);
      return;
    }
    if (!this.engine) {
      done();
      return;
    }
    const [program, args] = this.engine;
    const L = Phrases.lang(this.language);
    let child;
    try {
      child = this.spawn(program, args(text, L), {stdio: 'ignore', env: Object.assign({}, process.env, {MAPSCII_SAY: text, MAPSCII_LANG: L.voice})});
    } catch (error) {
      this._failed();
      return;
    }
    child.on('error', () => this._failed());
    child.on('exit', done);
  }

  // Plays sound files one after the other, then calls done
  _play(files, done) {
    const [player, args] = this.player;
    const next = (i) => {
      if (i >= files.length) return done();
      let play;
      try {
        play = this.spawn(player, [...args, ...(process.platform === 'win32' ? [] : [files[i]])], {stdio: 'ignore', env: Object.assign({}, process.env, {MAPSCII_WAV: files[i]})});
      } catch (error) {
        done();
        return;
      }
      let over = false;
      const go = () => {
        if (over) return;
        over = true;
        next(i + 1);
      };
      play.on('error', go);
      play.on('exit', go);
    };
    next(0);
  }

  // Piper keeps running with its voice loaded (loading one takes a second or more): each sentence goes in as a
  // line, and it answers with the sound file it wrote, in order. Resolves with the file, or null if Piper failed.
  _synthesise(text, model) {
    let p = this.piperProcess;
    if (!p || p.model !== model) {
      this._stopPiper();
      let child;
      try {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mapscii-voice-'));
        child = this.spawn(this.piper, ['--model', model, '--output_dir', dir], {stdio: ['pipe', 'pipe', 'ignore']});
        p = this.piperProcess = {child, model, dir, buffer: '', queue: []};
      } catch (error) {
        return Promise.resolve(null);
      }
      const gone = () => {
        if (this.piperProcess === p) this.piperProcess = null;
        for (const resolve of p.queue.splice(0)) resolve(null);
      };
      child.on('error', gone);
      child.on('exit', gone);
      if (child.stdin) child.stdin.on('error', () => null);
      if (child.stdout) {
        child.stdout.on('data', (data) => {
          p.buffer += data;
          let at;
          while ((at = p.buffer.indexOf('\n')) !== -1) {
            const line = p.buffer.slice(0, at).trim();
            p.buffer = p.buffer.slice(at + 1);
            const resolve = p.queue.shift();
            if (resolve) resolve(line || null);
          }
        });
      }
      // (it mustn't keep MapSCII from ending)
      if (child.unref) child.unref();
    }
    return new Promise((resolve) => {
      p.queue.push(resolve);
      p.child.stdin.write(`${text.replace(/\s+/g, ' ').trim()}\n`);
    });
  }

  // Makes a sentence ready beforehand ("Now turn left", while the turn is still ahead), so it is said at once
  prepare(text) {
    const model = this._piperModel();
    if (!text || !model || !this.on) return;
    if (!this.prepared) this.prepared = new Map();
    if (this.prepared.has(text)) return;
    this.prepared.set(text, this._synthesise(text, model));
    // (only the few next ones are kept)
    while (this.prepared.size > 4) {
      const [oldest, wav] = this.prepared.entries().next().value;
      this.prepared.delete(oldest);
      wav.then((file) => file && fs.unlink(file, () => null));
    }
  }

  // Says a sentence with Piper (prepared beforehand, or made now) and the player; if Piper fails, the speech
  // program speaks
  _piper(text, model, done) {
    const ready = this.prepared && this.prepared.get(text);
    if (ready) this.prepared.delete(text);
    (ready || this._synthesise(text, model)).then((wav) => {
      if (!wav) {
        // (Piper is gone for good: the speech program says this one, then the waiting one)
        this._stopPiper();
        this.piper = null;
        this.prepared = null;
        this._speak({text, clips: null});
        return;
      }
      const [player, args] = this.player;
      const finish = () => {
        fs.unlink(wav, () => null);
        done();
      };
      let play;
      try {
        play = this.spawn(player, [...args, ...(process.platform === 'win32' ? [] : [wav])], {stdio: 'ignore', env: Object.assign({}, process.env, {MAPSCII_WAV: wav})});
      } catch (error) {
        finish();
        return;
      }
      play.on('error', finish);
      play.on('exit', finish);
    });
  }

  // Ends the running Piper (another voice, or MapSCII ending)
  _stopPiper() {
    const p = this.piperProcess;
    this.piperProcess = null;
    if (!p) return;
    try {
      p.child.kill();
    } catch (error) {
      void 0;
    }
    try {
      fs.rmSync(p.dir, {recursive: true, force: true});
    } catch (error) {
      void 0;
    }
  }

  // Goes silent for good when the program can't run
  _failed() {
    this.speaking = false;
    this.waiting = null;
    this.engine = null;
  }
}

// The voices chosen per language: {en: 'en_US-ryan-high'} (see --use-voice)
Voice.chosen = (voicesDir) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(voicesDir, 'chosen.json'), 'utf8')) || {};
  } catch (error) {
    return {};
  }
};

// Chooses an installed voice for its language; returns the language's code
Voice.choose = (voicesDir, model) => {
  const name = String(model).replace(/\.onnx$/, '');
  if (!piperVoices(voicesDir).includes(`${name}.onnx`)) throw new Error(`${name} isn't installed (mapscii --voices lists them)`);
  const family = name.split('_')[0];
  const code = Object.keys(Phrases.LANGUAGES).find((c) => c === family || Phrases.lang(c).voice.split('-')[0] === family) || family;
  const chosen = Object.assign(Voice.chosen(voicesDir), {[code]: name});
  fs.writeFileSync(path.join(voicesDir, 'chosen.json'), JSON.stringify(chosen, null, 1) + '\n');
  return code;
};

Voice.ENGINES = ENGINES;
Voice.piperVoices = piperVoices;
module.exports = Voice;
