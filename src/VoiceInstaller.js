// Installs Piper (a free, offline neural voice) and its voices for MapSCII's languages: `mapscii --voices` lists
// them, `mapscii --install-voice fr` downloads what French needs. Voices come from Piper's own catalogue.
'use strict';
const fs = require('fs');
const path = require('path');
const childProcess = require('child_process');
const Net = require('./Net');
const Phrases = require('./Phrases');
const Voice = require('./Voice');

const CATALOGUE = 'https://huggingface.co/rhasspy/piper-voices/resolve/main/voices.json';
const FILES = 'https://huggingface.co/rhasspy/piper-voices/resolve/main/';
const RELEASE = 'https://github.com/rhasspy/piper/releases/download/2023.11.14-2/';
// Piper's program for this computer, or null
const PROGRAM = {'linux-x64': 'piper_linux_x86_64.tar.gz', 'linux-arm64': 'piper_linux_aarch64.tar.gz', 'linux-arm': 'piper_linux_armv7l.tar.gz',
  'darwin-x64': 'piper_macos_x64.tar.gz', 'darwin-arm64': 'piper_macos_aarch64.tar.gz', 'win32-x64': 'piper_windows_amd64.zip'}[`${process.platform}-${process.arch}`] || null;
const QUALITY = {high: 0, medium: 1, low: 2, x_low: 3};

// The best voice of the catalogue for a language: {key, files: [paths], bytes}, or null: the highest quality
// there is (high, about 110 MB, in a few languages; else medium, about 60 MB), the language's own region first
// (en_GB for English)
function choose(catalogue, code) {
  const wanted = Phrases.lang(code).voice.replace('-', '_');
  const family = wanted.split('_')[0];
  const voices = Object.values(catalogue).filter((v) => v && v.language && v.language.family === family);
  if (!voices.length) return null;
  const size = (v) => Object.values(v.files || {}).reduce((sum, f) => sum + ((f && f.size_bytes) || 0), 0);
  const score = (v) => (QUALITY[v.quality] === undefined ? 3 : QUALITY[v.quality]) * 10 + (v.language.code === wanted ? 0 : 1);
  const best = voices.sort((a, b) => score(a) - score(b) || size(a) - size(b))[0];
  const files = Object.keys(best.files || {}).filter((f) => /\.onnx(\.json)?$/.test(f));
  const bytes = files.reduce((sum, f) => sum + ((best.files[f] && best.files[f].size_bytes) || 0), 0);
  return {key: best.key, files, bytes};
}

// Piper's catalogue, kept for a month in voicesDir (about 40 KB to download)
async function catalogue(voicesDir) {
  const file = path.join(voicesDir, 'catalogue.json');
  try {
    if (Date.now() - fs.statSync(file).mtimeMs < 30 * 86400000) return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    void 0;
  }
  const data = await Net.fetchJson(CATALOGUE);
  fs.mkdirSync(voicesDir, {recursive: true});
  fs.writeFileSync(file, JSON.stringify(data));
  return data;
}

// The Piper voices there are for a language: lines for --voices <language>
async function models(code, voicesDir) {
  const L = Phrases.lang(code);
  const family = L.voice.split('-')[0];
  const all = Object.values(await catalogue(voicesDir)).filter((v) => v && v.language && v.language.family === family);
  const installed = Voice.piperVoices(voicesDir);
  const chosen = Voice.chosen(voicesDir)[code];
  const size = (v) => Object.values(v.files || {}).reduce((sum, f) => sum + ((f && f.size_bytes) || 0), 0);
  const rank = (v) => (QUALITY[v.quality] === undefined ? 3 : QUALITY[v.quality]);
  const lines = [`Piper voices for ${L.name} (${all.length}):`];
  for (const v of all.sort((a, b) => rank(a) - rank(b) || a.key.localeCompare(b.key))) {
    const mark = installed.includes(`${v.key}.onnx`) ? (chosen === v.key ? 'in use   ' : 'installed') : '         ';
    lines.push(`  ${mark}  ${v.key.padEnd(36)} ${v.quality.padEnd(7)} ${Math.round(size(v) / 1048576)} MB`);
  }
  if (!all.length) lines.push('  none yet: the system voice speaks it');
  lines.push('', `Install one: mapscii --install-voice ${code} --voice-model <name>. Use an installed one: mapscii --use-voice <name>.`);
  return lines.join('\n');
}

// What is installed and what can be: lines for --voices
function report(voicesDir) {
  const voice = new Voice({voicesDir});
  const installed = Voice.piperVoices(voicesDir);
  const chosen = Voice.chosen(voicesDir);
  const lines = [`Piper: ${voice.piper ? 'installed' : 'not installed'}${voice.player ? '' : ' (no sound player found: install pulseaudio-utils or alsa-utils)'}`];
  for (const code of Object.keys(Phrases.LANGUAGES)) {
    voice.language = code;
    const L = Phrases.lang(code);
    // (the one chosen with --use-voice, as the voice uses it)
    const model = (chosen[code] && installed.includes(`${chosen[code]}.onnx`) ? `${chosen[code]}.onnx` : null) || installed.find((f) => f.startsWith(`${L.voice.replace('-', '_')}-`)) || installed.find((f) => f.startsWith(`${L.voice.split('-')[0]}_`));
    lines.push(`  ${code.padEnd(4)} ${`${L.name}${L.draft ? ' (draft)' : ''}`.padEnd(22)} ${model ? `natural voice: ${model.replace(/\.onnx$/, '')}` : 'system voice'}`);
  }
  lines.push('', `Natural voices are kept in ${voicesDir}. Install one with: mapscii --install-voice fr (the best voice there is: about 110 MB where Piper has a high-quality one, else about 60 MB; Piper itself ~25 MB once).`);
  lines.push('Languages without a Piper voice (Pidgin, Hausa, Yoruba) are read by a voice of a related language.');
  return lines.join('\n');
}

// Downloads Piper (once) and the voice for a language into voicesDir; says what it does through log()
async function install(code, voicesDir, log = console.log, model = null) {
  if (!Phrases.LANGUAGES[code]) throw new Error(`no language "${code}" (there are: ${Object.keys(Phrases.LANGUAGES).join(', ')})`);
  fs.mkdirSync(voicesDir, {recursive: true});
  log('Reading the catalogue of Piper voices...');
  const all = await catalogue(voicesDir);
  let voice = choose(all, code);
  if (model) {
    const wanted = all[model];
    if (!wanted) throw new Error(`Piper has no voice "${model}" (mapscii --voices ${code} lists them)`);
    const files = Object.keys(wanted.files || {}).filter((f) => /\.onnx(\.json)?$/.test(f));
    voice = {key: wanted.key, files, bytes: files.reduce((sum, f) => sum + ((wanted.files[f] && wanted.files[f].size_bytes) || 0), 0)};
  }
  if (!voice) throw new Error(`Piper has no voice for ${Phrases.lang(code).name} yet: the system voice speaks it`);
  const piperDir = path.join(voicesDir, 'piper');
  if (!new Voice({voicesDir}).piper) {
    if (!PROGRAM) throw new Error(`Piper has no ready program for ${process.platform} ${process.arch}`);
    log(`Downloading Piper (${PROGRAM}, about 25 MB)...`);
    const archive = path.join(voicesDir, PROGRAM);
    fs.writeFileSync(archive, await Net.fetchBuffer(RELEASE + PROGRAM));
    // (the archive holds a folder "piper" with the program and its libraries)
    const unpack = PROGRAM.endsWith('.zip') ? ['tar', ['-xf', archive, '-C', voicesDir]] : ['tar', ['-xzf', archive, '-C', voicesDir]];
    const result = childProcess.spawnSync(unpack[0], unpack[1], {stdio: 'inherit'});
    fs.unlinkSync(archive);
    if (result.status !== 0 || !fs.existsSync(piperDir)) throw new Error('could not unpack Piper');
  }
  log(`Downloading the voice ${voice.key} (${Math.round(voice.bytes / 1048576)} MB)...`);
  // (all its files first, then written: a voice without its .onnx.json doesn't run)
  const downloaded = [];
  for (const file of voice.files) downloaded.push([file, await Net.fetchBuffer(FILES + file.split('/').map(encodeURIComponent).join('/'))]);
  for (const [file, data] of downloaded) fs.writeFileSync(path.join(voicesDir, path.basename(file)), data);
  return voice.key;
}

module.exports = {choose, report, install, models, catalogue};
