-- An installed extension. Only the hash of its token is kept.
CREATE TABLE IF NOT EXISTS devices (
    token TEXT PRIMARY KEY,
    created INTEGER NOT NULL,
    ip TEXT,
    seen INTEGER
);
CREATE INDEX IF NOT EXISTS devices_ip ON devices (ip, created);

-- The names a device has played as, from the seats it sent.
CREATE TABLE IF NOT EXISTS device_names (
    device TEXT NOT NULL,
    name TEXT NOT NULL COLLATE NOCASE,
    seen INTEGER NOT NULL,
    PRIMARY KEY (device, name)
);
CREATE INDEX IF NOT EXISTS device_names_name ON device_names (name);

-- Seats a device sent each day (UTC). Kept for good, so use can be followed past the week seats last.
CREATE TABLE IF NOT EXISTS device_days (
    device TEXT NOT NULL,
    day TEXT NOT NULL,
    seats INTEGER NOT NULL,
    PRIMARY KEY (device, day)
);

-- Seats sent, for limits and for the log. The key stays in the room's own storage.
CREATE TABLE IF NOT EXISTS seats (
    device TEXT NOT NULL,
    code TEXT NOT NULL,
    t INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS seats_device ON seats (device, t);

-- Each player's line from a finished game, enough for ratings without home.
CREATE TABLE IF NOT EXISTS results (
    game TEXT NOT NULL,
    t INTEGER NOT NULL,
    code TEXT NOT NULL,
    ranked INTEGER NOT NULL,
    players INTEGER NOT NULL,
    pid TEXT NOT NULL,
    name TEXT NOT NULL COLLATE NOCASE,
    skin TEXT,
    helmet TEXT,
    place INTEGER,
    rating REAL,
    delta REAL,
    provisional INTEGER,
    PRIMARY KEY (game, pid)
);
CREATE INDEX IF NOT EXISTS results_name ON results (name, t);
CREATE INDEX IF NOT EXISTS results_t ON results (t);

-- What home computed: kind 'player' keyed by lower case name, kind 'site' for site wide numbers.
CREATE TABLE IF NOT EXISTS snapshots (
    kind TEXT NOT NULL,
    key TEXT NOT NULL,
    t INTEGER NOT NULL,
    data TEXT NOT NULL,
    PRIMARY KEY (kind, key)
);

-- What a player chose to show, keyed by lower case name.
CREATE TABLE IF NOT EXISTS profiles (
    name TEXT PRIMARY KEY,
    hidden INTEGER NOT NULL DEFAULT 0,
    show TEXT NOT NULL DEFAULT '{}',
    updated INTEGER NOT NULL
);

-- One time login codes from the extension, and the sessions they start. Hashes only.
CREATE TABLE IF NOT EXISTS logins (
    code TEXT PRIMARY KEY,
    device TEXT NOT NULL,
    expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    device TEXT NOT NULL,
    expires INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS meta (
    k TEXT PRIMARY KEY,
    v TEXT
);

-- Finished games from home: players, turns and who won. No prompts, answers or chat.
CREATE TABLE IF NOT EXISTS games (
    id TEXT PRIMARY KEY,
    t INTEGER NOT NULL,
    ranked INTEGER NOT NULL,
    data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS games_t ON games (t);

-- Every player with stats, for search and the players page. Filled from home's snapshots.
CREATE TABLE IF NOT EXISTS players (
    key TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    norm TEXT NOT NULL,
    games INTEGER NOT NULL,
    wins INTEGER NOT NULL,
    ranked INTEGER NOT NULL,
    rating REAL,
    skin TEXT,
    last INTEGER
);
CREATE INDEX IF NOT EXISTS players_games ON players (games);

-- What changed on the leaderboard, worked out as each new one comes in.
CREATE TABLE IF NOT EXISTS news (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    t INTEGER NOT NULL,
    kind TEXT NOT NULL,
    name TEXT NOT NULL,
    data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS news_t ON news (t);

-- Players in party games and listed rooms, every few minutes.
CREATE TABLE IF NOT EXISTS polls (
    t INTEGER PRIMARY KEY,
    online INTEGER,
    rooms INTEGER,
    playing INTEGER
);

-- Players of each daily puzzle.
CREATE TABLE IF NOT EXISTS days (
    day INTEGER PRIMARY KEY,
    date TEXT,
    players INTEGER,
    t INTEGER
);

-- Everyone who has been on the leaderboard, as of their last change: when they last played,
-- and when they left it with the lowest rating still on it then and the badges they had.
CREATE TABLE IF NOT EXISTS lb_names (
    key TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    place INTEGER,
    rating REAL,
    games INTEGER,
    wins INTEGER,
    skin TEXT,
    helmet TEXT,
    best INTEGER,
    peak REAL,
    first_t INTEGER,
    last_played INTEGER,
    left_t INTEGER,
    last_t INTEGER,
    bar REAL,
    badges TEXT
);
CREATE INDEX IF NOT EXISTS lb_names_left ON lb_names (left_t);

-- Each player's leaderboard rating where it changed, written as the leaderboards come in, so a
-- player page reads these instead of every leaderboard. prev_t is the last leaderboard they were
-- on before this one.
CREATE TABLE IF NOT EXISTS board_points (
    key TEXT NOT NULL,
    t INTEGER NOT NULL,
    prev_t INTEGER,
    rating REAL,
    games INTEGER,
    place INTEGER,
    PRIMARY KEY (key, t)
);

-- Names a player had before the one they have now, from home. key is the lower case name now,
-- until when the old one was last seen. taken: someone else has used the old name since, so its
-- page is theirs. hide: the player chose not to show it. stale: hidden and no longer in what home
-- sends, kept so it stays hidden.
CREATE TABLE IF NOT EXISTS renames (
    old TEXT NOT NULL,
    key TEXT NOT NULL,
    old_name TEXT NOT NULL,
    name TEXT NOT NULL,
    until INTEGER NOT NULL,
    taken INTEGER NOT NULL DEFAULT 0,
    hide INTEGER NOT NULL DEFAULT 0,
    stale INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (old, key)
);
CREATE INDEX IF NOT EXISTS renames_key ON renames (key);
