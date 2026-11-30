# Dotpath: the phone app

MapSCII's maps on a phone: the terminal look or a sharp drawn map, the
satellite, hybrid, relief and 3D views, plus codes, and your GPS position. It
is a web app that installs on Android from Chrome; later the same code becomes
an APK.

Dotpath is MapSCII on a phone. It reuses MapSCII's own code (tile reading, drawing, views, plus codes and
search) and replaces only what needs a computer: files, the disk cache and the
network become the browser's fetch and cache storage.

## Trying it on the computer

    npm run app:serve

then open http://localhost:8765/ in Chrome. Press F12 and the phone icon
(device toolbar) to see it at phone size.

- `http://localhost:8765/?local` uses no internet: the tiles and pictures come
  from MapSCII's disk cache, so it only shows places MapSCII has been.
- A place in the address: `?lat=5.55&lon=-0.2&zoom=14&view=hybrid&look=sharp`.
- `?debug` shows what the app is doing in the bottom line.

## Trying it on the phone

1. Run `npm run app:serve` on the computer, with the phone on the same Wi-Fi.
2. Find the computer's address: `hostname -I` (e.g. 192.168.1.20).
3. On the phone, open `http://192.168.1.20:8765/` in Chrome. With `?local`
   the maps come from the computer, not the phone's data bundle.

The browser allows GPS and "Install app" only on secure (https) pages. On a
home network you can allow them for the computer's address: on the phone open
`chrome://flags/#unsafely-treat-insecure-origin-as-secure`, enter
`http://192.168.1.20:8765`, enable it and restart Chrome. For everyone else the
app needs an https address, e.g. a free static host. Whether and where to
publish it is your decision.

While the server runs, anyone on the same network can open the app (only the
app and the cached map tiles are served).

## What works

| | |
|---|---|
| Moving | drag, pinch, + and −, the mouse wheel; a double tap pins the place there ("Go here" or "Start here") |
| Map buttons | in a drawer at the top right (its arrow drops them down and folds them up): settings, map sheet, Dots/Sharp, zoom, position, note, missing place, track |
| Looks | Dots: MapSCII's cells, with Braille as real dots; Sharp: the paper map of the SVG export |
| Map sheet (layers button) | the map type (Map, Satellite, Hybrid, Relief, each explained); on the dots: how many names (few, balanced, all), what the dot colours mean, and explore by touch; the live layers. The 3D view is left out of the app for now; its code stays |
| Explore by touch | a finger over the map hears the names of the streets and places under it and feels a buzz on the lines; two fingers still move the map |
| Position | ◎ asks for the GPS, centres the map and follows you until you drag; if it isn't allowed, a card explains how to allow it |
| Search | "Where to?": before typing, kinds of places (fuel, pharmacy, hospital...), Home and Work, saved places and recent searches; as you type, the places in the maps seen, then (with internet) places all over the world (Photon, OpenStreetMap data); coordinates, plus codes, map links |
| Routes | Directions, then a tap where to go (or a search result, a double tap, a long press); the trip preview shows where from (or "Pick on map"), car, moto, bike or walk, the ways to choose with time, distance, arrival, fuel and confidence, then Start; road reports and added roads are taken into account |
| Navigation | after Start, with ◎: the next turn in a banner with its picture, the way ahead as a bold magenta line, a new route when you leave it, the screen kept on (or the battery saver); the turns spoken in the language chosen, with the phone's voices |
| Road reports (+ button) | flood, blocked road, broken bridge, accident, works, pothole, mud, jam, checkpoint, danger, in two taps; confirm or clear those nearby |
| Weather | the weather chip under the search: tap it to switch the weather on, tap again to unfold the report: now, the next 24 hours and the forecast for 7 days |
| Live layers | satellites (the ISS and its orbit), earthquakes, the weather; they keep their last data offline. Aircraft come with the APK: their servers don't let browser apps in |
| Notes (note button) | written like a message, with emoji, photos, videos, songs, voice notes, PDFs and any file (kept in the phone's IndexedDB); marked with a pin, a flag or an emoji (also from a pinned place: "Mark"), shown on the map as glass tags; exported as MapSCII's `notes.geojson` or as GPX (the files stay on the phone) |
| Your track (track button) | records the way you go and saves it as GPX, or adds it to the map as a road |
| Files (Settings) | open GPX tracks and waypoints to show them; open GeoJSON notes, reports or map additions from MapSCII or another phone to merge them |
| Offline maps (Settings) | download the area on the screen (an estimate of its size first); its streets, places and names stay on the phone until removed, for the map, search and routes without internet; a "No internet" sign says when the phone is offline |
| Groups (Groups chip) | needs the installed app and an account (email verified with a code, username, password, picture and bio optional) on a groups server (see `tools/groups`). Make a group, invite people by email; everyone in it shows on the map with their picture, their routes dashed in their colour; suggest a way through places on someone's route, which they can take. The chat: text, emoji, voice notes (hold the microphone; slide left to cancel, up to lock), video notes, photos, videos, PDFs and files, view-once media, swipe to reply, private replies, edit, delete for everyone (first hour) or for me, ticks (sent, delivered, read), each person's background and colours; voice and video calls |
| Remembered | the place, zoom, view and look, the settings, saved and recent places, recent searches |
| Preferences (☰) | theme, routes (fastest or shortest), names on the map in a language, directions and voice, battery saver |
| Settings (gear) | how to use Dotpath, offline maps, share and SOS, saved notes and places, files, about |

## Data

The maps come from OpenFreeMap (newer and fuller than mapscii.me, which can't
be used from a browser). Nothing is downloaded ahead: only what is on the
screen. A screen of map is roughly 50-300 KB the first time; satellite pictures
are ~25 KB a tile, elevation tiles ~150 KB (estimates from the terminal
version's measurements).

## Not yet

Names of places not seen yet (MapSCII only knows the maps it has shown),
aircraft (needs the APK), and the APK (with MapLibre). Routes download the map tiles
along the way (zoom 14 for short trips, coarser for long ones), so a first long
route costs data.

## Building

    npm run app:build        # app/dist/app.js and app/dist/LICENSES.txt

    npm run app:site         # also app/site/: only the files to publish

`scripts/build-app.js` bundles the code with no extra tools. To publish, copy
the contents of `app/site/` to any static https host; nothing runs on the
server. The app then installs from Chrome ("Install app"), works offline after
the first visit, and updates itself on the next start after a new version is
published (a slow network doesn't hold it up: after 4 seconds the copy on the
phone is used). `scripts/app-check.js`
tries the app in a headless Chrome at phone size (taps, drags, a simulated GPS
position) and saves screenshots.

## Tests

    npm test                                   # includes the app's parts (app/src/app.spec.js)
    node scripts/serve-app.js &
    TEST_PLACE=rio node scripts/app-check.js /tmp/shots "?local&lat=-22.9711&lon=-43.1822&zoom=14&debug" app/tests/suite.js

`app/tests/offline.js` loads the app, cuts the network and opens it again: it
starts from the phone, with the map seen before.

The suite (`app/tests/suite.js`) uses the app as a person would on a phone,
offline, at a place set by `TEST_PLACE` (`rio`, Copacabana, or `accra`): every view and look, gestures, search, routes,
navigation to arrival, notes, files (also broken ones and a 20,000-point
track), the track, what is remembered after closing, four screen sizes, the
live layers without a connection, the poles and the date line, and 400 random
actions. It needs Chrome, and the tiles MapSCII has on disk for that place.

## Credits

Built on MapSCII by Michael Straßburger and the MapSCII authors (MIT licence).
`dist/LICENSES.txt` holds MapSCII's licence and those of all bundled libraries;
it must travel with the app. Map data © OpenStreetMap contributors, tiles by
OpenMapTiles and OpenFreeMap; imagery by Esri, Maxar, Earthstar Geographics;
terrain from the Mapzen terrain tiles on AWS.
