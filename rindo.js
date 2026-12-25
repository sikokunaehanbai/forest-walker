/* 林道(愛媛県提供データ): 許可された人だけに表示する
   ・データはこのリポジトリには置かない。非公開の場所から、認証できた端末だけに暗号化したまま渡される
   ・端末には暗号化したまま保存し、鍵は取り出せない形(CryptoKey)で持つ
   ・利用を止められた端末では、次に通信できたときにデータを消す */
(() => {
  const RINDO_URL = "https://script.google.com/macros/s/AKfycbzeEeftZpyg1V07KKrCTG-E-KQHzMRPOenwRTIusT4bM-er4pWfB52a-6jAr03gh33_oA/exec";
  const $ = id => document.getElementById(id);
  const box = $("rindoBox"); if (!box) return;
  const GRACE = 30 * 864e5;   // 通信なしで使える期間
  let st = null, geo = null, on = ls.get("fw-rindo-on", true), selId = -1, ready = false;

  /* ---- 端末内の保存 ---- */
  const db = () => new Promise((res, rej) => { const r = indexedDB.open("fw-rindo", 1); r.onupgradeneeded = () => r.result.createObjectStore("kv"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  async function kv(mode, fn) { const d = await db(); try { return await new Promise((res, rej) => { const t = d.transaction("kv", mode), q = fn(t.objectStore("kv")); t.oncomplete = () => res(q.result); t.onerror = t.onabort = () => rej(t.error); }); } finally { d.close(); } }
  const load = () => kv("readonly", s => s.get("st"));
  const save = () => kv("readwrite", s => s.put(st, "st"));
  const wipe = async () => { st = null; geo = null; ready = false; hide(); try { await kv("readwrite", s => s.clear()); } catch (e) {} render(); };

  /* ---- 通信・復号 ---- */
  async function ask(o) {
    const r = await fetch(RINDO_URL, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify(o), redirect: "follow" });
    return await r.json();
  }
  const b64 = s => { const t = atob(s), a = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) a[i] = t.charCodeAt(i); return a; };
  async function take(j, did) {
    const key = await crypto.subtle.importKey("raw", b64(j.key), "AES-GCM", false, ["decrypt"]);
    st = { did, name: j.name, ver: j.ver, last: Date.now(), key, enc: b64(j.data) };
    await build(); await save();
  }
  async function build() {
    const raw = await crypto.subtle.decrypt({ name: "AES-GCM", iv: st.enc.slice(0, 12) }, st.key, st.enc.slice(12));
    const j = JSON.parse(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream("gzip"))).text());
    geo = { type: "FeatureCollection", features: j.r.map((a, i) => ({
      type: "Feature", id: i, properties: { i, n: a[0], no: a[1], p: a[2], m: a[3], k: a[4], w: a[5], w2: a[6], l: a[7], b: a[8] },
      geometry: { type: "MultiLineString", coordinates: a[9].map(d => { let x = 0, y = 0; const o = []; for (let q = 0; q < d.length; q += 2) { x += d[q]; y += d[q + 1]; o.push([x / 1e6, y / 1e6]); } return o; }) }
    })) };
    ready = true; show();
  }
  async function check() {   // 利用が続けられるか、通信できるときに確かめる
    if (!st || !navigator.onLine) return;
    let j; try { j = await ask({ a: "check", did: st.did }); } catch (e) { return; }
    if (j && j.ok) {
      if (j.ver !== st.ver) { try { const k = await ask({ a: "data", did: st.did }); if (k.ok) await take(k, st.did); } catch (e) {} }
      else { st.last = Date.now(); save().catch(() => {}); if (!ready) build().catch(() => {}); }
      render();
    } else if (j && j.stop) { await wipe(); setStatus("林道の利用が止められたため、この端末の林道データを消しました", 6000); }
  }

  /* ---- 地図 ---- */
  const LAY = ["rindo-casing", "rindo-line", "rindo-sel"];
  function show() {
    if (!geo) return;
    if (!map.isStyleLoaded() && !map.getSource("areas")) { setTimeout(show, 300); return; }
    try {
      if (!map.getSource("rindo")) {
        const before = map.getLayer("area-fill") ? "area-fill" : undefined, join = { "line-join": "round", "line-cap": "round" };
        map.addSource("rindo", { type: "geojson", data: geo, attribution: "林道: 愛媛県" });
        map.addLayer({ id: "rindo-casing", type: "line", source: "rindo", minzoom: 9, layout: join, paint: { "line-color": "#ffffff", "line-opacity": 0.85, "line-width": ["interpolate", ["linear"], ["zoom"], 9, 1.5, 13, 4.5, 17, 9] } }, before);
        map.addLayer({ id: "rindo-line", type: "line", source: "rindo", minzoom: 9, layout: join, paint: { "line-color": "#0b57d0", "line-width": ["interpolate", ["linear"], ["zoom"], 9, 0.8, 13, 2.4, 17, 5] } }, before);
        map.addLayer({ id: "rindo-sel", type: "line", source: "rindo", filter: ["==", ["get", "i"], -1], layout: join, paint: { "line-color": "#ffd400", "line-width": ["interpolate", ["linear"], ["zoom"], 9, 2, 13, 5, 17, 9] } }, before);
      }
      for (const l of LAY) map.setLayoutProperty(l, "visibility", on ? "visible" : "none");
      names(true);
    } catch (e) { setTimeout(show, 500); }
  }
  /* 路線名(少し拡大すると、画面に見えている部分の中ほどに出す) */
  let marks = [], nkey = "";
  function names(force) {
    const z = map.getZoom(), c = map.getCenter(), key = [on, !!geo, z.toFixed(2), Math.round(map.getBearing()), Math.round(map.getPitch()), c.lng.toFixed(5), c.lat.toFixed(5)].join();
    if (key === nkey && !force) return;
    nkey = key; marks.forEach(m => m.remove()); marks = [];
    if (!on || !geo || z < 12) return;
    const cv = map.getCanvas(), W = cv.clientWidth, H = cv.clientHeight, b = map.getBounds(), w = b.getWest(), e = b.getEast(), s = b.getSouth(), n = b.getNorth(), cand = [];
    for (const f of geo.features) {
      const nm = f.properties.n; if (!nm) continue;
      if (!f.bb) { let q = [180, 90, -180, -90]; for (const l of f.geometry.coordinates) for (const p of l) q = [Math.min(q[0], p[0]), Math.min(q[1], p[1]), Math.max(q[2], p[0]), Math.max(q[3], p[1])]; f.bb = q; }
      if (f.bb[0] > e || f.bb[2] < w || f.bb[1] > n || f.bb[3] < s) continue;
      let run = [], best = [];
      for (const l of f.geometry.coordinates) { for (const p of l) { if (p[0] > w && p[0] < e && p[1] > s && p[1] < n) run.push(p); else { if (run.length > best.length) best = run; run = []; } } if (run.length > best.length) best = run; run = []; }
      if (!best.length) continue;
      cand.push({ nm, best, hw: 6.5 * nm.length + 10, k: best.length });
    }
    cand.sort((u, v) => v.k - u.k);   // 長く見えている林道から
    const put = [];
    for (const c of cand) {
      if (put.length >= 50) break;
      let ll = null;   // 中ほどがほかの名前と重なるときは、線の別の位置を試す
      for (const r of [0.5, 0.35, 0.65, 0.2, 0.8, 0.08, 0.92]) {
        const t = c.best[Math.floor((c.best.length - 1) * r)], pt = map.project(t);
        if (pt.x < c.hw || pt.x > W - c.hw || pt.y < 12 || pt.y > H - 12) continue;
        if (put.some(q => Math.abs(q.x - pt.x) < q.hw + c.hw && Math.abs(q.y - pt.y) < 24)) continue;
        ll = t; put.push({ x: pt.x, y: pt.y, hw: c.hw }); break;
      }
      if (!ll) continue;
      const el = document.createElement("div"); el.className = "rl"; el.textContent = c.nm;
      marks.push(new maplibregl.Marker({ element: el, anchor: "center" }).setLngLat(ll).addTo(map));
    }
  }
  map.on("moveend", () => names()); map.on("idle", () => names());
  function hide() { names(true); for (const l of LAY) if (map.getLayer(l)) map.removeLayer(l); if (map.getSource("rindo")) map.removeSource("rindo"); }
  function clear() { if (selId < 0) return; selId = -1; if (map.getLayer("rindo-sel")) map.setFilter("rindo-sel", ["==", ["get", "i"], -1]); }
  function hit(pt) {   // 林道の線の近く(指1本ぶん)を押したら、林道の情報を出す
    if (!on || !map.getLayer("rindo-line")) return false;
    const fs = map.queryRenderedFeatures([[pt.x - 10, pt.y - 10], [pt.x + 10, pt.y + 10]], { layers: ["rindo-line"] });
    if (!fs.length) return false;
    const p = fs[0].properties; closeSheet();
    selId = p.i; map.setFilter("rindo-sel", ["==", ["get", "i"], p.i]);
    const wd = w => esc(w) + (/^[\d.～~\- ]+$/.test(w) ? " m" : "");
    const row = (k, v) => v ? `<b>${k}</b><span>${v}</span>` : "";
    $("sheetBody").innerHTML = `<h2>${esc(p.n || "(路線名なし)")}</h2><div class="sub">林道の情報</div><div class="kv">` +
      row("位置", esc(p.p)) + row("種類", esc(p.k)) + row("全幅員", p.w && wd(p.w)) + row("車道幅員", p.w2 && wd(p.w2)) +
      row("延長", p.l ? Math.round(p.l).toLocaleString("ja-JP") + " m" : "") + row("管理主体", esc(p.m)) + row("路線番号", esc(p.no)) + row("備考", esc(p.b)) +
      `</div><div class="note">愛媛県提供の参考データです。実際の位置とずれることがあります。土地の権利などの証明には使えません。第三者へ渡さないでください。</div>
      <div class="act"><button class="alt" id="rdFude">この場所の筆を見る</button></div>`;
    $("sheet").classList.remove("hidden");
    $("rdFude").onclick = () => {
      const lay = fillLayerIds().filter(i => map.getLayer(i)), f = lay.length ? map.queryRenderedFeatures(pt, { layers: lay })[0] : null;
      if (f) showParcel(f); else setStatus("この場所の筆は見つかりません。地図を拡大してください", 3000);
    };
    return true;
  }

  /* ---- メニュー ---- */
  function render() {
    if (st) {
      box.innerHTML = `<label class="row"><input type="checkbox" id="chkRindo"> 林道を表示</label><p class="note">${esc(st.name)}さんとして利用中です。青い線を押すと、路線名や幅員が出ます。</p><button class="wide" id="rdDel">この端末から林道データを消す</button>`;
      $("chkRindo").checked = on;
      $("chkRindo").onchange = e => { on = e.target.checked; ls.set("fw-rindo-on", on); clear(); show(); };
      $("rdDel").onclick = async () => { if (!confirm("この端末から林道データを消します。もう一度見るには、パスワードが必要です。")) return; const d = st.did; if (navigator.onLine) ask({ a: "release", did: d }).catch(() => {}); await wipe(); };
    } else box.innerHTML = "";
    $("rindoSec").classList.toggle("hidden", !st);   // 認証していない端末には、何も出さない
  }
  function login() {
    openDlg(`<h3>管理者マップ</h3><div class="note">管理者用のパスワードを入れてください。</div>
      <input id="rdPw" autocomplete="off" autocapitalize="characters" placeholder="パスワード" style="width:100%;box-sizing:border-box;padding:12px;font-size:16px"><div class="note" id="rdMsg"></div>
      <div class="act"><button class="alt" id="rdOk">開く</button><button id="rdNo">閉じる</button></div>`);
    $("rdNo").onclick = closeDlg;
    $("rdOk").onclick = async () => {
      const pw = $("rdPw").value.normalize("NFKC").toUpperCase().replace(/[^A-Z0-9]/g, ""); if (!pw) return;
      const b = $("rdOk"); b.disabled = true; $("rdMsg").textContent = "確認しています…(数秒かかります)";
      try {
        const did = crypto.randomUUID(), j = await ask({ a: "open", pw, did });
        if (j.ok) { on = true; ls.set("fw-rindo-on", true); await take(j, did); render(); closeDlg(); $("menu").classList.add("hidden"); setStatus("林道を表示しました", 3000); return; }
        $("rdMsg").textContent = j.msg || "見られませんでした";
      } catch (e) { $("rdMsg").textContent = "読み込めませんでした。電波のある場所で、もう一度お試しください。"; }
      b.disabled = false;
    };
  }

  window.FWRindo = { hit, clear };
  if (!RINDO_URL) return;
  /* 入口: メニューの一番下の版の表示を、続けて5回押す */
  let taps = [];
  $("ver").addEventListener("click", () => {
    const t = Date.now(); taps = taps.filter(x => t - x < 3000); taps.push(t);
    if (taps.length >= 5) { taps = []; if (!st) login(); }
  });
  render();
  (async () => {
    try { st = (await load()) || null; } catch (e) { st = null; }
    render(); if (!st) return;
    if (Date.now() - st.last < GRACE) { try { await build(); } catch (e) { await wipe(); return; } }
    else setStatus("林道の利用確認が必要です。電波のある場所で、アプリを開いてください", 5000);
    await check();
  })();
  window.addEventListener("online", check);
  setInterval(check, 6 * 36e5);
})();
