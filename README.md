# minellion-stats-site

The site on https://merolmuspi.dev. Leaderboard, players, games, records and stats for minellion.io. It runs on Cloudflare as one Worker with two D1 databases and a Durable Object per room.

The userscript in [minellion-stats](../minellion-stats) sends the seat a player has in a game. A Room opens its own read only copy of that game's stream. Finished games go to `results`. The stream waits in `chunks` until home pulls it. `chunks` and the stored leaderboards are in the second database, `stats-hist`, and are kept 2 days after home has them and 14 days. Home pushes back games, player stats, records and older leaderboards.

| Path | What |
| --- | --- |
| `src/index.ts` | The Worker: API, login, sync for home, the cron |
| `src/room.ts` | A room: opens a seat's stream and follows it |
| `public/` | The site |
| `schema.sql` | The tables of the main database, `stats` |
| `schema-hist.sql` | The tables of `stats-hist` |
| `scripts/cf.sh` | Runs wrangler against the real account from `deploy.env` |
| `scripts/db-pull.sh` | Copies the live database into the local one |
| `scripts/local-login.sh` | A sign in link for the local site, for the names given |
| `scripts/client.sh` | Copies the userscript and zips the extension from the minellion-stats repo, and copies the customiser from [minellion-customiser](../minellion-customiser) |

## Test locally

```
npm install
echo "SYNC_KEY=devkey" > .dev.vars
npm run db:local
npm run dev
```

The site is on http://localhost:8799. `npm run db:pull` fills the local database from the live one. Without it, open http://localhost:8799/cdn-cgi/handler/scheduled once for a leaderboard.

To sign in, `scripts/local-login.sh name` prints a link that works once. `PORT` and `PERSIST` for a local site that is not `npm run dev`.

To send real games to it, set the value `site` to `http://localhost:8799` in the userscript manager. Remove it to go back. For home, point `MINELLION_EDGE` at `http://localhost:8799` and `MINELLION_EDGE_KEY` at `devkey`.

## Deploy

Copy `deploy.env.example` to `deploy.env` with your account and database ids.

```
npm run deploy
npm run db:remote
```

`db:remote` puts `schema.sql` and `schema-hist.sql` on the real databases. `SYNC_KEY` is a Worker secret, the same as `MINELLION_EDGE_KEY` at home: `scripts/cf.sh secret put SYNC_KEY`.

`npm run off` takes the site down and `npm run on` brings it back. While off it still takes seats, polls and syncs with home.

Limits are in `src/limits.ts`, out of git: copy `src/limits.example.ts`, which fits the free plan. The higher ones apply until `HIGH_UNTIL` and the lower ones after. The site counts the rows it writes each day and stops taking home's pushes, new seats and its own polls past `writes`. Past `bytes` it turns down new games and clears the oldest. Static files are served without the Worker.

## API

| Route | Who | Does |
| --- | --- | --- |
| `POST /api/pair` | extension | A token for this install, 5 an hour per address |
| `POST /api/seat` | extension | `{code, id, key}`, follows that room, 60 an hour per install |
| `POST /api/login` | extension | A one time sign in link |
| `GET /api/board` | site | Leaderboard, moves, playing now, news, taken off |
| `GET /api/players?q=` | site | Search, part of a name is enough |
| `GET /api/names` | extension | Every name change shown, for the queue skip |
| `GET /api/player/<name>` | site | A player, as they chose to show it |
| `GET /api/game/<id>` | site | A game: places, rounds, turns |
| `GET /api/global?days=` | site | Players online, by hour, daily puzzle, recent games |
| `GET /api/records` | site | Five to a record, without hidden players, players who turned records off and players taken off the leaderboard |
| `GET /api/live` | site | Public rooms right now |
| `GET`, `POST /api/me` | site | Your names and what their pages show: the parts and their order, each stat and its order, being in the records and the records held. Win streak, best day and records held are off unless turned on |
| `/api/sync/*` | home | `chunks`, `ack`, `snapshots`, `games`, `boards`, `polls`, `days`, `meta`, `replay`, `profiles`, `status`, `admin`, `archive` |
