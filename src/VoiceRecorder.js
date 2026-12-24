// Records a person's voice for the navigation, phrase by phrase, with the computer's microphone (see Recordings):
// `mapscii --record-voice fr`. `mapscii --voice-phrases fr` lists the phrases and their file names instead, to
// record them on a phone and copy them in.
'use strict';
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const childProcess = require('child_process');
const Phrases = require('./Phrases');
const Recordings = require('./Recordings');

// programs that record from the microphone into a WAV file (stopped with Ctrl+C, which finishes the file)
const RECORDERS = [['arecord', (file) => ['-q', '-f', 'S16_LE', '-r', '22050', '-c', '1', file]], ['rec', (file) => ['-q', '-c', '1', '-r', '22050', file]]];
const PLAYERS = [['paplay', []], ['aplay', ['-q']], ['afplay', []], ['play', ['-q']]];

// Whether a program is on the PATH
function onPath(program) {
  return (process.env.PATH || '').split(path.delimiter).some((dir) => {
    try {
      fs.accessSync(path.join(dir, program), fs.constants.X_OK);
      return true;
    } catch (error) {
      return false;
    }
  });
}

// What to say for a phrase, in the language where MapSCII knows it, with the English meaning
function prompt(key, english, code) {
  let said = null;
  const step = {turn_left: 'Turn left', turn_right: 'Turn right', sharp_left: 'Turn sharp left', sharp_right: 'Turn sharp right',
    bear_left: 'Bear left', bear_right: 'Bear right', continue: 'Continue'}[key];
  if (step) said = Phrases.step(step, code);
  else if (/^head_/.test(key)) said = Phrases.step(`Head ${key.slice(5).replace('_', '-')}`, code);
  else if (/^m\d+$/.test(key)) said = Phrases.spokenDistance(+key.slice(1) / 1000, code);
  else if (/^km/.test(key)) said = Phrases.spokenDistance(+key.slice(2).replace('_', '.'), code);
  else if (key === 'arrived') said = Phrases.say(code, 'arrived');
  else if (key === 'new_route') said = Phrases.say(code, 'newRoute');
  else if (key === 'off_route') said = Phrases.say(code, 'off');
  else if (key === 'no_route') said = Phrases.say(code, 'none');
  return said && code !== 'en' ? `"${said}" (${english})` : `"${english}"`;
}

// The list of phrases and their files, for recording elsewhere
function list(code, folder) {
  const dir = path.join(folder, code);
  const lines = [`The phrases of a recorded voice in ${Phrases.lang(code).name}: record each as <file>.wav (or .ogg), one short`,
    `phrase per file, and put them in ${dir}`, ''];
  for (const [key, english] of Recordings.PHRASES) lines.push(`${`${key}.wav`.padEnd(22)} ${prompt(key, english, code)}`);
  lines.push('', 'If your language puts the distance first ("300 metres, in, turn left"), add order.json there with e.g.',
    '["{distance}", "in", "{action}"]. Phrases not recorded are said by the computer\'s voice.');
  return lines.join('\n');
}

// Records the phrases not yet recorded, asking at each; resolves with how many were recorded
async function record(code, folder, {input = process.stdin, output = process.stdout, all = false} = {}) {
  const recorder = RECORDERS.find(([program]) => onPath(program));
  if (!recorder) throw new Error('no recording program: install alsa-utils (arecord) or sox (rec), or record on a phone (see --voice-phrases)');
  const player = PLAYERS.find(([program]) => onPath(program));
  const dir = path.join(folder, code);
  fs.mkdirSync(dir, {recursive: true});
  const recordings = new Recordings(folder);
  const todo = all ? Recordings.PHRASES : Recordings.PHRASES.filter(([key]) => recordings.progress(code).missing.includes(key));
  const rl = readline.createInterface({input, output});
  const ask = (q) => new Promise((resolve) => rl.question(q, (answer) => resolve(answer.trim().toLowerCase())));
  const run = (program, args) => new Promise((resolve) => {
    const child = childProcess.spawn(program, args, {stdio: 'ignore'});
    child.on('error', () => resolve(false));
    child.on('exit', () => resolve(true));
  });
  output.write(`Recording the navigation phrases in ${Phrases.lang(code).name}: ${todo.length} to go (of ${Recordings.PHRASES.length}).\n` +
    'For each: press Enter, say it clearly, press Enter again. Then Enter keeps it, r records it again, s skips it, q stops.\n\n');
  // (Ctrl+C: the recording stops and is thrown away, the ones kept stay)
  let recording = null;
  let fresh = null;
  rl.on('SIGINT', () => {
    if (recording) recording.kill('SIGINT');
    if (fresh) fs.rm(fresh, {force: true}, () => process.exit(130));
    else process.exit(130);
  });
  let done = 0;
  for (let i = 0; i < todo.length; i++) {
    const [key, english] = todo[i];
    const file = path.join(dir, `${key}.wav`);
    // recorded beside it first, so a recording made before stays until the new one is kept
    fresh = path.join(dir, `${key}.new.wav`);
    for (;;) {
      const go = await ask(`[${i + 1}/${todo.length}] Say ${prompt(key, english, code)} - Enter to start, s to skip, q to stop: `);
      if (go === 'q') {
        rl.close();
        return done;
      }
      if (go === 's') break;
      const child = recording = childProcess.spawn(recorder[0], recorder[1](fresh), {stdio: 'ignore'});
      const ended = new Promise((resolve) => {
        child.on('exit', resolve);
        child.on('error', resolve);
      });
      await ask('  ● recording… Enter to stop ');
      child.kill('SIGINT');
      await ended;
      recording = null;
      // (nothing came from the microphone: say so, rather than keep an empty file)
      let size = 0;
      try {
        size = fs.statSync(fresh).size;
      } catch (error) {
        void 0;
      }
      if (size <= 44) {
        fs.rmSync(fresh, {force: true});
        output.write(`  Nothing was recorded: is a microphone connected, and does ${recorder[0]} work?\n`);
        continue;
      }
      if (player) await run(player[0], [...player[1], fresh]);
      const keep = await ask('  Enter keeps it, r again, s skip, q stop: ');
      if (keep === 'r') continue;
      if (keep === 's' || keep === 'q') {
        fs.rmSync(fresh, {force: true});
        if (keep === 'q') {
          rl.close();
          return done;
        }
        break;
      }
      fs.renameSync(fresh, file);
      done++;
      break;
    }
  }
  rl.close();
  return done;
}

module.exports = {list, record, prompt};
