"use strict";
const VERSION = "v0.52";
const $ = id => document.getElementById(id);
const ls = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
};
if ($("titleVer")) $("titleVer").textContent = VERSION;
$("ver").textContent = "フォレストウォーカー " + VERSION + "  /  地図:国土地理院・愛媛県";

/* ---------- 基本設定 ---------- */
const GSI = "https://cyberjapandata.gsi.go.jp/xyz/";
const BASES = {
  std:   { url: GSI + "std/{z}/{x}/{y}.png",           max: 18 },
  photo: { url: GSI + "seamlessphoto/{z}/{x}/{y}.jpg", max: 18 },
  cs:    { url: "https://rinya-ehime.geospatial.jp/tile/rinya/2024/csmap_Ehime/{z}/{x}/{y}.png", max: 18, tms: true, mb: 0.19 },   // 愛媛県 林野 微地形図(CS立体図)
  ls:    { url: "https://rinya-ehime.geospatial.jp/tile/rinya/2024/ls_standtype_Ehime/{z}/{x}/{y}.png", max: 18, tms: true, mb: 0.19 },   // 愛媛県 林野 レーザー林相図
  sp:    { url: "https://rinya-ehime.geospatial.jp/tile/rinya/2024/tree_species_Ehime/{z}/{x}/{y}.png", max: 18, tms: true, mb: 0.03 }   // 愛媛県 樹種界区分図(標準地図の上に重ねる)
};
let base = ls.get("fw-base", "std");
if (!BASES[base]) base = "std";
let fudeColor = ls.get("fw-fudecolor", "#ff5a3c");
let showFude = ls.get("fw-showfude", true);
let showMemo = ls.get("fw-showmemo", true);

function baseSrc(k) {
  const att = k === "cs" ? "愛媛県 微地形図(CS立体図)" : k === "ls" ? "愛媛県 レーザー林相図" : k === "sp" ? "愛媛県森林資源データ(2018年計測)" : "<a href='https://maps.gsi.go.jp/development/ichiran.html' target='_blank'>国土地理院</a>";
  return Object.assign({ type: "raster", tiles: [BASES[k].url], tileSize: 256, maxzoom: BASES[k].max, attribution: att }, BASES[k].tms ? { scheme: "tms" } : {});
}
// 背景の地図は「いま使っているもの」だけを持つ(切り替えたら古いものは捨ててメモリを空ける)
// 「樹種」は、下に標準地図を敷いて、色を半分すかして重ねる
const baseParts = k => k === "sp" ? [["b-sp0", "std", {}], ["b-sp", "sp", { "raster-opacity": 0.6, "raster-resampling": "nearest" }]] : [["b-" + k, k, {}]];
const style = { version: 8, sources: {}, layers: [] };
for (const [id, k, paint] of baseParts(base)) { style.sources[id] = baseSrc(k); style.layers.push({ id, type: "raster", source: id, paint }); }

const protocol = new pmtiles.Protocol();
maplibregl.addProtocol("pmtiles", protocol.tile);

const last = ls.get("fw-view", { c: [132.9, 33.65], z: 11 });
const map = new maplibregl.Map({
  container: "map", style, center: last.c, zoom: last.z, maxZoom: 21, minZoom: 5,
  attributionControl: { compact: true }, dragRotate: true, pitchWithRotate: true, maxPitch: 80, touchPitch: true,
  pixelRatio: Math.min(window.devicePixelRatio || 1, 2), maxTileCacheSize: 30, fadeDuration: 100, refreshExpiredTiles: false
});
map.touchZoomRotate.enableRotation();

/* ---------- 市町データ ---------- */
let MUNIS = [];
const added = {};   // code -> true
const absUrl = f => new URL("tiles/" + f, location.href).href;
function fillLayerIds() { return Object.keys(added).map(c => "fill-" + c); }

function addMuni(m) {
  const id = m.code;
  if (added[id]) return;
  added[id] = true;
  map.addSource("s-" + id, { type: "vector", url: "pmtiles://" + absUrl(m.file), minzoom: 10, maxzoom: 15 });
  const vis = showFude ? "visible" : "none";
  map.addLayer({ id: "fill-" + id, type: "fill", source: "s-" + id, "source-layer": "fude", minzoom: 13,
    layout: { visibility: vis }, paint: { "fill-color": "#000", "fill-opacity": 0.001 } });
  map.addLayer({ id: "line-" + id, type: "line", source: "s-" + id, "source-layer": "fude", minzoom: 13,
    layout: { visibility: vis, "line-join": "round" },
    paint: { "line-color": fudeColor, "line-opacity": ["interpolate", ["linear"], ["zoom"], 13, 0.45, 16, 0.95],
      "line-width": ["interpolate", ["linear"], ["zoom"], 13, 0.3, 16, 1.2, 19, 2.6] } });
  map.addLayer({ id: "sel-" + id, type: "line", source: "s-" + id, "source-layer": "fude", minzoom: 13,
    filter: selFilter(id), layout: { visibility: vis, "line-join": "round" },
    paint: { "line-color": "#ff2d2d", "line-width": 4 } });
}
function ensureMunis() {
  if (!MUNIS.length || map.getZoom() < 10) return;
  const b = map.getBounds();
  const w = b.getWest(), s = b.getSouth(), e = b.getEast(), n = b.getNorth();
  for (const m of MUNIS) {
    const [mw, ms, me, mn] = m.bbox;
    if (mw < e && me > w && ms < n && mn > s) addMuni(m);
  }
}

/* 境界データの読み込みに失敗したら(電波が弱い・公開し直した直後など)、間をあけて自動で読み直す */
const muniTry = {}, muniTm = {};   // code -> 失敗した回数 / 予約
function retryMuni(code, now) {
  if (muniTm[code]) { if (!now) return; clearTimeout(muniTm[code]); }
  const n = muniTry[code] = (muniTry[code] || 0) + 1;
  if (n > 1) setStatus("境界を読み込めません。自動でやり直しています…", 5000);
  muniTm[code] = setTimeout(() => {
    muniTm[code] = null;
    const m = MUNIS.find(q => q.code === code); if (!m || !added[code]) return;
    if (kmlBusy) { retryMuni(code); return; }
    for (const l of ["fill-", "line-", "sel-"]) if (map.getLayer(l + code)) map.removeLayer(l + code);
    if (map.getSource("s-" + code)) map.removeSource("s-" + code);
    const src = new pmtiles.FetchSource(absUrl(m.file)); src.mustReload = true;   // 端末に残った古い断片を使わない
    protocol.add(new pmtiles.PMTiles(src));
    delete added[code]; ensureMunis();
    if (window.fwAreasTop) fwAreasTop();
  }, now ? 0 : Math.min(1000 * 2 ** (n - 1), 30000));
}
map.on("error", e => {
  const id = String(e.sourceId || ""); if (!id.startsWith("s-")) return;
  if (e.error && e.error.name === "AbortError") return;
  retryMuni(id.slice(2));
});
map.on("sourcedata", e => { const id = String(e.sourceId || ""); if (id.startsWith("s-") && e.tile && e.tile.state === "loaded") muniTry[id.slice(2)] = 0; });
window.addEventListener("online", () => { for (const c in muniTm) if (muniTm[c]) retryMuni(c, true); });

/* ---------- 選択中の筆(長押しで複数) ---------- */
let sels = [];   // { p, ctr, code, geom, m:面積 }
const NOSEL = ["==", ["get", "c"], "\u0000"];
function parcelFilter(p) { return ["all", ...["c", "o", "k", "d"].map(n => ["==", ["coalesce", ["get", n], ""], p[n] || ""])]; }
function selFilter(code) {
  const a = sels.filter(t => t.code === code);
  return a.length ? ["any", ...a.map(t => parcelFilter(t.p))] : NOSEL;
}
function applySel() { if (window.FWRindo) FWRindo.clear(); if (window.FWYama) FWYama.clear(); for (const c in added) if (map.getLayer("sel-" + c)) map.setFilter("sel-" + c, selFilter(c)); }
const selKey = t => [t.code, t.p.o, t.p.d, t.p.k, t.p.c].map(v => v || "").join("|");
const placeOf = p => [p.o, p.d, p.k].filter(Boolean).join(" ");
const parcelName = p => (placeOf(p) + " " + (p.c || "")).trim();

function geomCenter(g) {
  let w = 180, s = 90, e = -180, n = -90;
  const rings = g.type === "Polygon" ? [g.coordinates[0]] : g.type === "MultiPolygon" ? g.coordinates.map(p => p[0]) : [];
  for (const r of rings) for (const p of r) { if (p[0] < w) w = p[0]; if (p[0] > e) e = p[0]; if (p[1] < s) s = p[1]; if (p[1] > n) n = p[1]; }
  return [(w + e) / 2, (s + n) / 2];
}
function dist(a, b) {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (b[1] - a[1]) * rad, dLng = (b[0] - a[0]) * rad;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}
function fmtDist(m) { return m < 1000 ? Math.round(m) + " m" : (m / 1000).toFixed(2) + " km"; }
function esc(s) { return String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }

const toSel = f => ({ p: f.properties, ctr: geomCenter(f.geometry), code: String(f.source || "").replace(/^s-/, ""), geom: f.geometry });
function showParcel(f) { const t = toSel(f); showParcelInfo(t.p, t.ctr, t.code, t.geom); }
function fmtArea(m) {
  if (!m) return "1 ㎡未満";
  const t = Math.round(m).toLocaleString("ja-JP") + " ㎡";
  return m >= 1000 ? t + "(" + (m / 10000).toFixed(m >= 100000 ? 2 : 3) + " ha)" : t;
}
let areaTok = 0;
// 面積(㎡)。データがなければ null。通信できないときは例外
async function findArea(t) {
  const p = t.p, idx = await loadIdx(t.code); let best = -1, bd = 1e9, ba = null;
  for (const a of idx) {
    if (a.o !== (p.o || "") || (a.d || "") !== (p.d || "") || (a.k || "") !== (p.k || "") || !a.m) continue;
    for (let i = 0; i < a.c.length; i++) if (a.c[i] === p.c) { const d = (a.x[i] - t.ctr[0]) ** 2 + (a.y[i] - t.ctr[1]) ** 2; if (d < bd) { bd = d; best = i; ba = a; } }
  }
  return ba ? ba.m[best] : null;
}
async function areaOf(t) {
  if (t.m === undefined) { try { t.m = await findArea(t); } catch (e) { return null; } }
  return t.m;
}
async function showArea(t, tok) {
  let txt = "不明";
  try { if (t.m === undefined) t.m = await findArea(t); txt = t.m === null ? "不明(データなし)" : fmtArea(t.m); }
  catch (e) { txt = "不明(通信できません)"; }
  if (tok === areaTok && $("pArea")) { $("pArea").textContent = txt; const n = $("pAreaNote"); if (n && txt.indexOf("不明") !== 0) n.classList.remove("hidden"); }
}
/* 長押しした場所: 現在地からの直線距離と、Googleマップ(表示・ナビ) */
let goPt = null, goMark = null;
function setGo(pt) {
  goPt = pt; if (goMark) { goMark.remove(); goMark = null; }
  if (!pt) return;
  const el = document.createElement("div"); el.className = "gopin";
  el.innerHTML = '<svg viewBox="0 0 24 32" width="30" height="40"><path d="M12 1C5.9 1 1 5.9 1 12c0 8 11 19 11 19s11-11 11-19C23 5.9 18.1 1 12 1z" fill="#d61a1a" stroke="#fff" stroke-width="1.5"/><circle cx="12" cy="12" r="4" fill="#fff"/></svg>';
  goMark = new maplibregl.Marker({ element: el, anchor: "bottom" }).setLngLat(pt).addTo(map);
}
function goHtml() {
  if (!goPt) return "";
  const q = goPt[1].toFixed(6) + "," + goPt[0].toFixed(6), u = "https://www.google.com/maps/";
  return `<div class="act gobox"><a class="alt" target="_blank" rel="noopener" href="${u}dir/?api=1&destination=${q}&travelmode=driving">ここへの経路・ナビ</a><a target="_blank" rel="noopener" href="${u}search/?api=1&query=${q}">Googleマップで表示</a></div>`;
}
const goRow = () => goPt ? `<b>ここまで</b><span id="goDist">…</span>` : "";
function goDist() {
  const pt = goPt; if (!pt || !$("goDist")) return;
  const put = me => { if (goPt === pt && $("goDist")) $("goDist").textContent = me ? "直線で " + fmtDist(dist(me, pt)) : "(現在地が分かりません)"; };
  if (myPos) { put(myPos); return; }
  if (!navigator.geolocation) { put(null); return; }
  navigator.geolocation.getCurrentPosition(r => put([r.coords.longitude, r.coords.latitude]), () => put(null), { enableHighAccuracy: true, maximumAge: 60000, timeout: 15000 });
}
function showPoint() {   // 筆のない場所の長押し
  sels = []; applySel(); ++areaTok;
  $("sheetBody").innerHTML = `<h2>長押しした場所</h2>${goHtml()}<div class="kv">${goRow()}<b>座標</b><span>${goPt[1].toFixed(6)}, ${goPt[0].toFixed(6)}</span></div>`;
  $("sheet").classList.remove("hidden"); goDist();
}
/* 樹種の割合: 愛媛県の樹種界区分図(色分けの画像)を、筆の形の中だけ数える */
const SPECIES = [["スギ", "3,191,0"], ["ヒノキ", "226,64,255"], ["マツ", "0,168,151"], ["ほかの針葉樹", "212,120,0"], ["広葉樹", "0,112,255"],
  ["タケ", "128,172,255"], ["伐採跡地", "191,175,0"], ["崩壊地", "255,0,0"], ["採石・採土地", "255,255,0"]];
const SP_NAME = Object.fromEntries(SPECIES.map(s => [s[1], s[0]]));
async function speciesOf(t) {   // { a: {樹種: ㎡}, part: 画面の外にはみ出した筆 }
  if (t.sp) return t.sp;
  const own = () => { let ps = t.code && map.getSource("s-" + t.code) ? parcelPieces(t.p, t.code) : []; if (!ps.length && t.geom) ps = t.geom.type === "Polygon" ? [t.geom.coordinates] : t.geom.type === "MultiPolygon" ? t.geom.coordinates : []; return ps; };
  let ps = own();
  if (!ps.length) { await new Promise(r => { const tm = setTimeout(r, 5000); map.once("idle", () => { clearTimeout(tm); r(); }); }); ps = own(); }
  if (!ps.length) return null;
  const [[w, s], [e, n]] = piecesBox(ps); let z = 17, x0, x1, y0, y1;
  for (; ; z--) { x0 = lon2x(w, z); x1 = lon2x(e, z); y0 = lat2y(n, z); y1 = lat2y(s, z); if (z <= 11 || (x1 - x0 + 1) * (y1 - y0 + 1) <= 9) break; }
  const W = (x1 - x0 + 1) * 256, H = (y1 - y0 + 1) * 256, N = 256 * 2 ** z;
  const cv = () => { const c = document.createElement("canvas"); c.width = W; c.height = H; return c.getContext("2d", { willReadFrequently: true }); };
  const ci = cv(), cm = cv(), jobs = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) jobs.push((async () => {
    const r = await fetch(BASES.sp.url.replace("{z}", z).replace("{x}", x).replace("{y}", 2 ** z - 1 - y));
    if (r.status === 403 || r.status === 404) return;   // 範囲の外は画像がない
    if (!r.ok) throw new Error("net");
    ci.drawImage(await createImageBitmap(await r.blob(), { colorSpaceConversion: "none", premultiplyAlpha: "none" }), (x - x0) * 256, (y - y0) * 256);
  })());
  await Promise.all(jobs);
  const px = q => { const f = q[1] * Math.PI / 180; return [(q[0] + 180) / 360 * N - x0 * 256, (1 - Math.log(Math.tan(f) + 1 / Math.cos(f)) / Math.PI) / 2 * N - y0 * 256]; };
  for (const pg of ps) { cm.beginPath(); for (const r of pg) { r.forEach((q, i) => { const v = px(q); i ? cm.lineTo(v[0], v[1]) : cm.moveTo(v[0], v[1]); }); cm.closePath(); } cm.fill("evenodd"); }
  const [cx, cy] = px([(w + e) / 2, (s + n) / 2]); cm.fillRect(Math.floor(cx), Math.floor(cy), 1, 1);   // とても小さい筆でも1点は数える
  const di = ci.getImageData(0, 0, W, H).data, dm = cm.getImageData(0, 0, W, H).data, u = (40075016.7 * Math.cos((s + n) / 2 * Math.PI / 180) / N) ** 2, o = {}; let sum = 0;
  for (let i = 3; i < dm.length; i += 4) if (dm[i] > 127) { const k = di[i] > 127 ? SP_NAME[di[i - 3] + "," + di[i - 2] + "," + di[i - 1]] || "その他" : "その他"; o[k] = (o[k] || 0) + u; sum += u; }
  const m = await areaOf(t), res = { a: o, part: !!m && m > 2000 && sum < m * 0.95 };
  if (!res.part) t.sp = res;
  return res;
}
function speciesText(rs) {
  const o = {}; let sum = 0, part = false;
  for (const r of rs) { if (!r) continue; part = part || r.part; for (const k in r.a) { o[k] = (o[k] || 0) + r.a[k]; sum += r.a[k]; } }
  if (!sum) return "不明";
  if (Object.keys(o).every(k => k === "その他")) return "樹種のデータなし";
  const l = Object.entries(o).map(([k, v]) => [k, Math.round(v / sum * 100)]).filter(v => v[1] > 0).sort((p, q) => q[1] - p[1]);
  return l.map(v => v[0] + " " + v[1] + "%").join("、") + (part ? "(画面に出ている部分)" : "");
}
async function showSpecies(items, tok) {
  let txt; try { txt = speciesText(await Promise.all(items.map(speciesOf))); } catch (e) { txt = "不明(通信できません)"; }
  if (tok === areaTok && $("pSp")) $("pSp").textContent = txt;
}
const SP_ROW = '<b>樹種の目安</b><span id="pSp">計算中…</span>';
const SP_NOTE = '<div class="note">樹種は、愛媛県森林資源データ(2018年計測)を加工した目安です。その後の伐採・植林は入っていません。</div>';
// 長押し: 選択に加える。選択済みの筆なら外す
function toggleParcel(f) {
  const t = toSel(f), i = sels.findIndex(q => selKey(q) === selKey(t));
  if (i >= 0) sels.splice(i, 1); else sels.push(t);
  showSels();
}
function showSels() {
  if (!sels.length) { closeSheet(); return; }
  if (sels.length === 1) { const t = sels[0]; showParcelInfo(t.p, t.ctr, t.code, t.geom, true); return; }
  applySel();
  $("sheetBody").innerHTML = `<h2>${sels.length}筆を選択中</h2><div class="sub">長押しで追加・取り消し</div>${goHtml()}
    <div class="kv">${goRow()}<b>合計面積</b><span id="mTotal">計算中…</span>${SP_ROW}</div>
    <div class="msel">${sels.map((t, i) => `<div class="mrow"><span>${esc(parcelName(t.p))}</span><small id="mA${i}">計算中…</small><button data-i="${i}" aria-label="選択から外す">×</button></div>`).join("")}</div>
    <div class="note">面積は、地図の図形から計算した参考値です。登記簿の面積とは異なることがあります。</div>${SP_NOTE}
    <div class="act"><button id="actCopy">地番をコピー</button></div>
    <div class="act"><button class="alt" id="actKml">KMLで保存</button><button class="alt" id="actKmlTx">KMLを転送</button></div>`;
  $("sheet").classList.remove("hidden");
  const items = sels.slice();
  $("sheetBody").querySelectorAll(".mrow button").forEach(b => b.onclick = () => { sels.splice(+b.dataset.i, 1); showSels(); });
  $("actCopy").onclick = () => copyText(items.map(t => parcelName(t.p)).join("\n"), $("actCopy"));
  $("actKml").onclick = () => saveParcelKml(items);
  $("actKmlTx").onclick = () => transferParcelKml(items);
  const list = $("sheetBody").querySelector(".msel"); list.scrollTop = list.scrollHeight;
  showTotal(items, ++areaTok); showSpecies(items, areaTok); goDist();
}
function totalText(ms) {
  const ok = ms.filter(m => m !== null), ng = ms.length - ok.length;
  if (!ok.length) return "不明";
  return fmtArea(ok.reduce((a, b) => a + b, 0)) + (ng ? " + 面積不明" + ng + "筆" : "");
}
async function showTotal(items, tok) {
  const ms = await Promise.all(items.map(areaOf));
  if (tok !== areaTok || !$("mTotal")) return;
  ms.forEach((m, i) => { $("mA" + i).textContent = m === null ? "不明" : fmtArea(m); });
  $("mTotal").textContent = totalText(ms);
}
function showParcelInfo(p, ctr, code, geom, keep) {
  if (!keep) setGo(null);
  const t = { p, ctr, code, geom };
  sels = [t];
  applySel();
  const place = placeOf(p);
  let rows = `<div class="kv">`;
  if (goPt) rows += goRow();   // 長押しのときは、見出しと同じ大字・地番を省いて、地図を広く残す
  else {
    rows += `<b>大字</b><span>${esc(p.o || "-")}</span>`;
    if (p.d) rows += `<b>丁目</b><span>${esc(p.d)}</span>`;
    if (p.k) rows += `<b>小字</b><span>${esc(p.k)}</span>`;
    rows += `<b>地番</b><span>${esc(p.c || "-")}</span>`;
  }
  if (p.a) rows += `<b>精度区分</b><span>${esc(p.a)}</span>`;
  if (code) rows += `<b>面積</b><span id="pArea">計算中…</span>${SP_ROW}`;
  if (myPos && !goPt) rows += `<b>現在地から</b><span>${fmtDist(dist(myPos, ctr))}</span>`;
  rows += `<b>座標</b><span>${ctr[1].toFixed(6)}, ${ctr[0].toFixed(6)}</span></div>`;
  $("sheetBody").innerHTML = `<h2>${esc(place)} ${esc(p.c || "")}</h2><div class="sub">筆の情報</div>${goHtml()}${rows}
    ${code ? '<div class="note hidden" id="pAreaNote">面積は、地図の図形から計算した参考値です。登記簿の面積とは異なることがあります。</div>' + SP_NOTE : ""}
    <div class="act"><button class="alt" id="actMemo">この筆にメモ</button><button id="actCopy">地番をコピー</button></div>
    <div class="act"><button class="alt" id="actKml">KMLで保存</button><button class="alt" id="actKmlTx">KMLを転送</button></div>
    <div class="note">別の筆を長押しすると、まとめて選べます。</div>`;
  $("sheet").classList.remove("hidden");
  $("actMemo").onclick = () => memoDialog(ctr[0], ctr[1], null, place + " " + (p.c || "") + "\n");
  $("actCopy").onclick = () => copyText(place + " " + (p.c || ""), $("actCopy"));
  $("actKml").onclick = () => saveParcelKml([t]);
  $("actKmlTx").onclick = () => transferParcelKml([t]);
  ++areaTok; if (code) { showArea(t, areaTok); showSpecies([t], areaTok); } goDist();
}

/* ---------- 筆をKMLで保存 ---------- */
function parcelPieces(p, code) {
  const f = parcelFilter(p);
  const out = [];
  for (const q of map.querySourceFeatures("s-" + code, { sourceLayer: "fude", filter: f })) {
    const g = q.geometry;
    if (g.type === "Polygon") out.push(g.coordinates); else if (g.type === "MultiPolygon") g.coordinates.forEach(c => out.push(c));
  }
  return out;
}
function piecesBox(ps) {
  let w = 180, s = 90, e = -180, n = -90;
  for (const pg of ps) for (const r of pg) for (const q of r) { if (q[0] < w) w = q[0]; if (q[0] > e) e = q[0]; if (q[1] < s) s = q[1]; if (q[1] > n) n = q[1]; }
  return [[w, s], [e, n]];
}
// 地図のタイルは境目で図形が切れているので、全部の断片を集めて1つにつなぐ
// (筆が画面からはみ出ているときは、その筆へ地図を動かして読み込む。元の位置へは buildParcelKml が戻す)
async function parcelGeom(t) {
  const { p, ctr, code, geom } = t;
  if (!code || !map.getSource("s-" + code)) return null;
  const inView = box => {
    const cv = map.getCanvas();
    return [box[0], box[1], [box[0][0], box[1][1]], [box[1][0], box[0][1]]].every(c => {
      const q = map.project(c); return q.x > 5 && q.y > 5 && q.x < cv.clientWidth - 5 && q.y < cv.clientHeight - 5;
    });
  };
  let ps = parcelPieces(p, code), fit = false, moved = false;
  for (let i = 0; i < 5; i++) {
    const box = ps.length ? piecesBox(ps) : null;
    if (box && inView(box) && (map.getZoom() >= 15 || fit) && (moved || map.isSourceLoaded("s-" + code))) {
      const u = polygonClipping.union(ps[0], ...ps.slice(1));
      return u.length ? { type: "MultiPolygon", coordinates: u } : null;
    }
    const cam = box || geom ? map.cameraForBounds(box || piecesBox(geom.type === "Polygon" ? [geom.coordinates] : geom.coordinates), { padding: 30, bearing: 0 }) : null;
    map.jumpTo({ center: cam ? cam.center : ctr, zoom: Math.min(cam ? cam.zoom : 16, 16.5), bearing: 0, pitch: 0 });
    fit = !!box; moved = true;
    await new Promise(res => { const tm = setTimeout(res, 6000); map.once("idle", () => { clearTimeout(tm); res(); }); map.triggerRepaint(); });
    ps = parcelPieces(p, code);
  }
  return null;
}
let kmlBusy = false;
async function buildParcelKml(items) {
  if (kmlBusy) return null;
  kmlBusy = true;
  setStatus("筆の形を集めています…", 0);
  const st = { center: map.getCenter(), zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() };
  const fw = follow; follow = false;   // 集めている間は、現在地への追従を止める
  const geoms = [], bad = [];
  try {
    for (const t of items) {
      let g = null; try { g = await parcelGeom(t); } catch (e) {}
      if (g) geoms.push(g); else bad.push(parcelName(t.p));
    }
  } finally { map.jumpTo(st); follow = fw; kmlBusy = false; }
  if (bad.length) { setStatus("形を取り出せませんでした: " + bad.join("、") + "。電波のある場所で、もう一度お試しください", 6000); return null; }
  const ms = await Promise.all(items.map(areaOf));
  const x = s => String(s).replace(/[<>&]/g, "");
  const ring = r => r.map(q => +q[0].toFixed(7) + "," + +q[1].toFixed(7) + ",0").join(" ");
  const poly = pg => "<Polygon><outerBoundaryIs><LinearRing><coordinates>" + ring(pg[0]) + "</coordinates></LinearRing></outerBoundaryIs>" +
    pg.slice(1).map(h => "<innerBoundaryIs><LinearRing><coordinates>" + ring(h) + "</coordinates></LinearRing></innerBoundaryIs>").join("") + "</Polygon>";
  const marks = items.map((t, i) => {
    const polys = geoms[i].coordinates, nm = parcelName(t.p);
    return "<Placemark><name>" + x(nm) + "</name><description>" + x("地番: " + nm + (ms[i] !== null ? "\n面積(参考値): " + fmtArea(ms[i]) : "")) +
      "</description><Style><LineStyle><color>ff2020e0</color><width>3</width></LineStyle><PolyStyle><color>332020e0</color></PolyStyle></Style>" +
      (polys.length === 1 ? poly(polys[0]) : "<MultiGeometry>" + polys.map(poly).join("") + "</MultiGeometry>") + "</Placemark>";
  }).join("\n");
  const first = parcelName(items[0].p), n = items.length;
  const name = n > 1 ? first + " ほか" + (n - 1) + "筆" : first;
  const head = n > 1 ? "<name>" + x(name) + "</name><description>" + x("合計面積(参考値): " + totalText(ms)) + "</description>" : "";
  const text = '<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document>' + head + marks + "</Document></kml>";
  const fname = (name.replace(/[\\/:*?"<>|\s]+/g, "_") || "fude") + ".kml";
  setStatus("", 0);
  return { name, fname, text };
}
function downloadKml(k) {
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([k.text], { type: "application/vnd.google-earth.kml+xml" }));
  a.download = k.fname; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
const isLineBrowser = () => / Line\//i.test(navigator.userAgent);
const kmlHasNative = fn => !!window.FWNative && typeof FWNative[fn] === "function";
// 古いアプリ版・LINEの中の画面では、ファイルを作れない
function kmlNoFile() {
  const inLine = isLineBrowser();
  openDlg(`<h3>この画面ではKMLファイルを送れません</h3><div class="note">${inLine ? "LINEの中の画面では、ファイルを保存できません。" : "お使いのアプリは、KMLファイルに対応する前の版です。アプリを新しい版に更新すると、ここから送れるようになります。"}<br>今すぐ必要なときは、携帯のChromeで、下のアドレスを開いてください。</div>
    <div class="act"><button class="alt" id="kmlUrl">アドレスをコピー</button><button id="kmlCl">閉じる</button></div>`);
  $("kmlUrl").onclick = () => copyText(location.origin + location.pathname, $("kmlUrl"));
  $("kmlCl").onclick = closeDlg;
}
// 「KMLで保存」: 端末の「ダウンロード」にKMLファイルを保存する
async function saveParcelKml(items) {
  const k = await buildParcelKml(items); if (!k) return;
  if (kmlHasNative("saveKml")) {
    let ok = false; try { ok = FWNative.saveKml(k.fname, k.text); } catch (e) {}
    setStatus(ok ? "KMLを「ダウンロード」フォルダに保存しました(" + k.fname + ")" : "KMLを保存できませんでした", 5000);
    return;
  }
  if (window.Capacitor || isLineBrowser()) { kmlNoFile(); return; }
  downloadKml(k);
  setStatus("KMLを「ダウンロード」に保存しました(" + k.fname + ")", 5000);
}
// 「KMLを転送」→「LINEで転送」: 文字ではなく、KMLファイルを送る
async function transferParcelKml(items) {
  const k = await buildParcelKml(items); if (!k) return;
  openDlg(`<h3>KMLを転送</h3><div class="note">「${esc(k.name)}」の境界を、KMLファイル(${esc(k.fname)})で送ります。</div>
    <div class="act"><button class="alt" id="kmlLine">LINEで転送</button><button id="kmlCl">閉じる</button></div>`);
  $("kmlCl").onclick = closeDlg;
  $("kmlLine").onclick = () => sendKmlToLine(k);
}
async function sendKmlToLine(k) {
  if (kmlHasNative("sendKmlLine")) {
    let ok = false; try { ok = FWNative.sendKmlLine(k.fname, k.text); } catch (e) {}
    if (ok) closeDlg(); else setStatus("KMLを送れませんでした", 4000);
    return;
  }
  if (window.Capacitor || isLineBrowser()) { kmlNoFile(); return; }
  // iPhoneのSafariなどは、KMLファイルをそのまま共有できる
  const file = new File([k.text], k.fname, { type: "application/vnd.google-earth.kml+xml" });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file] }); closeDlg(); return; }
    catch (e) { if (e && e.name === "AbortError") return; }
  }
  // AndroidのChromeは、KMLを直接LINEへ渡せないので、保存してからLINEで選んでもらう
  downloadKml(k);
  openDlg(`<h3>KMLファイルを保存しました</h3><div class="note">Chromeからは、KMLファイルをLINEへ直接渡せません。次の手順で送ってください。<br>1. 「LINEを開く」を押して、送る相手のトークを開く<br>2. 左下の「+」→「ファイル」を押す<br>3. 「ダウンロード」の中の <b>${esc(k.fname)}</b> を選んで送る</div>
    <div class="act"><button class="alt" id="kmlOpen">LINEを開く</button><button id="kmlCl">閉じる</button></div>`);
  $("kmlOpen").onclick = () => { location.href = "https://line.me/R/nv/chat"; };
  $("kmlCl").onclick = closeDlg;
}
function closeSheet() { $("sheet").classList.add("hidden"); setGo(null); sels = []; applySel(); }
$("sheetClose").onclick = closeSheet;

/* 長押し(指・マウスとも0.5秒)で、筆を選択に加える */
let lpFired = false;
(() => {
  const el = map.getCanvasContainer(); let tm = null, x0 = 0, y0 = 0; const ids = new Set();
  const stop = () => { clearTimeout(tm); tm = null; };
  el.addEventListener("pointerdown", e => {
    if (e.isPrimary) ids.clear();
    ids.add(e.pointerId); stop(); lpFired = false;
    if (ids.size > 1 || e.button !== 0 || (e.target.closest && e.target.closest(".maplibregl-marker"))) return;
    x0 = e.clientX; y0 = e.clientY;
    tm = setTimeout(() => {
      tm = null;
      if (kmlBusy || (window.FWMeasure && FWMeasure.on())) return;
      const lay = fillLayerIds().filter(i => map.getLayer(i)), r = map.getCanvas().getBoundingClientRect(), q = [x0 - r.left, y0 - r.top];
      const fs = lay.length ? map.queryRenderedFeatures(q, { layers: lay }) : [], ll = map.unproject(q);
      lpFired = true;
      try { navigator.vibrate && navigator.vibrate(30); } catch (err) {}
      setGo([ll.lng, ll.lat]);
      if (fs.length) toggleParcel(fs[0]); else showPoint();
    }, 500);
  }, true);
  window.addEventListener("pointermove", e => { if (tm && Math.hypot(e.clientX - x0, e.clientY - y0) > 10) stop(); }, true);
  for (const n of ["pointerup", "pointercancel"]) window.addEventListener(n, e => { ids.delete(e.pointerId); stop(); }, true);
  el.addEventListener("contextmenu", e => e.preventDefault());
})();

// パソコンなど横に広い画面では、情報は左の窓に出る。押した場所が窓の下に隠れるときだけ、地図を右へずらす
const WIDE = matchMedia("(min-width:800px)");
map.on("click", e => {
  const x = e.point.x; if (!WIDE.matches) return;
  setTimeout(() => {
    if ($("sheet").classList.contains("hidden")) return;
    $("menu").classList.add("hidden");   // 情報の窓とメニューは同じ場所なので、情報を出すときはメニューを閉じる
    if (x <= 400) map.panBy([x - 520, 0], { duration: 350 });
  }, 30);
});
map.on("click", e => {
  if (lpFired) { lpFired = false; return; }   // 長押しの指を離したときのクリックは無視
  if (kmlBusy || (window.FWMeasure && FWMeasure.on())) return;
  if (window.FWRindo && FWRindo.hit(e.point)) return;
  if (window.FWYama && FWYama.hit(e.point)) return;
  const ids = fillLayerIds();
  if (!ids.length) return;
  const fs = map.queryRenderedFeatures(e.point, { layers: ids });
  if (fs.length) showParcel(fs[0]); else closeSheet();
});

async function copyText(t, btn) {
  try { await navigator.clipboard.writeText(t); if (btn) { const o = btn.textContent; btn.textContent = "コピーしました ✓"; setTimeout(() => btn.textContent = o, 1500); } return true; }
  catch (e) { return false; }
}

/* ---------- 地番ラベル(拡大時のみ) ---------- */
let labelMarks = [], lastLabelKey = "";
function updateLabels() {
  const z = map.getZoom();
  const key = [z.toFixed(1), Math.round(map.getBearing()), map.getCenter().lng.toFixed(4), map.getCenter().lat.toFixed(4), showFude].join();
  if (key === lastLabelKey) return;
  lastLabelKey = key;
  labelMarks.forEach(m => m.remove()); labelMarks = [];
  if (!showFude || z < 17) return;
  const ids = fillLayerIds().filter(i => map.getLayer(i));
  if (!ids.length) return;
  const cv = map.getCanvas(), W = cv.clientWidth, H = cv.clientHeight, cx = W / 2, cy = H / 2;
  const cand = [], seen = new Set();
  for (const f of map.queryRenderedFeatures({ layers: ids })) {
    const p = f.properties; if (!p.c) continue;
    const k = (p.o || "") + "|" + (p.k || "") + "|" + p.c;
    if (seen.has(k)) continue; seen.add(k);
    const ll = geomCenter(f.geometry), pt = map.project(ll);
    if (pt.x < -20 || pt.y < -10 || pt.x > W + 20 || pt.y > H + 10) continue;
    cand.push({ c: p.c, ll, x: pt.x, y: pt.y, d: (pt.x - cx) ** 2 + (pt.y - cy) ** 2 });
  }
  cand.sort((u, v) => u.d - v.d);   // 画面の中心に近いものから
  const placed = [];
  for (const c of cand) {
    if (labelMarks.length >= 90) break;
    const w = 11 * c.c.length + 14;   // 文字の幅のめやす
    if (placed.some(q => Math.abs(q.x - c.x) < (q.w + w) / 2 && Math.abs(q.y - c.y) < 20)) continue;   // 重なるものは出さない
    placed.push({ x: c.x, y: c.y, w });
    const el = document.createElement("div"); el.className = "pl"; el.textContent = c.c;
    labelMarks.push(new maplibregl.Marker({ element: el, anchor: "center" }).setLngLat(c.ll).addTo(map));
  }
}
map.on("idle", updateLabels);
{
  const cv = map.getCanvas();
  cv.addEventListener("webglcontextlost", e => { e.preventDefault(); setStatus("地図を復旧しています…"); setTimeout(() => { try { if (map.painter.context.gl.isContextLost()) location.reload(); } catch (x) { location.reload(); } }, 3000); });
  cv.addEventListener("webglcontextrestored", () => setStatus("", 0));
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { map.resize(); map.triggerRepaint(); } });
}

/* ---------- 現在地 ---------- */
let myPos = null, watchId = null, follow = false, myMarker = null;
function updateAcc(acc) {
  const src = map.getSource("acc"); if (!src || !myPos) return;
  const mpp = acc / (111320 * Math.cos(myPos[1] * Math.PI / 180));
  const pts = []; for (let i = 0; i <= 48; i++) { const a = i / 48 * 2 * Math.PI; pts.push([myPos[0] + Math.cos(a) * mpp, myPos[1] + Math.sin(a) * acc / 111320]); }
  src.setData({ type: "Feature", geometry: { type: "Polygon", coordinates: [pts] } });
}
function startLoc() {
  if (!navigator.geolocation) { setStatus("この端末では現在地を取得できません", 3000); return; }
  if (watchId != null) return;
  setStatus("現在地を探しています…");
  watchId = navigator.geolocation.watchPosition(pos => {
    myPos = [pos.coords.longitude, pos.coords.latitude];
    if (!myMarker) {
      const el = document.createElement("div");
      el.style.cssText = "width:18px;height:18px;border-radius:50%;background:#1a73e8;border:3px solid #fff;box-shadow:0 0 6px rgba(0,0,0,.6)";
      myMarker = new maplibregl.Marker({ element: el }).setLngLat(myPos).addTo(map);
      if (!map.getSource("acc")) {
        map.addSource("acc", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
        map.addLayer({ id: "acc", type: "fill", source: "acc", paint: { "fill-color": "#1a73e8", "fill-opacity": 0.15 } });
      }
    }
    myMarker.setLngLat(myPos); updateAcc(pos.coords.accuracy);
    if (window.FWTrack) FWTrack.add(pos); if (window.FWJochi) FWJochi.pos(pos);
    setStatus((window.FWTrack && FWTrack.active() ? "● 記録中 " + FWTrack.info() + "  " : "") + "GPS誤差 ±" + Math.round(pos.coords.accuracy) + "m" + (pos.coords.altitude != null ? "  標高 " + Math.round(pos.coords.altitude) + "m" : ""), 0);
    if (follow) map.easeTo({ center: myPos, duration: 400 });
  }, err => {
    setStatus(err.code === 1 ? "現在地の使用が許可されていません(設定で許可してください)" : "現在地を取得できません", 4000);
    stopLoc();
  }, { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 });
}
function stopLoc() {
  if (watchId != null) navigator.geolocation.clearWatch(watchId);
  watchId = null; follow = false; $("locBtn").classList.remove("on");
}
$("locBtn").onclick = () => {
  if (watchId == null) { startLoc(); follow = true; $("locBtn").classList.add("on"); const t = setInterval(() => { if (myPos) { map.flyTo({ center: myPos, zoom: Math.max(map.getZoom(), 16) }); clearInterval(t); } }, 300); setTimeout(() => clearInterval(t), 20000); }
  else if (!follow) { follow = true; $("locBtn").classList.add("on"); if (myPos) map.flyTo({ center: myPos, zoom: Math.max(map.getZoom(), 16) }); }
  else if (window.FWTrack && FWTrack.active()) { follow = false; $("locBtn").classList.remove("on"); setStatus("記録中のため、現在地は表示したままです", 2500); }
  else { stopLoc(); if (myMarker) { myMarker.remove(); myMarker = null; } setStatus("", 0); myPos = null; }
};
map.on("dragstart", () => { if (follow) { follow = false; $("locBtn").classList.remove("on"); } });
let stTimer;
function setStatus(t, ms) {
  const s = $("status"); clearTimeout(stTimer);
  if (!t) { s.style.display = "none"; return; }
  s.textContent = t; s.style.display = "block";
  if (ms) stTimer = setTimeout(() => s.style.display = "none", ms);
}

/* ---------- メモ ---------- */
let memos = ls.get("fw-memos", []);
const COLORS = ["#e53935", "#fb8c00", "#43a047", "#1e88e5", "#8e24aa"];
let memoMarks = {};
function saveMemos() { ls.set("fw-memos", memos); }
function renderMemos() {
  Object.values(memoMarks).forEach(m => m.remove()); memoMarks = {};
  renderMemoList();
  if (!showMemo) return;
  for (const m of memos) {
    if (!isFinite(m.lng) || !isFinite(m.lat)) continue;
    const el = document.createElement("div"); el.className = "pinw";
    const col = m.color || COLORS[0];
    const t = ((m.photos && m.photos.length ? "📷" : "") + (m.text || "")).replace(/\s+/g, " ").trim();
    el.innerHTML = `<svg viewBox="0 0 28 40" width="34" height="48"><path d="M14 38 C14 38 2 24 2 14 A12 12 0 0 1 26 14 C26 24 14 38 14 38Z" fill="${col}" stroke="#fff" stroke-width="2.5"/><circle cx="14" cy="14" r="4.5" fill="#fff"/></svg>` +
      (t ? `<span class="pt">${esc(t.length > 14 ? t.slice(0, 14) + "…" : t)}</span>` : "");
    el.onclick = ev => { if (window.FWJochi && FWJochi.on()) return; ev.stopPropagation(); memoDialog(m.lng, m.lat, m); };
    memoMarks[m.id] = new maplibregl.Marker({ element: el, anchor: "bottom" }).setLngLat([m.lng, m.lat]).addTo(map);
  }
}
function renderMemoList() {
  const box = $("memoList"); if (!box) return;
  $("memoCount").textContent = memos.length;
  box.innerHTML = memos.length ? "" : '<div class="note">まだメモがありません。</div>';
  for (const m of memos.slice().reverse()) {
    const row = document.createElement("div"); row.className = "muni";
    const t = (m.text || "(文字なし)").replace(/\s+/g, " ");
    row.innerHTML = `<i style="width:14px;height:14px;border-radius:50%;background:${m.color || COLORS[0]};display:inline-block"></i><span>${esc(t.length > 40 ? t.slice(0, 40) + "…" : t)}<small class="md">${m.photos && m.photos.length ? "📷" + m.photos.length + " " : ""}${m.t ? new Date(m.t).toLocaleDateString("ja-JP") : ""}</small></span>`;
    const b = document.createElement("button"); b.textContent = "表示";
    b.onclick = () => { $("menu").classList.add("hidden"); map.flyTo({ center: [m.lng, m.lat], zoom: Math.max(map.getZoom(), 17), duration: 800 }); };
    const ed = document.createElement("button"); ed.textContent = "編集"; ed.onclick = () => memoDialog(m.lng, m.lat, m);
    const del = document.createElement("button"); del.textContent = "削除"; del.onclick = () => deleteMemo(m);
    row.append(b, ed, del); box.append(row);
  }
}
function deleteMemo(m) {
  const t = (m.text || "文字なし").replace(/\s+/g, " ").slice(0, 20);
  if (!confirm("メモ「" + t + "」を削除しますか?(写真も消えます)")) return false;
  (m.photos || []).forEach(id => FWStore.del("photo", id).catch(() => {}));
  memos = memos.filter(x => x.id !== m.id); saveMemos(); renderMemos(); return true;
}
function openDlg(html) { $("dlgBox").innerHTML = html; $("dlg").classList.remove("hidden"); }
function closeDlg() { $("dlg").classList.add("hidden"); }
$("dlg").onclick = e => { if (e.target.id === "dlg") closeDlg(); };

function viewPhoto(src) {
  const d = document.createElement("div");
  d.style.cssText = "position:fixed;inset:0;background:#000;z-index:40;display:flex;align-items:center;justify-content:center";
  d.innerHTML = `<img src="${src}" style="max-width:100%;max-height:100%"><div style="position:absolute;top:10px;right:14px;color:#fff;font-size:34px;padding:6px">×</div>`;
  d.onclick = () => d.remove(); document.body.append(d);
}
function memoDialog(lng, lat, m, pre) {
  let color = m ? m.color : COLORS[0];
  const dateStr = m ? new Date(m.t).toLocaleString("ja-JP") : "";
  const photos = m && m.photos ? m.photos.slice() : [];      // 写真のID
  const fresh = {};                                          // まだ保存していない写真 {id: dataURL}
  const removed = [];
  openDlg(`<h3>${m ? "メモを編集" : "メモを追加"}</h3>
    <textarea id="mText" placeholder="例:境界杭あり/ここから急斜面/要確認">${esc(m ? m.text : (pre || ""))}</textarea>
    <div class="colors">${COLORS.map(c => `<i data-c="${c}" style="background:${c}" class="${c === color ? "on" : ""}"></i>`).join("")}</div>
    <div class="act"><button class="alt" id="pCam">📷 撮影</button><button class="alt" id="pPick">🖼 選ぶ</button></div>
    <input type="file" id="pFileCam" accept="image/*" capture="environment" hidden>
    <input type="file" id="pFilePick" accept="image/*" multiple hidden>
    <div id="pThumbs" class="thumbs"></div>
    <div class="note">${lat.toFixed(6)}, ${lng.toFixed(6)} ${dateStr}</div>
    <div class="act"><button class="alt" id="mSave">保存</button>${m ? '<button class="warn" id="mDel">削除</button>' : ""}<button id="mCancel">閉じる</button></div>`);
  document.querySelectorAll(".colors i").forEach(i => i.onclick = () => { color = i.dataset.c; document.querySelectorAll(".colors i").forEach(x => x.classList.toggle("on", x === i)); });
  async function drawThumbs() {
    const box = $("pThumbs"); if (!box) return; box.innerHTML = "";
    for (const id of photos) {
      const src = fresh[id] || await FWStore.get("photo", id).catch(() => null); if (!src) continue;
      const w = document.createElement("div"); w.className = "th";
      w.innerHTML = `<img src="${src}"><b>×</b>`;
      w.querySelector("img").onclick = () => viewPhoto(src);
      w.querySelector("b").onclick = () => { if (!confirm("この写真を外しますか?")) return; photos.splice(photos.indexOf(id), 1); if (!fresh[id]) removed.push(id); delete fresh[id]; drawThumbs(); };
      box.append(w);
    }
  }
  async function addFiles(fs) {
    for (const f of fs) {
      try { const d = await FWStore.shrink(f); const id = "p" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5); fresh[id] = d; photos.push(id); }
      catch (e) { alert("写真を読み込めませんでした"); }
    }
    drawThumbs();
  }
  $("pCam").onclick = () => $("pFileCam").click();
  $("pPick").onclick = () => $("pFilePick").click();
  $("pFileCam").onchange = e => { const fs = [...e.target.files]; e.target.value = ""; addFiles(fs); };
  $("pFilePick").onchange = e => { const fs = [...e.target.files]; e.target.value = ""; addFiles(fs); };
  drawThumbs();
  $("mCancel").onclick = closeDlg;
  $("mSave").onclick = async () => {
    const text = $("mText").value.trim();
    try {
      for (const id in fresh) await FWStore.put("photo", id, fresh[id]);
      for (const id of removed) await FWStore.del("photo", id);
    } catch (e) { alert("写真を保存できませんでした(端末の空き容量を確認してください)"); return; }
    if (m) { m.text = text; m.color = color; m.photos = photos; }
    else memos.push({ id: "m" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), lng, lat, text, color, photos, t: Date.now() });
    saveMemos(); renderMemos(); closeDlg(); closeSheet();
  };
  if (m) $("mDel").onclick = () => { if (deleteMemo(m)) closeDlg(); };
}
$("memoBtn").onclick = () => {
  if (myPos) {
    openDlg(`<h3>どこにメモしますか?</h3><div class="act"><button class="alt" id="w1">現在地</button><button id="w2">地図の中心</button></div>`);
    $("w1").onclick = () => memoDialog(myPos[0], myPos[1], null);
    $("w2").onclick = () => { const c = map.getCenter(); memoDialog(c.lng, c.lat, null); };
  } else { const c = map.getCenter(); memoDialog(c.lng, c.lat, null); }
};
renderMemos();

/* ---------- メニュー ---------- */
$("menuBtn").onclick = () => { $("menu").classList.remove("hidden"); renderMuniList(); };
$("menuClose").onclick = () => $("menu").classList.add("hidden");
for (const id of ["searchBtn", "measBtn", "uiBtn"]) $(id).addEventListener("click", () => $("menu").classList.add("hidden"));   // 広い画面ではメニューを開いたまま押せる
function firstNonBase() { const l = map.getStyle().layers.find(x => !x.id.startsWith("b-")); return l ? l.id : undefined; }
function addBase(k) {
  if (map.getSource("b-" + k)) return;
  for (const [id, s, paint] of baseParts(k)) {
    map.addSource(id, baseSrc(s)); map.addLayer({ id, type: "raster", source: id, paint }, firstNonBase());
  }
}
function dropBase(k) { for (const [id] of baseParts(k)) { if (map.getLayer(id)) map.removeLayer(id); if (map.getSource(id)) map.removeSource(id); } }
function setBase(b) {
  const old = base; base = b; ls.set("fw-base", b);
  document.querySelectorAll("#baseSeg button").forEach(x => x.classList.toggle("on", x.dataset.b === b));
  $("spLeg").classList.toggle("hidden", b !== "sp");
  if (old === b) return;
  addBase(b);
  const done = () => { if (base !== old) dropBase(old); };   // 新しい地図が描けたら、古い地図を捨てる
  map.once("idle", done); setTimeout(done, 4000);
}
// 地図の表示がおかしくなったとき用:背景を作り直す
function resetMap() {
  dropBase(base); addBase(base);
  labelMarks.forEach(m => m.remove()); labelMarks = []; lastLabelKey = "";
  map.triggerRepaint(); setStatus("地図を描き直しました", 2000);
}
document.querySelectorAll("#baseSeg button").forEach(x => x.onclick = () => setBase(x.dataset.b));
document.querySelectorAll("#baseSeg button").forEach(x => x.classList.toggle("on", x.dataset.b === base));
$("spLeg").innerHTML = SPECIES.map(s => `<div><i style="background:rgb(${s[1]})"></i>${s[0]}</div>`).join("");
$("spLeg").classList.toggle("hidden", base !== "sp");
$("refreshBtn").onclick = () => { const b = $("refreshBtn"); b.classList.add("spin"); setTimeout(() => b.classList.remove("spin"), 700); resetMap(); };
$("northBtn").onclick = () => map.easeTo({ bearing: 0, duration: 400 });
map.on("rotate", () => { $("northIcon").style.transform = "rotate(" + (-map.getBearing()) + "deg)"; });
$("chkFude").checked = showFude; $("chkMemo").checked = showMemo; $("fudeColor").value = fudeColor;
$("chkFude").onchange = e => {
  showFude = e.target.checked; ls.set("fw-showfude", showFude);
  for (const c in added) for (const p of ["fill-", "line-", "sel-"]) map.setLayoutProperty(p + c, "visibility", showFude ? "visible" : "none");
  lastLabelKey = ""; updateLabels();
};
$("chkMemo").onchange = e => { showMemo = e.target.checked; ls.set("fw-showmemo", showMemo); renderMemos(); };
$("fudeColor").onchange = e => { fudeColor = e.target.value; ls.set("fw-fudecolor", fudeColor); for (const c in added) map.setPaintProperty("line-" + c, "line-color", fudeColor); };

$("exportMemo").onclick = async () => {
  const t = JSON.stringify(memos);
  if (await copyText(t, $("exportMemo"))) return;
  openDlg(`<h3>メモの書き出し</h3><textarea id="exT" style="min-height:160px">${esc(t)}</textarea><div class="act"><button id="exC">閉じる</button></div>`);
  $("exT").select(); $("exC").onclick = closeDlg;
};
$("importMemo").onclick = () => {
  openDlg(`<h3>メモの取り込み</h3><textarea id="imT" placeholder="書き出したメモを貼り付け" style="min-height:140px"></textarea><div class="act"><button class="alt" id="imOk">取り込む</button><button id="imC">閉じる</button></div>`);
  $("imC").onclick = closeDlg;
  $("imOk").onclick = () => {
    try {
      const arr = JSON.parse($("imT").value); const ids = new Set(memos.map(m => m.id)); let n = 0;
      for (const m of arr) if (m && m.id && isFinite(m.lng) && isFinite(m.lat) && !ids.has(m.id)) { memos.push({ id: String(m.id), lng: +m.lng, lat: +m.lat, text: String(m.text || ""), color: m.color || COLORS[0], t: m.t || Date.now() }); n++; }
      saveMemos(); renderMemos(); closeDlg(); setStatus(n + "件取り込みました", 2500);
    } catch (e) { alert("読み取れませんでした"); }
  };
};

/* ---------- オフライン保存 ---------- */
async function pmCached(url) { try { return !!(await (await caches.open("fw-pm")).match(url)); } catch (e) { return false; } }
async function renderMuniList() {
  const box = $("muniList"), open = new Set([...box.querySelectorAll("details[open]")].map(d => d.dataset.g)); box.innerHTML = "";
  const grp = {};   // 東予・中予・南予に分けて、普段は畳んでおく
  for (const g of ["東予", "中予", "南予"]) {
    if (!MUNIS.some(m => regionOf(m) === g)) continue;
    const d = document.createElement("details"); d.className = "tree"; d.dataset.g = g; d.open = open.has(g);
    d.innerHTML = `<summary><b>${g}</b><small></small></summary><div></div>`; box.append(d); grp[g] = d;
  }
  const count = () => { for (const g in grp) { const n = grp[g].querySelectorAll(".muni").length, k = grp[g].querySelectorAll("button.done").length; grp[g].querySelector("small").textContent = n + "市町" + (k ? " / 保存済 " + k : ""); } };
  for (const m of MUNIS) {
    const url = absUrl(m.file), done = await pmCached(url);
    const row = document.createElement("div"); row.className = "muni";
    row.innerHTML = `<span>${esc(m.name)} <small>${(m.bytes / 1e6).toFixed(0)}MB</small></span>`;
    const jump = document.createElement("button"); jump.textContent = "表示";
    jump.onclick = () => { $("menu").classList.add("hidden"); map.fitBounds([[m.bbox[0], m.bbox[1]], [m.bbox[2], m.bbox[3]]], { padding: 30, duration: 800 }); };
    const b = document.createElement("button"); b.textContent = done ? "保存済 ✓" : "保存"; if (done) b.className = "done";
    b.onclick = () => savePm(m, b).then(count);
    row.append(jump, b); grp[regionOf(m)].lastElementChild.append(row); count();
  }
}
function regionOf(m) {
  const c = +m.code;
  return [38202, 38205, 38206, 38213, 38356].includes(c) ? "東予" : [38201, 38210, 38215, 38386, 38401, 38402].includes(c) ? "中予" : "南予";
}
async function savePm(m, btn) {
  if (!("caches" in window)) { alert("この環境ではオフライン保存が使えません"); return; }
  const url = absUrl(m.file); const cache = await caches.open("fw-pm");
  if (btn.className === "done") { if (confirm(m.name + "の保存を削除しますか?")) { await cache.delete(url); btn.className = ""; btn.textContent = "保存"; } return; }
  btn.disabled = true;
  try {
    const r = await fetch(url, { cache: "no-store" }); if (!r.ok) throw 0;
    const total = +r.headers.get("Content-Length") || m.bytes, rd = r.body.getReader(), parts = []; let got = 0;
    for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; btn.textContent = Math.round(got / total * 100) + "%"; }
    await cache.put(url, new Response(new Blob(parts), { headers: { "Content-Type": "application/octet-stream", "Content-Length": String(got) } }));
    try { btn.textContent = "検索用…"; await fetch("search/" + m.code + ".json"); } catch (e) {}
    btn.className = "done"; btn.textContent = "保存済 ✓";
  } catch (e) { btn.textContent = "失敗"; }
  btn.disabled = false;
}
function lon2x(lon, z) { return Math.floor((lon + 180) / 360 * 2 ** z); }
function lat2y(lat, z) { const r = lat * Math.PI / 180; return Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * 2 ** z); }
$("saveBase").onclick = async () => {
  if (!("caches" in window)) { alert("この環境ではオフライン保存が使えません"); return; }
  const b = map.getBounds(), cfg = BASES[base], z0 = Math.min(cfg.max, Math.max(10, Math.floor(map.getZoom()))), z1 = Math.min(cfg.max, cfg.mb ? 16 : 17);
  const list = [], opt = new Set();
  function tilesAt(z, pad, f) {
    const x0 = lon2x(b.getWest(), z) - pad, x1 = lon2x(b.getEast(), z) + pad, y0 = lat2y(b.getNorth(), z) - pad, y1 = lat2y(b.getSouth(), z) + pad;
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) f(z, x, y);
  }
  {
    for (const cfg of base === "sp" ? [BASES.sp, BASES.std] : [BASES[base]]) for (let z = z0; z <= z1; z++) tilesAt(z, 0, (z, x, y) => list.push(cfg.url.replace("{z}", z).replace("{x}", x).replace("{y}", cfg.tms ? 2 ** z - 1 - y : y)));
  }
  // 標高(中心の点の標高表示用)のタイルも一緒に保存する
  for (const [layer, zz, optional] of [["dem_png", 14, false], ["dem5a_png", 15, true]]) {
    const tmp = []; tilesAt(zz, 0, (z, x, y) => tmp.push(GSI + layer + "/" + z + "/" + x + "/" + y + ".png"));
    if (tmp.length <= 300) for (const u of tmp) { list.push(u); if (optional) opt.add(u); }
  }
  const mbEach = cfg.mb || 0.03;
  if (list.length * mbEach > 150) { alert("範囲が広すぎます(" + list.length + "枚・約" + Math.round(list.length * mbEach) + "MB)。地図を拡大してから、もう一度保存してください。"); return; }
  if (list.length > 1800) { alert("範囲が広すぎます(" + list.length + "枚)。地図を拡大してから、もう一度保存してください。"); return; }
  if (!confirm("現在の地図(" + $("baseSeg").querySelector(".on").dataset.n + ")を保存します。\n約" + list.length + "枚(目安 " + Math.round(list.length * mbEach * 10) / 10 + "MB前後)。よろしいですか?")) return;
  const cache = await caches.open("fw-gsi"); let n = 0, ng = 0, i = 0;
  const btn = $("saveBase"), old = btn.textContent; btn.disabled = true;
  async function w() { while (i < list.length) { const u = list[i++]; try { if (!(await cache.match(u))) { const r = await fetch(u); if (r.ok) await cache.put(u, r); else if (!opt.has(u)) ng++; } } catch (e) { ng++; } n++; btn.textContent = "保存中 " + n + "/" + list.length; } }
  await Promise.all([w(), w(), w(), w(), w(), w()]);
  btn.disabled = false; btn.textContent = old; setStatus("地図を保存しました" + (ng ? "(" + ng + "枚は取得できず)" : ""), 3500);
};

/* ---------- 地番検索 ---------- */
const IDX = {};   // code -> [{o,d,k,c:[],x:[],y:[]}]
function norm(s) {
  return String(s).replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
    .replace(/[－‐‑–—―ー−]/g, "-").replace(/[\s　]+/g, " ").trim();
}
function parseQuery(q) {
  q = norm(q);
  if (!q) return { names: [], num: "" };
  let toks = q.split(" ");
  if (toks.length === 1) { const m = /^(\D+?)((?:[甲乙丙丁])?\d[\d-]*)$/.exec(toks[0]); if (m) toks = [m[1], m[2]]; }
  const names = [], nums = [];
  for (const t of toks) (/\d/.test(t) ? nums : names).push(t);
  return { names, num: nums.length ? nums[nums.length - 1] : "" };
}
async function loadIdx(code) {
  if (IDX[code]) return IDX[code];
  const r = await fetch("search/" + code + ".json");
  if (!r.ok) throw new Error("index");
  const j = await r.json();
  IDX[code] = j.a.map(([o, d, k, c, dx, dy, m]) => {
    const x = new Array(dx.length), y = new Array(dy.length); let ax = 0, ay = 0;
    for (let i = 0; i < dx.length; i++) { ax += dx[i]; ay += dy[i]; x[i] = ax / 1e5; y[i] = ay / 1e5; }
    return { o, d, k, c, m, cn: c.map(norm), x, y, name: o + d + k };
  });
  return IDX[code];
}
function areaMatch(a, names) {
  return names.every(t => a.name.includes(t) || a.name.includes(t.replace(/^大字/, "")));
}
function runSearch(code, qs, idx) {
  const { names, num } = parseQuery(qs), out = [];
  if (!names.length && !num) return { kind: "none" };
  if (!num) {
    for (const a of idx) if (areaMatch(a, names)) out.push(a);
    return { kind: "areas", list: out.slice(0, 40), total: out.length };
  }
  for (const a of idx) {
    if (names.length && !areaMatch(a, names)) continue;
    for (let i = 0; i < a.cn.length; i++) {
      const c = a.cn[i], s = c.replace(/^[甲乙丙丁]/, "");
      let r = -1;
      if (c === num || s === num) r = 0;
      else if (c.startsWith(num + "-") || s.startsWith(num + "-")) r = 1;
      else if (num.length >= 2 && (c.startsWith(num) || s.startsWith(num))) r = 2;
      if (r >= 0) out.push({ r, a, i });
    }
  }
  out.sort((p, q) => p.r - q.r || p.a.cn[p.i].length - q.a.cn[q.i].length);
  return { kind: "parcels", list: out.slice(0, 40), total: out.length };
}
function detectMuni() {
  const c = map.getCenter();
  const m = MUNIS.find(m => c.lng >= m.bbox[0] && c.lng <= m.bbox[2] && c.lat >= m.bbox[1] && c.lat <= m.bbox[3]);
  return m ? m.code : "38386";
}
function openSearch() {
  closeSheet(); $("sp").classList.remove("hidden");
  const sel2 = $("spMuni");
  if (!sel2.options.length) for (const m of MUNIS) sel2.add(new Option(m.name, m.code));
  sel2.value = detectMuni();
  doSearch(); setTimeout(() => $("spInput").focus(), 50);
}
let spTimer;
async function doSearch() {
  const code = $("spMuni").value, qs = $("spInput").value, box = $("spRes");
  if (!code) return;
  let idx;
  if (!IDX[code]) { box.innerHTML = '<div class="note">読み込み中…</div>'; }
  try { idx = await loadIdx(code); } catch (e) { box.innerHTML = '<div class="note">検索データを読み込めません。通信状態を確認してください(オフラインでは、「保存」した市町のみ検索できます)。</div>'; return; }
  if (code !== $("spMuni").value || qs !== $("spInput").value) return;
  const r = runSearch(code, qs, idx);
  if (r.kind === "none") { box.innerHTML = ""; return; }
  if (!r.total) { box.innerHTML = '<div class="note">見つかりませんでした。大字名の一部だけでも試してください。</div>'; return; }
  box.innerHTML = "";
  if (r.kind === "areas") {
    for (const a of r.list) {
      const row = document.createElement("div"); row.className = "rs";
      row.innerHTML = `<span>${esc([a.o, a.d, a.k].filter(Boolean).join(" "))}</span><small>${a.c.length}筆</small>`;
      row.onclick = () => { $("spInput").value = (a.o || a.d || a.k) + " "; $("spInput").focus(); doSearch(); };
      box.append(row);
    }
    if (r.total > r.list.length) box.insertAdjacentHTML("beforeend", `<div class="note">ほか${r.total - r.list.length}件。もう少し絞ってください。</div>`);
  } else {
    for (const it of r.list) {
      const a = it.a, i = it.i, row = document.createElement("div"); row.className = "rs";
      const place = [a.o, a.d, a.k].filter(Boolean).join(" ");
      row.innerHTML = `<span>${esc(place)} <b>${esc(a.c[i])}</b></span><small>${it.r === 0 ? "" : "近い番号"}</small>`;
      row.onclick = () => gotoParcel({ o: a.o, d: a.d, k: a.k, c: a.c[i] }, [a.x[i], a.y[i]]);
      box.append(row);
    }
    if (r.total > r.list.length) box.insertAdjacentHTML("beforeend", `<div class="note">ほか${r.total - r.list.length}件。大字名を加えて絞ってください。</div>`);
  }
}
function gotoParcel(p, ctr) {
  $("sp").classList.add("hidden"); $("spInput").blur();
  if (follow) { follow = false; $("locBtn").classList.remove("on"); }
  map.flyTo({ center: ctr, zoom: Math.max(map.getZoom(), 18), duration: 900 });
  showParcelInfo(p, ctr, $("spMuni").value);
}
$("searchBtn").onclick = openSearch;
$("spClose").onclick = () => { $("sp").classList.add("hidden"); $("spInput").blur(); };
$("spInput").oninput = () => { clearTimeout(spTimer); spTimer = setTimeout(doSearch, 150); };
$("spInput").onkeydown = e => { if (e.key === "Enter") { const f = $("spRes").querySelector(".rs"); if (f) f.click(); } };
$("spMuni").onchange = () => { ls.set("fw-smuni", $("spMuni").value); doSearch(); };

/* ---------- 起動 ---------- */
map.once("style.load", async () => {
  try { MUNIS = await (await fetch("tiles/index.json", { cache: "no-cache" })).json(); } catch (e) { MUNIS = ls.get("fw-index", []); }
  if (MUNIS.length) ls.set("fw-index", MUNIS);
  ensureMunis();
});
map.on("moveend", () => {
  ensureMunis();
  const c = map.getCenter(); ls.set("fw-view", { c: [c.lng, c.lat], z: map.getZoom() });
});
map.on("sourcedata", e => { if (e.sourceId && e.sourceId.startsWith("s-") && e.isSourceLoaded === false && map.getZoom() >= 13 && !navigator.onLine) setStatus("オフライン", 1500); });
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});

/* 矢印ボタン: 上の帯・オレンジのボタン・標高と縮尺を隠して、地図を広く見る */
$("uiBtn").onclick = () => {
  const w = document.body.classList.toggle("wide");
  $("uiBtn").setAttribute("aria-label", w ? "ボタンを出す" : "ボタンを隠す");
};
