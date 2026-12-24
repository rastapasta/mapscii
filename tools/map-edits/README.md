# Map additions

Where the map data lacks a place or a road, add it: the search finds the places (also by kind: "pharmacy near me"), routes use the roads, and the map draws them in gold. Additions are kept in a GeoJSON file, shared and merged like field notes; others confirm them, or mark them wrong (two such votes hide one).

```
edits add-place "Mama Esi Pharmacy" --at "JR37+F6 Accra" --kind pharmacy
edits add-road walk.gpx --name "Back road to the market"
edits list
edits confirm 1a2b3c      # it's there
edits wrong 1a2b3c        # it isn't
edits export additions.geojson
edits import from-kofi.geojson
```

(`edits` is `node tools/map-edits/edits.js` in the MapSCII folder.) In the map, press **x** and type `add Mama Esi Pharmacy (pharmacy)` to add a place at the ✚, or `add road` to add the way you just went along with the GPS.

The additions stay with you and the people you share them with; they don't go to OpenStreetMap. To improve the map for everyone, add them there too (openstreetmap.org, or an app like StreetComplete or Every Door).
