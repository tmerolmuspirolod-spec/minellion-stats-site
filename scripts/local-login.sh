#!/bin/sh
# A sign in link for the local site, as an install that played as the names given:
#   scripts/local-login.sh name [name ...]
# Open the link it prints in the browser. PORT and PERSIST (a --persist-to folder) when the
# local site does not run with npm run dev.
set -e
cd "$(dirname "$0")/.."
[ $# -gt 0 ] || { echo "give one or more player names" >&2; exit 1; }
port=${PORT:-8799}
dev=local-$(head -c 6 /dev/urandom | od -An -tx1 | tr -d ' \n')
code=$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')
hash() { printf %s "$1" | sha256sum | cut -d' ' -f1; }
now=$(date +%s000)
sql="INSERT INTO devices (token, created, seen) VALUES ('$(hash "$dev")', $now, $now);"
for n in "$@"; do
  sql="$sql INSERT OR IGNORE INTO device_names (device, name, seen) VALUES ('$(hash "$dev")', '$(printf %s "$n" | sed "s/'/''/g")', $now);"
done
sql="$sql INSERT INTO logins (code, device, expires) VALUES ('$(hash "$code")', '$(hash "$dev")', $((now + 600000)));"
npx wrangler d1 execute stats --local ${PERSIST:+--persist-to "$PERSIST"} --command "$sql" > /dev/null 2>&1
echo "http://localhost:$port/login?c=$code"
