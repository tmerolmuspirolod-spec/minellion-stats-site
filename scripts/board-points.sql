-- Fills board_points from the stored leaderboards: each name's first one and every one where its
-- rating or games changed. Run once after board_points was added, before the new Worker is live.
INSERT OR REPLACE INTO board_points (key, t, prev_t, rating, games, place)
SELECT key, t, prev_t, rating, games, place FROM (
    SELECT key, t, rating, games, place,
        LAG(t) OVER w AS prev_t, LAG(rating) OVER w AS prev_rating, LAG(games) OVER w AS prev_games
    FROM (
        SELECT lower(json_extract(j.value, '$.name')) AS key, b.t AS t, json_extract(j.value, '$.rating') AS rating,
            json_extract(j.value, '$.games') AS games, json_extract(j.value, '$.place') AS place
        FROM boards b, json_each(b.rows) j
    )
    WINDOW w AS (PARTITION BY key ORDER BY t)
)
WHERE prev_t IS NULL OR rating IS NOT prev_rating OR games IS NOT prev_games;
