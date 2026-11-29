# Routing

The way from one place to another along the roads of the map - by car, motorcycle, bike or on foot - with directions, from the map tiles alone: no routing service, no internet once the tiles are on the computer.

```
route "Office" "Berliner Dom" --by foot
route "JR37+F6 Accra" "Kumasi" --gpx trip.gpx
route "Office" "Pharmacy" "Makola Market" --by moto      # with a stop on the way
route "Office" "Makola Market" --alternatives 2 --fuel-price 14.5 --currency GHS
mapscii --route "Office to Berliner Dom" --by foot     # on the map
```

(`route` is `node tools/routing/route.js` in the MapSCII folder, or `mapscii-route` once MapSCII is installed.) The places can be coordinates, plus codes, saved places or names of places in the maps seen.

```
Office to Berliner Dom: 1.2 km, about 17 min by foot
  1. Head north-west, for 130 m
  2. Continue onto Dircksenstraße, for 120 m
  ...
  6. Turn right onto Rosenstraße, for 40 m
 10. Arrive
Confidence: medium (the map data is from 2016).
An estimate from the map's roads: it follows the one-way streets the map data marks; turn restrictions and traffic are not known.
```

| Option | What it does |
|---|---|
| `--by car\|moto\|bike\|foot` | How you travel; `moto` (motorcycles and motorcycle taxis) also takes tracks and paths |
| `--prefer shortest` | The shortest way instead of the fastest |
| more places | Stops on the way, in order |
| `--alternatives 2` | Also up to two other ways that really differ, with how much longer they take |
| `--fuel-price`, `--currency` | The fuel a trip takes, and its cost |
| `--offline`, `--gpx` | Only the tiles on the computer; also write a GPX file |

Turns name the landmark there when the map has one ("Turn right at AP filling station onto Kojo Thompson Avenue"). Road reports (`x` in MapSCII, or by SMS) are taken into account: floods and blocked roads are not used, potholes and mud cost more.

## What it is - and isn't

The tiles hold the roads' lines and kinds (motorway, main road, street, path), not routing data. So:

* **turn restrictions, closed roads and traffic are not known** (one-way streets are followed where the map marks them, and road reports are avoided);
* junctions are where road lines meet; where the map data has a gap, the way goes round it;
* speeds are typical ones per kind of road (e.g. 25 km/h on a street, 90 on a motorway, 4.5 on foot), not measured.

It is good for "how far is it, roughly how long, which way" - not as a car's navigation system.

## Data

Short trips use street-level tiles, long ones tiles with only the main roads (smaller, and far fewer): a 2 km walk needs ~6 tiles, a 50 km drive ~20. `--offline` uses only the tiles on the computer; map packs (`mapscii --pack`, the map depot) make whole regions routable offline. Very long trips (hundreds of tiles) are refused.

The SMS gateway answers "A to B" with the road distance when the tiles are on the computer (it never downloads for an SMS).
