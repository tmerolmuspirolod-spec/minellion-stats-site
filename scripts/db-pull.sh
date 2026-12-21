#!/bin/sh
# Copies the live database into the local one, so npm run dev shows the real data. Streams
# waiting for home are left out.
set -e
cd "$(dirname "$0")/.."
mkdir -p .wrangler/dump
rm -f .wrangler/dump/stats.sql
scripts/cf.sh d1 export stats --remote --output .wrangler/dump/stats.sql --no-schema \
  --table devices --table device_names --table device_days --table seats --table results --table snapshots \
  --table profiles --table meta --table games --table players --table news --table polls --table days --table lb_names --table renames
rm -rf .wrangler/state/v3/d1
npx wrangler d1 execute stats --local --file schema.sql > /dev/null
npx wrangler d1 execute stats --local --file .wrangler/dump/stats.sql > /dev/null
rm -f .wrangler/dump/hist.sql
scripts/cf.sh d1 export stats-hist --remote --output .wrangler/dump/hist.sql --no-schema --table boards
npx wrangler d1 execute stats-hist --local --file schema-hist.sql > /dev/null
npx wrangler d1 execute stats-hist --local --file .wrangler/dump/hist.sql > /dev/null
npx wrangler d1 execute stats --local --command "DELETE FROM meta WHERE k = 'off'" > /dev/null
echo "local database filled from the live one"
