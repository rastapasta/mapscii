# Dotpath test in Waydroid, 2026-12-24: issues to fix

Found by Lister testing the app in Waydroid (Chrome, `http://localhost:8766`). None fixed yet.

## Groups and chat

1. **The link in the invitation message is not clickable.** The message text shows the address as plain text.
2. **"Send by email" does nothing** on the invitation card.
3. **Replying takes too long.** Today a reply needs a long press (right click with a mouse), then Reply. Keep that, and
   make **swiping a message** reply to it. (Swipe to reply exists in the code: check why it does not work here, e.g.
   with a mouse or touchpad drag in Waydroid.)
4. **The emoji panel hides the message box.** With the panel open, the text being written is barely visible, so the
   person can't see which emoji they picked. The text box must stay in view above the panel.

## Archives

5. **"Take a photo or video" opens the gallery** ("Photos & videos") instead of the camera. (Waydroid has no camera:
   check on a phone too; the file input needs `capture`.)
6. **The word "null" shows** above "Write a note" in the Add sheet of an archive.
7. **Play with a song.** When Play is pressed, let the person choose a song from the phone (optional) to play in the
   background of the archive. On screen, a volume icon opens a bar for the video's own sound, so a background song
   doesn't drown a video. The phone's volume buttons control the background song.

## Map

8. ~~Zooming with the touchpad does nothing in Waydroid.~~ Not a bug: zooming works (checked again by Lister; it was
   done the wrong way the first time).
9. **Sharper satellite pictures.** Look for higher resolution, quality and sharpness of the satellite imagery (more
   detailed zoom levels, higher-resolution tiles, better scaling).
10. **Remove the Relief view.** Not needed.

## Release plan (decided 2026-12-24)

- **Release 1 ships without the group chat** (Groups, chats, status, thoughts, direct messages): there is no server for
  messages and the rest of that infrastructure yet.
- **Release 2** brings the group chat as an upgrade, once the server exists.
- More rounds of testing before any release.

Everything else tested held up.

# Automated test run, 2026-12-24

`bash scripts/test-all.sh` (all tests, live data), plus `scripts/issues-check.js` and `scripts/issues-pty.py` for the
upstream MapSCII issues. Results:

| Test | Result |
| --- | --- |
| Lint, unit tests | clean; 345 of 345 |
| Command line (133 ways of starting it), keys (11 terminal sessions) | 0 problems |
| Arithmetic at 50,000,000 places worldwide (plus codes, coordinates, links, tiles) | 450 million checks, 0 failed |
| Random places on the live map (3,000; 270 MB) | 309 "empty map on land", see below |
| Towns of the world on the live map (6,000) | 20 with problems (13 empty maps, 7 names with a broken character from the map data) |
| Routes compared with OSRM (300) | short 61/62, town 77/97, region 45/66, long 7/35 found; length vs OSRM median 1.00 to 1.10; foot and bike all found |
| App in Chrome: suite, first use, new user, chat, social | 192, 21, 25, 18, 49 checks: all passed |
| App at 200 real towns, live | 662 of 672 checks passed (names missing in small towns, 1 map not drawn in Pio XII BR, a few searches) |

Upstream issues (rastapasta/mapscii) in this fork:
- **Fixed and checked:** #105 go to a coordinate, #79/#27 search, #97 markers, #95 ANSI output (`--print ansi`),
  #60 cache in ~/.cache, #9/#147 OpenMapTiles, #128 other map sources, #2 current location, #112 high-zoom rounding,
  #87 "Unimplemented type: 4", #39 setRawMode with piped input, #30 promise errors, #107 Toronto zoom (to zoom 18,
  no freeze), and fixed in this run: **#50** "renderer is busy" (the latest view is drawn when the renderer is free)
  and **#33** holding c (Braille switches once per press).
- **Partly:** #14 the map credit shows in the footer when MapSCII starts, not always.
- **Open:** #23 Arabic reversed, #35 piped coordinates, #136 16 colours, #80 vim keys, #26 square fonts,
  #92 borders switch, #66 events for other programs, #120 ssh, #83 .deb, #139 Windows.

Found in this run, to decide or fix:
- **Done:** the terminal's default map source is now OpenFreeMap. The old one (mapscii.me) had empty tiles in many
  places (rural Mexico near Teziutlán at zoom 11.5: nothing drawn; now the roads are). It stays as
  `--tile_source mapscii`.

# To fix later (all of the above, in one list)

Problems found:
1. Long routes are mostly not found (7 of 35); region routes 45 of 66.
2. One town's map not drawn in the app (Pio XII, Brazil); small towns without names on their map.
3. Names with a broken character (from the map data, e.g. "Ni�os Heroes" in Mexico): show them cleaned up.
4. The Waydroid findings at the top (invite link, Send by email, swipe to reply, emoji panel, camera option,
   "null" in archives, background song for Play, sharper satellite, remove Relief).

Upstream MapSCII issues still open:
5. #14 the map credit always on screen (now only when MapSCII starts).
6. #23 Arabic (and Hebrew) names reversed: right-to-left text needs visual reordering and shaping.
7. #35 coordinates piped in, shown on the map.
8. #136 16-colour terminals.
9. #80 vim keys.
10. #26 square (1:1) fonts.
11. #92 a switch to hide borders.
12. #66 events other programs can listen to.
13. #120 ssh instead of telnet (the public server), #83 a .deb package, #139 Windows.
