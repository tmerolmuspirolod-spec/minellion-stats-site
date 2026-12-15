#!/bin/sh
# Puts the userscript and the extension zip from the minellion-stats repo into public/, where the
# site serves them. Expects that repo next to this one, or its path in CLIENT.
set -e
here=$(cd "$(dirname "$0")/.." && pwd)
client=${CLIENT:-$here/../minellion-stats}
if [ ! -f "$client/minellion-stats.user.js" ]; then
  echo "no minellion-stats repo at $client, set CLIENT to its path" >&2
  exit 1
fi
cp "$client/minellion-stats.user.js" "$here/public/"
rm -f "$here/public/minellion-stats-ext.zip"
(cd "$client/extension" && zip -qr "$here/public/minellion-stats-ext.zip" .)
echo "userscript and extension zip copied from $client"
