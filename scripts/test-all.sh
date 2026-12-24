#!/usr/bin/env bash
# Every test, one after the other, each into its own log, with one line per test in summary.txt:
#   lint and unit tests; the upstream issues (scripts/issues-check.js, scripts/issues-pty.py); the command line and
#   the keys (cli-check, keys-check); the arithmetic at 50 million places (world-math); random places on the live
#   map (hunt); the towns of the world on the live map (world-tiles); routes against OSRM (world-routes); the app in
#   Chrome (the suite, first use, new user, chat, social, and the live world test).
# Downloads (tiles, the GeoNames list) go to memory (/dev/shm) and are deleted at the end: the disk is nearly full.
#   bash scripts/test-all.sh [out-folder] [places-for-math] [towns] [routes] [hunt-places]
cd "$(dirname "$0")/.." || exit 1
OUT=${1:-/dev/shm/dotpath-tests}
MATH=${2:-50000000}
TOWNS=${3:-6000}
ROUTES=${4:-300}
HUNT=${5:-3000}
SCRATCH=/dev/shm/dotpath-scratch
mkdir -p "$OUT" "$SCRATCH"
SUMMARY="$OUT/summary.txt"
: > "$SUMMARY"
say() { echo "$(date +%H:%M) $*" | tee -a "$SUMMARY"; }

# a step: its name, then the command; the last lines of its log that say how it went go into the summary
step() {
  local name=$1; shift
  local log="$OUT/$name.log"
  local started=$SECONDS
  "$@" > "$log" 2>&1
  local code=$?
  local tail
  tail=$(grep -E "passed|failed|checks|fixed|open|problem|FAIL|Tests:|errors?:|crash|found|median|done|summary|places" "$log" | tail -4 | tr '\n' ' ' | cut -c1-400)
  say "$name: exit $code, $((SECONDS - started)) s - $tail"
}

say "start: math $MATH places, $TOWNS towns, $ROUTES routes, $HUNT random places"
step lint npx eslint src app/src tools scripts main.js
step unit npx jest
step issues node scripts/issues-check.js "$OUT/issues-check.json"
step issues-terminal python3 scripts/issues-pty.py "$OUT/issues-pty.json"
step cli node scripts/cli-check.js
step keys python3 scripts/keys-check.py
step world-math node scripts/world-math.js "$MATH" 1 "$OUT/world-math.json"

# the live map at random places (tiles in memory, at most 600 MB)
step hunt env XDG_CACHE_HOME="$SCRATCH/hunt-cache" node scripts/hunt.js "$HUNT" 600 1 "$OUT/hunt.jsonl"
rm -rf "$SCRATCH/hunt-cache"

# the towns of the world (GeoNames, every town of 15,000 people or more; an even spread of them)
if [ ! -s "$SCRATCH/cities15000.txt" ]; then
  curl -s -m 120 -o "$SCRATCH/cities15000.zip" https://download.geonames.org/export/dump/cities15000.zip && \
    python3 -c "import zipfile,sys; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])" "$SCRATCH/cities15000.zip" "$SCRATCH"
fi
step world-tiles node scripts/world-tiles.js "$SCRATCH/cities15000.txt" "$TOWNS" 4 "$OUT/world-tiles.jsonl"
step world-routes node scripts/world-routes.js "$SCRATCH/cities15000.txt" "$ROUTES" 2 "$OUT/world-routes.jsonl"

# the app in Chrome (its own server; the world test uses the live tiles)
fuser -k 8765/tcp >/dev/null 2>&1
node scripts/serve-app.js > "$OUT/serve.log" 2>&1 &
SERVER=$!
sleep 8
SHOTS="$SCRATCH/shots"
step app-suite env TEST_PLACE=rio node scripts/app-check.js "$SHOTS" "?local&lat=-22.9711&lon=-43.1822&zoom=14&debug" app/tests/suite.js
step app-firstuse node scripts/app-check.js "$SHOTS" "?local&lat=-22.9711&lon=-43.1822&zoom=14&debug" app/tests/firstuse.js
step app-newuser node scripts/app-check.js "$SHOTS" "?local&debug" app/tests/newuser.js
step app-chat node scripts/app-check.js "$SHOTS" "?local&debug" app/tests/chat.js
step app-social node scripts/app-check.js "$SHOTS" "?local&debug" app/tests/social.js
step app-world env WORLD_CITIES="$SCRATCH/cities15000.txt" WORLD_COUNT=200 node scripts/app-check.js "$SHOTS" "?debug" app/tests/world.js
kill $SERVER 2>/dev/null

rm -rf "$SCRATCH" /tmp/app-check-* 2>/dev/null
say "end"
