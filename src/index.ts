// The public side of minellion stats: takes seats from the extension and hands them to a Room,
// serves the site and its API, lets home pull what the rooms saw and push what it computed, and
// polls the game's leaderboard, rooms and daily count. Home is never called from here, it only calls in.

import { Room, type Seat } from "./room";
import { counting, HIGH_UNTIL, limits, overHist, overSize, overWrites, save, type Tally } from "./budget";
export { Room };

export interface Env {
	DB: D1Database;
	// the second database: raw events waiting for home and the stored leaderboards, which grow
	// the most and are only kept a while
	HIST: D1Database;
	ROOM: DurableObjectNamespace<Room>;
	ASSETS: Fetcher;
	GAME: string;
	// home's key for /api/sync, also salts the hashed addresses
	SYNC_KEY: string;
}

const DAY = 86_400_000;
// What a player's page shows, all on unless they turn it off. records: in the records lists.
const SHOW = ["rating", "stats", "games", "opponents", "typing", "records"] as const;
// each stat tile, and which of home's numbers it needs. The last two are off unless turned on
const TILES: Record<string, { on: boolean; keys: string[] }> = {
	games: { on: true, keys: ["games", "ranked"] },
	wins: { on: true, keys: ["wins"] },
	avg_place: { on: true, keys: ["avg_place", "avg_players"] },
	passed: { on: true, keys: ["passes", "turns"] },
	booms: { on: true, keys: ["booms", "turns"] },
	reaction: { on: true, keys: ["reaction"] },
	answer: { on: true, keys: ["answer_time"] },
	points: { on: true, keys: ["avg_points", "best_points"] },
	rejected: { on: true, keys: ["rejects", "turns"] },
	spares: { on: true, keys: ["spares"] },
	chat: { on: true, keys: ["chats", "games"] },
	streak: { on: false, keys: [] },
	day: { on: false, keys: [] },
};
const SECTIONS = ["rating", "stats", "matches"];
// the order of the stat tiles, typing included
const TILE_ORDER = ["games", "wins", "streak", "day", "avg_place", "passed", "booms", "reaction", "answer", "points", "rejected", "spares", "chat", "typing"];

const UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

const json = (v: unknown, status = 200, headers: Record<string, string> = {}) =>
	new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...headers } });
const bad = (msg: string, status = 400) => json({ error: msg }, status);

async function sha(s: string): Promise<string> {
	const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
	return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function token(): string {
	const b = crypto.getRandomValues(new Uint8Array(32));
	return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function cookie(req: Request, name: string): string | undefined {
	for (const part of (req.headers.get("cookie") ?? "").split(";")) {
		const [k, ...v] = part.trim().split("=");
		if (k === name) return v.join("=");
	}
}
async function body(req: Request): Promise<Record<string, unknown> | undefined> {
	try {
		const v = await req.json();
		return v && typeof v === "object" ? (v as Record<string, unknown>) : undefined;
	} catch {
		return undefined;
	}
}
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

// Names that are nowhere on the site: pages their player hid, and old names they hid while no
// one else uses them.
const HIDDEN = "SELECT name FROM profiles WHERE hidden = 1 UNION SELECT old AS name FROM renames WHERE hide = 1 AND taken = 0";

// A public reply kept at the edge for a while, so a busy page does not read the database each time.
async function cached(req: Request, ctx: ExecutionContext, seconds: number, make: () => Promise<Response>): Promise<Response> {
	const key = new Request(req.url, { method: "GET" });
	const hit = await caches.default.match(key);
	if (hit) {
		// the edge hands its copy back with the zone's four hours for browsers
		const out = new Response(hit.body, hit);
		out.headers.set("cache-control", `public, max-age=${seconds}`);
		return out;
	}
	const res = await make();
	if (res.status !== 200) return res;
	const out = new Response(res.body, res);
	out.headers.set("cache-control", `public, max-age=${seconds}`);
	ctx.waitUntil(caches.default.put(key, out.clone()));
	return out;
}

// Off: the pages and their API say so. Seats, polling and home's sync go on, so nothing is missed.
let off = { v: false, t: 0 };
async function isOff(env: Env): Promise<boolean> {
	if (Date.now() - off.t > 30_000) off = { v: (await env.DB.prepare("SELECT v FROM meta WHERE k = 'off'").first<string>("v")) === "1", t: Date.now() };
	return off.v;
}

// The device a request's bearer token belongs to.
async function device(req: Request, env: Env): Promise<string | undefined> {
	const t = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
	if (!t) return;
	const h = await sha(t);
	const row = await env.DB.prepare("SELECT token, seen FROM devices WHERE token = ?").bind(h).first<{ token: string; seen: number | null }>();
	if (!row) return;
	if (!row.seen || Date.now() - row.seen > 3600_000) await env.DB.prepare("UPDATE devices SET seen = ? WHERE token = ?").bind(Date.now(), h).run();
	return h;
}

// The device a signed in browser belongs to.
async function signedIn(req: Request, env: Env): Promise<string | undefined> {
	const t = cookie(req, "s");
	if (!t) return;
	const row = await env.DB.prepare("SELECT device FROM sessions WHERE token = ? AND expires > ?").bind(await sha(t), Date.now()).first<{ device: string }>();
	return row?.device;
}

const isHome = (req: Request, env: Env) => !!env.SYNC_KEY && req.headers.get("authorization") === `Bearer ${env.SYNC_KEY}`;

// The extension

async function pair(req: Request, env: Env) {
	const ip = await sha(`${env.SYNC_KEY}:${req.headers.get("cf-connecting-ip") ?? ""}`);
	const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM devices WHERE ip = ? AND created > ?").bind(ip, Date.now() - 3600_000).first<number>("n");
	if ((n ?? 0) >= 5) return bad("too many new installs from here, try again in an hour", 429);
	const t = token();
	await env.DB.prepare("INSERT INTO devices (token, created, ip) VALUES (?, ?, ?)").bind(await sha(t), Date.now(), ip).run();
	return json({ token: t });
}

async function seat(req: Request, env: Env) {
	const dev = await device(req, env);
	if (!dev) return bad("unknown device, pair again", 401);
	const b = await body(req);
	const code = String(b?.code ?? "").toUpperCase();
	const id = String(b?.id ?? "");
	const key = String(b?.key ?? "");
	if (!/^[A-Z0-9]{3,8}$/.test(code) || !/^[A-Za-z0-9_-]{4,64}$/.test(id) || !/^[A-Za-z0-9_.~-]{4,256}$/.test(key)) return bad("not a seat");
	const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM seats WHERE device = ? AND t > ?").bind(dev, Date.now() - 3600_000).first<number>("n");
	if ((n ?? 0) >= 60) return bad("too many seats this hour", 429);
	if (await overWrites(env.DB)) return bad("the site is full for today", 429);
	const today = new Date().toISOString().slice(0, 10);
	const room = env.ROOM.get(env.ROOM.idFromName(code));
	// a room already open today goes on, a new one only while the day's rooms last
	const rooms = Number(await env.DB.prepare("SELECT v FROM meta WHERE k = ?").bind(`rooms:${today}`).first<string>("v")) || 0;
	if (rooms >= limits().rooms && !(await room.openedToday())) return bad("the site is full for today", 429);
	await env.DB.batch([
		env.DB.prepare("INSERT INTO seats (device, code, t) VALUES (?, ?, ?)").bind(dev, code, Date.now()),
		env.DB.prepare("INSERT INTO device_days (device, day, seats) VALUES (?, ?, 1) ON CONFLICT (device, day) DO UPDATE SET seats = seats + 1").bind(dev, today),
	]);
	const status = await room.seat({ code, id, key, device: dev } satisfies Seat);
	return json({ status });
}

// A one time link that signs the browser in as this device.
async function loginLink(req: Request, env: Env, origin: string) {
	const dev = await device(req, env);
	if (!dev) return bad("unknown device, pair again", 401);
	const c = token();
	await env.DB.prepare("INSERT INTO logins (code, device, expires) VALUES (?, ?, ?)").bind(await sha(c), dev, Date.now() + 5 * 60_000).run();
	const base = origin.startsWith("http://localhost") ? origin : origin.replace(/^http:/, "https:");
	return json({ url: `${base}/login?c=${c}` });
}

async function login(url: URL, env: Env) {
	const c = url.searchParams.get("c") ?? "";
	const row = await env.DB.prepare("DELETE FROM logins WHERE code = ? AND expires > ? RETURNING device").bind(await sha(c), Date.now()).first<{ device: string }>();
	if (!row) return new Response(null, { status: 302, headers: { location: "/me?expired=1" } });
	const t = token();
	await env.DB.prepare("INSERT INTO sessions (token, device, expires) VALUES (?, ?, ?)").bind(await sha(t), row.device, Date.now() + 30 * DAY).run();
	const secure = url.protocol === "https:" ? " Secure;" : "";
	return new Response(null, {
		status: 302,
		headers: { location: "/me", "set-cookie": `s=${t}; Path=/; HttpOnly;${secure} SameSite=Lax; Max-Age=${30 * 86400}` },
	});
}

// Settings

// show: the parts of the page. tiles: each stat. held: the records they hold, on their page.
// order: the order of rating, stats and games. tile_order: the order of the stat tiles.
type Profile = { hidden: boolean; show: Record<string, boolean>; tiles: Record<string, boolean>; held: boolean; order: string[]; tile_order: string[] };

async function profile(env: Env, name: string): Promise<Profile> {
	return profileFrom(await env.DB.prepare("SELECT hidden, show FROM profiles WHERE name = ?").bind(name.toLowerCase()).first<{ hidden: number; show: string }>());
}
function profileFrom(row: { hidden: number; show: string } | null | undefined): Profile {
	return clean(row ? (JSON.parse(row.show) as Record<string, unknown>) : {}, !!row?.hidden);
}
// what was saved or sent, with the defaults filled in and anything else dropped
function clean(v: Record<string, unknown>, hidden: boolean): Profile {
	const tiles = (v.tiles ?? {}) as Record<string, unknown>;
	const order = Array.isArray(v.order) ? v.order.filter((s): s is string => SECTIONS.includes(s as string)) : [];
	return {
		hidden,
		show: Object.fromEntries(SHOW.map((k) => [k, v[k] !== false])),
		tiles: Object.fromEntries(Object.entries(TILES).map(([k, t]) => [k, typeof tiles[k] === "boolean" ? (tiles[k] as boolean) : t.on])),
		held: v.held === true,
		order: [...new Set([...order, ...SECTIONS])],
		tile_order: [...new Set([...(Array.isArray(v.tile_order) ? v.tile_order.filter((s): s is string => TILE_ORDER.includes(s as string)) : []), ...TILE_ORDER])],
	};
}

async function me(req: Request, env: Env) {
	const dev = await signedIn(req, env);
	if (!dev) return json({ signedIn: false });
	const names = (await env.DB.prepare("SELECT name, seen FROM device_names WHERE device = ? ORDER BY seen DESC").bind(dev).all<{ name: string; seen: number }>()).results;
	const latest = await env.HIST.prepare("SELECT rows FROM boards ORDER BY t DESC LIMIT 1").first<string>("rows");
	const board = latest ? (JSON.parse(latest) as BoardRow[]) : [];
	const out = [];
	for (const { name, seen } of names) {
		const p = await env.DB.prepare("SELECT games, wins, ranked, rating, skin, last FROM players WHERE key = ?").bind(name.toLowerCase()).first<Record<string, number | string | null>>();
		const skin =
			p?.skin ??
			(await env.DB.prepare("SELECT skin FROM results WHERE name = ? COLLATE NOCASE AND skin IS NOT NULL ORDER BY t DESC LIMIT 1").bind(name).first<string>("skin"));
		const b = board.find((r) => r.name.toLowerCase() === name.toLowerCase());
		const was = (
			await env.DB.prepare(
				`SELECT r.old_name AS name, r.hide = 0 AND NOT (r.taken = 0 AND COALESCE(p.hidden, 0)) AS shown
				 FROM renames r LEFT JOIN profiles p ON p.name = r.old WHERE r.key = ? AND r.stale = 0 ORDER BY r.until DESC`,
			)
				.bind(name.toLowerCase())
				.all<{ name: string; shown: number }>()
		).results.map((r) => ({ name: r.name, on: !!r.shown }));
		out.push({ name, seen, was, skin, player: p ?? null, board: b ? { place: b.place, rating: b.rating } : null, ...(await profile(env, name)) });
	}
	// what this browser sent, seats are kept a week
	const sent = await env.DB.prepare("SELECT COUNT(*) AS n, MAX(t) AS last FROM seats WHERE device = ?").bind(dev).first<{ n: number; last: number | null }>();
	return json({ signedIn: true, names: out, sent: { week: sent?.n ?? 0, last: sent?.last ?? null } });
}

async function saveMe(req: Request, env: Env) {
	const dev = await signedIn(req, env);
	if (!dev) return bad("sign in from the extension", 401);
	const b = await body(req);
	const name = String(b?.name ?? "");
	const mine = await env.DB.prepare("SELECT 1 AS ok FROM device_names WHERE device = ? AND name = ?").bind(dev, name).first("ok");
	if (!mine) return bad("not one of your names", 403);
	// it comes back when this browser plays as it again
	if (b?.remove) {
		await env.DB.prepare("DELETE FROM device_names WHERE device = ? AND name = ?").bind(dev, name).run();
		return json({ ok: true });
	}
	// an old name of theirs shown or hidden
	if (b?.old != null) {
		const old = String(b.old).toLowerCase();
		const row = await env.DB.prepare("SELECT taken FROM renames WHERE old = ? AND key = ? AND stale = 0").bind(old, name.toLowerCase()).first<{ taken: number }>();
		if (!row) return bad("not one of your old names", 403);
		const ops = [env.DB.prepare("UPDATE renames SET hide = ? WHERE old = ? AND key = ?").bind(b.on ? 0 : 1, old, name.toLowerCase())];
		if (b.on) ops.push(env.DB.prepare("DELETE FROM renames WHERE old = ? AND stale = 1").bind(old));
		// hidden as a page before the name changed: shown again with it
		if (b.on && !row.taken) ops.push(env.DB.prepare("UPDATE profiles SET hidden = 0, updated = ? WHERE name = ?").bind(Date.now(), old));
		await env.DB.batch(ops);
		for (const n of new Set([name, name.toLowerCase(), String(b.old), old])) await caches.default.delete(new Request(new URL(`/api/player/${encodeURIComponent(n)}`, req.url)));
		return json({ ok: true });
	}
	const sent = (b?.show ?? {}) as Record<string, unknown>;
	const c = clean({ ...sent, tiles: b?.tiles, held: b?.held, order: b?.order, tile_order: b?.tile_order }, !!b?.hidden);
	const show = { ...c.show, tiles: c.tiles, held: c.held, order: c.order, tile_order: c.tile_order };
	await env.DB.prepare(
		"INSERT INTO profiles (name, hidden, show, updated) VALUES (?, ?, ?, ?) ON CONFLICT (name) DO UPDATE SET hidden = excluded.hidden, show = excluded.show, updated = excluded.updated",
	)
		.bind(name.toLowerCase(), b?.hidden ? 1 : 0, JSON.stringify(show), Date.now())
		.run();
	// their page shows the change at once, not after the minute it is cached for
	for (const n of new Set([name, name.toLowerCase()])) await caches.default.delete(new Request(new URL(`/api/player/${encodeURIComponent(n)}`, req.url)));
	return json({ ok: true, ...(await profile(env, name)) });
}

async function logout(req: Request, env: Env) {
	const t = cookie(req, "s");
	if (t) await env.DB.prepare("DELETE FROM sessions WHERE token = ?").bind(await sha(t)).run();
	return json({ ok: true }, 200, { "set-cookie": "s=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0" });
}

// Who is left out of everything public: bots, and players who hid their page.

async function botList(env: Env): Promise<string[]> {
	const v = await env.DB.prepare("SELECT v FROM meta WHERE k = 'bots'").first<string>("v");
	return ((v ? JSON.parse(v) : []) as string[]).map((n) => n.toLowerCase());
}
async function hiddenList(env: Env): Promise<string[]> {
	return (await env.DB.prepare(HIDDEN).all<{ name: string }>()).results.map((r) => r.name);
}
async function unseen(env: Env): Promise<Set<string>> {
	return new Set([...(await hiddenList(env)), ...(await botList(env))]);
}

// The leaderboard

type BoardRow = { place: number; name: string; rating: number; games: number; wins: number; skin?: string | null; helmet?: string | null; badges?: string[]; wear?: Record<string, string> };
// The shop's styles are only kept for home: off every page, and no reason to store a leaderboard again.
const plain = ({ wear: _, ...r }: BoardRow): BoardRow => r;
type News = { kind: string; name: string; data: Record<string, unknown> };

// What changed from one leaderboard to the next: lines for the news, and the writes that keep
// lb_names up to date. Only names whose games or rating changed, or who joined or left, are written.
function changes(env: Env, t: number, prevT: number | null, prev: BoardRow[], next: BoardRow[]): D1PreparedStatement[] {
	const ops: D1PreparedStatement[] = [];
	const news = (kind: string, name: string, data: Record<string, unknown>) =>
		ops.push(env.DB.prepare("INSERT INTO news (t, kind, name, data) VALUES (?, ?, ?, ?)").bind(t, kind, name, JSON.stringify(data)));
	const put = env.DB.prepare(
		`INSERT INTO lb_names (key, name, place, rating, games, wins, skin, helmet, best, peak, first_t) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		 ON CONFLICT (key) DO UPDATE SET
		   last_played = CASE WHEN lb_names.games IS NOT excluded.games OR lb_names.rating IS NOT excluded.rating THEN excluded.first_t ELSE lb_names.last_played END,
		   name = excluded.name, place = excluded.place, rating = excluded.rating, games = excluded.games, wins = excluded.wins,
		   skin = excluded.skin, helmet = excluded.helmet, best = MIN(lb_names.best, excluded.best), peak = MAX(lb_names.peak, excluded.peak),
		   left_t = NULL, last_t = NULL, bar = NULL`,
	);
	const was = new Map(prev.map((r) => [r.name.toLowerCase(), r]));
	const now = new Set(next.map((r) => r.name.toLowerCase()));
	const first = prev.find((r) => r.place === 1);
	// a name back on the board: the last one they were on is in lb_names until the put below
	const point = env.DB.prepare(
		"INSERT OR REPLACE INTO board_points (key, t, prev_t, rating, games, place) VALUES (?1, ?2, COALESCE(?3, (SELECT last_t FROM lb_names WHERE key = ?1)), ?4, ?5, ?6)",
	);
	for (const r of next) {
		const p = was.get(r.name.toLowerCase());
		if (!p || p.games !== r.games || p.rating !== r.rating || !prev.length)
			ops.push(point.bind(r.name.toLowerCase(), t, p ? prevT : null, r.rating, r.games, r.place));
		if (!p || p.games !== r.games || p.rating !== r.rating || !prev.length)
			ops.push(put.bind(r.name.toLowerCase(), r.name, r.place, r.rating, r.games, r.wins, r.skin ?? null, r.helmet ?? null, r.place, r.rating, t));
		if (!prev.length) continue;
		if (!p) news("joined", r.name, { place: r.place, rating: r.rating });
		if (r.place === 1 && first && first.name.toLowerCase() !== r.name.toLowerCase()) news("first", r.name, { from: first.name, rating: r.rating });
		else if (p && p.place > 10 && r.place <= 10) news("top10", r.name, { place: r.place, was: p.place });
		if (p && r.rating >= 1500 && Math.floor(p.rating / 100) < Math.floor(r.rating / 100)) news("milestone", r.name, { rating: Math.floor(r.rating / 100) * 100 });
		if (p && p.place - r.place >= 15) news("climb", r.name, { place: r.place, was: p.place });
	}
	const bar = next.length ? Math.min(...next.map((r) => r.rating)) : 0;
	for (const p of prev) {
		if (now.has(p.name.toLowerCase())) continue;
		ops.push(
			env.DB.prepare("UPDATE lb_names SET left_t = ?, last_t = ?, bar = ?, rating = ?, place = ?, badges = ? WHERE key = ?").bind(t, prevT, bar, p.rating, p.place, p.badges?.length ? JSON.stringify(p.badges) : null, p.name.toLowerCase()),
		);
		// rated high enough to stay, so hidden, banned or renamed rather than pushed off
		if (p.rating >= bar) news("gone", p.name, { rating: p.rating, place: p.place });
	}
	return ops;
}

// Stores a leaderboard unless it is the same as the one before, with what changed.
async function storeBoard(env: Env, t: number, rows: BoardRow[]): Promise<boolean> {
	const text = JSON.stringify(rows);
	if (await env.HIST.prepare("SELECT 1 AS ok FROM boards WHERE t = ?").bind(t).first("ok")) return false;
	const prev = await env.HIST.prepare("SELECT t, rows FROM boards WHERE t < ? ORDER BY t DESC LIMIT 1").bind(t).first<{ t: number; rows: string }>();
	if (prev && JSON.stringify((JSON.parse(prev.rows) as BoardRow[]).map(plain)) === JSON.stringify(rows.map(plain))) return false;
	await env.HIST.prepare("INSERT OR IGNORE INTO boards (t, rows) VALUES (?, ?)").bind(t, text).run();
	const ops = changes(env, t, prev?.t ?? null, prev ? JSON.parse(prev.rows) : [], rows);
	for (let i = 0; i < ops.length; i += 100) await env.DB.batch(ops.slice(i, i + 100));
	return true;
}

// Works the news and lb_names out again from the stored leaderboards, a few at a time.
async function replay(env: Env, after: number) {
	if (!after) await env.DB.batch([env.DB.prepare("DELETE FROM news"), env.DB.prepare("DELETE FROM lb_names"), env.DB.prepare("DELETE FROM board_points")]);
	const list = (await env.HIST.prepare("SELECT t, rows FROM boards WHERE t > ? ORDER BY t LIMIT 25").bind(after).all<{ t: number; rows: string }>()).results;
	let prev = await env.HIST.prepare("SELECT t, rows FROM boards WHERE t <= ? ORDER BY t DESC LIMIT 1").bind(after).first<{ t: number; rows: string }>();
	const ops: D1PreparedStatement[] = [];
	for (const b of list) {
		ops.push(...changes(env, b.t, prev?.t ?? null, prev ? JSON.parse(prev.rows) : [], JSON.parse(b.rows)));
		prev = b;
	}
	for (let i = 0; i < ops.length; i += 100) await env.DB.batch(ops.slice(i, i + 100));
	return { done: list.length < 25, after: list.at(-1)?.t ?? after };
}

async function board(env: Env) {
	// all at once, each from the newest leaderboard: the database is far from most visitors
	const last = "(SELECT MAX(t) FROM boards)";
	const lastT = Number(await env.HIST.prepare("SELECT MAX(t) AS t FROM boards").first<number>("t")) || 0;
	const [[latestR, dayR, firstR, halfR], [hiddenR, botsR, freshR, goneR, recentR]] = await Promise.all([
		env.HIST.batch([
			env.HIST.prepare("SELECT t, rows FROM boards ORDER BY t DESC LIMIT 1"),
			env.HIST.prepare(`SELECT t, rows FROM boards WHERE t <= ${last} - ? ORDER BY t DESC LIMIT 1`).bind(DAY),
			env.HIST.prepare("SELECT t, rows FROM boards ORDER BY t LIMIT 1"),
			env.HIST.prepare(`SELECT rows FROM boards WHERE t <= ${last} - 1800000 ORDER BY t DESC LIMIT 1`),
		]),
		env.DB.batch([
			env.DB.prepare(HIDDEN),
			env.DB.prepare("SELECT v FROM meta WHERE k = 'bots'"),
			env.DB.prepare("SELECT t, name, data FROM news WHERE kind = 'joined' ORDER BY t DESC, id DESC LIMIT 150"),
			env.DB.prepare("SELECT name, rating, place, best, peak, skin, helmet, left_t, last_t FROM lb_names WHERE left_t IS NOT NULL AND rating >= bar ORDER BY left_t DESC LIMIT 50"),
			env.DB.prepare("SELECT key, last_played FROM lb_names WHERE left_t IS NULL AND last_played >= ? - 1800000").bind(lastT),
		]),
	]);
	type Board = { t: number; rows: string };
	const latest = latestR.results[0] as Board | undefined;
	const base = latest && ((dayR.results[0] as Board | undefined) ?? (firstR.results[0] as Board | undefined));
	const botsV = (botsR.results[0] as { v: string } | undefined)?.v;
	const skip = new Set([...(hiddenR.results as { name: string }[]).map((r) => r.name), ...((botsV ? JSON.parse(botsV) : []) as string[]).map((n) => n.toLowerCase())]);
	const keep = (r: { name: string }) => !skip.has(r.name.toLowerCase());
	const now = ((latest ? JSON.parse(latest.rows) : []) as BoardRow[]).filter(keep);
	const then = base && base.t !== latest?.t ? (JSON.parse(base.rows) as BoardRow[]).filter(keep) : [];
	const thenBy = new Map(then.map((r) => [r.name.toLowerCase(), r]));
	const nowBy = new Set(now.map((r) => r.name.toLowerCase()));
	const rows = now.map((r) => {
		const p = thenBy.get(r.name.toLowerCase());
		return { ...plain(r), was: p ? { place: p.place, rating: p.rating, games: p.games, wins: p.wins } : null };
	});
	const moves = rows
		.filter((r) => r.was && r.was.games !== r.games)
		.map((r) => ({ name: r.name, skin: r.skin, place: r.place, rating: r.rating, change: r.rating - r.was!.rating, climbed: r.was!.place - r.place, played: r.games - r.was!.games, won: r.wins - r.was!.wins }))
		.sort((a, b) => Math.abs(b.change) - Math.abs(a.change));
	const joined = then.length ? rows.filter((r) => !r.was) : [];
	const removed = then.filter((r) => !nowBy.has(r.name.toLowerCase()));
	// new to the leaderboard: when they joined, at what place, and where they are now
	const fresh = (freshR.results as { t: number; name: string; data: string }[])
		.filter(keep)
		.filter((n, i, all) => all.findIndex((x) => x.name.toLowerCase() === n.name.toLowerCase()) === i)
		.flatMap((n) => {
			const d = JSON.parse(n.data) as { place: number };
			const r = rows.find((x) => x.name.toLowerCase() === n.name.toLowerCase());
			return r ? [{ t: n.t, name: n.name, skin: r.skin, at: d.place, place: r.place, rating: r.rating }] : [];
		})
		.slice(0, 50);
	// taken off: left while rated high enough to stay
	const gone = (goneR.results as { name: string }[]).filter(keep);
	// playing now: on the board and their games or rating changed in the last half hour
	let active: Record<string, unknown>[] = [];
	if (latest) {
		const half = (halfR.results[0] as { rows: string } | undefined)?.rows;
		const before = new Map(((half ? JSON.parse(half) : []) as BoardRow[]).map((r) => [r.name.toLowerCase(), r]));
		const recent = recentR.results as { key: string; last_played: number }[];
		const at = new Map(recent.map((r) => [r.key, r.last_played]));
		active = rows
			.filter((r) => at.has(r.name.toLowerCase()))
			.map((r) => {
				const b = before.get(r.name.toLowerCase());
				return { name: r.name, skin: r.skin, place: r.place, rating: r.rating, played: b ? r.games - b.games : null, change: b ? r.rating - b.rating : null, last: at.get(r.name.toLowerCase()) };
			})
			.sort((a, b) => b.last! - a.last!);
	}
	return json({ t: latest?.t ?? null, since: then.length ? base!.t : null, rows, moves, joined, removed, gone, active, fresh });
}

// Players

// Every name change the site shows, as [old, now], for the skip in the extension and userscript:
// they get the whole list, so who someone skips stays in their browser.
async function names(env: Env) {
	const gone = await unseen(env);
	const rows = (await env.DB.prepare("SELECT old, key FROM renames WHERE hide = 0 AND stale = 0 AND taken = 0").all<{ old: string; key: string }>()).results;
	return json({ names: rows.filter((r) => !gone.has(r.old) && !gone.has(r.key)).map((r) => [r.old, r.key]) });
}

async function players(env: Env, url: URL) {
	const q = norm(url.searchParams.get("q") ?? "");
	const gone = await unseen(env);
	// an old name no one else uses is found as the player it is now
	const moved = (await env.DB.prepare("SELECT old, key, old_name, taken FROM renames WHERE hide = 0 AND stale = 0").all<{ old: string; key: string; old_name: string; taken: number }>()).results;
	const skip = JSON.stringify([...gone, ...moved.filter((r) => !r.taken).map((r) => r.old)]);
	const rows = q
		? await env.DB.prepare(
				`SELECT name, games, wins, ranked, rating, skin, last FROM players
				 WHERE norm LIKE ? AND key NOT IN (SELECT value FROM json_each(?))
				 ORDER BY (norm = ?) DESC, (norm LIKE ?) DESC, games DESC LIMIT 100`,
			)
				.bind(`%${q}%`, skip, q, `${q}%`)
				.all()
		: await env.DB.prepare(
				`SELECT name, games, wins, ranked, rating, skin, last FROM players
				 WHERE key NOT IN (SELECT value FROM json_each(?)) ORDER BY games DESC LIMIT 200`,
			)
				.bind(skip)
				.all();
	// few hits: letters in order with anything between, so "zsk" finds "zeroskill"
	if (q && rows.results.length < 10 && q.length >= 2) {
		const loose = await env.DB.prepare(
			`SELECT name, games, wins, ranked, rating, skin, last FROM players
			 WHERE norm LIKE ? AND norm NOT LIKE ? AND key NOT IN (SELECT value FROM json_each(?)) ORDER BY games DESC LIMIT 30`,
		)
			.bind(`%${q.split("").join("%")}%`, `%${q}%`, skip)
			.all();
		rows.results.push(...loose.results);
	}
	const was = new Map(q ? moved.filter((r) => !gone.has(r.key) && (r.taken || !gone.has(r.old)) && norm(r.old_name).includes(q)).map((r) => [r.key, r.old_name]) : []);
	if (was.size) {
		const have = new Set(rows.results.map((r) => String(r.name).toLowerCase()));
		const more = await env.DB.prepare(
			`SELECT name, games, wins, ranked, rating, skin, last FROM players
			 WHERE key IN (SELECT value FROM json_each(?)) AND key NOT IN (SELECT value FROM json_each(?)) ORDER BY games DESC LIMIT 100`,
		)
			.bind(JSON.stringify([...was.keys()].filter((k) => !have.has(k))), skip)
			.all();
		rows.results.push(...more.results);
		for (const r of rows.results) {
			const old = was.get(String(r.name).toLowerCase());
			if (old && !norm(String(r.name)).includes(q)) r.was = old;
		}
	}
	// starred players, asked for by name
	const names = (url.searchParams.get("names") ?? "").split(",").map((n) => n.trim().toLowerCase()).filter(Boolean).slice(0, 100);
	if (names.length && !q) {
		const have = new Set(rows.results.map((r) => String(r.name).toLowerCase()));
		const more = await env.DB.prepare(
			`SELECT name, games, wins, ranked, rating, skin, last FROM players
			 WHERE key IN (SELECT value FROM json_each(?)) AND key NOT IN (SELECT value FROM json_each(?))`,
		)
			.bind(JSON.stringify(names), skip)
			.all();
		rows.results.push(...more.results.filter((r) => !have.has(String(r.name).toLowerCase())));
	}
	const total = await env.DB.prepare("SELECT COUNT(*) AS n FROM players").first<number>("n");
	return json({ q, rows: rows.results, total });
}

type Line = { id?: string; t: number; rating?: number | null; delta: number | null; place: number | null; ranked?: boolean | number; players?: number };

// The rating from each leaderboard the player was on, where it moved with no game here
// behind it: the graph then runs for everyone on the leaderboard, not only for games seen here.
// The first one they were on is where the line starts.
function boardPoints(rows: { t: number; prev_t: number | null; rating: number; games: number }[], games: { t: number }[]) {
	const out: { t: number; rating: number; delta: number | null; games?: number; board: true }[] = [];
	let prev: { t: number; rating: number; games: number } | null = null;
	for (const r of rows) {
		if (r.rating == null) continue;
		if (!prev) out.push({ t: r.t, rating: r.rating, delta: null, board: true });
		else if (r.rating !== prev.rating || r.games !== prev.games) {
			// from the last leaderboard they were on before this one
			const from = r.prev_t ?? prev.t;
			const seen = games.some((g) => g.t > from - 120_000 && g.t <= r.t + 120_000);
			if (!seen) out.push({ t: r.t, rating: r.rating, delta: r.rating - prev.rating, games: Math.max(0, r.games - prev.games), board: true });
		}
		prev = r;
	}
	// a first leaderboard after the first game here adds nothing
	if (out[0]?.delta === null && games.length && games[0].t <= out[0].t) out.shift();
	return out;
}

async function player(env: Env, name: string, moved = false): Promise<Response> {
	const key = name.toLowerCase();
	// everything in one go: the database is far from most visitors, each wait costs a round trip
	const latestQ = env.HIST.prepare("SELECT t, rows FROM boards ORDER BY t DESC LIMIT 1").all();
	const [hiddenR, botsR, profileR, resultsR, snapR, pointsR, renamesR, leftR, rankedR] = await env.DB.batch([
		env.DB.prepare(HIDDEN),
		env.DB.prepare("SELECT v FROM meta WHERE k = 'bots'"),
		env.DB.prepare("SELECT hidden, show FROM profiles WHERE name = ?").bind(key),
		env.DB.prepare(
			`SELECT game, t, ranked, players, place, rating, delta, name, skin FROM results
			 WHERE name = ? COLLATE NOCASE AND game NOT IN (SELECT r.game FROM results r WHERE lower(r.name) IN
			   (SELECT lower(value) FROM json_each(COALESCE((SELECT v FROM meta WHERE k = 'bots'), '[]')))) ORDER BY t`,
		).bind(name),
		env.DB.prepare("SELECT t, data FROM snapshots WHERE kind = 'player' AND key = ?").bind(key),
		env.DB.prepare(`SELECT key, t, prev_t, rating, games FROM board_points
			 WHERE key = ?1 OR key IN (SELECT old FROM renames WHERE key = ?1 AND taken = 0 AND stale = 0 AND hide = 0) ORDER BY t`).bind(key),
		env.DB.prepare("SELECT old, key, old_name, name, until, taken, hide FROM renames WHERE (key = ?1 OR old = ?1) AND stale = 0 ORDER BY until DESC").bind(key),
		env.DB.prepare("SELECT badges FROM lb_names WHERE key = ? AND left_t IS NOT NULL").bind(key),
		env.DB.prepare(RANKED),
	]);
	const latestR = await latestQ;
	const hidden = (hiddenR.results as { name: string }[]).map((r) => r.name);
	const botsV = (botsR.results[0] as { v: string } | undefined)?.v;
	const bots = ((botsV ? JSON.parse(botsV) : []) as string[]).map((n) => n.toLowerCase());
	if (hidden.includes(key) || bots.includes(key)) return bad("no such player", 404);
	const renames = renamesR.results as { old: string; key: string; old_name: string; name: string; until: number; taken: number; hide: number }[];
	const seen = (r: { key: string; hide: number }) => !r.hide && !hidden.includes(r.key) && !bots.includes(r.key);
	// an old name no one else uses: the player it is now, also from an old link
	const to = renames.find((r) => r.old === key && !r.taken);
	if (to && !moved) return seen(to) ? player(env, to.key, true) : bad("no such player", 404);
	const p = profileFrom(profileR.results[0] as { hidden: number; show: string } | undefined);
	const results = resultsR.results as { game: string; t: number; ranked: number; players: number; place: number; rating: number; delta: number; name: string; skin: string }[];
	const snap = snapR.results[0] as { t: number; data: string } | undefined;
	const latest = latestR.results[0] as { t: number; rows: string } | undefined;
	const rows = (latest ? JSON.parse(latest.rows) : []) as BoardRow[];
	const on = (k: string) => rows.find((r) => r.name.toLowerCase() === k);
	// the leaderboard keeps an account's first name while its player goes by a new one
	const olds = renames.filter((r) => r.key === key && !r.taken && !r.hide && !hidden.includes(r.old) && !bots.includes(r.old)).map((r) => r.old);
	const lb = on(key) ? key : (olds.find(on) ?? key);
	const row = on(lb) ?? null;
	if (!results.length && !snap && !row) return bad("no such player", 404);
	const home = snap ? (JSON.parse(snap.data) as Record<string, unknown>) : {};
	const last = results.at(-1);
	// the site's own results, and home's for games it was not in. Two copies of one game end within two minutes.
	// Home also has the rating change of a game the site's own room did not get one from
	const merge = (own: Line[], from: Line[]) => {
		const out = own.map((o) => {
			const h = o.delta == null ? from.find((h) => h.delta != null && (h.id === o.id || Math.abs(o.t - h.t) < 120_000)) : undefined;
			return h ? { ...o, rating: h.rating ?? o.rating, delta: h.delta, place: o.place ?? h.place } : o;
		});
		for (const h of from) if (!own.some((o) => Math.abs(o.t - h.t) < 120_000)) out.push(h);
		return out.sort((a, b) => a.t - b.t);
	};
	const out: Record<string, unknown> = {
		name: (home.name as string) ?? last?.name ?? row?.name ?? name,
		skin: (home.skin as string) ?? last?.skin ?? row?.skin ?? null,
		board: row && plain(row),
		board_t: latest?.t ?? null,
		// off the leaderboard: the ones they had when they left it
		badges: row ? (row.badges ?? []) : JSON.parse((leftR.results[0] as { badges: string | null } | undefined)?.badges ?? "[]"),
		show: p.show,
		tiles: p.tiles,
		order: p.order,
		tile_order: p.tile_order,
		computed: snap?.t ?? null,
		was: renames.filter((r) => r.key === key && !r.hide && (r.taken || !hidden.includes(r.old))).map((r) => ({ name: r.old_name, until: r.until })),
	};
	// someone else's old name
	const before = renames.find((r) => r.old === key && r.taken && seen(r));
	if (before) out.before = { now: before.name, until: before.until };
	const ranked = merge(
		results.filter((r) => r.ranked && r.rating != null).map((r) => ({ id: r.game, t: r.t, rating: r.rating, delta: r.delta, place: r.place })),
		((home.ranked as Line[]) ?? []).filter((r) => r.rating != null),
	)
		// without a change it is the rating from before the game: the leaderboard has the one after
		.filter((r) => r.delta != null)
		.map((r) => ({ id: r.id, t: r.t, rating: r.rating, delta: r.delta, place: r.place }));
	const fromBoard = boardPoints((pointsR.results as { key: string; t: number; prev_t: number | null; rating: number; games: number }[]).filter((r) => r.key === key || r.key === lb), ranked);
	if (p.show.rating) out.ratings = [...ranked, ...fromBoard].sort((a, b) => a.t - b.t);
	// last seen: a game here, or the leaderboard showing them play
	out.seen = Math.max(
		Number((home.stats as { last?: number } | undefined)?.last ?? 0),
		last?.t ?? 0,
		...fromBoard.filter((x) => x.games).map((x) => x.t),
	) || null;
	if (p.show.games)
		out.games = merge(
			results.map((r) => ({ id: r.game, t: r.t, ranked: !!r.ranked, players: r.players, place: r.place, delta: r.delta })),
			(home.recent as Line[]) ?? [],
		)
			.slice(-100)
			.reverse()
			.map((r) => ({ id: r.id, t: r.t, ranked: !!r.ranked, players: r.players, place: r.place, delta: r.delta }));
	if (p.show.typing && home.typing != null) out.typing = home.typing;
	// only the numbers of the stats they show
	if (p.show.stats && home.stats != null) {
		const all = home.stats as Record<string, unknown>;
		const keys = new Set(Object.entries(TILES).filter(([k]) => p.tiles[k]).flatMap(([, t]) => t.keys));
		out.stats = Object.fromEntries(Object.entries(all).filter(([k]) => keys.has(k)));
		const st = home.streaks as Record<string, unknown> | undefined;
		if (st && (p.tiles.streak || p.tiles.day))
			out.streaks = Object.fromEntries(Object.entries(st).filter(([k]) => (p.tiles.streak && /^(current|best)/.test(k)) || (p.tiles.day && k.startsWith("day_wins"))));
	}
	if (p.show.stats && p.tiles.streak) {
		const all = rankedFrom(rankedR.results);
		const mine = all?.players.find((x) => x.name.toLowerCase() === lb);
		if (all && mine) out.ranked_streak = { current: mine.streak, best: mine.best, best_t: mine.best_t, since: all.since };
	}
	// the records they are in, by the same lists the records page shows
	if (p.held && p.show.records) {
		const r = await recordList(env);
		out.held = Object.entries(r)
			.filter(([, v]) => Array.isArray(v))
			.flatMap(([k, v]) => {
				const i = (v as { name: string }[]).findIndex((x) => [key, lb].includes(x.name.toLowerCase()));
				return i >= 0 ? [{ k, place: i + 1 }] : [];
			})
			.sort((a, b) => a.place - b.place);
	}
	// head to head leaves out players who hid their page
	if (p.show.opponents && Array.isArray(home.opponents)) {
		const hide = new Set(hidden);
		out.opponents = (home.opponents as { name: string }[]).filter((o) => !hide.has(String(o.name).toLowerCase()));
	}
	return json(out);
}

// A game: from home when it has it, else the places and ratings the room saved.
async function game(env: Env, id: string) {
	const [hiddenR, botsR, gameR] = await env.DB.batch([
		env.DB.prepare(HIDDEN),
		env.DB.prepare("SELECT v FROM meta WHERE k = 'bots'"),
		env.DB.prepare("SELECT data FROM games WHERE id = ?").bind(id),
	]);
	const hidden = new Set((hiddenR.results as { name: string }[]).map((r) => r.name));
	const botsV = (botsR.results[0] as { v: string } | undefined)?.v;
	const bots = new Set(((botsV ? JSON.parse(botsV) : []) as string[]).map((n) => n.toLowerCase()));
	let g = (gameR.results[0] as { data: string } | undefined)?.data ?? null;
	// a room the site followed starts its id when the seat came in, home's copy when the game did:
	// the same game is the one with the room's code that ended at the same time
	if (!g) {
		const r = await env.DB.prepare("SELECT code, t FROM results WHERE game = ? LIMIT 1").bind(id).first<{ code: string; t: number }>();
		if (r)
			g = await env.DB.prepare("SELECT data FROM games WHERE id LIKE ? AND t BETWEEN ? AND ? ORDER BY ABS(t - ?) LIMIT 1")
				.bind(`${r.code}-%`, r.t - 120_000, r.t + 120_000, r.t)
				.first<string>("data");
	}
	let v: Record<string, unknown>;
	if (g) v = JSON.parse(g);
	else {
		const rows = (await env.DB.prepare("SELECT * FROM results WHERE game = ? ORDER BY place IS NULL, place").bind(id).all<Record<string, unknown>>()).results;
		if (!rows.length || rows.some((r) => bots.has(String(r.name).toLowerCase()))) return bad("no such game", 404);
		v = {
			id,
			code: rows[0].code,
			ended: rows[0].t,
			ranked: rows[0].ranked,
			winner: rows.find((r) => r.place === 1)?.name ?? null,
			players: rows.map((r) => ({ name: r.name, skin: r.skin, place: r.place, rating: r.rating, delta: r.delta })),
			rounds: [],
			turns: [],
		};
	}
	for (const p of v.players as { name: string; skin?: string | null; bot?: boolean; link?: boolean }[]) {
		p.link = !p.bot;
		delete p.bot;
		if (hidden.has(p.name.toLowerCase())) Object.assign(p, { name: "Hidden", skin: null, link: false });
	}
	if (typeof v.winner === "string" && hidden.has(v.winner.toLowerCase())) v.winner = "Hidden";
	return json(v);
}

// Everyone who has been on the leaderboard, as home last sent them: their ranked games and wins and
// their win streaks since `since`, worked out from how those went up. bot: has no records.
type Ranked = { since: number; players: { name: string; skin: string | null; games: number; wins: number; streak: number; best: number; best_t: number; bot?: boolean }[] };
const RANKED = "SELECT data FROM snapshots WHERE kind = 'site' AND key = 'ranked'";
const rankedFrom = (rows: unknown[]): Ranked | null => (rows[0] ? (JSON.parse((rows[0] as { data: string }).data) as Ranked) : null);

// Records: what home worked out from every game the site shows and from its leaderboards. Five to a list, without hidden players, players who turned records off
// and players taken off the leaderboard: they left it with a rating that would still be on it,
// which can mean they were removed for cheating.
async function records(env: Env) {
	return json(await recordList(env));
}
async function recordList(env: Env): Promise<Record<string, unknown>> {
	const [snapR, hiddenR, botsR, outR, goneR, rankedR, offR, renamesR] = await env.DB.batch([
		env.DB.prepare("SELECT t, data FROM snapshots WHERE kind = 'site' AND key = 'records'"),
		env.DB.prepare(HIDDEN),
		env.DB.prepare("SELECT v FROM meta WHERE k = 'bots'"),
		env.DB.prepare("SELECT name FROM profiles WHERE hidden = 1 OR json_extract(show, '$.records') = 0"),
		env.DB.prepare("SELECT key AS name FROM lb_names WHERE left_t IS NOT NULL AND rating >= bar"),
		env.DB.prepare(RANKED),
		env.DB.prepare("SELECT key FROM lb_names WHERE left_t IS NOT NULL"),
		// here: on the leaderboard now, under the new name or another old one
		env.DB.prepare(
			`SELECT old, key, name, hide, EXISTS (SELECT 1 FROM lb_names n WHERE n.left_t IS NULL AND (n.key = r.key OR n.key IN
			   (SELECT x.old FROM renames x WHERE x.key = r.key AND x.taken = 0 AND x.stale = 0))) AS here
			 FROM renames r WHERE taken = 0 AND stale = 0`,
		),
	]);
	const renames = renamesR.results as { old: string; key: string; name: string; hide: number; here: number }[];
	const hide = new Set([...hiddenR.results, ...outR.results, ...goneR.results].map((r) => String((r as { name: string }).name).toLowerCase()));
	// left out under an old name: also under the name now. Off the leaderboard only when no name of theirs is on it
	const names = (rows: unknown[]) => new Set(rows.map((r) => String((r as { name: string }).name).toLowerCase()));
	const [optedOut, wentOff] = [names(outR.results), names(goneR.results)];
	for (const r of renames) if (optedOut.has(r.old) || (wentOff.has(r.old) && !r.here)) hide.add(r.key);
	const botsV = (botsR.results[0] as { v: string } | undefined)?.v;
	for (const b of (botsV ? JSON.parse(botsV) : []) as string[]) hide.add(b.toLowerCase());
	const snap = snapR.results[0] as { t: number; data: string } | undefined;
	const out: Record<string, unknown> = { t: snap?.t ?? null };
	const keep = (list: unknown) => ((list as { name?: string }[]) ?? []).filter((r) => r.name && !hide.has(r.name.toLowerCase())).slice(0, 5);
	for (const [k, v] of Object.entries(snap ? (JSON.parse(snap.data) as Record<string, unknown>) : {})) out[k] = keep(v);
	const ranked = rankedFrom(rankedR.results);
	if (ranked) {
		type P = Ranked["players"][number];
		// only who is on the leaderboard now, whatever the reason they left it
		const off = new Set(offR.results.map((r) => (r as { key: string }).key));
		// the leaderboard keeps an account's first name, every other list has the one they go by now
		const now = new Map(renames.filter((r) => !r.hide).map((r) => [r.old, r.name]));
		const from = ranked.players.filter((p) => !p.bot && !off.has(p.name.toLowerCase()) && !hide.has((now.get(p.name.toLowerCase()) ?? "").toLowerCase()));
		const top = (v: (p: P) => number, x: (p: P) => object) =>
			keep(from.filter((p) => v(p) > 1).sort((a, b) => v(b) - v(a) || a.best_t - b.best_t).map((p) => ({ name: p.name, skin: p.skin, v: v(p), ...x(p) })))
				.map((p) => ({ ...p, name: now.get(p.name!.toLowerCase()) ?? p.name }));
		out.ranked_since = ranked.since;
		out.ranked_streak = top((p) => p.best, (p) => ({ t: p.best_t, now: p.streak === p.best }));
		out.ranked_wins = top((p) => p.wins, (p) => ({ wins: p.wins, games: p.games }));
		out.ranked_games = top((p) => p.games, (p) => ({ wins: p.wins, games: p.games }));
	}
	return out;
}

// Players online, from the polls

async function global(env: Env, url: URL) {
	const days = Math.min(Math.max(Number(url.searchParams.get("days")) || 1, 1), 30);
	const now = Date.now();
	const from = now - days * DAY;
	const bucket = Math.max(300_000, Math.floor((days * DAY) / 300));
	// all at once: the database is far from most visitors, each wait costs a round trip
	const boardT = env.HIST.prepare("SELECT MAX(t) AS t FROM boards").all();
	const r = await env.DB.batch([
		env.DB.prepare(
			"SELECT (t / ?1) * ?1 AS t, MAX(online) AS peak, AVG(online) AS avg, MAX(rooms) AS rooms, MAX(playing) AS playing FROM polls WHERE t >= ?2 GROUP BY t / ?1 ORDER BY t",
		).bind(bucket, from),
		env.DB.prepare("SELECT t, online, rooms, playing FROM polls ORDER BY t DESC LIMIT 1"),
		env.DB.prepare("SELECT t, online FROM polls WHERE t >= ? ORDER BY online DESC LIMIT 1").bind(from),
		env.DB.prepare("SELECT AVG(online) AS v FROM polls WHERE t >= ?").bind(from),
		env.DB.prepare("SELECT (t / 3600000) % 24 AS hour, AVG(online) AS avg FROM polls WHERE t >= ? GROUP BY hour ORDER BY hour").bind(now - 30 * DAY),
		env.DB.prepare("SELECT day, date, players FROM days ORDER BY day DESC LIMIT 30"),
		env.DB.prepare("SELECT COUNT(*) AS n FROM games WHERE t >= ?").bind(now - DAY),
		env.DB.prepare("SELECT COUNT(*) AS n FROM games"),
		env.DB.prepare(HIDDEN),
		env.DB.prepare(
			`SELECT id, t, ranked, json_extract(data, '$.winner') AS winner, json_array_length(data, '$.players') AS players, json_array_length(data, '$.rounds') AS rounds
			 FROM games ORDER BY t DESC LIMIT 40`,
		),
	]);
	r.push(await boardT);
	const one = (i: number, k: string) => ((r[i].results[0] as Record<string, unknown> | undefined)?.[k] ?? null);
	const series = r[0].results;
	const last = r[1].results[0] ?? null;
	const peak = r[2].results[0] ?? null;
	const avg = one(3, "v");
	const hours = r[4].results;
	const daily = r[5].results.reverse();
	const lastDay = one(6, "n");
	const total = one(7, "n");
	const hidden = new Set((r[8].results as { name: string }[]).map((x) => x.name));
	const recent = (r[9].results as { winner: string | null }[]).map((g) => (g.winner && hidden.has(g.winner.toLowerCase()) ? { ...g, winner: "Hidden" } : g));
	const lb = one(10, "t");
	return json({ days, now: last, peak, avg, series, hours, daily, lastDay, total, recent, lb });
}

// The game's public rooms right now.
async function live(env: Env) {
	const r = await fetch(`${env.GAME}/api/party/rooms`, { headers: { "user-agent": UA, "x-minellion": "1" } }).catch(() => null);
	if (!r?.ok) return bad("the game did not answer", 502);
	const v = (await r.json()) as { playing?: number; rooms?: Record<string, unknown>[] };
	const rooms = (v.rooms ?? []).map((x) => ({ host: x.host, skin: x.skin, players: x.players, max: x.max, hearts: x.hearts, phase: x.phase, startsIn: x.startsIn }));
	return json({ playing: v.playing ?? null, rooms });
}

// Home

// What home shows about the site: its switch and limits, the day by day use, and every install
// with the names it played as.
async function status(env: Env) {
	const now = Date.now();
	const m = Object.fromEntries((await env.DB.prepare("SELECT k, v FROM meta WHERE k != 'bots'").all<{ k: string; v: string }>()).results.map((r) => [r.k, r.v]));
	const perDay = (prefix: string) =>
		Object.fromEntries(Object.entries(m).filter(([k]) => k.startsWith(prefix)).map(([k, v]) => [k.slice(prefix.length), Number(v)]));
	const devices = (
		await env.DB.prepare(
			`SELECT d.token AS id, d.created, d.seen,
			   (SELECT json_group_array(json_object('name', n.name, 'seen', n.seen)) FROM device_names n WHERE n.device = d.token) AS names,
			   (SELECT COUNT(*) FROM seats s WHERE s.device = d.token) AS week,
			   (SELECT MAX(t) FROM seats s WHERE s.device = d.token) AS last,
			   (SELECT COALESCE(SUM(seats), 0) FROM device_days x WHERE x.device = d.token) AS seats,
			   (SELECT COUNT(*) FROM device_days x WHERE x.device = d.token) AS days,
			   (SELECT MAX(day) FROM device_days x WHERE x.device = d.token) AS last_day,
			   EXISTS (SELECT 1 FROM sessions x WHERE x.device = d.token AND x.expires > ?) AS signed
			 FROM devices d ORDER BY d.seen DESC`,
		)
			.bind(now)
			.all<Record<string, unknown>>()
	).results.map((d) => ({ ...d, names: JSON.parse(String(d.names ?? "[]")), signed: !!d.signed }));
	const daily = (await env.DB.prepare("SELECT day, COUNT(*) AS devices, SUM(seats) AS seats FROM device_days GROUP BY day ORDER BY day").all()).results;
	const installs = (await env.DB.prepare("SELECT date(created / 1000, 'unixepoch') AS day, COUNT(*) AS n FROM devices GROUP BY 1 ORDER BY 1").all()).results;
	const pending = await env.HIST.prepare("SELECT COUNT(*) AS n FROM chunks WHERE id > ?").bind(Number(m.acked ?? 0)).first<number>("n");
	const hidden = (await env.DB.prepare(HIDDEN).all<{ name: string }>()).results.map((r) => r.name);
	return {
		now,
		off: m.off === "1",
		limits: limits(),
		high_until: HIGH_UNTIL,
		size: Number(m.size ?? 0),
		size_hist: Number(m["size:hist"] ?? 0),
		writes: perDay("writes:"),
		rooms: perDay("rooms:"),
		pending: pending ?? 0,
		hidden,
		devices,
		daily,
		installs,
	};
}

// What home can change: the switch, a name or install, a page hidden.
async function admin(req: Request, env: Env) {
	const b = await body(req);
	const dev = String(b?.device ?? "");
	const name = String(b?.name ?? "");
	switch (b?.do) {
		case "off":
		case "on":
			await env.DB.prepare("INSERT INTO meta (k, v) VALUES ('off', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v").bind(b.do === "off" ? "1" : "0").run();
			break;
		case "forget":
			await env.DB.prepare("DELETE FROM device_names WHERE device = ? AND name = ?").bind(dev, name).run();
			break;
		case "hide":
			await env.DB.prepare(
				"INSERT INTO profiles (name, hidden, show, updated) VALUES (?, ?, '{}', ?) ON CONFLICT (name) DO UPDATE SET hidden = excluded.hidden, updated = excluded.updated",
			)
				.bind(name.toLowerCase(), b?.hidden ? 1 : 0, Date.now())
				.run();
			break;
		case "drop":
			// the install has to pair again, its tally stays
			await env.DB.batch(["devices WHERE token", "device_names WHERE device", "sessions WHERE device", "logins WHERE device", "seats WHERE device"].map((w) => env.DB.prepare(`DELETE FROM ${w} = ?`).bind(dev)));
			break;
		default:
			return bad("do must be off, on, forget, hide or drop");
	}
	return json({ ok: true });
}

// what home pushes that adds rows, turned down past the day's writes or the size limit
const GROWS = new Set(["names", "snapshots", "games", "boards", "polls", "days", "replay"]);

async function sync(req: Request, env: Env, url: URL, parts: string[]) {
	if (!isHome(req, env)) return bad("no", 401);
	if (req.method === "POST" && GROWS.has(parts[0])) {
		if (await overWrites(env.DB)) return bad("the day's writes are used up, try again tomorrow", 429);
		if (parts[0] === "boards" ? await overHist(env.DB) : parts[0] !== "polls" && parts[0] !== "days" && (await overSize(env.DB))) return bad("the database is full", 507);
	}
	const items = async <T>() => {
		const b = await body(req);
		return (Array.isArray(b?.items) ? b.items : []) as T[];
	};
	const run = async (ops: D1PreparedStatement[]) => {
		for (let i = 0; i < ops.length; i += 100) await env.DB.batch(ops.slice(i, i + 100));
	};
	switch (parts[0]) {
		case "chunks": {
			const after = Number(url.searchParams.get("after") ?? 0) || 0;
			const limit = Math.min(Math.max(Number(url.searchParams.get("limit") ?? 100) || 100, 1), 500);
			const rows = (await env.HIST.prepare("SELECT id, session, t, events FROM chunks WHERE id > ? ORDER BY id LIMIT ?").bind(after, limit).all<{ id: number; session: string; t: number; events: string }>()).results;
			return json({ chunks: rows.map((r) => ({ id: r.id, session: r.session, t: r.t, events: JSON.parse(r.events) })) });
		}
		case "ack": {
			const b = await body(req);
			await env.DB.prepare("INSERT INTO meta (k, v) VALUES ('acked', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v").bind(String(Number(b?.upto) || 0)).run();
			return json({ ok: true });
		}
		case "snapshots": {
			const list = (await items<{ kind: string; key: string; data: Record<string, unknown> | null }>()).filter((i) => typeof i.kind === "string" && typeof i.key === "string");
			const put = env.DB.prepare("INSERT INTO snapshots (kind, key, t, data) VALUES (?, ?, ?, ?) ON CONFLICT (kind, key) DO UPDATE SET t = excluded.t, data = excluded.data");
			const del = env.DB.prepare("DELETE FROM snapshots WHERE kind = ? AND key = ?");
			const index = env.DB.prepare(
				`INSERT INTO players (key, name, norm, games, wins, ranked, rating, skin, last) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
				 ON CONFLICT (key) DO UPDATE SET name = excluded.name, norm = excluded.norm, games = excluded.games, wins = excluded.wins,
				 ranked = excluded.ranked, rating = excluded.rating, skin = excluded.skin, last = excluded.last`,
			);
			const ops: D1PreparedStatement[] = [];
			for (const i of list) {
				const key = i.key.toLowerCase();
				if (i.data == null) {
					ops.push(del.bind(i.kind, key));
					if (i.kind === "player") ops.push(env.DB.prepare("DELETE FROM players WHERE key = ?").bind(key));
					continue;
				}
				ops.push(put.bind(i.kind, key, Date.now(), JSON.stringify(i.data)));
				// new records show at once, not when the cached ones run out
				if (i.kind === "site" && (key === "records" || key === "ranked")) await caches.default.delete(new Request(new URL("/api/records", req.url)));
				if (i.kind === "player") {
					const s = (i.data.stats ?? {}) as Record<string, number | null>;
					const ranked = (i.data.ranked ?? []) as { rating: number | null }[];
					const name = String(i.data.name ?? i.key);
					ops.push(index.bind(key, name, norm(name), s.games ?? 0, s.wins ?? 0, s.ranked ?? 0, ranked.at(-1)?.rating ?? null, (i.data.skin as string) ?? null, s.last ?? null));
				}
			}
			await run(ops);
			return json({ ok: true, stored: list.length });
		}
		case "games": {
			const list = await items<{ id: string; data: { ended?: number; ranked?: number } }>();
			const put = env.DB.prepare("INSERT INTO games (id, t, ranked, data) VALUES (?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET t = excluded.t, ranked = excluded.ranked, data = excluded.data");
			const del = env.DB.prepare("DELETE FROM games WHERE id = ?");
			await run(
				list.filter((g) => typeof g.id === "string").map((g) => (g.data ? put.bind(g.id, Math.round(g.data.ended ?? 0), g.data.ranked ? 1 : 0, JSON.stringify(g.data)) : del.bind(g.id))),
			);
			return json({ ok: true, stored: list.length });
		}
		case "boards": {
			const list = (await items<{ t: number; rows: BoardRow[] }>()).filter((b) => Number.isFinite(b.t) && Array.isArray(b.rows)).sort((a, b) => a.t - b.t);
			let stored = 0;
			for (const b of list) if (await storeBoard(env, Math.round(b.t), b.rows)) stored++;
			return json({ ok: true, stored });
		}
		case "polls": {
			const list = await items<{ t: number; online: number | null; rooms: number | null; playing: number | null }>();
			const put = env.DB.prepare("INSERT OR IGNORE INTO polls (t, online, rooms, playing) VALUES (?, ?, ?, ?)");
			await run(list.filter((p) => Number.isFinite(p.t)).map((p) => put.bind(Math.round(p.t), p.online ?? null, p.rooms ?? null, p.playing ?? null)));
			return json({ ok: true, stored: list.length });
		}
		case "days": {
			// home reads them back to fill days it missed
			if (req.method === "GET") return json({ days: (await env.DB.prepare("SELECT day, date, players, t FROM days ORDER BY day").all()).results });
			const list = await items<{ day: number; date: string | null; players: number | null; t: number }>();
			const put = env.DB.prepare(
				"INSERT INTO days (day, date, players, t) VALUES (?, ?, ?, ?) ON CONFLICT (day) DO UPDATE SET date = excluded.date, players = MAX(COALESCE(players, 0), excluded.players), t = MAX(t, excluded.t)",
			);
			await run(list.filter((d) => Number.isFinite(d.day)).map((d) => put.bind(d.day, d.date ?? null, d.players ?? null, Math.round(d.t ?? 0))));
			return json({ ok: true, stored: list.length });
		}
		case "replay": {
			const b = await body(req);
			return json(await replay(env, Number(b?.after) || 0));
		}
		case "meta": {
			const b = await body(req);
			if (Array.isArray(b?.bots)) await env.DB.prepare("INSERT INTO meta (k, v) VALUES ('bots', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v").bind(JSON.stringify(b.bots.map(String))).run();
			return json({ ok: true });
		}
		// every changed name home knows of, the whole list each time. What a player hid stays hidden,
		// also when they change their name again
		case "names": {
			const list = (await items<{ old: string; name: string; until: number; taken?: boolean }>()).filter((r) => typeof r.old === "string" && typeof r.name === "string" && Number.isFinite(r.until));
			const put = env.DB.prepare(
				`INSERT INTO renames (old, key, old_name, name, until, taken, hide) VALUES (?1, ?2, ?3, ?4, ?5, ?6, COALESCE((SELECT MAX(hide) FROM renames WHERE old = ?1), 0))
				 ON CONFLICT (old, key) DO UPDATE SET old_name = excluded.old_name, name = excluded.name, until = excluded.until, taken = excluded.taken, stale = 0`,
			);
			await run(list.map((r) => put.bind(r.old.toLowerCase(), r.name.toLowerCase(), r.old, r.name, Math.round(r.until), r.taken ? 1 : 0)));
			const keep = JSON.stringify(list.map((r) => `${r.old.toLowerCase()}\n${r.name.toLowerCase()}`));
			const out = "old || char(10) || key NOT IN (SELECT value FROM json_each(?))";
			await env.DB.batch([
				env.DB.prepare(`DELETE FROM renames WHERE hide = 0 AND ${out}`).bind(keep),
				env.DB.prepare(`UPDATE renames SET stale = 1 WHERE stale = 0 AND ${out}`).bind(keep),
			]);
			return json({ ok: true, stored: list.length });
		}
		case "status":
			return json(await status(env));
		// what the site recorded on its own between two times, for home to fill a gap with
		case "archive": {
			const from = Number(url.searchParams.get("from")) || 0;
			const to = Number(url.searchParams.get("to")) || 0;
			const after = Math.max(from, Number(url.searchParams.get("after")) || 0);
			const boards = (await env.HIST.prepare("SELECT t, rows FROM boards WHERE t > ? AND t < ? ORDER BY t LIMIT 50").bind(after, to).all<{ t: number; rows: string }>()).results;
			const polls = after === from ? (await env.DB.prepare("SELECT t, online, rooms, playing FROM polls WHERE t > ? AND t < ? ORDER BY t").bind(from, to).all()).results : [];
			return json({ boards: boards.map((b) => ({ t: b.t, rows: JSON.parse(b.rows) })), polls, more: boards.length === 50 });
		}

		case "admin":
			return await admin(req, env);
		case "profiles": {
			const rows = (await env.DB.prepare("SELECT name, hidden, show, updated FROM profiles").all()).results;
			return json({ profiles: rows });
		}
	}
	return bad("no such sync route", 404);
}

// Pictures and the font from the game, cached here so the site does not send visitors there.
async function asset(env: Env, url: URL, ctx: ExecutionContext) {
	const path = url.pathname;
	const safe = /^[A-Za-z0-9/_.-]+$/.test(path) && !path.includes("..");
	const pic = /\.(png|ttf)$/.test(path) && /^\/(img|skins|fonts|mc)\//.test(path);
	const skin = path === "/api/skin.png" && /^(?:[a-z]+=[A-Za-z0-9_.-]+&?)+$/.test(url.search.slice(1));
	if (!safe || !(pic || skin)) return new Response("not found", { status: 404 });
	const key = new Request(url.toString());
	const hit = await caches.default.match(key);
	if (hit) return hit;
	const up = await fetch(`${env.GAME}${path}${skin ? url.search : ""}`, { headers: { "user-agent": UA } });
	if (!up.ok) return new Response("not found", { status: 404 });
	const res = new Response(up.body, {
		headers: { "content-type": up.headers.get("content-type") ?? "application/octet-stream", "cache-control": "public, max-age=604800" },
	});
	ctx.waitUntil(caches.default.put(key, res.clone()));
	return res;
}

// Cron: the leaderboard, the rooms, the day's players, and clearing out what is no longer needed.

async function poll(env: Env) {
	const get = async (path: string) => {
		const r = await fetch(`${env.GAME}${path}`, { headers: { "user-agent": UA, "x-minellion": "1" } });
		if (!r.ok) throw new Error(`${path} ${r.status}`);
		return r.json() as Promise<Record<string, unknown>>;
	};
	const now = Date.now();
	const [lb, rooms, today] = await Promise.allSettled([get("/api/party/leaderboard"), get("/api/party/rooms"), get("/api/today")]);
	if (lb.status === "fulfilled") {
		const rows = ((lb.value.rows ?? []) as BoardRow[]).map((r) => ({ place: r.place, name: r.name, rating: r.rating, games: r.games, wins: r.wins, skin: r.skin ?? null, helmet: r.helmet ?? null, wear: r.wear }));
		if (rows.length && !(await overHist(env.DB))) await storeBoard(env, now, rows);
	} else console.error("leaderboard", String(lb.reason));
	if (rooms.status === "fulfilled") {
		const list = (rooms.value.rooms ?? []) as { phase?: string }[];
		await env.DB.prepare("INSERT OR IGNORE INTO polls (t, online, rooms, playing) VALUES (?, ?, ?, ?)")
			.bind(now, (rooms.value.playing as number) ?? null, list.length, list.filter((r) => r.phase && r.phase !== "lobby").length)
			.run();
	} else console.error("rooms", String(rooms.reason));
	if (today.status === "fulfilled" && Number.isFinite(today.value.day)) {
		await env.DB.prepare(
			"INSERT INTO days (day, date, players, t) VALUES (?, ?, ?, ?) ON CONFLICT (day) DO UPDATE SET date = excluded.date, players = MAX(COALESCE(players, 0), excluded.players), t = excluded.t",
		)
			.bind(today.value.day, (today.value.date as string) ?? null, (today.value.players as number) ?? null, now)
			.run();
	} else if (today.status === "rejected") console.error("today", String(today.reason));
}

async function prune(env: Env) {
	const now = Date.now();
	const acked = Number((await env.DB.prepare("SELECT v FROM meta WHERE k = 'acked'").first<string>("v")) ?? 0);
	await env.DB.batch([

		env.DB.prepare("DELETE FROM logins WHERE expires < ?").bind(now),
		env.DB.prepare("DELETE FROM sessions WHERE expires < ?").bind(now),
		env.DB.prepare("DELETE FROM seats WHERE t < ?").bind(now - 7 * DAY),
	]);
	// raw events two days after home has them, leaderboards for two weeks: home keeps both for good
	await env.HIST.batch([
		env.HIST.prepare("DELETE FROM chunks WHERE id <= ? AND t < ?").bind(acked, now - 2 * DAY),
		env.HIST.prepare("DELETE FROM boards WHERE t < ?").bind(now - 14 * DAY),
	]);
	// still full: the leaderboards go back a week only
	if (await overHist(env.DB)) await env.HIST.prepare("DELETE FROM boards WHERE t < ?").bind(now - 7 * DAY).run();
	// near the size limit: the oldest games and players not seen in two months go
	if (await overSize(env.DB)) {
		await env.DB.batch([
			env.DB.prepare("DELETE FROM games WHERE id IN (SELECT id FROM games ORDER BY t LIMIT 2000)"),
			env.DB.prepare("DELETE FROM snapshots WHERE t < ?").bind(now - 60 * DAY),
			env.DB.prepare("DELETE FROM results WHERE t < ?").bind(now - 180 * DAY),
		]);
	}
}

const OFF_PAGE = `<!doctype html><meta charset="utf-8"><title>minellion stats</title><body style="margin:0;background:#0b0b0b;color:#858585;font:14px ui-monospace,monospace;display:grid;place-items:center;height:100vh">Off for now.</body>`;

export default {
	async fetch(req: Request, raw: Env, ctx: ExecutionContext): Promise<Response> {
		const tally: Tally = { rows: 0, size: 0, hist: 0 };
		const env = { ...raw, DB: counting(raw.DB, tally), HIST: counting(raw.HIST, tally, "hist") };
		try {
			return await handle(req, env, ctx);
		} finally {
			ctx.waitUntil(save(raw.DB, tally).catch((e) => console.error("budget", String(e))));
		}
	},

	async scheduled(_c: ScheduledController, raw: Env, ctx: ExecutionContext) {
		const tally: Tally = { rows: 0, size: 0, hist: 0 };
		const env = { ...raw, DB: counting(raw.DB, tally), HIST: counting(raw.HIST, tally, "hist") };
		ctx.waitUntil(
			(async () => {
				if (!(await overWrites(env.DB))) await poll(env).catch((e) => console.error("poll", String(e)));
				await prune(env).catch((e) => console.error("prune", String(e)));
				await save(raw.DB, tally);
			})().catch((e) => console.error("cron", String(e))),
		);
	},
} satisfies ExportedHandler<Env>;

async function handle(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
	{
		const url = new URL(req.url);
		const path = url.pathname;
		const parts = path.split("/").filter(Boolean).map(decodeURIComponent);
		try {
			if (parts[0] === "api" && parts[1] === "sync") return await sync(req, env, url, parts.slice(2));
			// what the extension sends goes on while the site is off
			if (req.method === "POST" && path === "/api/pair") return await pair(req, env);
			if (req.method === "POST" && path === "/api/seat") return await seat(req, env);
			// the userscript updates itself from here
			if (path === "/minellion-stats.user.js") return env.ASSETS.fetch(req);
			if (await isOff(env)) {
				return parts[0] === "api" ? bad("the site is off", 503) : new Response(OFF_PAGE, { status: 503, headers: { "content-type": "text/html" } });
			}
			if (path === "/login") return await login(url, env);
			if (path === "/api/skin.png" || /^\/(img|skins|fonts|mc)\//.test(path)) return await asset(env, url, ctx);
			if (parts[0] !== "api") return env.ASSETS.fetch(req);
			switch (`${req.method} /${parts[1] ?? ""}`) {
				case "POST /login":
					return await loginLink(req, env, url.origin);
				case "GET /me":
					return await me(req, env);
				case "POST /me":
					return await saveMe(req, env);
				case "POST /logout":
					return await logout(req, env);
				case "GET /board":
					return await cached(req, ctx, 60, () => board(env));
				case "GET /players":
					return await cached(req, ctx, 120, () => players(env, url));
				case "GET /names":
					return await cached(req, ctx, 600, () => names(env));
				case "GET /player":
					return parts[2] ? await cached(req, ctx, 60, () => player(env, parts[2])) : bad("send a name");
				case "GET /game":
					return parts[2] ? await cached(req, ctx, 600, () => game(env, parts[2])) : bad("send a game");
				case "GET /global":
					return await cached(req, ctx, 120, () => global(env, url));
				case "GET /records":
					return await cached(req, ctx, 600, () => records(env));
				case "GET /live":
					return await cached(req, ctx, 30, () => live(env));
			}
			return bad("not found", 404);
		} catch (e) {
			console.error(path, String(e));
			return bad("something went wrong", 500);
		}
	}
}
