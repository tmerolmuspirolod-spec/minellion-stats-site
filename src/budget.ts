// A ceiling on what the site may use.
// Every row the database writes is counted per day (UTC) in meta, and the size it reports is
// kept. Past the limits the site stops taking what writes the most and picks up again the next
// day. Home keeps what it could not send and sends it later.

// The higher limits apply until this day (UTC), the lower ones after.
export const HIGH_UNTIL = "2027-01-15";

const HIGH = {
	// rows written a day
	writes: 1_000_000,
	// bytes the database may grow to before new games are turned down and old ones cleared
	bytes: 4_000_000_000,
	// rooms a day the site opens. A room runs while its game streams, up to about 10 minutes
	rooms: 150,
};

const LOW = { writes: 90_000, bytes: 4_000_000_000, rooms: 100 };

export const limits = () => (new Date().toISOString().slice(0, 10) < HIGH_UNTIL ? HIGH : LOW);

const day = () => new Date().toISOString().slice(0, 10);

export type Tally = { rows: number; size: number };

// The database, counting what it writes into a tally.
export function counting(db: D1Database, tally: Tally): D1Database {
	const real = new WeakMap<object, D1PreparedStatement>();
	const note = (r: D1Result | undefined) => {
		tally.rows += r?.meta?.rows_written ?? 0;
		tally.size = Math.max(tally.size, r?.meta?.size_after ?? 0);
	};
	const wrap = (s: D1PreparedStatement): D1PreparedStatement => {
		const p = new Proxy(s, {
			get(t, k) {
				const v = Reflect.get(t, k, t);
				if (k === "bind") return (...a: unknown[]) => wrap(v.apply(t, a));
				if (k === "run" || k === "all") return async (...a: unknown[]) => { const r = await v.apply(t, a); note(r); return r; };
				return typeof v === "function" ? v.bind(t) : v;
			},
		});
		real.set(p, s);
		return p;
	};
	return new Proxy(db, {
		get(t, k) {
			const v = Reflect.get(t, k, t);
			if (k === "prepare") return (q: string) => wrap(v.call(t, q));
			if (k === "batch")
				return async (list: D1PreparedStatement[]) => {
					const out: D1Result[] = await v.call(t, list.map((s) => real.get(s) ?? s));
					out.forEach(note);
					return out;
				};
			return typeof v === "function" ? v.bind(t) : v;
		},
	});
}

// Adds a tally to today's count. The raw database, so this write is not counted again.
export async function save(db: D1Database, tally: Tally) {
	if (!tally.rows && !tally.size) return;
	const ops = [];
	if (tally.rows)
		ops.push(
			db.prepare("INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = CAST(v AS INTEGER) + CAST(excluded.v AS INTEGER)").bind(`writes:${day()}`, String(tally.rows + 1)),
		);
	if (tally.size) ops.push(db.prepare("INSERT INTO meta (k, v) VALUES ('size', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v").bind(String(tally.size)));
	await db.batch(ops);
}

// Today's writes and the last size seen, read at most every 20 seconds per isolate.
let seen = { t: 0, day: "", writes: 0, size: 0 };
export async function usage(db: D1Database) {
	const d = day();
	if (Date.now() - seen.t < 20_000 && seen.day === d) return seen;
	const rows = (await db.prepare("SELECT k, v FROM meta WHERE k IN (?, 'size')").bind(`writes:${d}`).all<{ k: string; v: string }>()).results;
	const get = (k: string) => Number(rows.find((r) => r.k === k)?.v ?? 0) || 0;
	seen = { t: Date.now(), day: d, writes: get(`writes:${d}`), size: get("size") };
	return seen;
}

export const overWrites = async (db: D1Database) => (await usage(db)).writes >= limits().writes;
export const overSize = async (db: D1Database) => (await usage(db)).size >= limits().bytes;
