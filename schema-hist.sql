-- The second database: what grows the most and is only kept a while. Home keeps all of it.

-- What the rooms saw, in the userscript's event shape, a batch per row. Home pulls these.
CREATE TABLE IF NOT EXISTS chunks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session TEXT NOT NULL,
    t INTEGER NOT NULL,
    n INTEGER NOT NULL,
    events TEXT NOT NULL
);

-- The game's top 100, one row per poll that changed it.
CREATE TABLE IF NOT EXISTS boards (
    t INTEGER PRIMARY KEY,
    rows TEXT NOT NULL
);
