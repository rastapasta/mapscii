// Where and when a photo was taken, from the GPS and date its camera wrote in it (a JPEG's Exif): {lat, lon, at}, or
// what of it is there ({} when nothing)
'use strict';

function read(buffer) {
  const view = new DataView(buffer instanceof ArrayBuffer ? buffer : buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength));
  const out = {};
  if (view.byteLength < 4 || view.getUint16(0) !== 0xFFD8) return out;
  // the markers up to the picture, looking for APP1 "Exif"
  let at = 2;
  while (at + 4 <= view.byteLength) {
    const marker = view.getUint16(at);
    const length = view.getUint16(at + 2);
    if (marker === 0xFFE1 && at + 10 <= view.byteLength && view.getUint32(at + 4) === 0x45786966 && view.getUint16(at + 8) === 0) {
      try {
        return tiff(view, at + 10, Math.min(view.byteLength, at + 2 + length));
      } catch (error) {
        return out;
      }
    }
    if ((marker & 0xFF00) !== 0xFF00 || marker === 0xFFDA || length < 2) return out;
    at += 2 + length;
  }
  return out;
}

// The TIFF inside the Exif block: its first directory, the GPS one and the Exif one (for the date)
function tiff(view, start, end) {
  const little = view.getUint16(start) === 0x4949;
  const u16 = (o) => view.getUint16(start + o, little);
  const u32 = (o) => view.getUint32(start + o, little);
  if (u16(2) !== 42) return {};
  // a directory's entries: {tag: {type, count, at (where its value is)}}
  const directory = (offset) => {
    const entries = {};
    if (start + offset + 2 > end) return entries;
    const n = u16(offset);
    for (let i = 0; i < n; i++) {
      const e = offset + 2 + i * 12;
      if (start + e + 12 > end) break;
      const type = u16(e + 2);
      const count = u32(e + 4);
      const size = ({1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8}[type] || 1) * count;
      entries[u16(e)] = {type, count, at: size <= 4 ? e + 8 : u32(e + 8)};
    }
    return entries;
  };
  const text = (entry) => {
    let s = '';
    for (let i = 0; i < entry.count && start + entry.at + i < end; i++) {
      const c = view.getUint8(start + entry.at + i);
      if (!c) break;
      s += String.fromCharCode(c);
    }
    return s;
  };
  const rationals = (entry) => Array.from({length: entry.count}, (_, i) => {
    const d = u32(entry.at + i * 8 + 4);
    return d ? u32(entry.at + i * 8) / d : 0;
  });
  const out = {};
  const first = directory(u32(4));
  if (first[0x8825]) {
    const gps = directory(first[0x8825].type === 4 ? u32(first[0x8825].at) : first[0x8825].at);
    if (gps[2] && gps[4] && gps[2].count === 3 && gps[4].count === 3) {
      const [d1, m1, s1] = rationals(gps[2]);
      const [d2, m2, s2] = rationals(gps[4]);
      let lat = d1 + m1 / 60 + s1 / 3600;
      let lon = d2 + m2 / 60 + s2 / 3600;
      if (gps[1] && text(gps[1]) === 'S') lat = -lat;
      if (gps[3] && text(gps[3]) === 'W') lon = -lon;
      // (0, 0: no fix)
      if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && (lat || lon)) Object.assign(out, {lat, lon});
    }
  }
  if (first[0x8769]) {
    const exif = directory(u32(first[0x8769].at));
    const when = exif[0x9003] ? text(exif[0x9003]) : '';
    const m = when.match(/^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/);
    // (the camera's own clock, without its time zone: taken as the phone's)
    if (m) out.at = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).toISOString();
  }
  return out;
}

module.exports = {read};
