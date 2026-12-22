// One room on minellion.io, followed from a seat a player's extension sent. It opens the same
// event stream the player's browser has open and reads it. What it gets is stored in the userscript's event shape, so home can
// rebuild games from it with the same parser.

import { DurableObject } from "cloudflare:workers";
import type { Env } from "./index";

const UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
// stored every few seconds, or sooner when a lot came in
const FLUSH_MS = 5_000;
const FLUSH_N = 300;
// no message for this long ends the room
const IDLE_MS = 5 * 60_000;
// the seat's own player out of the room this long ends it
const GONE_MS = 2 * 60_000;
const MAX_MS = 4 * 3600_000;
// connections that drop again within a minute, at most this many in a row
const TRIES = 3;

export type Seat = { code: string; id: string; key: string; device: string };

type Player = { id: string; name?: string; here?: boolean; place?: number; rating?: number; delta?: number; provisional?: boolean; skin?: string; helmet?: string };
type State = { code?: string; phase?: string; ranked?: boolean; winnerId?: string | null; players?: Player[]; holderId?: string | null; typing?: string };

// turns in a row the seat's own player typed nothing in. This stream keeps them "here" in the
// room after they closed the game, so the game deals them in again and again: stop instead
const AWAY_TURNS = 2;

export class Room extends DurableObject<Env> {
	private live = false;
	private abort?: AbortController;
	private stopped?: string;
	private buf: Record<string, unknown>[] = [];
	private session = "";
	private seq = 0;
	private started = 0;
	private lastMsg = 0;
	private lastFlush = 0;
	private goneSince = 0;
	private phase = "";
	private game?: { key: string; done: boolean };
	private named = new Set<string>();
	private holding = false;
	private typed = false;
	private missed = 0;

	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		// dead: 0 usable, 1 refused by the game, 2 finished with
		ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS seats (
			id TEXT PRIMARY KEY, code TEXT NOT NULL, key TEXT NOT NULL, device TEXT NOT NULL,
			added INTEGER NOT NULL, dead INTEGER NOT NULL DEFAULT 0, tries INTEGER NOT NULL DEFAULT 0)`);
	}

	async seat(s: Seat): Promise<string> {
		this.ctx.storage.sql.exec(
			`INSERT INTO seats (id, code, key, device, added) VALUES (?, ?, ?, ?, ?)
			 ON CONFLICT (id) DO UPDATE SET key = excluded.key, device = excluded.device, added = excluded.added, dead = 0, tries = 0`,
			s.id, s.code, s.key, s.device, Date.now(),
		);
		if (!this.live) this.start();
		await this.ctx.storage.setAlarm(Date.now() + 60_000);
		return this.live ? "live" : "waiting";
	}

	async alarm() {
		const now = Date.now();
		if (this.live) {
			if (now - this.lastMsg > IDLE_MS) this.end("idle");
			else if (now - this.started > MAX_MS) this.end("too long");
			else await this.flush();
			await this.ctx.storage.setAlarm(now + 60_000);
			return;
		}
		if (this.next()) {
			this.start();
			await this.ctx.storage.setAlarm(now + 60_000);
		} else {
			this.ctx.storage.sql.exec("DELETE FROM seats WHERE added < ?", now - 86_400_000);
		}
	}

	// whether the game let this room be followed today (UTC)
	async openedToday(): Promise<boolean> {
		return (await this.ctx.storage.get<string>("opened")) === new Date().toISOString().slice(0, 10);
	}

	// The day's rooms, kept like the day's writes: each room once a day, when it first connects.
	private async count() {
		if (await this.openedToday()) return;
		const today = new Date().toISOString().slice(0, 10);
		await this.ctx.storage.put("opened", today);
		await this.env.DB.prepare("INSERT INTO meta (k, v) VALUES (?, '1') ON CONFLICT (k) DO UPDATE SET v = CAST(v AS INTEGER) + 1").bind(`rooms:${today}`).run();
	}

	private next(): (Seat & { tries: number }) | undefined {
		const rows = this.ctx.storage.sql.exec<Seat & { tries: number }>(
			"SELECT id, code, key, device, tries FROM seats WHERE dead = 0 AND tries < ? ORDER BY added DESC LIMIT 1", TRIES,
		).toArray();
		return rows[0];
	}

	private start() {
		const s = this.next();
		if (!s) return;
		this.ctx.storage.sql.exec("UPDATE seats SET tries = tries + 1 WHERE id = ?", s.id);
		this.live = true;
		this.stopped = undefined;
		this.follow(s)
			.catch((e) => console.error("follow", String(e)))
			.finally(() => {
				this.live = false;
			});
	}

	private end(why: string) {
		this.stopped = why;
		this.ctx.storage.sql.exec("UPDATE seats SET dead = 2 WHERE dead = 0");
		this.abort?.abort();
	}

	private push(kind: string, data: Record<string, unknown>) {
		this.buf.push({ session: this.session, seq: ++this.seq, t: Date.now(), kind, ...data });
	}

	private async flush() {
		if (!this.buf.length) return;
		const events = this.buf;
		this.buf = [];
		this.lastFlush = Date.now();
		try {
			await this.env.HIST.prepare("INSERT INTO chunks (session, t, n, events) VALUES (?, ?, ?, ?)")
				.bind(this.session, Date.now(), events.length, JSON.stringify(events))
				.run();
		} catch (e) {
			console.error("flush", String(e));
			this.buf = events.concat(this.buf);
		}
	}

	private async follow(s: Seat) {
		const now = Date.now();
		this.session = `edge-${s.code}-${now}`;
		this.seq = 0;
		this.started = now;
		this.lastMsg = now;
		this.lastFlush = now;
		this.goneSince = 0;
		this.phase = "";
		this.game = undefined;
		this.holding = this.typed = false;
		this.missed = 0;
		const q = (v: string) => encodeURIComponent(v);
		const url = `${this.env.GAME}/api/party/events?code=${q(s.code)}&id=${q(s.id)}&key=${q(s.key)}&chat=changed`;
		this.push("sse-open", { id: 1, url: url.replace(/([?&])key=[^&]*/, "$1key=redacted") });

		this.abort = new AbortController();
		let res: Response;
		try {
			res = await fetch(url, {
				headers: { "user-agent": UA, accept: "text/event-stream", "x-minellion": "1" },
				signal: this.abort.signal,
			});
		} catch (e) {
			this.push("sse-error", { id: 1, readyState: 2, error: String(e) });
			await this.flush();
			return;
		}
		if (!res.ok || !res.body) {
			this.push("sse-error", { id: 1, readyState: 2, status: res.status });
			if (res.status >= 400 && res.status < 500) this.ctx.storage.sql.exec("UPDATE seats SET dead = 1 WHERE id = ?", s.id);
			await this.flush();
			return;
		}
		this.push("sse-connected", { id: 1 });
		await this.count().catch((e) => console.error("count", String(e)));

		const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
		let text = "";
		let why = "closed";
		try {
			for (;;) {
				const { value, done } = await reader.read();
				if (done) break;
				text += value.replace(/\r/g, "");
				let i: number;
				while ((i = text.indexOf("\n\n")) >= 0) {
					const block = text.slice(0, i);
					text = text.slice(i + 2);
					await this.onBlock(block, s);
				}
				if (this.stopped) break;
				if (this.buf.length >= FLUSH_N || Date.now() - this.lastFlush > FLUSH_MS) await this.flush();
			}
		} catch (e) {
			why = this.stopped ?? String(e);
		}
		reader.releaseLock();
		this.push("sse-close", { id: 1, reason: this.stopped ?? why });
		await this.flush();
		if (Date.now() - this.started > 60_000) this.ctx.storage.sql.exec("UPDATE seats SET tries = 0 WHERE id = ?", s.id);
		// the room ended its game and closed the stream: nothing more to wait for
		if (!this.stopped && this.phase === "over") this.end("over");
	}

	private async onBlock(block: string, s: Seat) {
		const data: string[] = [];
		let type = "message";
		let lastEventId: string | undefined;
		for (const line of block.split("\n")) {
			if (!line || line.startsWith(":")) continue;
			const c = line.indexOf(":");
			const field = c < 0 ? line : line.slice(0, c);
			let v = c < 0 ? "" : line.slice(c + 1);
			if (v.startsWith(" ")) v = v.slice(1);
			if (field === "data") data.push(v);
			else if (field === "event") type = v;
			else if (field === "id") lastEventId = v;
		}
		if (!data.length) return;
		const text = data.join("\n");
		this.lastMsg = Date.now();
		this.push("sse", { id: 1, type, data: text, lastEventId });
		let msg: { state?: State; typing?: unknown };
		try {
			msg = JSON.parse(text);
		} catch {
			return;
		}
		// what the turn's holder types comes on its own, a key at a time
		const ty = msg?.typing as { id?: string; text?: string } | undefined;
		if (ty && typeof ty === "object" && ty.id === s.id && ty.text) this.typed = true;
		if (msg && typeof msg.state === "object" && msg.state) await this.onState(msg.state, s);
	}

	private async onState(st: State, s: Seat) {
		const now = Date.now();
		const players = Array.isArray(st.players) ? st.players : [];
		const mine = players.find((p) => p.id === s.id);
		if (mine?.name && !this.named.has(`${s.device}\n${mine.name}`)) {
			this.named.add(`${s.device}\n${mine.name}`);
			await this.env.DB.prepare(
				"INSERT INTO device_names (device, name, seen) VALUES (?, ?, ?) ON CONFLICT (device, name) DO UPDATE SET seen = excluded.seen",
			)
				.bind(s.device, mine.name, now)
				.run();
		}
		if (!mine || mine.here === false) {
			if (!this.goneSince) this.goneSince = now;
			else if (now - this.goneSince > GONE_MS) this.end("left");
		} else {
			this.goneSince = 0;
		}

		// their turns: one with no key pressed is a miss
		const holds = st.holderId === s.id;
		if (holds) {
			if (!this.holding) this.typed = false;
			this.holding = true;
			if (st.typing) this.typed = true;
		} else if (this.holding) {
			this.missed = this.typed ? 0 : this.missed + 1;
			this.holding = this.typed = false;
			if (this.missed >= AWAY_TURNS) this.end("away");
		}

		const phase = st.phase ?? "";
		if ((phase === "countdown" || phase === "round") && (!this.game || this.game.done)) {
			this.game = { key: `${st.code ?? s.code}-${now}`, done: false };
		}
		if (phase === "over" && this.game && !this.game.done && st.winnerId) {
			this.game.done = true;
			await this.results(this.game.key, st, players, s.code);
		}
		this.phase = phase;
	}

	private async results(game: string, st: State, players: Player[], code: string) {
		const now = Date.now();
		const insert = this.env.DB.prepare(
			`INSERT OR IGNORE INTO results (game, t, code, ranked, players, pid, name, skin, helmet, place, rating, delta, provisional)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		);
		const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
		const rows = players
			.filter((p) => p.id && p.name)
			.map((p) =>
				insert.bind(
					game, now, code, st.ranked ? 1 : 0, players.length, p.id, p.name, p.skin ?? null, p.helmet ?? null,
					num(p.place), num(p.rating), num(p.delta), p.provisional == null ? null : p.provisional ? 1 : 0,
				),
			);
		if (rows.length) await this.env.DB.batch(rows);
	}
}
