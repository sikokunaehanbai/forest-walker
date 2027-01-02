/* 除地(植林しない所)の記録: 写真の上で囲む / 作業道の線に幅を付ける / 歩いて囲む。
   共有フォルダを使える人だけに出る。最終の面積は事務所(QGIS)で決めるので、ここでは形と目安の面積だけを扱う */
(() => {
  const $ = id => document.getElementById(id), R = 6371008.8, rad = Math.PI / 180, MIN = 100, WAIT = 10 * 60e3, PC = window.polygonClipping;
  const esc = s => String(s).replace(/[<>&"]/g, c => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" }[c]));
  let recs = ls.get("fw-jochi", []), sent = ls.get("fw-jochi-sent", {});   // recs:[{id,k,w,p,t,s}] s=施業地名
  let cur = ls.get("fw-jochi-cur", null), mode = "", walking = false, grab = -1, off = null, marks = [], msgT, busy = false, wake = null, lastEdit = 0;
  const member = () => !!(window.FWRindo && FWRindo.member());
  const el = document.createElement("div"); el.id = "jc"; el.className = "hidden"; document.body.append(el);
  const toast = document.createElement("div"); toast.id = "jcMsg"; toast.className = "hidden"; toast.setAttribute("role", "status"); document.body.append(toast);

  /* ---- 形の計算(その場所を中心にしたメートルの座標で行う) ---- */
  const frame = p => { const o = p[0], kx = rad * R * Math.cos(o[1] * rad), ky = rad * R; return { to: q => [(q[0] - o[0]) * kx, (q[1] - o[1]) * ky], back: q => [+(o[0] + q[0] / kx).toFixed(8), +(o[1] + q[1] / ky).toFixed(8)] }; };
  const ringA = r => { let s = 0; for (let i = 0; i < r.length; i++) { const a = r[i], b = r[(i + 1) % r.length]; s += a[0] * b[1] - b[0] * a[1]; } return Math.abs(s) / 2; };
  const multiA = m => m.reduce((s, pg) => s + ringA(pg[0]) - pg.slice(1).reduce((x, h) => x + ringA(h), 0), 0);
  function shape(o, f) {   // メートルの多角形(複数になることもある)
    const p = o.p.map(f.to), parts = [];
    if (!o.w) { if (p.length < 3) return []; parts.push([[...p, p[0]]]); }
    else {
      const h = o.w / 2;
      for (let i = 1; i < p.length; i++) {
        const a = p[i - 1], b = p[i], d = Math.hypot(b[0] - a[0], b[1] - a[1]); if (d < 0.01) continue;
        const nx = -(b[1] - a[1]) / d * h, ny = (b[0] - a[0]) / d * h;
        parts.push([[[a[0] + nx, a[1] + ny], [b[0] + nx, b[1] + ny], [b[0] - nx, b[1] - ny], [a[0] - nx, a[1] - ny], [a[0] + nx, a[1] + ny]]]);
        if (i < p.length - 1) { const c = []; for (let k = 0; k <= 16; k++) { const t = (k % 16) / 16 * 2 * Math.PI; c.push([b[0] + h * Math.cos(t), b[1] + h * Math.sin(t)]); } parts.push([c]); }
      }
      if (!parts.length) return [];
    }
    try { return PC.union(...parts); } catch (e) { return parts.slice(0, 1); }
  }
  const calc = o => { if (o.p.length < 2) return { m: [], a: 0 }; const f = frame(o.p), s = shape(o, f), m = s.filter(pg => ringA(pg[0]) > 0.5); return { m: m.map(pg => pg.map(r => r.map(f.back))), a: multiA(m) }; };
  const memo = new Map(), geo = o => { const k = JSON.stringify([o.p, o.w]); let c = memo.get(o.id); if (!c || c.k !== k) { c = { k, ...calc(o) }; memo.set(o.id, c); } return c; };
  function total(list) {   // 重なりは1回だけ数える
    if (!list.length) return 0;
    const f = frame(list[0].p), ms = list.map(o => shape(o, f)).filter(m => m.length);
    try { return ms.length ? multiA(PC.union(...ms)) : 0; } catch (e) { return list.reduce((s, o) => s + geo(o).a, 0); }
  }
  const length = o => { const f = frame(o.p), p = o.p.map(f.to); let d = 0; for (let i = 1; i < p.length; i++) d += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); return d; };
  function thin(p, tol) {   // 歩いた線の点を減らす(形は変えない程度)
    if (p.length < 4) return p;
    const f = frame(p), q = p.map(f.to), keep = new Set([0, p.length - 1]);
    (function go(a, b) {
      let mx = 0, at = -1; const dx = q[b][0] - q[a][0], dy = q[b][1] - q[a][1], L = Math.hypot(dx, dy);
      for (let i = a + 1; i < b; i++) { const t = L < 0.01 ? 0 : Math.max(0, Math.min(1, ((q[i][0] - q[a][0]) * dx + (q[i][1] - q[a][1]) * dy) / L / L)), d = Math.hypot(q[i][0] - q[a][0] - t * dx, q[i][1] - q[a][1] - t * dy); if (d > mx) { mx = d; at = i; } }
      if (mx > tol) { keep.add(at); go(a, at); go(at, b); }
    })(0, p.length - 1);
    return p.filter((_, i) => keep.has(i));
  }
  const fmA = a => Math.round(a).toLocaleString("ja-JP") + "㎡", fmH = a => (a / 1e4).toFixed(2) + "ha";
  const titleOf = o => o.k + (o.w ? "(幅" + o.w + "m)" : "");

  /* ---- 地図 ---- */
  function layers() {
    if (map.getSource("jc")) return true;
    try {
      map.addSource("jc", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addLayer({ id: "jc-fill", type: "fill", source: "jc", filter: ["==", "$type", "Polygon"], paint: { "fill-color": ["get", "c"], "fill-opacity": 0.4 } });
      map.addLayer({ id: "jc-edge", type: "line", source: "jc", filter: ["==", "$type", "Polygon"], paint: { "line-color": ["get", "c"], "line-width": 2.5 } });
      map.addLayer({ id: "jc-line", type: "line", source: "jc", filter: ["==", "$type", "LineString"], paint: { "line-color": "#fff", "line-width": 2.5 } });
      map.addLayer({ id: "jc-pt", type: "circle", source: "jc", filter: ["==", "$type", "Point"], paint: { "circle-radius": ["case", ["get", "last"], 10, 8], "circle-color": ["case", ["get", "last"], "#ffd400", "#ffffff"], "circle-stroke-color": "#14301f", "circle-stroke-width": 2.5 } });
      return true;
    } catch (e) { return false; }
  }
  function draw() {
    if (!layers()) return;
    const F = [], ft = (type, coordinates, properties) => F.push({ type: "Feature", properties: properties || {}, geometry: { type, coordinates } });
    marks.forEach(m => m.remove()); marks = [];
    if (member()) for (const o of recs) {
      if (cur && cur.id === o.id) continue;
      const g = geo(o), c = g.a >= MIN ? "#ff4a3d" : "#8d948a";
      if (g.m.length) ft("MultiPolygon", g.m, { c });
      if (mode && mode !== "draw") {
        const d = document.createElement("div"); d.className = "jclb"; d.textContent = o.k;
        const at = o.w ? o.p[o.p.length >> 1] : o.p.reduce((s, q) => [s[0] + q[0] / o.p.length, s[1] + q[1] / o.p.length], [0, 0]);
        marks.push(new maplibregl.Marker({ element: d }).setLngLat(at).addTo(map));
      }
    }
    if (cur && mode) {
      const g = calc(cur); if (g.m.length) ft("MultiPolygon", g.m, { c: "#ff4a3d" });
      if (cur.p.length > 1) ft("LineString", cur.w || walking ? cur.p : [...cur.p, cur.p[0]]);
      if (!walking) cur.p.forEach((q, i) => ft("Point", q, { last: i === cur.p.length - 1 }));
      live(g);
    }
    map.getSource("jc").setData({ type: "FeatureCollection", features: F });
    for (const id of ["jc-fill", "jc-edge", "jc-line", "jc-pt"]) map.moveLayer(id);
  }
  function live(g) {
    if (!$("jcA")) return;
    $("jcA").innerHTML = fmA(g.a) + (cur.w && cur.p.length > 1 ? " <small>長さ " + Math.round(length(cur)) + "m</small>" : "");
    $("jcX").textContent = g.m.length > 1 ? "線が交わっています。丸を動かして直してください" : g.a > 0 && g.a < MIN ? "100㎡より小さいので、除地には数えません" : "";
    $("jcOk").disabled = walking || cur.p.length < (cur.w ? 2 : 3); if ($("jcBk")) $("jcBk").disabled = !cur.p.length;
  }

  /* ---- 画面 ---- */
  const IC = { a: '<path d="M9 14 22 7l14 9-4 19-20 2z" fill="#ff4a3d66" stroke="#ff4a3d" stroke-width="3"/><g fill="#fff" stroke="#14301f" stroke-width="2"><circle cx="9" cy="14" r="4"/><circle cx="22" cy="7" r="4"/><circle cx="36" cy="16" r="4"/><circle cx="32" cy="35" r="4"/><circle cx="12" cy="37" r="4"/></g>',
    b: '<path d="M5 38C16 34 10 20 23 21S30 8 40 6" fill="none" stroke="#ff4a3d88" stroke-width="12"/><path d="M5 38C16 34 10 20 23 21S30 8 40 6" fill="none" stroke="#14301f" stroke-width="2.5"/>',
    c: '<path d="M10 34C2 16 20 4 33 11s8 24-8 26" fill="none" stroke="#1a73e8" stroke-width="3" stroke-dasharray="5 4"/><circle cx="25" cy="37" r="6" fill="#1a73e8" stroke="#fff" stroke-width="2"/>' };
  const big = (id, i, t, s) => `<button class="jbig" data-a="${id}"><svg viewBox="0 0 44 44" aria-hidden="true">${IC[i]}</svg><span>${t}<small>${s}</small></span></button>`;
  function go(m) {
    mode = m; let h = "";
    if (m === "home") {
      const g = recs.filter(o => geo(o).a >= MIN), w = dirty().length;
      h = `<div class="jr jm"><h3>除地 ${g.length}か所</h3><div class="jn">${fmH(total(g))}</div></div><button class="jg" data-a="add">+ 除地を記録する</button>
        <div class="jr"><button data-a="list">一覧・直す</button><button data-a="send">事務所へ送る</button></div><p class="jq">${busy ? "送っています…" : !recs.length ? "" : w ? "まだ送っていない記録があります" : "すべて送りました"}</p><button data-a="quit">地図に戻る</button>`;
    } else if (m === "pick") h = "<h3>どうやって記録しますか?</h3>" + big("k1", "a", "囲む", "ボサなど。写真の上で角を押す") + big("k2", "b", "作業道", "真ん中の線を押して、幅を選ぶ") + big("k3", "c", "歩いて囲む", "写真で見えにくいときに") + '<button data-a="home">やめる</button>';
    else if (m === "draw") h = `<h3>${cur.w ? "道の真ん中を、順に押してください" : cur.a ? (walking ? "まわりを歩いて、1周してください" : cur.p.length ? "形を確かめてください" : "まわりを歩いて囲みます") : "まわりの角を、順に押してください"}</h3>` +
      (cur.w ? `<div class="jc5">${[2, 2.5, 3, 3.5, 4].map(w => `<button data-w="${w}" class="${w === cur.w ? "on" : ""}">${w}m</button>`).join("")}</div>` : "") + '<div class="jn" id="jcA"></div><div class="jx" id="jcX"></div>' +
      (cur.a && (walking || !cur.p.length) ? `<button class="jd" data-a="walk">${walking ? "1周した" : "歩き始める"}</button><p class="jq" id="jcG">携帯のGPSは数m以上ずれることがあります。画面は消さないでください。</p>` : '<p class="jq">丸は、指でつまんで動かせます。</p>') +
      `<div class="jr"><button data-a="home">やめる</button>${walking ? "" : '<button id="jcBk" data-a="back">1つ戻す</button>'}<button class="jg" id="jcOk" data-a="ok">できた</button></div>`;
    else if (m === "kind") h = '<h3>ここは何ですか?</h3><div class="jr">' + ["ボサ", "岩・がけ", "その他"].map(k => `<button class="jd" data-k="${k}">${k}</button>`).join("") + '</div><button data-a="redo">形を直す</button>';
    else if (m === "list") h = "<h3>記録した除地</h3>" + (recs.map((o, i) => { const a = geo(o).a, d = new Date(o.t); return `<div class="ji"><div>${esc(titleOf(o))}<br><b>${fmA(a)}</b>${a < MIN ? ' <span class="jx">対象外</span>' : ""}<br><small>${d.getMonth() + 1}/${d.getDate()} ${esc(o.s || "")}</small></div><button data-e="${i}">直す</button><button data-d="${i}">削除</button></div>`; }).reverse().join("") || '<p class="jq">まだありません。</p>') + '<button data-a="home">閉じる</button>';
    el.innerHTML = h; el.scrollTop = 0; el.classList.toggle("hidden", !m); document.body.classList.toggle("jcon", !!m);
    map.getCanvas().style.cursor = m === "draw" ? "crosshair" : ""; draw();
  }
  if (window.ResizeObserver) new ResizeObserver(() => document.body.style.setProperty("--jh", el.offsetHeight + "px")).observe(el);
  function say(t, undo) {
    toast.innerHTML = "<span></span>" + (undo ? "<button>元に戻す</button>" : ""); toast.firstChild.textContent = t;
    if (undo) toast.lastChild.onclick = () => { undo(); toast.classList.add("hidden"); };
    toast.classList.remove("hidden"); clearTimeout(msgT); msgT = setTimeout(() => toast.classList.add("hidden"), 6000);
  }
  function store() { try { localStorage.setItem("fw-jochi", JSON.stringify(recs)); return true; } catch (e) { alert("端末に保存できませんでした(空き容量が足りません)"); return false; } }
  const draft = () => ls.set("fw-jochi-cur", cur);
  function begin(o) { cur = Object.assign({ id: "j" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), p: [] }, o); draft(); go("draw"); }
  function drop() { cur = null; draft(); walkOff(); }
  function walkOff() { walking = false; try { if (wake) wake.release(); } catch (e) {} wake = null; }
  async function awake() { try { if (navigator.wakeLock) wake = await navigator.wakeLock.request("screen"); } catch (e) {} }
  document.addEventListener("visibilitychange", () => { if (!document.hidden && walking) awake(); });
  function save(k) {
    const o = { id: cur.id, k, p: cur.p, t: Date.now(), s: siteOf(cur) }; if (cur.w) o.w = cur.w;
    const i = recs.findIndex(x => x.id === o.id), before = recs.slice(); if (i >= 0) recs[i] = o; else recs.push(o);
    if (!store()) { recs = before; return; }
    lastEdit = Date.now(); drop(); go("home"); say(titleOf(o) + " " + fmA(geo(o).a) + " を記録しました");
  }
  function siteOf(o) { const n = o.p.length, c = o.p.reduce((s, q) => [s[0] + q[0] / n, s[1] + q[1] / n], [0, 0]); return (window.FWAreaAt && FWAreaAt(c[0], c[1])) || ""; }

  el.onclick = e => {
    const b = e.target.closest("button"); if (!b || b.disabled) return; const a = b.dataset.a, d = b.dataset; toast.classList.add("hidden");
    if (a === "quit") go(""); else if (a === "add") go("pick"); else if (a === "list") go("list"); else if (a === "home") { drop(); go("home"); } else if (a === "send") sendAll(true);
    else if (a === "k1") begin({}); else if (a === "k2") begin({ w: 3 }); else if (a === "k3") begin({ a: 1 });
    else if (a === "back") { cur.p.pop(); draft(); if (cur.a && !cur.p.length) go("draw"); else draw(); }
    else if (a === "redo") go("draw");
    else if (a === "ok") { if (cur.w) save("作業道"); else if (cur.k) save(cur.k); else go("kind"); }
    else if (a === "walk") {
      if (walking) { walkOff(); cur.p = thin(cur.p, 0.3); if (cur.p.length < 3) { cur.p = []; say("GPSの記録が足りませんでした。もう一度歩いてください"); } draft(); go("draw"); }
      else { walking = true; awake(); if (watchId == null) startLoc(); follow = true; $("locBtn").classList.add("on"); go("draw"); }
    } else if (d.w) { cur.w = +d.w; draft(); go("draw"); } else if (d.k) save(d.k);
    else if (d.e) { cur = JSON.parse(JSON.stringify(recs[+d.e])); draft(); go("draw"); zoomTo(cur); }
    else if (d.d) { const i = +d.d, o = recs[i]; recs.splice(i, 1); store(); lastEdit = Date.now(); go("list"); say("削除しました", () => { recs.splice(i, 0, o); store(); lastEdit = Date.now(); if (mode === "list" || mode === "home") go(mode); else draw(); }); }
  };
  function zoomTo(o) { const b = new maplibregl.LngLatBounds(); o.p.forEach(q => b.extend(q)); map.fitBounds(b, { padding: WIDE.matches ? { top: 90, left: 430, right: 100, bottom: 60 } : { top: 90, left: 60, right: 60, bottom: el.offsetHeight + 50 }, maxZoom: 20, duration: 500 }); }

  /* ---- 指の操作 ---- */
  const near = (pt, r) => { let b = r, k = -1; cur.p.forEach((q, i) => { const s = map.project(q), d = Math.hypot(s.x - pt.x, s.y - pt.y); if (d < b) { b = d; k = i; } }); return k; };
  const drawing = () => mode === "draw" && cur && !walking;
  map.on("click", e => { if (!drawing() || (cur.a && !cur.p.length) || near(e.point, 16) >= 0) return; cur.p.push([+e.lngLat.lng.toFixed(8), +e.lngLat.lat.toFixed(8)]); draft(); draw(); });
  const down = e => { if (!drawing() || (e.points && e.points.length > 1)) { grab = -1; return; } grab = near(e.point, 26); if (grab >= 0) { const s = map.project(cur.p[grab]); off = [s.x - e.point.x, s.y - e.point.y]; e.preventDefault(); } };
  const move = e => { if (grab < 0) return; if (e.points && e.points.length > 1) { grab = -1; return; } const q = map.unproject([e.point.x + off[0], e.point.y + off[1]]); cur.p[grab] = [+q.lng.toFixed(8), +q.lat.toFixed(8)]; draw(); };
  const up = () => { if (grab >= 0) { grab = -1; draft(); } };
  map.on("mousedown", down); map.on("touchstart", down); map.on("mousemove", move); map.on("touchmove", move); map.on("mouseup", up); map.on("touchend", up); map.on("touchcancel", up);
  function pos(ps) {   // 現在地が変わるたびに呼ばれる
    if (!walking) return; const c = ps.coords, g = $("jcG"), ok = c.accuracy <= 15;
    if (g) g.textContent = "GPS誤差 ±" + Math.round(c.accuracy) + "m" + (ok ? "" : "(大きいので記録を待っています)") + "。画面は消さないでください。";
    if (!ok) return; const q = [+c.longitude.toFixed(8), +c.latitude.toFixed(8)], l = cur.p[cur.p.length - 1];
    if (l) { const s = frame([l]).to(q); if (Math.hypot(s[0], s[1]) < 2) return; }
    cur.p.push(q); draft(); draw();
  }

  /* ---- 事務所へ送る(施業地ごとに1つのKMZ。QGISでそのまま開ける) ---- */
  const groups = () => { const g = {}; for (const o of recs) (g[o.s || ""] = g[o.s || ""] || []).push(o); return g; };
  const sig = l => l.map(o => o.id + ":" + o.t).sort().join(",");
  const dirty = () => { const g = groups(); return Object.keys(g).filter(s => sent[s] !== sig(g[s])); };
  function kml(site, list) {
    const x = s => esc(s), D = t => { const d = new Date(t), p = FWKmz.p2; return d.getFullYear() + "/" + p(d.getMonth() + 1) + "/" + p(d.getDate()); };
    const ring = r => r.map(q => q[0] + "," + q[1] + ",0").join(" ");
    const pm = (o, n) => geo(o).m.map(pg => { const f = frame(pg[0]), a = multiA([pg.map(r => r.map(f.to))]);
      return `<Placemark><name>${n} ${x(titleOf(o))}</name><styleUrl>#j</styleUrl><ExtendedData>` + [["番号", n], ["種類", o.k], ["幅m", o.w || ""], ["面積m2", a.toFixed(1)], ["面積ha", (a / 1e4).toFixed(4)], ["記録日", D(o.t)], ["施業地", site]].map(([k, v]) => `<Data name="${k}"><value>${x(v)}</value></Data>`).join("") +
        `</ExtendedData><Polygon><tessellate>1</tessellate><outerBoundaryIs><LinearRing><coordinates>${ring(pg[0])}</coordinates></LinearRing></outerBoundaryIs>${pg.slice(1).map(r => `<innerBoundaryIs><LinearRing><coordinates>${ring(r)}</coordinates></LinearRing></innerBoundaryIs>`).join("")}</Polygon></Placemark>`; }).join("\n");
    const A = list.filter(o => geo(o).a >= MIN), B = list.filter(o => geo(o).a < MIN); let n = 0;
    const fo = (t, l) => l.length ? `<Folder><name>${t}</name>\n${l.map(o => pm(o, ++n)).join("\n")}\n</Folder>\n` : "";
    return `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>除地 ${x(site)}</name>\n<Style id="j"><LineStyle><color>ff3d4aff</color><width>2</width></LineStyle><PolyStyle><color>663d4aff</color></PolyStyle></Style>\n${fo("除地", A)}${fo("対象外(100m2未満)", B)}</Document></kml>`;
  }
  const b64 = bl => new Promise((ok, ng) => { const f = new FileReader(); f.onload = () => ok(String(f.result).split(",")[1]); f.onerror = ng; f.readAsDataURL(bl); });
  async function sendAll(hand) {
    if (busy) return; const todo = dirty();
    if (!todo.length) { if (hand) say(recs.length ? "すべて送ってあります" : "まだ除地がありません"); return; }
    if (!navigator.onLine) { if (hand) say("圏外です。電波のある所で、自動で送ります"); return; }
    busy = true; if (mode === "home") go("home"); let n = 0, er = "";
    try {
      const g = groups(), d = new Date(), p = FWKmz.p2, st = d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + "-" + p(d.getHours()) + p(d.getMinutes());
      for (const s of todo) {
        const k = sig(g[s]), blob = FWKmz.zip([{ name: "doc.kml", data: new TextEncoder().encode(kml(s, g[s])) }]);
        const j = await FWRindo.ask({ a: "put", fname: st, label: "除地" + (s ? "_" + s : ""), data: await b64(blob) });
        if (!j.ok) { er = j.msg || "送れませんでした"; break; }
        sent[s] = k; n += g[s].length; ls.set("fw-jochi-sent", sent);
      }
    } catch (e) { er = "送れませんでした。電波のある所で、もう一度送ります"; }
    busy = false; if (mode === "home") go("home");
    if (er) { if (hand) say(er); } else if (hand || mode) say("事務所へ送りました(" + n + "件)");
  }
  setInterval(() => { if (member() && !cur && Date.now() - Math.max(lastEdit, ...recs.map(o => o.t)) > WAIT) sendAll(false); }, 60e3);   // 最後の記録から10分たったら自動で送る

  /* ---- 入口 ---- */
  const btn = $("jcBtn"), open = () => { if (!member()) return; if (window.FWMeasure && FWMeasure.on()) $("measEnd").click(); closeSheet(); $("menu").classList.add("hidden"); go(cur ? "draw" : "home"); if (cur && cur.p.length) { zoomTo(cur); say("途中の記録を開きました"); } };
  btn.onclick = open; $("jcOpen").onclick = open;
  let was = null; const see = () => { const m = member(); if (m === was) return; was = m; btn.classList.toggle("hidden", !m); if (!m && mode) go(""); draw(); };
  const mOn = FWMeasure.on; FWMeasure.on = () => mOn() || !!mode;   // 記録中は、筆や林道の情報を開かない
  const iv = setInterval(() => { if (!layers()) return; clearInterval(iv); was = null; see(); setInterval(see, 1500); }, 300);
  window.FWJochi = { pos, on: () => !!mode, kml: (s) => kml(s, groups()[s] || []), list: () => recs.map(o => ({ k: o.k, a: geo(o).a, s: o.s })) };
})();
