#!/bin/sh
# Puts the userscript and the extension zip from the minellion-stats repo into public/, where the
# site serves them, and the customiser with its pictures from minellion-customiser. Expects both
# repos next to this one, or their paths in CLIENT and CUSTOMISER.
set -e
here=$(cd "$(dirname "$0")/.." && pwd)
client=${CLIENT:-$here/../minellion-stats}
customiser=${CUSTOMISER:-$here/../minellion-customiser}
if [ ! -f "$client/minellion-stats.user.js" ]; then
  echo "no minellion-stats repo at $client, set CLIENT to its path" >&2
  exit 1
fi
if [ ! -f "$customiser/minellion-customiser.user.js" ]; then
  echo "no minellion-customiser repo at $customiser, set CUSTOMISER to its path" >&2
  exit 1
fi
cp "$client/minellion-stats.user.js" "$customiser/minellion-customiser.user.js" "$here/public/"
rm -rf "$here/public/customiser"
cp -r "$customiser/pictures" "$here/public/customiser"
rm -f "$here/public/minellion-stats-ext.zip"
(cd "$client/extension" && zip -qr "$here/public/minellion-stats-ext.zip" .)
echo "userscript and extension zip copied from $client, customiser from $customiser"
