// Every emoji the phone can draw: the single ones (found by their Unicode properties, so new ones come with new
// browsers), people at work and other joined ones, keycaps and the countries' flags. Those the phone's emoji font
// lacks (drawn as an empty box, or split into two) are left out.
'use strict';

const RANGES = [[0x00A9, 0x00AE], [0x203C, 0x3299], [0x1F000, 0x1FAFF]];
const JOBS = '⚕️ 🎓 🏫 ⚖️ 🌾 🍳 🔧 🏭 💼 🔬 💻 🎤 🎨 ✈️ 🚀 🚒 🦯 🦼 🦽 🍼 🎄'.split(' ');
// joined emoji that aren't people at work
const JOINED = ['❤️‍🔥', '❤️‍🩹', '😮‍💨', '😵‍💫', '😶‍🌫️', '🙂‍↔️', '🙂‍↕️', '🏳️‍🌈', '🏳️‍⚧️', '🏴‍☠️', '🐕‍🦺', '🐈‍⬛', '🐻‍❄️', '🐦‍⬛', '🐦‍🔥', '🍋‍🟩', '🍄‍🟫',
  '👁️‍🗨️', '🧑‍🤝‍🧑', '👨‍👩‍👦', '👨‍👩‍👧', '👨‍👩‍👧‍👦', '👩‍👩‍👦', '👨‍👨‍👧', '👩‍❤️‍👨', '👩‍❤️‍💋‍👨', '🧔‍♂️', '🧔‍♀️', '🏃‍♂️', '🏃‍♀️', '🚶‍♂️', '🚶‍♀️', '🧎‍♂️', '🧎‍♀️',
  '🤷‍♂️', '🤷‍♀️', '🤦‍♂️', '🤦‍♀️', '🙋‍♂️', '🙋‍♀️', '💁‍♂️', '💁‍♀️', '🙆‍♂️', '🙆‍♀️', '🙅‍♂️', '🙅‍♀️', '👮‍♂️', '👮‍♀️', '👷‍♂️', '👷‍♀️', '💂‍♂️', '💂‍♀️', '🕵️‍♂️', '🕵️‍♀️'];

// What may be an emoji, in Unicode's order (faces, people, nature, food, travel, objects, symbols come in runs)
function candidates() {
  // (built from text: the linter's parser doesn't know these property names, browsers and Node do)
  const presentation = new RegExp('\\p{Emoji_Presentation}', 'u');
  // eslint-disable-next-line no-invalid-regexp
  const pictographic = new RegExp('\\p{Extended_Pictographic}', 'u');
  const emoji = new RegExp('\\p{Emoji}', 'u');
  const modifier = new RegExp('\\p{Emoji_Modifier}', 'u');
  const out = [];
  for (const [from, to] of RANGES) {
    for (let cp = from; cp <= to; cp++) {
      // (skin tones and the letters of flags are parts, not emoji)
      if (cp >= 0x1F1E6 && cp <= 0x1F1FF) continue;
      const c = String.fromCodePoint(cp);
      if (modifier.test(c)) continue;
      if (presentation.test(c)) out.push(c);
      else if (pictographic.test(c) && emoji.test(c)) out.push(`${c}\uFE0F`);
    }
  }
  for (const who of ['🧑', '👨', '👩']) for (const job of JOBS) out.push(`${who}\u200D${job}`);
  out.push(...JOINED);
  for (const key of '#*0123456789') out.push(`${key}\uFE0F\u20E3`);
  return [...new Set(out)];
}

// The flags of these countries (ISO codes)
function flags(codes) {
  return codes.map((iso) => String.fromCodePoint(...[...iso].map((c) => 0x1F1E6 + c.charCodeAt(0) - 65)));
}

// Those of the list the phone draws as one emoji: not the empty box a missing one gets, not split in two
function drawable(list, doc = document) {
  const canvas = doc.createElement('canvas');
  canvas.width = canvas.height = 40;
  const ctx = canvas.getContext('2d', {willReadFrequently: true});
  if (!ctx) return list;
  ctx.font = '28px sans-serif';
  ctx.textBaseline = 'top';
  const picture = (text) => {
    ctx.clearRect(0, 0, 40, 40);
    ctx.fillText(text, 2, 4);
    const data = ctx.getImageData(0, 0, 40, 40).data;
    let sum = 0;
    let filled = 0;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i]) filled++;
      sum = (sum * 31 + data[i] + data[i - 1] * 3 + data[i - 3] * 7) % 1000000007;
    }
    return {sum, filled};
  };
  // what a missing character looks like here (a private-use one: never in a font)
  const missing = picture('\u{10FFFD}').sum;
  const one = ctx.measureText('😀').width || 28;
  return list.filter((e) => {
    if (ctx.measureText(e).width > one * 1.45) return false;
    const p = picture(e);
    return p.filled > 20 && p.sum !== missing;
  });
}

module.exports = {candidates, flags, drawable};
