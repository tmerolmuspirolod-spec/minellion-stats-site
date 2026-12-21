#!/bin/sh
# Runs wrangler against the real account: writes wrangler.deploy.jsonc with the database id from
# deploy.env, then passes the arguments on. `scripts/cf.sh deploy`, `scripts/cf.sh d1 execute ...`
set -e
cd "$(dirname "$0")/.."
if [ ! -f deploy.env ]; then
  echo "no deploy.env, copy deploy.env.example and fill it in" >&2
  exit 1
fi
. ./deploy.env
[ -n "$ACCOUNT_ID" ] && [ -n "$DATABASE_ID" ] && [ -n "$HIST_DATABASE_ID" ] || { echo "deploy.env needs ACCOUNT_ID, DATABASE_ID and HIST_DATABASE_ID" >&2; exit 1; }
sed -e "s/\"database_id\": \"local\"/\"database_id\": \"$DATABASE_ID\"/" -e "s/\"database_id\": \"local-hist\"/\"database_id\": \"$HIST_DATABASE_ID\"/" wrangler.jsonc > wrangler.deploy.jsonc
export CLOUDFLARE_ACCOUNT_ID="$ACCOUNT_ID"
exec npx wrangler "$@" -c wrangler.deploy.jsonc
