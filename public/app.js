// The public stats site: leaderboard, players, games, global, settings and the install page.
"use strict";

const $ = (s, el = document) => el.querySelector(s);
const view = $("#view");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const fmt = (n, d = 0) => (n == null || Number.isNaN(+n) ? "-" : Number(n).toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d }));
const pct = (a, b) => (b ? `${Math.round((100 * a) / b)}%` : "-");
const signed = (n) => (n == null ? "" : `${n > 0 ? "+" : ""}${fmt(n)}`);
// the leaderboard's #1 in the game's top colour, the minellion red
const tierAt = (r) => (r.place === 1 ? "t6" : tier(r.rating));
const tier = (r) => (r == null ? "" : r >= 1800 ? "t5" : r >= 1600 ? "t4" : r >= 1400 ? "t3" : r >= 1200 ? "t2" : "t1");
const plink = (name) => `/p/${encodeURIComponent(name)}`;
const glink = (id) => `/g/${encodeURIComponent(id)}`;
const up = (n) => (n ? `<span class="${n > 0 ? "good" : "bad"}">${signed(n)}</span>` : "");
const arrow = (n) => (n ? `<span class="mv ${n > 0 ? "good" : "bad"}">${n > 0 ? "▲" : "▼"}${Math.abs(n)}</span>` : "");

function ago(t) {
  if (!t) return "-";
  const s = (Date.now() - t) / 1000;
  if (s < 90) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400 * 2) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
}
const day = (t) => new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
const hm = (t) => new Date(t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
const when = (t) => `${day(t)} ${hm(t)}`;
const secs = (ms) => (ms == null ? "-" : `${fmt(ms / 1000, ms < 10000 ? 1 : 0)}s`);

async function api(path, opts) {
  document.body.classList.add("loading");
  try {
    const r = await fetch(path, opts);
    const v = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(v.error || r.statusText), { status: r.status });
    return v;
  } finally {
    document.body.classList.remove("loading");
  }
}

// Skin heads: the face and the hat layer of a 64x64 skin, drawn on a canvas.
const skins = new Map();
function skinImage(src) {
  if (!skins.has(src)) {
    skins.set(src, new Promise((ok) => {
      const img = new Image();
      img.onload = () => ok(img);
      img.onerror = () => ok(null);
      img.src = src;
    }));
  }
  return skins.get(src);
}
function head(skin, size = 22) {
  const id = `h${Math.random().toString(36).slice(2)}`;
  queueMicrotask(() => drawHead(id, skin));
  return `<span class="head" style="--s:${size}px"><canvas id="${id}" width="8" height="8"></canvas></span>`;
}
async function drawHead(id, skin) {
  if (!skin || !/^\/(api\/skin\.png\?|skins\/)/.test(skin)) return;
  const img = await skinImage(skin);
  const c = document.getElementById(id);
  if (!img || !c) return;
  const g = c.getContext("2d");
  g.imageSmoothingEnabled = false;
  g.drawImage(img, 8, 8, 8, 8, 0, 0, 8, 8);
  // the hat layer, unless it is one solid colour, which the game ignores too
  const t = document.createElement("canvas");
  t.width = t.height = 8;
  const tg = t.getContext("2d");
  tg.drawImage(img, 40, 8, 8, 8, 0, 0, 8, 8);
  const d = tg.getImageData(0, 0, 8, 8).data;
  let solid = true;
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] < 255 || d[i] !== d[0] || d[i + 1] !== d[1] || d[i + 2] !== d[2]) { solid = false; break; }
  if (!solid) g.drawImage(t, 0, 0);
}
const who = (name, skin, cls = "") => `<span class="who">${head(skin)}<span class="nm${cls ? " " + cls : ""}">${esc(name)}</span></span>`;

// Tables: every column sorts on a click, numbers biggest first, names from A.
// cols: { k, label, n (a number, right aligned), v (sort value), html (cell), cls }
const sorts = new Map();
function table(el, rows, cols, o = {}) {
  const key = o.name ?? cols.map((c) => c.k).join();
  let st = sorts.get(key) ?? { k: o.sort ?? null, desc: o.desc ?? true };
  let shown = o.page ?? Infinity;
  const val = (c, r) => (c.v ? c.v(r) : r[c.k]);
  const draw = () => {
    const c = cols.find((x) => x.k === st.k);
    const list = c
      ? rows.slice().sort((a, b) => {
          const x = val(c, a), y = val(c, b);
          if (x == null && y == null) return 0;
          if (x == null) return 1;
          if (y == null) return -1;
          const d = typeof x === "string" ? x.localeCompare(y) : x - y;
          return st.desc ? -d : d;
        })
      : rows;
    const part = list.slice(0, shown);
    el.innerHTML = rows.length
      ? `<div class="board scroll"><table>
        <thead><tr>${cols.map((x) => `<th data-k="${x.k}" class="${x.n ? "n" : ""} ${x.cls ?? ""} ${x.k === st.k ? (st.desc ? "down" : "up") : ""}">${x.label}</th>`).join("")}</tr></thead>
        <tbody>${part.map((r) => { const h = o.href && o.href(r); const rc = o.rowCls ? o.rowCls(r) : ""; return `<tr${h ? ` data-href="${esc(h)}"` : ""} class="${h ? "" : "plain"} ${rc}">${cols.map((x) => `<td class="${x.n ? "n" : ""} ${x.cls ?? ""}">${x.html ? x.html(r) : esc(r[x.k] ?? "")}</td>`).join("")}</tr>`; }).join("")}</tbody>
      </table></div>${list.length > shown ? `<button class="more">Show all ${fmt(list.length)}</button>` : ""}`
      : `<div class="empty">${o.empty ?? "Nothing yet."}</div>`;
    el.querySelectorAll("th").forEach((th) =>
      th.addEventListener("click", () => {
        const x = cols.find((c) => c.k === th.dataset.k);
        // names and the like start from A, numbers from the top, unless the column says otherwise
        const text = rows.length && typeof val(x, rows[0]) === "string";
        st = st.k === x.k ? { k: x.k, desc: !st.desc } : { k: x.k, desc: x.desc ?? !text };
        sorts.set(key, st);
        draw();
      }),
    );
    $(".more", el)?.addEventListener("click", () => { shown = Infinity; draw(); });
  };
  draw();
  return { set(r) { rows = r; draw(); } };
}

// Line chart over evenly spaced points, with a crosshair and a tip.
function chart(el, pts, o) {
  const H = o.height ?? 280;
  const draw = () => {
    const W = el.clientWidth - 28, L = 46, R = 8, T = 10, B = 24;
    const vs = pts.map((p) => p.v);
    const lo = Math.min(...vs), hi = Math.max(...vs);
    const pad = Math.max(10, (hi - lo) * 0.08);
    const y0 = o.zero ? 0 : Math.floor((lo - pad) / 10) * 10, y1 = Math.ceil((hi + pad) / 10) * 10;
    const x = (i) => L + (pts.length === 1 ? 0 : (i * (W - L - R)) / (pts.length - 1));
    const y = (v) => T + ((y1 - v) * (H - T - B)) / (y1 - y0 || 1);
    const stepY = [5, 10, 20, 25, 50, 100, 200, 250, 500].find((s) => (y1 - y0) / s <= 5) ?? 1000;
    const ticks = [];
    for (let v = Math.ceil(y0 / stepY) * stepY; v <= y1; v += stepY) ticks.push(v);
    const xt = [0, Math.floor(pts.length / 2), pts.length - 1].filter((v, i, a) => a.indexOf(v) === i);
    const short = pts.at(-1).t - pts[0].t < 2 * 86400000;
    const line = pts.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join("");
    el.innerHTML = `
      ${o.head ? `<div class="tools" style="margin:0 0 6px">${o.head}</div>` : ""}
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" style="height:${H}px">
        <defs><linearGradient id="fade${o.id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#55ff55" stop-opacity="0.14"/><stop offset="1" stop-color="#55ff55" stop-opacity="0"/></linearGradient></defs>
        <g class="grid">${ticks.map((v) => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/>`).join("")}</g>
        <g class="axis">${ticks.map((v) => `<text x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${v}</text>`).join("")}
          ${xt.map((i) => `<text x="${x(i)}" y="${H - 6}" text-anchor="${i === 0 ? "start" : i === pts.length - 1 ? "end" : "middle"}">${short ? hm(pts[i].t) : day(pts[i].t)}</text>`).join("")}</g>
        <path d="${line}L${x(pts.length - 1)},${H - B}L${x(0)},${H - B}Z" fill="url(#fade${o.id})"/>
        <path class="line" d="${line}"/>
        <line class="cross" y1="${T}" y2="${H - B}" style="display:none"/>
        <circle class="dotx" r="4" style="display:none"/>
        <rect x="${L}" y="0" width="${W - L - R}" height="${H}" fill="transparent"/>
      </svg>
      <div class="tip" style="display:none"></div>`;
    o.bind?.(el);
    const svg = $("svg", el), cross = $(".cross", el), dot = $(".dotx", el), tip = $(".tip", el);
    const hide = () => { cross.style.display = dot.style.display = tip.style.display = "none"; };
    let at = -1;
    svg.addEventListener("pointerleave", hide);
    svg.addEventListener("pointermove", (e) => {
      const box = svg.getBoundingClientRect();
      const mx = ((e.clientX - box.left) * W) / box.width;
      const i = (at = Math.max(0, Math.min(pts.length - 1, Math.round(((mx - L) * (pts.length - 1)) / (W - L - R)))));
      const p = pts[i];
      cross.setAttribute("x1", x(i)); cross.setAttribute("x2", x(i));
      dot.setAttribute("cx", x(i)); dot.setAttribute("cy", y(p.v));
      cross.style.display = dot.style.display = tip.style.display = "";
      tip.innerHTML = o.tip(p);
      tip.style.left = `${box.left - el.getBoundingClientRect().left + (x(i) * box.width) / W}px`;
      tip.style.top = `${box.top - el.getBoundingClientRect().top + (y(p.v) * box.height) / H}px`;
      svg.style.cursor = o.click && o.click(p) ? "pointer" : "";
    });
    if (o.click) svg.addEventListener("click", () => { const h = at >= 0 && o.click(pts[at]); if (h) go(h); });
  };
  draw();
  let w = el.clientWidth;
  new ResizeObserver(() => { if (el.clientWidth !== w) { w = el.clientWidth; draw(); } }).observe(el);
}

// Bars, one per label, the value on hover.
function bars(items, tipFn) {
  const hi = Math.max(1, ...items.map((b) => b.v ?? 0));
  return `<div class="bars">${items.map((b) => `<div class="b" title="${esc(tipFn(b))}"><div class="col"><i style="height:${((b.v ?? 0) * 100) / hi}%"></i></div><span>${esc(b.label)}</span></div>`).join("")}</div>`;
}

const strip = (items) => `<div class="strip">${items.map(([k, v, sub]) => `<div><div class="k">${k}</div><div class="v px sh">${v}</div><div class="dim sub">${sub ?? ""}</div></div>`).join("")}</div>`;
const tile = (k, v, sub) => `<div class="tile"><div class="k">${k}</div><div class="v px">${v}</div>${sub ? `<div class="dim">${sub}</div>` : ""}</div>`;

// Leaderboard

async function showBoard() {
  const n = routeN;
  const b = await api("/api/board");
  if (n !== routeN) return;
  const moved = new Map(b.moves.map((m) => [m.name, m]));
  const playing = new Map(b.active.map((a) => [a.name, a]));
  const top = b.rows.slice(0, 3);
  const step = (r) => {
    if (!r) return "<div></div>";
    const m = moved.get(r.name);
    return `<a class="step p${r.place}" href="${plink(r.name)}">
      <span class="place px sh">#${r.place}</span>
      ${head(r.skin, r.place === 1 ? 96 : 72)}
      <div class="name px sh${r.place === 1 ? " t6" : ""}">${esc(r.name)}</div>
      <div class="rt px sh ${tierAt(r)}">${fmt(r.rating)}</div>
      <div class="meta">${fmt(r.wins)} wins in ${fmt(r.games)} · ${pct(r.wins, r.games)}</div>
      <div class="meta">${m ? `${up(m.change) || "±0"} today` : "&nbsp;"}</div>
    </a>`;
  };
  view.innerHTML = `
    ${b.rows.length ? `<div class="podium">${[top[1], top[0], top[2]].map(step).join("")}</div>` : `<div class="empty">No leaderboard yet.</div>`}
    <h2>Leaderboard</h2>
    <div class="tools"><input id="flt" placeholder="Filter" autocomplete="off" spellcheck="false"><span class="note">changes are over 24 h${b.t ? ` · updated ${ago(b.t)}` : ""}</span></div>
    <div id="lb"></div>
    <div class="two">
      <div><h2>Moves</h2><div id="moves"></div></div>
      <div><h2>New to the leaderboard</h2><div id="fresh"></div></div>
    </div>
    <h2>Taken off the leaderboard</h2><div id="gone"></div>`;

  const lb = table($("#lb"), b.rows, [
    { k: "place", label: "#", cls: "pl px", desc: false, html: (r) => `${r.place}${r.was ? arrow(r.was.place - r.place) : b.since ? '<span class="mv good">new</span>' : ""}` },
    { k: "name", label: "Player", v: (r) => r.name.toLowerCase(), html: (r) => `${who(r.name, r.skin, r.place === 1 ? "t6" : "")}${star(r.name)}${playing.has(r.name) ? `<span class="live" title="last game ${ago(playing.get(r.name).last)}">playing</span>` : ""}` },
    { k: "rating", label: "Rating", n: true, html: (r) => `<span class="px ${tierAt(r)}">${fmt(r.rating)}</span>` },
    { k: "wins", label: "Wins", n: true, cls: "hide-s" },
    { k: "games", label: "Games", n: true, cls: "hide-s" },
    { k: "rate", label: "Win rate", n: true, v: (r) => (r.games ? r.wins / r.games : 0), html: (r) => `${pct(r.wins, r.games)}<span class="bar hide-s"><i style="width:${r.games ? (100 * r.wins) / r.games : 0}%"></i></span>` },
    { k: "change", label: "24 h", n: true, v: (r) => moved.get(r.name)?.change ?? null, html: (r) => { const m = moved.get(r.name); return m ? `${up(m.change)} <span class="dim">${m.played} ${m.played === 1 ? "game" : "games"}</span>` : ""; } },
  ], { name: "lb", sort: "place", desc: false, href: (r) => plink(r.name), rowCls: (r) => (isStar(r.name) ? "starred" : ""), empty: "No leaderboard yet." });
  $("#flt").addEventListener("input", (e) => {
    const q = e.target.value.trim().toLowerCase();
    lb.set(b.rows.filter((r) => !q || r.name.toLowerCase().includes(q)));
  });

  table($("#moves"), b.moves, [
    { k: "name", label: "Player", v: (r) => r.name.toLowerCase(), html: (r) => who(r.name, r.skin) },
    { k: "change", label: "Rating", n: true, html: (r) => up(r.change) },
    { k: "climbed", label: "Places", n: true, html: (r) => arrow(r.climbed) },
    { k: "played", label: "Games", n: true },
    { k: "won", label: "Won", n: true },
  ], { name: "moves", sort: "change", href: (r) => plink(r.name), page: 15, empty: "Needs a day of leaderboards." });

  table($("#fresh"), b.fresh, [
    { k: "name", label: "Player", v: (r) => r.name.toLowerCase(), html: (r) => who(r.name, r.skin) },
    { k: "at", label: "Joined at", n: true, desc: false, html: (r) => `<span class="dim px">#${r.at}</span>` },
    { k: "place", label: "Now", n: true, desc: false, html: (r) => `<span class="px">#${r.place}</span>` },
    { k: "rating", label: "Rating", n: true, html: (r) => `<span class="px ${tier(r.rating)}">${fmt(r.rating)}</span>` },
    { k: "t", label: "When", n: true, html: (r) => `<span class="dim" title="${when(r.t)}">${ago(r.t)}</span>` },
  ], { name: "fresh", sort: "t", href: (r) => plink(r.name), page: 15, empty: "No one new yet." });

  table($("#gone"), b.gone, [
    { k: "name", label: "Player", v: (r) => r.name.toLowerCase(), html: (r) => who(r.name, r.skin) },
    { k: "rating", label: "Last rating", n: true, html: (r) => `<span class="px ${tier(r.rating)}">${fmt(r.rating)}</span>` },
    { k: "best", label: "Best", n: true, desc: false, html: (r) => `<span class="dim px">#${r.best}</span>` },
    { k: "left_t", label: "Gone", n: true, html: (r) => `<span class="dim" title="${when(r.left_t)}">${ago(r.left_t)}</span>` },
  ], { name: "gone", sort: "left_t", href: (r) => plink(r.name), page: 15, empty: "No one has been taken off." });
}

// Players

// Stars: players you follow, kept in this browser
const STARS = "stars";
const starred = () => { try { return new Set(JSON.parse(localStorage.getItem(STARS) || "[]")); } catch { return new Set(); } };
const isStar = (name) => starred().has(String(name).toLowerCase());
const star = (name) => `<button class="star${isStar(name) ? " on" : ""}" data-star="${esc(name)}" title="Star"><i class="pstar"></i></button>`;
document.addEventListener("click", (e) => {
  const b = e.target.closest?.("button[data-star]");
  if (!b) return;
  e.preventDefault();
  e.stopPropagation();
  const s = starred(), k = b.dataset.star.toLowerCase();
  s.has(k) ? s.delete(k) : s.add(k);
  try { localStorage.setItem(STARS, JSON.stringify([...s])); } catch {}
  for (const x of document.querySelectorAll("button[data-star]")) if (x.dataset.star.toLowerCase() === k) x.classList.toggle("on", s.has(k));
  document.dispatchEvent(new CustomEvent("stars"));
}, true);

// Players

const PSORT = {
  games: ["Games", (a, b) => b.games - a.games],
  wins: ["Wins", (a, b) => b.wins - a.wins],
  rate: ["Win rate", (a, b) => b.wins / (b.games || 1) - a.wins / (a.games || 1) || b.games - a.games],
  rating: ["Rating", (a, b) => (b.rating ?? -1) - (a.rating ?? -1)],
  last: ["Last seen", (a, b) => (b.last || 0) - (a.last || 0)],
  name: ["Name", (a, b) => a.name.localeCompare(b.name)],
};
let psort = "games", onlyStars = false;
function pcard(p) {
  return `<a class="pcard${isStar(p.name) ? " starred" : ""}" href="${plink(p.name)}">
      ${head(p.skin, 44)}
      <div class="grow"><div class="name">${esc(p.name)}</div>
        <div class="dim">${fmt(p.games)} ${p.games === 1 ? "game" : "games"} · ${fmt(p.wins)} wins · ${pct(p.wins, p.games)}</div>
        <div class="dim">${p.last ? `last seen ${ago(p.last)}` : "&nbsp;"}</div></div>
      <div class="side">${star(p.name)}${p.rating != null ? `<span class="px ${tier(p.rating)}">${fmt(p.rating)}</span>` : ""}</div></a>`;
}

async function showPlayers() {
  const q0 = new URLSearchParams(location.search).get("q") ?? "";
  view.innerHTML = `<h1 class="px sh">Players</h1>
    <div class="tools" style="margin-top:16px"><input id="pq" class="wide" placeholder="Search" value="${esc(q0)}" autocomplete="off" spellcheck="false">
      <select id="psort">${Object.entries(PSORT).map(([k, [l]]) => `<option value="${k}" ${k === psort ? "selected" : ""}>${l}</option>`).join("")}</select>
      <button id="pstars" class="${onlyStars ? "on" : ""}"><i class="pstar on"></i> Starred</button><span class="note" id="pn"></span></div>
    <div class="pgrid" id="pl"></div><div id="pmore"></div>`;
  let list = [], total = 0, q = q0, shown = 120, t, n = 0;
  const draw = () => {
    const s = starred();
    const rows = list.filter((p) => !onlyStars || s.has(p.name.toLowerCase())).sort((a, b) => s.has(b.name.toLowerCase()) - s.has(a.name.toLowerCase()) || PSORT[psort][1](a, b));
    $("#pn").textContent = q ? `${fmt(rows.length)} found` : onlyStars ? `${fmt(rows.length)} starred` : `${fmt(total)} players`;
    $("#pl").innerHTML = rows.slice(0, shown).map(pcard).join("")
      || `<div class="empty" style="grid-column:1/-1">${onlyStars ? "No one starred. Press the star on a player." : "No one by that name."}</div>`;
    $("#pmore").innerHTML = rows.length > shown ? `<button class="more">Show all ${fmt(rows.length)}</button>` : "";
    $(".more", $("#pmore"))?.addEventListener("click", () => { shown = Infinity; draw(); });
  };
  const load = async () => {
    const mine = ++n;
    // starred players come along even when they are not in the first 200
    const names = [...starred()].join(",");
    const v = await api(`/api/players?${new URLSearchParams({ ...(q ? { q } : {}), ...(names ? { names } : {}) })}`);
    if (mine !== n) return;
    list = v.rows;
    total = v.total;
    draw();
  };
  $("#pq").addEventListener("input", (e) => {
    clearTimeout(t);
    q = e.target.value.trim();
    t = setTimeout(() => {
      history.replaceState(null, "", q ? `/players?q=${encodeURIComponent(q)}` : "/players");
      load().catch(fail);
    }, 220);
  });
  $("#psort").addEventListener("change", (e) => { psort = e.target.value; draw(); });
  $("#pstars").addEventListener("click", () => { onlyStars = !onlyStars; $("#pstars").classList.toggle("on", onlyStars); draw(); });
  onStars = () => { if ($("#pl")) draw(); };
  $("#pq").focus();
  await load();
}
let onStars = null;
document.addEventListener("stars", () => onStars?.());

// Player

async function showPlayer(name) {
  let p;
  try {
    p = await api(`/api/player/${encodeURIComponent(name)}`);
  } catch (e) {
    view.innerHTML = `<div class="empty">${e.status === 404 ? `No one called ${esc(name)} here. <a class="acc" href="/players?q=${encodeURIComponent(name)}">Search</a>` : esc(e.message)}</div>`;
    return;
  }
  document.title = `${p.name} · minellion stats`;
  const r = p.ratings ?? [];
  const last = r.at(-1);
  const now = p.board && (!last || (p.board_t ?? 0) >= last.t) ? p.board.rating : last?.rating;
  const best = r.length ? Math.max(...r.map((x) => x.rating)) : null;
  const seen = r.filter((x) => !x.board).length;
  const s = p.stats;
  const ty = p.typing;
  view.innerHTML = `
    <div class="hero">
      ${head(p.skin, 88)}
      <div>
        <h1 class="px sh">${esc(p.name)} ${star(p.name)}</h1>
        <div class="meta">
          ${p.board ? `<span class="acc">#${p.board.place}</span><span>${fmt(p.board.wins)} wins in ${fmt(p.board.games)} ranked</span>` : `<span>Not in the top 100</span>`}
          ${p.seen ? `<span>last seen ${ago(p.seen)}</span>` : ""}
        </div>
      </div>
      <div class="big"><div class="v px sh ${tier(now)}">${fmt(now)}</div><div class="k">${best != null && best > now ? `best ${fmt(best)}` : "rating"}</div></div>
    </div>
    ${p.show.rating ? `<h2>Rating</h2>${r.length > 1 ? `<div class="chart" id="chart"></div>` : `<div class="empty">The graph starts after two ranked games or two leaderboards.</div>`}` : ""}
    ${s ? `<h2>Stats</h2><div class="tiles">
      ${tile("Games", fmt(s.games), s.ranked ? `${fmt(s.ranked)} ranked` : "")}
      ${tile("Wins", fmt(s.wins), pct(s.wins, s.games))}
      ${tile("Average place", fmt(s.avg_place, 2), s.avg_players ? `of ${fmt(s.avg_players, 1)}` : "")}
      ${tile("Passed", pct(s.passes, s.turns), `${fmt(s.turns)} turns`)}
      ${tile("Blown up", fmt(s.booms), pct(s.booms, s.turns))}
      ${tile("Reaction", secs(s.reaction), "to the first key")}
      ${tile("Answer time", secs(s.answer_time), "on a pass")}
      ${tile("Points", fmt(s.avg_points, 1), s.best_points ? `best ${fmt(s.best_points)}` : "per answer")}
      ${tile("Rejected", fmt(s.rejects), s.turns ? `${fmt(s.rejects / s.turns, 2)} a turn` : "")}
      ${tile("Hearts from XP", s.spares != null ? fmt(s.spares) : "-")}
      ${tile("Chat", s.chats != null && s.games ? fmt(s.chats / s.games, 1) : "-", s.chats != null ? `lines a game, ${fmt(s.chats)} in all` : "")}
      ${p.show.typing ? tile("Typing", ty ? `${fmt(ty.wpm)}<small> wpm</small>` : "-", ty ? `${fmt(ty.cps, 1)} keys a second` : "not enough turns") : ""}
    </div>` : ""}
    <div class="two">
      ${p.games ? `<div><h2>Games</h2><div id="games"></div></div>` : ""}
      ${p.opponents ? `<div><h2>Head to head</h2><div id="opp"></div></div>` : ""}
    </div>`;
  if (p.show.rating && r.length > 1) {
    let range = r.length > 50 ? 50 : 0;
    const draw = () => {
      const pts = (range ? r.slice(-range) : r).map((x) => ({ ...x, v: x.rating }));
      chart($("#chart"), pts, {
        id: "r",
        head: `<span class="dim">${seen ? `${fmt(seen)} ranked ${seen === 1 ? "game" : "games"} seen here` : "from the leaderboard"}</span><div class="ranges">${[[50, "Last 50"], [0, "All"]].map(([n, l]) => `<button data-r="${n}" class="${n === range ? "on" : ""}">${l}</button>`).join("")}</div>`,
        bind: (el) => el.querySelectorAll(".ranges button").forEach((b) => b.addEventListener("click", () => { range = +b.dataset.r; draw(); })),
        tip: (x) => `<span class="px acc">${fmt(x.rating)}</span> ${up(x.delta)}<br><span class="dim">${when(x.t)}${x.board ? ` · leaderboard${x.games ? `, ${x.games} ${x.games === 1 ? "game" : "games"}` : ""}` : x.place ? ` · place ${x.place}` : ""}</span>`,
        click: (x) => x.id && glink(x.id),
      });
    };
    draw();
  }
  if (p.games)
    table($("#games"), p.games, [
      { k: "t", label: "When", html: (g) => `<span class="dim">${when(g.t)}</span>` },
      { k: "ranked", label: "", v: (g) => (g.ranked ? 1 : 0), html: (g) => (g.ranked ? '<span class="chip ranked">ranked</span>' : '<span class="chip">party</span>') },
      { k: "place", label: "Place", n: true, desc: false, html: (g) => `<span class="px ${g.place === 1 ? "acc" : ""}">${g.place ?? "-"}</span><span class="dim"> / ${g.players ?? "?"}</span>` },
      { k: "delta", label: "Rating", n: true, html: (g) => (g.ranked ? up(g.delta) : "") },
    ], { name: "pgames", sort: "t", href: (g) => g.id && glink(g.id), page: 20, empty: "No games yet." });
  if (p.opponents)
    table($("#opp"), p.opponents, [
      { k: "name", label: "Against", v: (o) => o.name.toLowerCase(), html: (o) => who(o.name, o.skin) },
      { k: "games", label: "Games", n: true },
      { k: "ahead", label: "Ahead", n: true, html: (o) => `<span class="good">${fmt(o.ahead)}</span>` },
      { k: "behind", label: "Behind", n: true, html: (o) => `<span class="bad">${fmt(o.behind)}</span>` },
      { k: "rate", label: "Ahead %", n: true, v: (o) => (o.ahead + o.behind ? o.ahead / (o.ahead + o.behind) : null), html: (o) => pct(o.ahead, o.ahead + o.behind) },
    ], { name: "opp", sort: "games", href: (o) => plink(o.name), page: 20, empty: "No one yet." });
}

// Game

const OUT = { won: "Won", died: "Out", left: "Left" };
async function showGame(id) {
  let g;
  try {
    g = await api(`/api/game/${encodeURIComponent(id)}`);
  } catch (e) {
    view.innerHTML = `<div class="empty">${e.status === 404 ? "No such game." : esc(e.message)}</div>`;
    return;
  }
  document.title = `${g.code ?? "Game"} · minellion stats`;
  const players = g.players;
  const st = g.settings ?? {};
  const rounds = g.rounds ?? [];
  const winner = players.find((p) => p.place === 1);
  const length = g.started && g.ended ? g.ended - g.started : null;
  view.innerHTML = `
    <div class="hero game">
      ${winner ? head(winner.skin, 72) : ""}
      <div>
        <div class="dim">${g.ranked ? '<span class="chip ranked">ranked</span>' : '<span class="chip">party</span>'} ${g.code ? `<span class="px">${esc(g.code)}</span>` : ""} · ${g.ended ? when(g.ended) : ""}</div>
        <h1 class="px sh">${winner ? `${winner.link ? `<a href="${plink(winner.name)}">${esc(winner.name)}</a>` : esc(winner.name)} won` : "No winner"}</h1>
        <div class="meta">
          <span>${players.length} players</span>
          ${rounds.length ? `<span>${rounds.length} rounds</span>` : ""}
          ${length ? `<span>${Math.max(1, Math.round(length / 60000))} min</span>` : ""}
          ${st.hearts ? `<span>${st.hearts} hearts</span>` : ""}
        </div>
      </div>
    </div>
    <h2>Places</h2><div id="places"></div>
    ${g.turns?.length ? `<h2>Turns</h2><div class="board scroll"><table class="turns">
      <thead><tr><th>Player</th>${rounds.map((r, i) => `<th class="c">${r ?? i + 1}</th>`).join("")}</tr></thead>
      <tbody>${players.map((p, i) => `<tr class="plain"><td>${who(p.name, p.skin)}</td>${g.turns.map((row) => {
        const mine = row.filter((t) => t[0] === i);
        return `<td class="c">${mine.map(([, res, ms, pts]) => `<i class="tn ${res || "none"}" title="${esc(`${res || "?"}${ms != null ? ` in ${secs(ms)}` : ""}${pts != null ? `, ${pts} points` : ""}`)}"></i>`).join("")}</td>`;
      }).join("")}</tr>`).join("")}</tbody>
    </table></div>
    <div class="legend dim"><i class="tn pass"></i> passed <i class="tn boom"></i> blown up <i class="tn out"></i> lost the last heart</div>` : ""}`;
  table($("#places"), players, [
    { k: "place", label: "#", cls: "pl px", desc: false },
    { k: "name", label: "Player", v: (p) => p.name.toLowerCase(), html: (p) => who(p.name, p.skin) },
    { k: "out", label: "", v: (p) => p.out ?? "", html: (p) => `<span class="${p.out === "won" ? "acc" : "dim"}">${OUT[p.out] ?? ""}${p.out !== "won" && p.last_round ? ` in round ${p.last_round}` : ""}</span>` },
    { k: "lives", label: "Hearts", n: true, html: (p) => (p.lives ? `<span class="bad">${"♥".repeat(Math.max(0, Math.min(p.lives, 10)))}</span>` : "") },
    { k: "rating", label: "Rating", n: true, html: (p) => (p.rating != null ? `<span class="px ${tier(p.rating)}">${fmt(p.rating)}</span>` : "") },
    { k: "delta", label: "Change", n: true, html: (p) => up(p.delta) },
  ], { name: "places", sort: "place", desc: false, href: (p) => p.link && plink(p.name) });
}

// Global

// the source, also once the nav shows Me instead of Get it
const GH = `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/></svg>`;
const FOOT = `<div class="foot">
      <a href="https://github.com/tmerolmuspirolod-spec/minellion-stats" rel="noreferrer">${GH}<span>Userscript and extension source</span></a>
      <a href="https://github.com/tmerolmuspirolod-spec/minellion-stats-site" rel="noreferrer">${GH}<span>Site source</span></a>
    </div>`;

async function showGlobal() {
  const days = +(new URLSearchParams(location.search).get("days") ?? 1) || 1;
  const n = routeN;
  const g = await api(`/api/global?days=${days}`);
  if (n !== routeN) return;
  const span = days === 1 ? "today" : `in ${days} days`;
  const tz = -new Date().getTimezoneOffset() / 60;
  const hours = Array.from({ length: 24 }, (_, h) => {
    const utc = (((h - tz) % 24) + 24) % 24;
    return { label: String(h).padStart(2, "0"), v: g.hours.find((x) => x.hour === utc)?.avg ?? 0 };
  });
  view.innerHTML = `
    <div class="tools"><h1 class="px sh">Global</h1><div class="ranges">${[1, 7, 30].map((d) => `<a href="/global?days=${d}"><button class="${d === days ? "on" : ""}">${d} d</button></a>`).join("")}</div></div>
    ${strip([
      ["Playing now", fmt(g.now?.online), g.now ? `${fmt(g.now.rooms)} public rooms` : ""],
      ["In a game", fmt(g.now?.playing), "public rooms"],
      [`Peak ${span}`, fmt(g.peak?.online), g.peak ? when(g.peak.t) : ""],
      [`Average ${span}`, fmt(g.avg)],
      ["Leaderboard changed", g.lb ? ago(g.lb) : "-", "checked every 5 min"],
    ])}
    <h2>Players online</h2>${g.series.length > 1 ? `<div class="chart" id="online"></div>` : `<div class="empty">Not enough counts yet.</div>`}
    <div class="two">
      <div><h2>By hour <span class="dim lc">your time, last 30 days</span></h2>${bars(hours, (b) => `${b.label}:00 · ${fmt(b.v)} on average`)}</div>
      <div><h2>Daily puzzle</h2>${g.daily.length ? bars(g.daily.map((d) => ({ label: d.date ? d.date.slice(5) : d.day, v: d.players })), (b) => `${b.label} · ${fmt(b.v)} players`) : `<div class="empty">Nothing yet.</div>`}</div>
    </div>
    ${FOOT}`;
  if (g.series.length > 1)
    chart($("#online"), g.series.map((x) => ({ ...x, v: x.peak ?? 0 })), {
      id: "o",
      zero: true,
      tip: (x) => `<span class="px acc">${fmt(x.peak)}</span> <span class="dim">at most, ${fmt(x.avg)} on average</span><br><span class="dim">${when(x.t)}</span>`,
    });
}

// Me

const SHOW = [
  ["rating", "Rating graph"],
  ["stats", "Stats"],
  ["games", "Games"],
  ["opponents", "Head to head"],
  ["typing", "Typing speed"],
];
async function showMe() {
  const m = await api("/api/me");
  const expired = new URLSearchParams(location.search).has("expired");
  if (!m.signedIn) {
    view.innerHTML = `<div class="prose"><h1 class="px sh">Me</h1>
      ${expired ? `<p class="bad">That link was used or ran out. Get a new one with Settings.</p>` : ""}
      <h2>Sign in</h2>${SIGN_IN}</div>`;
    return;
  }
  const sent = m.sent.week ? `This browser sent ${fmt(m.sent.week)} ${m.sent.week === 1 ? "game" : "games"} this week, the last ${ago(m.sent.last)}.` : "This browser sent no games this week.";
  view.innerHTML = `<div class="tools"><h1 class="px sh">Me</h1><button id="out" style="margin-left:auto">Sign out</button></div>
    <p class="dim" style="margin:-4px 0 16px">${sent}</p>
    ${m.names.length ? m.names.map((n, i) => {
      const p = n.player, b = n.board;
      return `<div class="card me" data-i="${i}">
      <div class="row">${head(n.skin, 48)}
        <div class="grow"><a class="px sh" style="font-size:18px" href="${plink(n.name)}">${esc(n.name)}</a>
          <div class="dim">${p ? `${fmt(p.games)} ${p.games === 1 ? "game" : "games"} · ${fmt(p.wins)} wins · ${pct(p.wins, p.games)}${p.last ? ` · last seen ${ago(p.last)}` : ""}` : "No games yet"}</div></div>
        ${b ? `<div class="side"><span class="px ${tier(b.rating)}" style="font-size:22px">${fmt(b.rating)}</span><span class="dim">#${b.place} on the leaderboard</span></div>`
          : p?.rating != null ? `<div class="side"><span class="px ${tier(p.rating)}" style="font-size:22px">${fmt(p.rating)}</span></div>` : ""}
      </div>
      <div class="opts">
        <label class="tog"><input type="checkbox" data-hidden ${n.hidden ? "checked" : ""}> Hide my page</label>
        <div class="row shows">${SHOW.map(([k, l]) => `<label class="tog"><input type="checkbox" data-k="${k}" ${n.show[k] ? "checked" : ""}> ${l}</label>`).join("")}</div>
        <div class="row"><span class="dim" data-saved></span><button data-rm style="margin-left:auto">Remove</button><a class="acc" href="${plink(n.name)}">Open my page</a></div>
      </div>
    </div>`;
    }).join("") : `<div class="empty">Play a game with the userscript or extension on and your name shows up here.</div>`}
    <h2>Starred</h2><div class="pgrid" id="mst"></div>`;
  $("#out").addEventListener("click", async () => { await api("/api/logout", { method: "POST" }); route(); meIcon(); });
  view.querySelectorAll(".card").forEach((card) => {
    const n = m.names[+card.dataset.i];
    const shows = card.querySelector(".shows");
    const dim = () => shows.classList.toggle("off", card.querySelector("[data-hidden]").checked);
    dim();
    // a name played by mistake: gone from this list until it plays from this browser again
    const rm = card.querySelector("[data-rm]");
    rm.addEventListener("click", async () => {
      if (!rm.dataset.sure) {
        rm.dataset.sure = "1";
        rm.textContent = "Press again to remove";
        return;
      }
      try {
        await api("/api/me", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: n.name, remove: true }) });
        route();
      } catch (e) {
        const saved = card.querySelector("[data-saved]");
        saved.textContent = e.message;
        saved.className = "bad";
      }
    });
    card.addEventListener("change", async () => {
      dim();
      const show = Object.fromEntries([...card.querySelectorAll("[data-k]")].map((c) => [c.dataset.k, c.checked]));
      const hidden = card.querySelector("[data-hidden]").checked;
      const saved = card.querySelector("[data-saved]");
      try {
        await api("/api/me", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: n.name, hidden, show }) });
        saved.textContent = "saved";
        saved.className = "good";
      } catch (e) {
        saved.textContent = e.message;
        saved.className = "bad";
      }
    });
  });
  const s = starred();
  if (!s.size) {
    $("#mst").innerHTML = `<div class="empty" style="grid-column:1/-1">Press the star on a player to keep them here.</div>`;
    return;
  }
  const v = await api(`/api/players?${new URLSearchParams({ names: [...s].join(",") })}`);
  $("#mst").innerHTML = v.rows.filter((p) => s.has(p.name.toLowerCase())).map(pcard).join("");
}

// Get it

const SIGN_IN = `<ol class="steps">
      <li><div>Install the userscript or the extension, see <a class="acc" href="/get">Get it</a>.</div></li>
      <li><div>Play a game on <a class="acc" href="https://minellion.io" rel="noreferrer">minellion.io</a> with it on. That ties your name to this browser.</div></li>
      <li><div>Userscript: on minellion.io open the Violentmonkey or Tampermonkey menu and press Settings.<br>Extension: press its icon, then Settings.</div></li>
      <li><div>A sign in link opens here. It works once.</div></li>
    </ol>`;

function showGet() {
  view.innerHTML = `<div class="prose">
    <h1 class="px sh">Get it</h1>
    <p>Install one of the two, the userscript or the Chrome extension. Not both.</p>
    <h2>Userscript</h2>
    <ol class="steps">
      <li><div>Install <a class="acc" href="https://violentmonkey.github.io/" rel="noreferrer">Violentmonkey</a> or Tampermonkey in your browser.</div></li>
      <li><div>Open <a class="acc" href="/minellion-stats.user.js">minellion-stats.user.js</a> and press Install. It updates itself.</div></li>
    </ol>
    <div class="or">or</div>
    <h2>Chrome extension</h2>
    <ol class="steps">
      <li><div>Download <a class="acc" href="/minellion-stats-ext.zip">minellion-stats-ext.zip</a> and unzip it.</div></li>
      <li><div>Open <code>chrome://extensions</code> and turn on Developer mode.</div></li>
      <li><div>Press Load unpacked and pick the unzipped folder.</div></li>
    </ol>
    <h2>Sign in</h2>
    ${SIGN_IN.replace(/<li><div>Install the userscript.*?<\/li>\s*/s, "")}
    <p class="dim">Signed in you can hide your page or parts of it.</p>
    ${FOOT}
  </div>`;
}

// Routing

// Bumped on every page change, so an answer for a page left meanwhile is dropped.
let routeN = 0;
let shownAt = Date.now();
function route() {
  routeN++;
  shownAt = Date.now();
  const path = decodeURIComponent(location.pathname);
  let nav = "";
  document.title = "minellion stats";
  const run = (f) => f().catch(fail);
  if (path === "/" || path === "") { nav = "board"; run(showBoard); }
  else if (path === "/players") { nav = "players"; run(showPlayers); }
  else if (path.startsWith("/p/")) { nav = "players"; run(() => showPlayer(path.slice(3))); }
  else if (path.startsWith("/g/")) run(() => showGame(path.slice(3)));
  else if (path === "/global") { nav = "global"; run(showGlobal); }
  else if (path === "/me") { nav = "me"; run(showMe); }
  else if (path === "/get") { nav = "get"; showGet(); }
  else view.innerHTML = `<div class="empty">Nothing here.</div>`;
  document.querySelectorAll("[data-nav]").forEach((a) => a.classList.toggle("on", a.dataset.nav === nav));
}
function fail(e) {
  view.innerHTML = `<div class="empty">${esc(e.message)}</div>`;
}
function go(href) {
  history.pushState(null, "", href);
  window.scrollTo(0, 0);
  route();
}
document.addEventListener("click", (e) => {
  if (e.ctrlKey || e.metaKey || e.button) return;
  const a = e.target.closest("a[href^='/']");
  if (a) {
    if (a.hasAttribute("download") || /\.(js|zip)$/.test(a.getAttribute("href"))) return;
    e.preventDefault();
    return go(a.getAttribute("href"));
  }
  const tr = e.target.closest("tr[data-href]");
  if (tr) go(tr.dataset.href);
});
// The top right: Get it, or once signed in your player head (the latest name you played as),
// which goes to Me
async function meIcon() {
  const me = $("nav.top a.me"), get = $("nav.top a.get");
  let m = null;
  try {
    m = await api("/api/me");
  } catch {}
  const n = m?.signedIn ? m.names?.[0] : null;
  me.innerHTML = n ? head(n.skin, 26) : "Me";
  me.title = m?.signedIn ? (m.names ?? []).map((x) => x.name).join(", ") || "Me" : "";
  me.hidden = !m?.signedIn;
  get.hidden = !!m?.signedIn;
}

// The leaderboard and Global fetch again every minute while open and in view, keeping the
// scroll, the filter and the sorting. A tab coming back into view catches up at once.
async function refresh() {
  const page = { "/": showBoard, "/global": showGlobal }[location.pathname];
  if (!page || document.hidden || Date.now() - shownAt < 60_000) return;
  const n = routeN;
  shownAt = Date.now();
  const y = window.scrollY, q = $("#flt")?.value ?? "";
  routeN++;
  try {
    await page();
  } catch {
    return;
  }
  if (routeN !== n + 1) return;
  if (q && $("#flt")) {
    $("#flt").value = q;
    $("#flt").dispatchEvent(new Event("input"));
  }
  window.scrollTo(0, y);
}
setInterval(refresh, 15_000);
document.addEventListener("visibilitychange", refresh);

// Every select drawn as the site's own dropdown. The select stays in the page, hidden, and holds
// the value, so change handlers work as before. Selects added later get it too.
function fancy(root) {
  for (const sel of root.querySelectorAll("select:not([data-fancy])")) {
    sel.dataset.fancy = "1";
    const box = document.createElement("span");
    box.className = "dd";
    sel.before(box);
    box.innerHTML = `<button type="button" class="dd-b"></button><div class="dd-l" hidden></div>`;
    box.prepend(sel);
    const [btn, list] = [box.children[1], box.children[2]];
    const sync = () => { btn.textContent = sel.options[sel.selectedIndex]?.text ?? ""; };
    const close = () => { list.hidden = true; box.classList.remove("open"); };
    btn.onclick = (e) => {
      e.stopPropagation();
      if (!list.hidden) return close();
      closeAll();
      list.innerHTML = [...sel.options].map((o, i) => `<div data-i="${i}" class="${i === sel.selectedIndex ? "on" : ""}">${esc(o.text)}</div>`).join("");
      list.hidden = false;
      box.classList.add("open");
    };
    list.onclick = (e) => {
      const d = e.target.closest("[data-i]");
      if (!d) return;
      sel.selectedIndex = +d.dataset.i;
      sync();
      close();
      sel.dispatchEvent(new Event("change", { bubbles: true }));
    };
    sel.addEventListener("change", sync);
    sync();
  }
}
function closeAll() {
  for (const d of document.querySelectorAll(".dd.open")) {
    d.classList.remove("open");
    d.querySelector(".dd-l").hidden = true;
  }
}
document.addEventListener("click", closeAll);
document.addEventListener("keydown", (e) => e.key === "Escape" && closeAll());
new MutationObserver(() => fancy(document)).observe(document.body, { childList: true, subtree: true });

window.addEventListener("popstate", route);
route();
meIcon();
