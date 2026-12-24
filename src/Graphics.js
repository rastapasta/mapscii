// Pictures at the screen's full resolution, for terminals that show images: kitty's graphics protocol (kitty,
// WezTerm, Ghostty, Konsole), sixel (xterm, foot, mlterm, WezTerm, Windows Terminal, VS Code with images on,
// GNOME Terminal where its VTE has them) or iTerm2's (iTerm2, WezTerm, VS Code). The views (satellite, hybrid,
// relief, 3D) are then drawn as one image, a pixel of the picture to each pixel of the screen, instead of two
// colours a character; names and markers stay text, on top.
'use strict';
const Png = require('./images/Png');

// Asks the terminal what it can show: resolves with {protocol: 'kitty' | 'sixel' | 'iterm' | null, cellWidth,
// cellHeight (pixels of a character cell)}. The answers come on the input, so this runs before keys are read.
function detect(input, output, env = process.env, wait = 400) {
  const forced = String(env.MAPSCII_GRAPHICS || '').toLowerCase();
  // (a way the terminal is said to have; anything else is found out)
  const hint = ['kitty', 'sixel', 'iterm', 'off'].includes(forced) ? (forced === 'off' ? null : forced) :
    env.KITTY_WINDOW_ID || /kitty|ghostty/.test(env.TERM || '') || /ghostty/i.test(env.TERM_PROGRAM || '') ? 'kitty' :
      /iTerm\.app/.test(env.TERM_PROGRAM || '') ? 'iterm' : undefined;
  return new Promise((resolve) => {
    if (!input || !input.isTTY || !output || !output.isTTY || !input.setRawMode) {
      resolve({protocol: hint || null, cellWidth: 9, cellHeight: 18});
      return;
    }
    let answer = '';
    const wasRaw = input.isRaw;
    const finish = () => {
      clearTimeout(timer);
      input.removeListener('data', onData);
      try {
        input.setRawMode(wasRaw);
      } catch (error) {
        void 0;
      }
      input.pause();
      // (the terminal's answers: the cell size, kitty's OK, the device attributes)
      // eslint-disable-next-line no-control-regex
      const cell = answer.match(/\x1b\[6;(\d+);(\d+)t/);
      // eslint-disable-next-line no-control-regex
      const kitty = /\x1b_Gi=31;OK/.test(answer);
      // eslint-disable-next-line no-control-regex
      const da = answer.match(/\x1b\[\?([\d;]*)c/);
      const sixel = !!da && da[1].split(';').includes('4');
      resolve({
        // (VS Code's terminal shows sixel and iTerm2's images; iTerm2's are fitted to the cells, which it may not tell)
        protocol: hint !== undefined ? hint : kitty ? 'kitty' : sixel && /vscode/i.test(env.TERM_PROGRAM || '') ? 'iterm' : sixel ? 'sixel' : null,
        cellWidth: cell ? +cell[2] : 9, cellHeight: cell ? +cell[1] : 18,
      });
    };
    const onData = (data) => {
      answer += data.toString('latin1');
      // the device attributes come last: everything is in
      // eslint-disable-next-line no-control-regex
      if (/\x1b\[\?[\d;]*c/.test(answer)) finish();
    };
    const timer = setTimeout(finish, wait);
    try {
      input.setRawMode(true);
    } catch (error) {
      clearTimeout(timer);
      resolve({protocol: hint || null, cellWidth: 9, cellHeight: 18});
      return;
    }
    input.on('data', onData);
    input.resume();
    // the cell size, kitty's graphics, then the device attributes (sixel is attribute 4)
    output.write('\x1b[16t\x1b_Gi=31,s=1,v=1,a=q,t=d,f=24;AAAA\x1b\\\x1b[c');
  });
}

// The colours of a picture, at most 256, by median cut: the box of colours with the widest spread is split at
// its middle until there are enough; each colour is the average of its box. Resolves the pixels to the palette
// through a 32 x 32 x 32 table.
function palette({width, height, data}) {
  const step = Math.max(1, Math.floor(width * height / 30000));
  const sample = [];
  for (let i = 0; i < width * height; i += step) sample.push([data[i * 4], data[i * 4 + 1], data[i * 4 + 2]]);
  let boxes = [sample];
  while (boxes.length < 256) {
    let widest = -1;
    let spread = 0;
    let channel = 0;
    boxes.forEach((box, b) => {
      if (box.length < 2) return;
      for (let c = 0; c < 3; c++) {
        let lo = 255;
        let hi = 0;
        for (const p of box) {
          if (p[c] < lo) lo = p[c];
          if (p[c] > hi) hi = p[c];
        }
        if (hi - lo > spread) {
          spread = hi - lo;
          widest = b;
          channel = c;
        }
      }
    });
    if (widest === -1 || spread < 4) break;
    const box = boxes[widest].sort((a, b) => a[channel] - b[channel]);
    const half = box.length >> 1;
    boxes.splice(widest, 1, box.slice(0, half), box.slice(half));
  }
  const colours = boxes.filter((box) => box.length).map((box) => [0, 1, 2].map((c) => Math.round(box.reduce((sum, p) => sum + p[c], 0) / box.length)));
  // (a picture without pixels: one colour, so nothing is left without one)
  if (!colours.length) colours.push([0, 0, 0]);
  const table = new Int16Array(32768).fill(-1);
  const nearest = (r, g, b) => {
    const key = (r >> 3) << 10 | (g >> 3) << 5 | b >> 3;
    if (table[key] !== -1) return table[key];
    let best = 0;
    let bestD = Infinity;
    colours.forEach(([cr, cg, cb], i) => {
      const d = (cr - r) ** 2 + (cg - g) ** 2 + (cb - b) ** 2;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    table[key] = best;
    return best;
  };
  return {colours, nearest};
}

// RGB pixels as sixel, in a palette of the picture's own 256 colours, six rows at a time
function sixel(image) {
  const {width, height, data} = image;
  const {colours, nearest} = palette(image);
  const index = new Uint8Array(width * height);
  const used = new Set();
  for (let i = 0; i < width * height; i++) {
    const c = nearest(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
    index[i] = c;
    used.add(c);
  }
  const out = [`\x1bP0;1;0q"1;1;${width};${height}`];
  for (const c of used) {
    const [r, g, b] = colours[c].map((v) => Math.round(v / 255 * 100));
    out.push(`#${c};2;${r};${g};${b}`);
  }
  for (let y0 = 0; y0 < height; y0 += 6) {
    const rows = Math.min(6, height - y0);
    // the six rows of each column, by colour, in one pass
    const bands = new Map();
    for (let k = 0; k < rows; k++) {
      for (let x = 0; x < width; x++) {
        const c = index[(y0 + k) * width + x];
        let bits = bands.get(c);
        if (!bits) bands.set(c, bits = new Uint8Array(width));
        bits[x] |= 1 << k;
      }
    }
    const band = [];
    for (const [c, bits] of bands) {
      let line = `#${c}`;
      let last = -1;
      let run = 0;
      const flush = () => {
        if (run === 0) return;
        const ch = String.fromCharCode(63 + last);
        line += run > 3 ? `!${run}${ch}` : ch.repeat(run);
      };
      for (let x = 0; x < width; x++) {
        if (bits[x] === last) {
          run++;
        } else {
          flush();
          last = bits[x];
          run = 1;
        }
      }
      flush();
      band.push(line);
    }
    out.push(band.join('$'), '-');
  }
  out.push('\x1b\\');
  return out.join('');
}

// An image as kitty graphics (a PNG, sent in pieces), placed over columns x rows cells at the cursor, under the
// text; it replaces the image placed before
function kitty(image, columns, rows) {
  const b64 = Png.encode(image).toString('base64');
  const parts = [];
  for (let i = 0; i < b64.length; i += 4096) {
    const more = i + 4096 < b64.length ? 1 : 0;
    parts.push(i === 0 ? `\x1b_Ga=T,f=100,i=7,q=2,C=1,z=-1,c=${columns},r=${rows},m=${more};${b64.slice(i, i + 4096)}\x1b\\` :
      `\x1b_Gm=${more};${b64.slice(i, i + 4096)}\x1b\\`);
  }
  return parts.join('');
}

// An image as an iTerm2 inline file (a PNG), stretched over columns x rows cells at the cursor
function iterm(image, columns, rows) {
  // (size: the file's bytes, which VS Code's terminal needs)
  const png = Png.encode(image);
  return `\x1b]1337;File=inline=1;size=${png.length};width=${columns};height=${rows};preserveAspectRatio=0:${png.toString('base64')}\x07`;
}

// An image for a terminal, in its protocol
function encode(protocol, image, columns, rows) {
  if (protocol === 'kitty') return kitty(image, columns, rows);
  if (protocol === 'iterm') return iterm(image, columns, rows);
  return sixel(image);
}

// What clears the images of the screen (kitty keeps them until told; others go with the text)
function clear(protocol) {
  return protocol === 'kitty' ? '\x1b_Ga=d,d=A,q=2\x1b\\' : '';
}

module.exports = {detect, sixel, kitty, iterm, encode, clear, palette};
