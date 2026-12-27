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
// the game's badges on a leaderboard row: youtube is a red play mark
const BADGE = { youtube: ["YouTube", `<svg viewBox="0 0 14 10" shape-rendering="crispEdges"><rect width="14" height="10" fill="#e33"/><path d="M5 2.5v5l4.5-2.5z" fill="#fff"/></svg>`] };
const badges = (list) => (list ?? []).filter((b) => BADGE[b]).map((b) => `<span class="badge" title="${BADGE[b][0]}">${BADGE[b][1]}</span>`).join("");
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
    // a finger leaves the tip up when it lifts, a tap elsewhere hides it
    let finger = false;
    svg.addEventListener("pointerleave", (e) => { if (e.pointerType !== "touch") hide(); });
    const point = (e) => {
      finger = e.pointerType === "touch";
      const box = svg.getBoundingClientRect();
      const mx = ((e.clientX - box.left) * W) / box.width;
      const i = (at = Math.max(0, Math.min(pts.length - 1, Math.round(((mx - L) * (pts.length - 1)) / (W - L - R)))));
      const p = pts[i];
      cross.setAttribute("x1", x(i)); cross.setAttribute("x2", x(i));
      dot.setAttribute("cx", x(i)); dot.setAttribute("cy", y(p.v));
      cross.style.display = dot.style.display = tip.style.display = "";
      const href = finger && o.click && o.click(p);
      tip.innerHTML = o.tip(p) + (href ? `<a href="${href}">Open the game</a>` : "");
      tip.classList.toggle("touch", !!href);
      tip.style.left = "0";
      tip.style.left = `${inView(box.left + (x(i) * box.width) / W, tip) - el.getBoundingClientRect().left}px`;
      tip.style.top = `${box.top - el.getBoundingClientRect().top + (y(p.v) * box.height) / H}px`;
      svg.style.cursor = o.click && o.click(p) ? "pointer" : "";
    };
    svg.addEventListener("pointermove", point);
    svg.addEventListener("pointerdown", point);
    if (o.click) svg.addEventListener("click", () => { if (finger) return; const h = at >= 0 && o.click(pts[at]); if (h) go(h); });
  };
  draw();
  let w = el.clientWidth;
  new ResizeObserver(() => { if (el.clientWidth !== w) { w = el.clientWidth; draw(); } }).observe(el);
}

// the middle of a tip, kept so all of it is on the screen
const inView = (x, tip) => { const half = tip.offsetWidth / 2 + 4; return Math.max(half, Math.min(document.documentElement.clientWidth - half, x)); };

// A finger has no hover: a tap on a bar, a turn or a badge shows what the mouse gets as its title.
const TAPS = ".bars .b, table.turns td.c, .hero .badge, .hero b.old";
let byTouch = false;
document.addEventListener("pointerdown", (e) => {
  byTouch = e.pointerType === "touch";
  $(".tip.fix")?.remove();
  document.querySelectorAll(".chart").forEach((c) => c.contains(e.target) || $("svg", c)?.dispatchEvent(new Event("pointerleave")));
}, true);
document.addEventListener("click", (e) => {
  const at = byTouch && e.target.closest(TAPS);
  if (!at) return;
  const lines = at.title ? [at.title] : [...at.querySelectorAll("[title]")].map((x) => x.title);
  if (!lines.length) return;
  const tip = Object.assign(document.createElement("div"), { className: "tip fix", innerHTML: lines.map(esc).join("<br>") });
  document.body.append(tip);
  const b = at.getBoundingClientRect();
  tip.style.left = `${inView(b.left + b.width / 2, tip)}px`;
  tip.style.top = `${b.top}px`;
});
window.addEventListener("scroll", () => $(".tip.fix")?.remove(), { passive: true });

// Bars, one per label, the value on hover.
function bars(items, tipFn) {
  const hi = Math.max(1, ...items.map((b) => b.v ?? 0));
  return `<div class="bars${items.some((b) => String(b.label).length > 2) ? " long" : ""}">${items.map((b) => `<div class="b" title="${esc(tipFn(b))}"><div class="col"><i style="height:${((b.v ?? 0) * 100) / hi}%"></i></div><span>${esc(b.label)}</span></div>`).join("")}</div>`;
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
      <div class="meta">${fmt(r.wins)} wins in ${fmt(r.games)}<span class="hide-s"> · ${pct(r.wins, r.games)}</span></div>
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
    { k: "name", label: "Player", v: (r) => r.name.toLowerCase(), html: (r) => `${who(r.name, r.skin, r.place === 1 ? "t6" : "")}${badges(r.badges)}${playing.has(r.name) ? `<span class="live" title="last game ${ago(playing.get(r.name).last)}">playing</span>` : ""}` },
    { k: "rating", label: "Rating", n: true, html: (r) => `<span class="px ${tierAt(r)}">${fmt(r.rating)}</span>` },
    { k: "wins", label: "Wins", n: true, cls: "hide-s" },
    { k: "games", label: "Games", n: true, cls: "hide-s" },
    { k: "rate", label: "Win rate", n: true, v: (r) => (r.games ? r.wins / r.games : 0), html: (r) => `${pct(r.wins, r.games)}<span class="bar hide-s"><i style="width:${r.games ? (100 * r.wins) / r.games : 0}%"></i></span>` },
    { k: "change", label: "24 h", n: true, v: (r) => moved.get(r.name)?.change ?? null, html: (r) => { const m = moved.get(r.name); return m ? `${up(m.change)} <span class="dim hide-s">${m.played} ${m.played === 1 ? "game" : "games"}</span>` : ""; } },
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
    { k: "at", label: "Joined at", n: true, cls: "hide-s", desc: false, html: (r) => `<span class="dim px">#${r.at}</span>` },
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

// Skipped in the ranked queue: kept in this browser only, never sent to the site. The extension
// or userscript has its own copy, which can be edited there too: whichever changed last wins.
// It leaves a ranked match one of them is in before it starts.
const SKIP = "skip";
const skipped = () => { try { return new Set(JSON.parse(localStorage.getItem(SKIP) || "[]")); } catch { return new Set(); } };
const isSkip = (name) => skipped().has(String(name).toLowerCase());
const skipT = () => Number(localStorage.getItem("skip_t") || 0);
const shareSkip = () => window.postMessage({ minellionSkip: [...skipped()], t: skipT() }, location.origin);
shareSkip();
// the extension's copy, when it changed after this one
window.addEventListener("message", (e) => {
  const d = e.data;
  if (e.source !== window || e.origin !== location.origin || !Array.isArray(d?.minellionSkipFrom) || !(d.t > skipT())) return;
  try {
    localStorage.setItem(SKIP, JSON.stringify(d.minellionSkipFrom.map((n) => String(n).toLowerCase())));
    localStorage.setItem("skip_t", String(d.t));
  } catch {}
  skipList();
});
const setSkip = (list) => {
  try { localStorage.setItem(SKIP, JSON.stringify([...new Set(list.map((n) => String(n).toLowerCase()))])); localStorage.setItem("skip_t", String(Date.now())); } catch {}
  shareSkip();
  skipList();
};

// Players

// Stars: players you follow, kept in this browser
const STARS = "stars";
const starred = () => { try { return new Set(JSON.parse(localStorage.getItem(STARS) || "[]")); } catch { return new Set(); } };
const isStar = (name) => starred().has(String(name).toLowerCase());
// the star's 9 pixels a side, each a whole number of screen pixels at any zoom: 2 page pixels
// each, 3 next to a name
function starSize() {
  const r = devicePixelRatio || 1;
  for (const [k, n] of [["--star", 2], ["--star-big", 3]]) document.documentElement.style.setProperty(k, `${(9 * Math.max(1, Math.round(n * r))) / r}px`);
}
starSize();
addEventListener("resize", starSize);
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
      <div class="grow"><div class="name">${esc(p.name)}${p.was ? ` <span class="was">was ${esc(p.was)}</span>` : ""}</div>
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
    const rows = list.filter((p) => (!onlyStars || s.has(p.name.toLowerCase()))).sort((a, b) => s.has(b.name.toLowerCase()) - s.has(a.name.toLowerCase()) || PSORT[psort][1](a, b));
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
      history.replaceState(history.state, "", q ? `/players?q=${encodeURIComponent(q)}` : "/players");
      load().catch(fail);
    }, 220);
  });
  $("#psort").addEventListener("change", (e) => { psort = e.target.value; draw(); });
  $("#pstars").addEventListener("click", () => { onlyStars = !onlyStars; $("#pstars").classList.toggle("on", onlyStars); draw(); });
  onStars = () => { if ($("#pl")) draw(); };
  if (toSearch && !matchMedia("(pointer: coarse)").matches) $("#pq").focus({ preventScroll: true });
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
  // an old name's link goes on to the name now
  if (p.name.toLowerCase() !== name.toLowerCase()) history.replaceState(null, "", plink(p.name));
  document.title = `${p.name} · minellion stats`;
  const r = p.ratings ?? [];
  const last = r.at(-1);
  const now = p.board && (!last || (p.board_t ?? 0) >= last.t) ? p.board.rating : last?.rating;
  const best = r.length ? Math.max(...r.map((x) => x.rating)) : null;
  const seen = r.filter((x) => !x.board).length;
  const s = p.stats;
  const ty = p.typing;
  const has = (k) => s && s[k] != null;
  const T = s ? {
    games: has("games") && tile("Games", fmt(s.games), s.ranked ? `${fmt(s.ranked)} ranked` : ""),
    wins: has("wins") && tile("Wins", fmt(s.wins), has("games") ? pct(s.wins, s.games) : ""),
    streak: p.streaks?.best != null && tile("Win streak", fmt(p.streaks.current), p.streaks.best ? `best ${fmt(p.streaks.best)}${p.streaks.best_t ? `, ${day(p.streaks.best_t)}` : ""}` : ""),
    day: p.streaks?.day_wins != null && tile("Best day", fmt(p.streaks.day_wins), `wins on ${day(Date.parse(p.streaks.day_wins_date))}`),
    avg_place: has("avg_place") && tile("Average place", fmt(s.avg_place, 2), s.avg_players ? `of ${fmt(s.avg_players, 1)}` : ""),
    passed: has("passes") && tile("Passed", pct(s.passes, s.turns), `${fmt(s.turns)} turns`),
    booms: has("booms") && tile("Blown up", fmt(s.booms), pct(s.booms, s.turns)),
    reaction: has("reaction") && tile("Reaction", secs(s.reaction), "to the first key"),
    answer: has("answer_time") && tile("Answer time", secs(s.answer_time), "on a pass"),
    points: (has("avg_points") || has("best_points")) && tile("Points", fmt(s.avg_points, 1), s.best_points ? `best ${fmt(s.best_points)}` : "per answer"),
    rejected: has("rejects") && tile("Rejected", fmt(s.rejects), s.turns ? `${fmt(s.rejects / s.turns, 2)} a turn` : ""),
    spares: has("spares") && tile("Hearts from XP", fmt(s.spares)),
    chat: has("chats") && tile("Chat", s.games ? fmt(s.chats / s.games, 1) : "-", `lines a game, ${fmt(s.chats)} in all`),
    typing: p.show.typing && ty && tile("Typing", `${fmt(ty.wpm)}<small> wpm</small>`, `${fmt(ty.cps, 1)} keys a second`),
  } : {};
  // next to the streak over the games seen here
  const rs = p.ranked_streak;
  if (rs) T.streak = (T.streak || "") + tile("Ranked streak", fmt(rs.current), rs.best ? `best ${fmt(rs.best)}, ${day(rs.best_t)}` : `since ${day(rs.since)}`);
  const tiles = (p.tile_order ?? TILES.map(([k]) => k)).map((k) => T[k]).filter(Boolean);
  const parts = {
    rating: p.show.rating ? `<h2>Rating</h2>${r.length > 1 ? `<div class="chart" id="chart"></div>` : `<div class="empty">The graph starts after two ranked games or two leaderboards.</div>`}` : "",
    stats: tiles.length ? `<h2>Stats</h2><div class="tiles">${tiles.join("")}</div>` : "",
    matches: p.games || p.opponents ? `<div class="two">
      ${p.games ? `<div><h2>Games</h2><div id="games"></div></div>` : ""}
      ${p.opponents ? `<div><h2>Head to head</h2><div id="opp"></div></div>` : ""}
    </div>` : "",
  };
  const held = (p.held ?? []).map((h) => {
    const rec = REC.find((x) => x[0] === h.k);
    return rec ? `<a class="held ${h.place === 1 ? "first" : ""}" href="/records"><span class="px ${medal(h.place)}">#${h.place}</span> ${rec[1]}</a>` : "";
  }).join("");
  view.innerHTML = `
    <div class="hero">
      ${head(p.skin, 88)}
      <div>
        <h1 class="px sh">${esc(p.name)} ${badges(p.badges)}${star(p.name)}</h1>
        <div class="meta">
          ${p.board ? `<span class="acc">#${p.board.place}</span><span>${fmt(p.board.wins)} wins in ${fmt(p.board.games)} ranked</span>` : `<span>Not in the top 100</span>`}
          ${p.seen ? `<span>last seen ${ago(p.seen)}</span>` : ""}
          ${p.was?.length ? `<span>was ${p.was.map((w) => `<b class="old" title="until ${day(w.until)}">${esc(w.name)}</b>`).join(", ")}</span>` : ""}
          ${p.streaks?.current >= 2 ? `<span class="hot">${p.streaks.current} wins in a row</span>` : ""}
        </div>
        ${held ? `<div class="helds">${held}</div>` : ""}
        ${p.before ? `<div class="before">Someone else had this name until ${day(p.before.until)}, now <a class="acc" href="${plink(p.before.now)}">${esc(p.before.now)}</a></div>` : ""}
      </div>
      <div class="big"><div class="v px sh ${tier(now)}">${fmt(now)}</div><div class="k">${best != null && best > now ? `best ${fmt(best)}` : "rating"}</div></div>
    </div>
    ${(p.order ?? ["rating", "stats", "matches"]).map((k) => parts[k] ?? "").join("")}`;
  countUp(view);
  if (p.show.rating && r.length > 1) {
    let range = r.length > 50 ? 50 : 0;
    const draw = () => {
      const pts = (range ? r.slice(-range) : r).map((x) => ({ ...x, v: x.rating }));
      // the average change in a won and in a lost ranked game, over the games shown
      const avg = (xs) => (xs.length ? xs.reduce((a, x) => a + x.delta, 0) / xs.length : null);
      const d = pts.filter((x) => !x.board && x.delta != null && x.place != null);
      const won = avg(d.filter((x) => x.place === 1)), lost = avg(d.filter((x) => x.place > 1));
      const each = (v, l) => (v == null ? "" : ` · <span class="${v >= 0 ? "good" : "bad"}">${v >= 0 ? "+" : ""}${v.toFixed(1)}</span> a ${l}`);
      chart($("#chart"), pts, {
        id: "r",
        head: `<span class="dim">${seen ? `${fmt(seen)} ranked ${seen === 1 ? "game" : "games"} seen here${each(won, "win")}${each(lost, "loss")}` : "from the leaderboard"}</span><div class="ranges">${[[50, "Last 50"], [0, "All"]].map(([n, l]) => `<button data-r="${n}" class="${n === range ? "on" : ""}">${l}</button>`).join("")}</div>`,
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
const medal = (place) => (place >= 1 && place <= 3 ? `m${place}` : "");
const TURN = { pass: "passed", boom: "blown up", out: "lost the last heart" };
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
  const turns = g.turns ?? [];
  const winner = players.find((p) => p.place === 1);
  const length = g.started && g.ended ? g.ended - g.started : null;
  const name = (p) => (p.link ? `<a href="${plink(p.name)}">${esc(p.name)}</a>` : esc(p.name));
  // each player's turns, passes, answer time and points, from the turns
  const mine = players.map(() => ({ turns: 0, passes: 0, ms: 0, timed: 0, points: 0, scored: false, out: null }));
  turns.forEach((row, r) =>
    row.forEach(([i, res, ms, pts]) => {
      const m = mine[i];
      if (!m) return;
      m.turns++;
      if (res === "pass") {
        m.passes++;
        if (ms != null) { m.ms += ms; m.timed++; }
      }
      if (pts != null) { m.points += pts; m.scored = true; }
      if (res === "out") m.out = r;
    }),
  );
  players.forEach((p, i) => Object.assign(p, { turns: mine[i].turns, passes: mine[i].passes, avg: mine[i].timed ? mine[i].ms / mine[i].timed : null, points: mine[i].scored ? mine[i].points : null }));
  const top = (f, min = 0) => players.filter((p) => f(p) != null && f(p) > min).sort((a, b) => f(b) - f(a))[0];
  const most = top((p) => p.passes);
  const pts = top((p) => p.points);
  const quick = players.filter((p) => p.avg != null && p.passes >= 3).sort((a, b) => a.avg - b.avg)[0];
  const busiest = turns.reduce((b, row, r) => (row.length > (turns[b]?.length ?? 0) ? r : b), 0);
  const hl = (k, p, sub) => `<div><div class="k">${k}</div>${p ? `<div class="v">${who(p.name, p.skin)}</div><div class="dim">${sub}</div>` : `<div class="v dim">-</div>`}</div>`;
  const rated = players.some((p) => p.rating != null);
  const hearts = players.some((p) => p.lives);
  const second = players.find((p) => p.place === 2), third = players.find((p) => p.place === 3);
  view.innerHTML = `
    <div class="hero game">
      ${winner ? head(winner.skin, 72) : ""}
      <div>
        <div class="dim">${g.ranked ? '<span class="chip ranked">ranked</span>' : '<span class="chip">party</span>'} ${g.code ? `<span class="px">${esc(g.code)}</span>` : ""} · ${g.ended ? when(g.ended) : ""}</div>
        <h1 class="px sh">${winner ? `${name(winner)} won` : "No winner"}</h1>
        <div class="meta">
          <span>${players.length} players</span>
          ${rounds.length ? `<span>${rounds.length} rounds</span>` : ""}
          ${length ? `<span>${Math.max(1, Math.round(length / 60000))} min</span>` : ""}
          ${st.hearts ? `<span>${st.hearts} ${st.hearts === 1 ? "heart" : "hearts"} each</span>` : ""}
        </div>
      </div>
      ${second ? `<div class="podlist">${[second, third].filter(Boolean).map((p) => `<div><span class="px ${medal(p.place)}">${p.place}</span>${head(p.skin, 22)}<span>${name(p)}</span></div>`).join("")}</div>` : ""}
    </div>
    ${turns.length ? `<div class="hl">
      ${hl("Most passes", most, most && `${fmt(most.passes)} of ${fmt(most.turns)} turns`)}
      ${hl("Most points", pts, pts && `${fmt(pts.points)} points`)}
      ${hl("Fastest answers", quick, quick && `${secs(quick.avg)} on average`)}
      <div><div class="k">Longest round</div><div class="v px">${rounds[busiest] ?? busiest + 1}</div><div class="dim">${fmt(turns[busiest]?.length)} turns</div></div>
    </div>` : ""}
    <h2>Places</h2><div id="places"></div>
    ${turns.length ? `<h2>Turns <span class="legend lc"><i class="tn pass"></i>passed <i class="tn boom"></i>blown up <i class="tn out"></i>lost the last heart</span></h2>
    <div class="board scroll"><table class="turns">
      <thead><tr><th>Player</th>${rounds.map((r, i) => `<th class="c">${r ?? i + 1}</th>`).join("")}</tr></thead>
      <tbody>${players.map((p, i) => `<tr class="plain"><td class="pn">${who(p.name, p.skin)}</td>${turns.map((row, r) => {
        const cells = row.filter((t) => t[0] === i);
        const gone = mine[i].out != null ? r > mine[i].out : p.last_round != null && r >= p.last_round;
        const slots = Math.max(1, ...players.map((_, j) => row.filter((t) => t[0] === j).length));
        return `<td class="c${gone ? " gone" : ""}"><span class="slots" style="width:${slots * 12}px">${cells.map(([, res, ms, pt]) => `<i class="tn ${res || "none"}" title="${esc(`Round ${rounds[r] ?? r + 1}: ${TURN[res] ?? "?"}${ms != null ? ` in ${secs(ms)}` : ""}${pt != null ? `, ${pt} points` : ""}`)}"></i>`).join("")}</span></td>`;
      }).join("")}</tr>`).join("")}</tbody>
    </table></div>` : ""}`;
  const result = (p) => `${OUT[p.out] ?? ""}${p.out !== "won" && p.last_round ? ` in round ${p.last_round}` : ""}`;
  const left = (p) => (p.lives ? `<span class="bad">${"♥".repeat(Math.max(0, Math.min(p.lives, 10)))}</span>` : "");
  table($("#places"), players, [
    { k: "place", label: "#", cls: "pl px", desc: false, html: (p) => `<span class="${medal(p.place)}">${p.place ?? "-"}</span>` },
    { k: "name", label: "Player", v: (p) => p.name.toLowerCase(), html: (p) => `${who(p.name, p.skin)}<div class="show-s ${p.out === "won" ? "acc" : "dim"}">${result(p)} ${left(p)}${p.rating != null ? ` <span class="${tier(p.rating)}">${fmt(p.rating)}</span>` : ""}</div>` },
    { k: "out", label: "Result", cls: "hide-s", v: (p) => p.place ?? 99, desc: false, html: (p) => `<span class="${p.out === "won" ? "acc" : "dim"}">${result(p)}</span>` },
    ...(hearts ? [{ k: "lives", label: "Hearts left", n: true, cls: "hide-s", html: left }] : []),
    ...(turns.length ? [
      { k: "passes", label: "Passed", n: true, html: (p) => (p.turns ? `${fmt(p.passes)}<span class="dim hide-s"> / ${fmt(p.turns)}</span>` : "") },
      { k: "avg", label: "Answer time", n: true, desc: false, html: (p) => (p.avg != null ? secs(p.avg) : "") },
      { k: "points", label: "Points", n: true, cls: rated ? "hide-s" : "", html: (p) => (p.points != null ? fmt(p.points) : "") },
    ] : []),
    ...(rated ? [
      { k: "rating", label: "Rating", n: true, cls: "hide-s", html: (p) => (p.rating != null ? `<span class="px ${tier(p.rating)}">${fmt(p.rating)}</span>` : "") },
      { k: "delta", label: "Change", n: true, html: (p) => up(p.delta) },
    ] : []),
  ], { name: "places", sort: "place", desc: false, href: (p) => p.link && plink(p.name) });
}

// Numbers count up from zero when a page opens: anything whose text is only a number.
function countUp(root) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const els = [...root.querySelectorAll(".strip .v, .tile .v, .hero .big .v, .rr.first .rv")].filter((el) => el.children.length === 0 || (el.children.length === 1 && el.firstElementChild.matches("span.px")));
  for (const el of els) {
    const t = el.children.length ? el.firstElementChild : el;
    const m = /^([+]?)([\d,]+)$/.exec(t.textContent.trim());
    if (!m) continue;
    const to = Number(m[2].replace(/,/g, ""));
    if (to < 10) continue;
    const start = performance.now();
    const step = (now) => {
      const k = Math.min(1, (now - start) / 700);
      t.textContent = m[1] + fmt(Math.round(to * (1 - (1 - k) ** 3)));
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
}

// Records

// a long time, in its two largest units
const span = (ms) => {
  const m = Math.round(ms / 60_000), h = Math.floor(m / 60), d = Math.floor(h / 24);
  return d ? `${d}d ${h % 24}h` : h ? `${h}h ${m % 60}m` : `${m}m`;
};
const REC = [
  ["top", "Longest at #1", "on the leaderboard, in all", (r) => span(r.v), (r) => (Date.now() - r.t < 15 * 60_000 ? `<span class="acc">#1 now</span>` : `until ${day(r.t)}`)],
  ["streak", "Longest win streak", "games seen here", (r) => fmt(r.v)],
  ["ranked_streak", "Longest ranked streak", (r) => (r.ranked_since ? `since ${day(r.ranked_since)}` : ""), (r) => fmt(r.v), (r) => (r.now ? `<span class="acc">going on</span>` : day(r.t))],
  ["day", "Most wins in a day", "UTC days", (r) => fmt(r.v), (r) => (r.date ? day(Date.parse(r.date)) : "")],
  ["wins", "Most wins", "games seen here", (r) => fmt(r.v), (r) => `${pct(r.wins, r.games)} of ${fmt(r.games)}`],
  ["games", "Most games", "games seen here", (r) => fmt(r.v), (r) => `${fmt(r.wins)} wins`],
  ["ranked_wins", "Most ranked wins", "on the leaderboard", (r) => fmt(r.v), (r) => `${pct(r.wins, r.games)} of ${fmt(r.games)}`],
  ["ranked_games", "Most ranked games", "on the leaderboard", (r) => fmt(r.v), (r) => `${fmt(r.wins)} wins`],
  ["gain", "Biggest rating gain", "in one ranked game", (r) => `<span class="good">+${fmt(r.v)}</span>`],
  ["points", "Most points", "in one game", (r) => fmt(r.v)],
  ["longest", "Longest game won", "rounds", (r) => fmt(r.v)],
  ["average", "Fastest answers", "on average, 100 passes or more", (r) => secs(r.v), (r) => `${fmt(r.n)} passes`],
];
async function showRecords() {
  const n = routeN;
  const r = await api("/api/records");
  if (n !== routeN) return;
  view.innerHTML = `
    <div class="tools"><h1 class="px sh">Records</h1>${r.t ? `<span class="note">updated ${ago(r.t)}</span>` : ""}</div>
    <div class="recs">${REC.map(([k, title, sub, val, note]) => {
      const list = r[k] ?? [];
      return `<div class="rec"><div class="rh"><span>${title}</span><span class="dim">${typeof sub === "function" ? sub(r) : sub}</span></div>${list.length ? list.map((x, i) => {
        const href = x.game ? glink(x.game) : plink(x.name);
        const side = note ? note(x) : x.t ? day(x.t) : "";
        return `<a class="rr${i === 0 ? " first" : ""}" href="${esc(href)}"><span class="px ${medal(i + 1)}">${i + 1}</span>${head(x.skin, i === 0 ? 32 : 22)}<span class="nm">${esc(x.name)}</span><span class="dim">${side ?? ""}</span><span class="rv">${val(x)}</span></a>`;
      }).join("") : `<div class="empty">Nothing yet.</div>`}</div>`;
    }).join("")}</div>`;
  countUp(view);
}

// Global

// the source, also once the nav shows Me instead of Get it
const GH = `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/></svg>`;
const FOOT = `<div class="foot">
      <a href="https://github.com/tmerolmuspirolod-spec/minellion-stats" rel="noreferrer">${GH}<span>Userscript and extension source</span></a>
      <a href="https://github.com/tmerolmuspirolod-spec/minellion-customiser" rel="noreferrer">${GH}<span>Customiser source</span></a>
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
  countUp(view);
  if (g.series.length > 1)
    chart($("#online"), g.series.map((x) => ({ ...x, v: x.peak ?? 0 })), {
      id: "o",
      zero: true,
      tip: (x) => `<span class="px acc">${fmt(x.peak)}</span> <span class="dim">at most, ${fmt(x.avg)} on average</span><br><span class="dim">${when(x.t)}</span>`,
    });
}

// Me

const TILES = [
  ["games", "Games"], ["wins", "Wins"], ["streak", "Win streak"], ["day", "Best day"], ["avg_place", "Average place"], ["passed", "Passed"],
  ["booms", "Blown up"], ["reaction", "Reaction"], ["answer", "Answer time"], ["points", "Points"], ["rejected", "Rejected"], ["spares", "Hearts from XP"],
  ["chat", "Chat"], ["typing", "Typing"],
];
const SECTION = { rating: "Rating graph", stats: "Stats", matches: "Games and head to head" };
let meAt = 0;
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
  meAt = Math.min(meAt, Math.max(0, m.names.length - 1));
  view.innerHTML = `<div class="tools"><h1 class="px sh">Me</h1><span class="dim">${sent}</span><button id="out" style="margin-left:auto">Sign out</button></div>
    ${m.names.length ? `${m.names.length > 1 ? `<div class="mtabs">${m.names.map((n, i) => `<button data-n="${i}" class="${i === meAt ? "on" : ""}">${head(n.skin, 20)}<span>${esc(n.name)}</span></button>`).join("")}</div>` : ""}
    <div id="mcard"></div>` : `<div class="empty">Play a game with the userscript or extension on and your name shows up here.</div>`}
    <h2>Starred</h2><div class="pgrid" id="mst"></div>
    <h2>Skip in queue <span class="dim lc">ranked matches with them are left before they start, by the extension or userscript. Kept in this browser</span></h2>
    <div class="skip"><input id="skq" placeholder="Find a player" autocomplete="off" spellcheck="false"><div id="skres"></div><div id="skl"></div></div>
    <h2>Customiser <span class="dim lc">changes how minellion.io looks for you</span></h2>
    <p class="prose"><a class="acc" href="/minellion-customiser.user.js">Install or update the userscript</a></p>
    <div class="toast" id="toast"></div>`;
  let skT, skN = 0;
  $("#skq").addEventListener("input", (e) => {
    clearTimeout(skT);
    const q = e.target.value.trim();
    skT = setTimeout(async () => {
      const mine = ++skN;
      if (!q) return void ($("#skres").innerHTML = "");
      const v = await api(`/api/players?${new URLSearchParams({ q })}`);
      if (mine !== skN) return;
      const s = skipped();
      requestAnimationFrame(() => $("#skres").scrollIntoView({ block: "nearest", behavior: "smooth" }));
      $("#skres").innerHTML = v.rows.slice(0, 8).map((p) => `<div class="skr"><a href="${plink(p.name)}" target="_blank" rel="noopener">${who(p.name, p.skin)}</a>${s.has(p.name.toLowerCase()) ? `<span class="dim">skipped</span>` : `<button data-add="${esc(p.name)}">Add</button>`}</div>`).join("")
        || `<div class="skr dim">No one by that name.</div>`;
    }, 200);
  });
  // while searching the page keeps room below, so results coming and going do not move it
  $("#skq").addEventListener("focus", () => $(".skip").classList.add("searching"));
  $("#skq").addEventListener("blur", () => $(".skip").classList.remove("searching"));
  // a click on a result keeps the search focused, so the page stays put under it
  $("#skres").addEventListener("mousedown", (e) => e.preventDefault());
  $("#skres").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-add]");
    if (!b) return;
    setSkip([...skipped(), b.dataset.add]);
    b.replaceWith(Object.assign(document.createElement("span"), { className: "dim", textContent: "skipped" }));
  });
  $("#out").addEventListener("click", async () => { await api("/api/logout", { method: "POST" }); route(); meIcon(); });
  view.querySelectorAll(".mtabs button").forEach((b) => b.addEventListener("click", () => {
    meAt = +b.dataset.n;
    view.querySelectorAll(".mtabs button").forEach((x) => x.classList.toggle("on", x === b));
    card(m.names[meAt]);
  }));
  if (m.names.length) card(m.names[meAt]);
  starredList();
  skipList();
}

// one name's settings, saved as they change
function card(n) {
  const el = $("#mcard");
  const st = { hidden: n.hidden, show: { ...n.show }, tiles: { ...n.tiles }, held: n.held, order: [...(n.order ?? Object.keys(SECTION))], tile_order: [...(n.tile_order ?? TILES.map(([k]) => k))] };
  const p = n.player, b = n.board;
  // a part of the page to click on or off, drawn like the stat tiles
  const blk = (on, attr, label, sub) => `<button class="blk ${on ? "on" : ""}" ${attr}><span>${label}</span><span class="dim">${on ? sub : "hidden"}</span></button>`;
  const draw = () => {
    const off = st.hidden;
    // the page from top to bottom: each part as it sits there, dragged anywhere to move it
    const sec = (k, i) => {
      const parts = k === "matches"
        ? blk(st.show.games, 'data-s="games"', "Games", "your last 100") + blk(st.show.opponents, 'data-s="opponents"', "Head to head", "who you beat")
        : k === "rating" ? blk(st.show.rating, 'data-s="rating"', "Rating graph", "over your ranked games")
        : blk(st.show.stats, 'data-s="stats"', "Stats", "the tiles below");
      return `<div class="lrow ${k}" data-k="${k}">${parts}<div class="grip" title="Drag to move"></div></div>`;
    };
    const tileOn = (k) => (k === "typing" ? st.show.typing : st.tiles[k]);
    const shown = TILES.filter(([k]) => tileOn(k)).length;
    el.innerHTML = `<div class="mcard ${off ? "off" : ""}">
      <div class="mtop">${head(n.skin, 56)}
        <div class="grow"><a class="px sh" style="font-size:22px" href="${plink(n.name)}">${esc(n.name)}</a>
          <div class="dim">${p ? `${fmt(p.games)} ${p.games === 1 ? "game" : "games"} · ${fmt(p.wins)} wins · ${pct(p.wins, p.games)}${p.last ? ` · last seen ${ago(p.last)}` : ""}` : "No games yet"}</div></div>
        ${b ? `<div class="side"><span class="px ${tier(b.rating)}" style="font-size:24px">${fmt(b.rating)}</span><span class="dim">#${b.place} on the leaderboard</span></div>` : ""}
      </div>
      <div class="mrow"><div class="mk">Page</div><div class="seg"><button data-vis="0" class="${off ? "" : "on"}">Visible</button><button data-vis="1" class="${off ? "on" : ""}">Hidden</button></div>
        <a class="acc" href="${plink(n.name)}">Open my page</a></div>
      <div class="mbody">
        <div class="mrow top"><div class="mk">My page<div class="dim">top to bottom</div></div><div class="grow"><div class="lay">${st.order.map(sec).join("")}</div></div></div>
        <div class="mrow top"><div class="mk">Stats<div class="dim">${shown} shown</div><div class="dim show-s">hold one to move it</div></div><div class="grow"><div class="mtiles">${st.tile_order.map((k) => `<button data-t="${k}" data-k="${k}" class="${tileOn(k) ? "on" : ""}">${TILES.find((x) => x[0] === k)?.[1] ?? k}</button>`).join("")}</div></div></div>
        ${n.was?.length ? `<div class="mrow top"><div class="mk">Old names<div class="dim">${n.was.filter((w) => w.on).length} shown</div></div><div class="grow"><div class="mnames">${n.was.map((w, i) => `<button data-old="${i}" class="${w.on ? "on" : ""}">${esc(w.name)}</button>`).join("")}</div>
          <div class="dim" style="margin-top:8px">A hidden one is not on your page or in search, and its old link stops working.</div></div></div>` : ""}
        <div class="mrow top"><div class="mk">Records</div><div class="grow"><div class="lay two-up">
          ${blk(st.show.records, 'data-s="records"', "On the Records page", "your name can be in its lists")}
          ${blk(st.held, "data-held", "Badges on my page", "the records you hold, under your name")}
        </div></div></div>
      </div>
      <div class="mrow end"><span class="dim">Removing takes the name off this browser. It comes back when you play as it here again.</span><button data-rm>Remove</button></div>
    </div>`;
  };
  const save = async () => {
    draw();
    try {
      await api("/api/me", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: n.name, ...st }) });
      Object.assign(n, st, { show: { ...st.show }, tiles: { ...st.tiles }, order: [...st.order], tile_order: [...st.tile_order] });
      toast("Saved");
    } catch (e) {
      toast(e.message, true);
    }
  };
  // dragging a part: past a few pixels it follows the pointer and the others make room, and
  // the click that ends it does not toggle anything
  let dragged = false, holding = false;
  el.onpointerdown = (e) => {
    if (e.button !== 0) return;
    const item = e.target.closest(".lrow, .mtiles > button");
    if (!item) return;
    // a finger scrolls the page too: a part moves by its grip, a tile once held for a moment
    const finger = e.pointerType === "touch";
    if (finger && item.matches(".lrow") && !e.target.closest(".grip")) return;
    const hold = finger && !item.matches(".lrow") && setTimeout(() => { on = holding = true; item.classList.add("drag"); }, 300);
    const box = item.parentElement, x0 = e.clientX, y0 = e.clientY;
    const key = box.classList.contains("mtiles") ? "tile_order" : "order";
    let on = false;
    const move = (ev) => {
      if (!on) {
        if (hold) return;
        if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return;
        on = true;
        item.classList.add("drag");
      }
      ev.preventDefault();
      // the one under the pointer takes its place: before it when it is earlier, after when later
      const list = [...box.children];
      const over = list.find((r) => { const b = r.getBoundingClientRect(); return r !== item && ev.clientX >= b.left && ev.clientX < b.right && ev.clientY >= b.top && ev.clientY < b.bottom; });
      if (!over) return;
      box.insertBefore(item, list.indexOf(over) < list.indexOf(item) ? over : over.nextElementSibling);
    };
    const up = () => {
      clearTimeout(hold);
      holding = false;
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", up);
      removeEventListener("pointercancel", up);
      if (!on) return;
      dragged = true;
      setTimeout(() => (dragged = false));
      item.classList.remove("drag");
      const order = [...box.children].map((r) => r.dataset.k);
      if (order.join() !== st[key].join()) { st[key] = order; save(); }
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
    addEventListener("pointercancel", up);
  };
  el.ontouchmove = (e) => { if (holding) e.preventDefault(); };
  el.oncontextmenu = (e) => { if (holding) e.preventDefault(); };
  el.onclick = async (e) => {
    if (dragged) return;
    const t = e.target.closest("button");
    if (!t) return;
    const d = t.dataset;
    if (d.old != null) {
      const w = n.was[+d.old];
      try {
        await api("/api/me", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: n.name, old: w.name, on: !w.on }) });
        w.on = !w.on;
        draw();
        toast("Saved");
      } catch (err) { toast(err.message, true); }
      return;
    }
    if (d.vis != null) st.hidden = d.vis === "1";
    else if (d.s) st.show[d.s] = !st.show[d.s];
    else if (d.t) d.t === "typing" ? (st.show.typing = !st.show.typing) : (st.tiles[d.t] = !st.tiles[d.t]);
    else if ("held" in d) st.held = !st.held;
    else if ("rm" in d) {
      if (!t.dataset.sure) { t.dataset.sure = "1"; t.textContent = "Press again to remove"; return; }
      try {
        await api("/api/me", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: n.name, remove: true }) });
        meAt = 0;
        route();
      } catch (err) { toast(err.message, true); }
      return;
    } else return;
    save();
  };
  draw();
}
let toastT;
function toast(text, bad = false) {
  const t = $("#toast");
  if (!t) return;
  t.textContent = text;
  t.className = `toast show ${bad ? "bad" : ""}`;
  clearTimeout(toastT);
  toastT = setTimeout(() => t.classList.remove("show"), 1400);
}
// the players skipped in the ranked queue, on the Me page
async function skipList() {
  const el = $("#skl");
  if (!el) return;
  const s = skipped();
  if (!s.size) return void (el.innerHTML = `<div class="skr dim">No one yet.</div>`);
  const v = await api(`/api/players?${new URLSearchParams({ names: [...s].join(",") })}`).catch(() => ({ rows: [] }));
  const skin = new Map(v.rows.map((p) => [p.name.toLowerCase(), p]));
  el.innerHTML = [...s].sort().map((n) => {
    const p = skin.get(n);
    return `<div class="skr"><a href="${plink(p?.name ?? n)}" target="_blank" rel="noopener">${who(p?.name ?? n, p?.skin)}</a><button data-rm="${esc(n)}">Remove</button></div>`;
  }).join("");
  el.querySelectorAll("button[data-rm]").forEach((b) => b.addEventListener("click", () => setSkip([...skipped()].filter((n) => n !== b.dataset.rm))));
}
async function starredList() {
  const s = starred();
  if (!s.size) {
    $("#mst").innerHTML = `<div class="empty" style="grid-column:1/-1">Press the star on a player to keep them here.</div>`;
    return;
  }
  const v = await api(`/api/players?${new URLSearchParams({ names: [...s].join(",") })}`);
  $("#mst").innerHTML = v.rows.filter((p) => s.has(p.name.toLowerCase())).map(pcard).join("");
}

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
    <h2>Customiser</h2>
    <p>A second userscript that changes how minellion.io looks for you: backgrounds, colours, buttons and text. You can also try on the name styles from the shop. It works with or without the stats.</p>
    <ol class="steps">
      <li><div>Install <a class="acc" href="https://violentmonkey.github.io/" rel="noreferrer">Violentmonkey</a> or Tampermonkey in your browser.</div></li>
      <li><div>Open <a class="acc" href="/minellion-customiser.user.js">minellion-customiser.user.js</a> and press Install. It updates itself.</div></li>
      <li><div>On minellion.io open the menu and press Customiser or Previews.</div></li>
    </ol>
    ${FOOT}
  </div>`;
}

// Routing

// Bumped on every page change, so an answer for a page left meanwhile is dropped.
let routeN = 0;
let shownAt = Date.now();
// Players opens with its search ready, except from a key: the next key is meant for the tabs too
let toSearch = true;

// Where a page was left: how far down, its filter and whether a list was opened all the way. Kept
// with the history for back, forward and a reload, and by tab for coming back to one.
history.scrollRestoration = "manual";
const left = new Map();
let settling = false, scrollT;
const place = () => ({ y: Math.round(window.scrollY), flt: $("#flt")?.value ?? "", all: view.dataset.all === "1" });
function keepPlace() {
  clearTimeout(scrollT);
  if (settling) return;
  const p = place();
  left.set(location.pathname, p);
  history.replaceState({ ...history.state, ...p }, "");
}
window.addEventListener("scroll", () => { clearTimeout(scrollT); scrollT = setTimeout(keepPlace, 150); }, { passive: true });
window.addEventListener("pagehide", keepPlace);
view.addEventListener("click", (e) => { if (e.target.closest(".more")) view.dataset.all = "1"; }, true);
function putBack(p) {
  if (p.flt && $("#flt")) {
    $("#flt").value = p.flt;
    $("#flt").dispatchEvent(new Event("input"));
  }
  if (p.all) view.querySelectorAll(".more").forEach((b) => b.click());
  window.scrollTo(0, p.y ?? 0);
}

function route(back) {
  routeN++;
  const n = routeN;
  clearTimeout(scrollT);
  settling = true;
  delete view.dataset.all;
  shownAt = Date.now();
  const path = decodeURIComponent(location.pathname);
  let nav = "";
  document.title = "minellion stats";
  const settle = () => {
    if (n !== routeN) return;
    if (back) putBack(back);
    // the scroll events of putting it back come first
    requestAnimationFrame(() => requestAnimationFrame(() => { if (n === routeN) settling = false; }));
  };
  const run = (f) => f().catch(fail).then(settle);
  if (path === "/" || path === "") { nav = "board"; run(showBoard); }
  else if (path === "/players") { nav = "players"; run(showPlayers); }
  else if (path.startsWith("/p/")) { nav = "players"; run(() => showPlayer(path.slice(3))); }
  else if (path.startsWith("/g/")) run(() => showGame(path.slice(3)));
  else if (path === "/global") { nav = "global"; run(showGlobal); }
  else if (path === "/records") { nav = "records"; run(showRecords); }
  else if (path === "/me") { nav = "me"; run(showMe); }
  else if (path === "/get") { nav = "get"; showGet(); settle(); }
  else { view.innerHTML = `<div class="empty">Nothing here.</div>`; settle(); }
  document.querySelectorAll("[data-nav]").forEach((a) => a.classList.toggle("on", a.dataset.nav === nav));
}
function fail(e) {
  view.innerHTML = `<div class="empty">${esc(e.message)}</div>`;
}
// `tab`: from the bar, back to where that page was left. The tab you are on goes to the top.
function go(href, tab = false) {
  keepPlace();
  const back = tab && href !== location.pathname ? left.get(href) : null;
  history.pushState(null, "", href);
  if (!back) window.scrollTo(0, 0);
  route(back);
}
document.addEventListener("click", (e) => {
  if (e.ctrlKey || e.metaKey || e.button) return;
  const a = e.target.closest("a[href^='/']");
  if (a) {
    if (a.hasAttribute("download") || a.target === "_blank" || /\.(js|zip)$/.test(a.getAttribute("href"))) return;
    e.preventDefault();
    toSearch = true;
    return go(a.getAttribute("href"), a.matches("nav.top a"));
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
  if (view.dataset.all) view.querySelectorAll(".more").forEach((b) => b.click());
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
// keys: 1 to 6 the tabs in the bar, / the page's search or filter, Escape leaves it
document.addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const el = document.activeElement;
  if (el && (el.matches("input, textarea, select") || el.isContentEditable)) {
    if (e.key === "Escape") el.blur();
    return;
  }
  if (e.key === "/") {
    const f = document.querySelector("#view input[type=text], #view input:not([type])");
    if (f) { e.preventDefault(); f.focus(); f.select(); }
    return;
  }
  const tabs = [...document.querySelectorAll("nav.top a.sec")].filter((a) => !a.hidden);
  const n = Number(e.key);
  if (n >= 1 && n <= tabs.length) { e.preventDefault(); toSearch = false; go(tabs[n - 1].getAttribute("href"), true); }
});
new MutationObserver(() => fancy(document)).observe(document.body, { childList: true, subtree: true });

window.addEventListener("popstate", (e) => { toSearch = false; route(e.state); });
route(history.state);
meIcon();
