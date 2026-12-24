#!/usr/bin/env bash
# Everything to test Dotpath in Waydroid, in one command:
#   1. makes Waydroid trust this computer's adb key (once; asks your password for "sudo waydroid shell"),
#   2. stops any app server still running,
#   3. runs the app server here (npm run app:serve) - it connects adb and maps localhost:8765 into Waydroid by
#      itself, every 10 s, so in Waydroid's Chrome http://localhost:8765/ is the app.
# Ctrl+C stops the server.
#   --public: also an https address friends anywhere can open (invitations carry it; see serve-app.js)
cd "$(dirname "$0")/.." || exit 1
DEVICE=192.168.240.112:5555
PORT=8765

# ---- 1. trust (skipped when Waydroid already trusts this computer) ----
if ! waydroid status 2>/dev/null | grep -q 'Session:.*RUNNING'; then
  echo "Waydroid isn't running: start it, then run this again (the server starts anyway)."
elif adb connect "$DEVICE" >/dev/null 2>&1 && adb -s "$DEVICE" reverse --list >/dev/null 2>&1; then
  echo "Waydroid already trusts this computer."
else
  KEY="$HOME/.android/adbkey.pub"
  [ -f "$KEY" ] || adb start-server >/dev/null 2>&1
  if [ -f "$KEY" ]; then
    PUB=$(cat "$KEY")
    echo "Making Waydroid trust this computer (your password, for sudo):"
    if sudo waydroid shell -- sh -c "mkdir -p /data/misc/adb && (grep -qF '$PUB' /data/misc/adb/adb_keys 2>/dev/null || echo '$PUB' >> /data/misc/adb/adb_keys); chown system:shell /data/misc/adb/adb_keys; chmod 640 /data/misc/adb/adb_keys; setprop ctl.restart adbd"; then
      adb kill-server >/dev/null 2>&1
      sleep 2
      adb connect "$DEVICE" >/dev/null 2>&1
      echo "Done: Waydroid trusts this computer."
    else
      echo "That didn't work: in Waydroid, allow \"USB debugging\" (tick \"Always allow\") instead."
    fi
  else
    echo "No adb key at $KEY (is adb installed? sudo apt install adb)"
  fi
fi

# ---- 2. any old server off ----
if command -v fuser >/dev/null; then
  fuser -k "$PORT/tcp" >/dev/null 2>&1
else
  lsof -ti "tcp:$PORT" | xargs -r kill
fi
sleep 1

# ---- 3. the server, here ----
echo
exec npm run app:serve -- "$@"
