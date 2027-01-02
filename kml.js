/* 施業地(境界)データ: KML / GeoJSON を読み込んで赤い太線で表示 */
(() => {
  const AREA_COLOR = "#ff1a1a";
  let areas = ls.get("fw-areas", []);   // [{id,name,on,fc}]
  const EMPTY = { type: "FeatureCollection", features: [] };

  const txt = (el, tag) => { const n = el.getElementsByTagName(tag)[0]; return n ? (n.textContent || "").trim() : ""; };
  function coords(s) {
    const out = [];
    for (const t of (s || "").trim().split(/\s+/)) {
      const p = t.split(",").map(Number);
      if (p.length >= 2 && isFinite(p[0]) && isFinite(p[1])) out.push([+p[0].toFixed(7), +p[1].toFixed(7)]);
    }
    return out;
  }
  function parseKml(text) {
    const d = new DOMParser().parseFromString(text, "application/xml");
    if (d.getElementsByTagName("parsererror").length) throw new Error("KMLとして読めませんでした");
    const feats = [];
    for (const pm of d.getElementsByTagName("Placemark")) {
      const name = txt(pm, "name");
      for (const pg of pm.getElementsByTagName("Polygon")) {
        const rings = [];
        const ob = pg.getElementsByTagName("outerBoundaryIs")[0];
        if (ob) rings.push(coords(txt(ob, "coordinates")));
        for (const ib of pg.getElementsByTagName("innerBoundaryIs")) rings.push(coords(txt(ib, "coordinates")));
        const rr = rings.filter(r => r.length >= 3);
        if (rr.length) feats.push({ type: "Feature", properties: { name }, geometry: { type: "Polygon", coordinates: rr } });
      }
      for (const ln of pm.getElementsByTagName("LineString")) {
        const c = coords(txt(ln, "coordinates"));
        if (c.length >= 2) feats.push({ type: "Feature", properties: { name }, geometry: { type: "LineString", coordinates: c } });
      }
      for (const pt of pm.getElementsByTagName("Point")) {
        const c = coords(txt(pt, "coordinates"));
        if (c.length) {
          const props = { name }, html = txt(pm, "description");
          if (html) {
            const imgs = [...html.matchAll(/<img[^>]*?src=["']([^"']+)["']/gi)].map(m => m[1]);
            const plain = html.replace(/<br\s*\/?>/gi, "\n").replace(/<img[^>]*>/gi, "").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").trim();
            if (plain) props.desc = plain.slice(0, 2000);
            if (imgs.length) props.imgs = imgs;
          }
          feats.push({ type: "Feature", properties: props, geometry: { type: "Point", coordinates: c[0] } });
        }
      }
    }
    return { type: "FeatureCollection", features: feats };
  }
  function parseGeo(text) {
    const j = JSON.parse(text);
    let fs = [];
    if (j.type === "FeatureCollection") fs = j.features || [];
    else if (j.type === "Feature") fs = [j];
    else if (j.type) fs = [{ type: "Feature", properties: {}, geometry: j }];
    return { type: "FeatureCollection", features: fs.filter(f => f && f.geometry) };
  }
  function eachCoord(g, f) {
    if (!g) return;
    if (g.type === "GeometryCollection") { g.geometries.forEach(x => eachCoord(x, f)); return; }
    (function w(a) { if (typeof a[0] === "number") f(a); else a.forEach(w); })(g.coordinates);
  }
  function bboxOf(fc) {
    let w = 1e9, s = 1e9, e = -1e9, n = -1e9, bad = false;
    for (const ft of fc.features) eachCoord(ft.geometry, p => {
      if (Math.abs(p[0]) > 180 || Math.abs(p[1]) > 90) bad = true;
      w = Math.min(w, p[0]); e = Math.max(e, p[0]); s = Math.min(s, p[1]); n = Math.max(n, p[1]);
    });
    return w > e ? null : { w, s, e, n, bad };
  }

  function save() {
    try { localStorage.setItem("fw-areas", JSON.stringify(areas)); return true; }
    catch (e) { setStatus("端末に保存できませんでした(容量不足)", 4000); return false; }
  }
  function refresh() {
    const src = map.getSource("areas");
    if (src) src.setData({ type: "FeatureCollection", features: areas.filter(a => a.on).flatMap(a => a.fc.features) });
    toTop(); renderList(); drawOverlays();
  }
  function toTop() { for (const id of ["area-fill", "area-casing", "area-line", "area-pt"]) if (map.getLayer(id)) map.moveLayer(id); }
  window.fwAreasTop = toTop;
  function initLayers() {
    if (map.getSource("areas")) return;
    map.addSource("areas", { type: "geojson", data: EMPTY });
    map.addLayer({ id: "area-fill", type: "fill", source: "areas", filter: ["==", ["geometry-type"], "Polygon"], paint: { "fill-color": AREA_COLOR, "fill-opacity": 0.08 } });
    map.addLayer({ id: "area-casing", type: "line", source: "areas", filter: ["!=", ["geometry-type"], "Point"], layout: { "line-join": "round", "line-cap": "round" },
      paint: { "line-color": "#ffffff", "line-opacity": 0.8, "line-width": ["interpolate", ["linear"], ["zoom"], 12, 5, 17, 9, 20, 13] } });
    map.addLayer({ id: "area-line", type: "line", source: "areas", filter: ["!=", ["geometry-type"], "Point"], layout: { "line-join": "round", "line-cap": "round" },
      paint: { "line-color": AREA_COLOR, "line-width": ["interpolate", ["linear"], ["zoom"], 12, 2.5, 17, 5, 20, 8] } });
    map.addLayer({ id: "area-pt", type: "circle", source: "areas", filter: ["==", ["geometry-type"], "Point"],
      paint: { "circle-color": ["case", ["has", "ph"], "#1a73e8", AREA_COLOR], "circle-radius": 8, "circle-stroke-color": "#fff", "circle-stroke-width": 2.5 } });
    map.on("click", "area-pt", ev => {
      if (window.FWJochi && FWJochi.on()) return;
      const f = ev.features && ev.features[0]; if (!f) return;
      const p = f.properties || {}, ph = typeof p.ph === "string" ? JSON.parse(p.ph) : (p.ph || []);
      openDlg(`<h3>${esc(p.name || "")}</h3>${p.desc ? `<div style="white-space:pre-wrap;margin:6px 0">${esc(p.desc)}</div>` : ""}<div id="ipThumbs" class="thumbs"></div><div class="act"><button id="ipC">閉じる</button></div>`);
      $("ipC").onclick = closeDlg;
      (async () => { for (const id of ph) { const u = await FWStore.get("photo", id).catch(() => null); if (!u || !$("ipThumbs")) continue;
        const w = document.createElement("div"); w.className = "th"; w.style.width = "100%"; w.style.height = "auto"; w.innerHTML = `<img src="${u}" style="width:100%;height:auto;object-fit:contain">`;
        w.querySelector("img").onclick = () => viewPhoto(u); $("ipThumbs").append(w); } })();
    });
    map.on("mouseenter", "area-pt", () => { map.getCanvas().style.cursor = "pointer"; });
    map.on("mouseleave", "area-pt", () => { map.getCanvas().style.cursor = ""; });
    refresh();
  }

  /* ---- ドローン写真(オルソ): KMZの中の画像を、筆界の下・背景の上に重ねる ---- */
  function parseOverlays(text) {
    const d = new DOMParser().parseFromString(text, "application/xml"), out = [];
    for (const g of d.getElementsByTagName("GroundOverlay")) {
      const b = ["west", "south", "east", "north"].map(t => parseFloat(txt(g, t))), href = txt(g, "href");
      if (href && b.every(isFinite) && b[0] < b[2] && b[1] < b[3] && !parseFloat(txt(g, "rotation") || "0")) out.push({ href, b });
    }
    return out;
  }
  const shown = {};   // 出している画像: id -> 一時アドレス
  async function drawOverlays() {
    if (!map.getSource("areas")) return;
    const want = new Map(); for (const a of areas) if (a.ov && a.on) for (const o of a.ov) want.set(o.id, [a, o]);
    for (const id in shown) if (!want.has(id)) {
      if (map.getLayer("ov-" + id)) map.removeLayer("ov-" + id); if (map.getSource("ov-" + id)) map.removeSource("ov-" + id);
      if (shown[id]) URL.revokeObjectURL(shown[id]); delete shown[id];
    }
    for (const [id, [a, o]] of want) {
      if (id in shown) { if (map.getLayer("ov-" + id)) map.setPaintProperty("ov-" + id, "raster-opacity", a.op == null ? 1 : a.op); continue; }
      shown[id] = "";
      const bl = await FWStore.get("photo", id).catch(() => null);
      if (!bl || !(id in shown) || map.getSource("ov-" + id)) { if (!bl) delete shown[id]; continue; }
      const u = shown[id] = URL.createObjectURL(bl), [w, s, e, n] = o.b, up = map.getStyle().layers.find(l => !/^(b|ov)-/.test(l.id));
      map.addSource("ov-" + id, { type: "image", url: u, coordinates: [[w, n], [e, n], [e, s], [w, s]] });
      map.addLayer({ id: "ov-" + id, type: "raster", source: "ov-" + id, paint: { "raster-opacity": a.op == null ? 1 : a.op, "raster-fade-duration": 0 } }, up && up.id);
    }
  }
  async function addOverlays(name, ovs, files, fc) {
    const a = { id: "o" + Date.now() + Math.floor(Math.random() * 1000), name: name.replace(/\.[^.]+$/, ""), on: true, op: 1, fc, ov: [], ph: [] };
    setStatus("ドローン写真を保存しています…", 0);
    try {
      for (const o of ovs) {
        const key = decodeURIComponent(o.href).replace(/^\.?\//, ""), data = files[key]; if (!data) continue;
        const id = "i" + a.id + "_" + a.ov.length;
        await FWStore.put("photo", id, new Blob([data], { type: /\.webp$/i.test(key) ? "image/webp" : mimeOf(key) }));
        a.ov.push({ id, b: o.b }); a.ph.push(id);
      }
    } catch (e) { dropPhotos(a); setStatus("写真を保存できませんでした(携帯の空き容量が足りません)", 5000); return null; }
    if (!a.ov.length) { setStatus("「" + name + "」の写真を読めませんでした", 5000); return null; }
    areas.push(a); if (!save()) { areas.pop(); dropPhotos(a); return null; }
    refresh(); return a;
  }

  function fit(a) {
    let b = bboxOf(a.fc);
    for (const o of a.ov || []) b = b ? { w: Math.min(b.w, o.b[0]), s: Math.min(b.s, o.b[1]), e: Math.max(b.e, o.b[2]), n: Math.max(b.n, o.b[3]) } : { w: o.b[0], s: o.b[1], e: o.b[2], n: o.b[3] };
    if (!b) return;
    const m = $("menu"); if (m) m.classList.add("hidden");
    map.fitBounds([[b.w, b.s], [b.e, b.n]], { padding: 50, maxZoom: 18, duration: 900 });
  }
  function addFile(name, text, photos) {
    let fc;
    const t = text.replace(/^﻿/, "").trim();
    try { fc = t.startsWith("{") ? parseGeo(t) : parseKml(t); }
    catch (e) { setStatus("「" + name + "」を読み込めませんでした(KML/GeoJSONではありません)", 5000); return null; }
    if (!fc.features.length) { setStatus("「" + name + "」に境界(ポリゴン・線・点)が見つかりませんでした", 5000); return null; }
    const b = bboxOf(fc);
    if (!b || b.bad) { setStatus("「" + name + "」は緯度経度(WGS84)ではないため表示できません。QGISで『座標系=EPSG:4326』にして書き出してください", 7000); return null; }
    const base = name.replace(/\.[^.]+$/, "");
    const a = { id: "a" + Date.now() + Math.floor(Math.random() * 1000), name: base || "施業地", on: true, fc };
    if (photos) attachPhotos(a, photos);
    for (const ft of fc.features) if (ft.properties) delete ft.properties.imgs;
    areas.push(a);
    if (!save()) { areas.pop(); dropPhotos(a); return null; }
    refresh();
    return a;
  }
  // ---- KMZ(ZIP)を開く ----
  async function inflate(u8) {
    const ds = new DecompressionStream("deflate-raw");
    return new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(ds)).arrayBuffer());
  }
  async function unzip(buf) {
    const v = new DataView(buf), u8 = new Uint8Array(buf), dec = new TextDecoder(), out = {};
    let e = -1; for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 65600); i--) if (v.getUint32(i, true) === 0x06054b50) { e = i; break; }
    if (e < 0) throw new Error("zip");
    let p = v.getUint32(e + 16, true); const n = v.getUint16(e + 10, true);
    for (let k = 0; k < n; k++) {
      if (v.getUint32(p, true) !== 0x02014b50) break;
      const meth = v.getUint16(p + 10, true), cs = v.getUint32(p + 20, true), nl = v.getUint16(p + 28, true), el = v.getUint16(p + 30, true), cl = v.getUint16(p + 32, true), lho = v.getUint32(p + 42, true);
      const name = dec.decode(u8.subarray(p + 46, p + 46 + nl));
      const ds = lho + 30 + v.getUint16(lho + 26, true) + v.getUint16(lho + 28, true);
      const raw = u8.subarray(ds, ds + cs);
      if (!name.endsWith("/")) out[name] = meth === 0 ? raw : meth === 8 ? await inflate(raw) : null;
      p += 46 + nl + el + cl;
    }
    return out;
  }
  const b64 = u8 => { let s = ""; for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode.apply(null, u8.subarray(i, i + 8192)); return btoa(s); };
  function mimeOf(n) { return /\.png$/i.test(n) ? "image/png" : /\.gif$/i.test(n) ? "image/gif" : "image/jpeg"; }
  // 写真は端末内の保管庫に入れ、境界データ側には「写真の札(キー)」だけ持たせる
  const pendingPh = new Map();
  function attachPhotos(a, files) {
    a.ph = [];
    for (const ft of a.fc.features) {
      const imgs = ft.properties && ft.properties.imgs; if (!imgs) continue;
      for (const src of imgs) {
        const key = decodeURIComponent(src).replace(/^\.?\//, "");
        const data = files[key] || files[Object.keys(files).find(k => k.endsWith("/" + key.split("/").pop())) || ""];
        if (!data) continue;
        const id = "i" + a.id + "_" + a.ph.length;
        pendingPh.set(id, "data:" + mimeOf(key) + ";base64," + b64(data));
        a.ph.push(id); (ft.properties.ph = ft.properties.ph || []).push(id);
      }
    }
    const save2 = a.ph.map(id => FWStore.put("photo", id, pendingPh.get(id)).then(() => pendingPh.delete(id)));
    Promise.all(save2).catch(() => setStatus("写真を保存できませんでした(容量不足)", 4000));
  }
  function dropPhotos(a) { (a.ph || []).forEach(id => FWStore.del("photo", id).catch(() => {})); }
  async function addKmz(f) {
    let files;
    try { files = await unzip(await f.arrayBuffer()); } catch (e) { setStatus("「" + f.name + "」を開けませんでした", 5000); return null; }
    const kn = Object.keys(files).find(k => /(^|\/)doc\.kml$/i.test(k)) || Object.keys(files).find(k => /\.kml$/i.test(k));
    if (!kn) { setStatus("「" + f.name + "」にKMLが入っていません", 5000); return null; }
    const text = new TextDecoder().decode(files[kn]), ovs = parseOverlays(text);
    if (ovs.length) { const fc = parseKml(text); for (const ft of fc.features) delete ft.properties.imgs; return addOverlays(f.name, ovs, files, fc); }
    return addFile(f.name, text, files);
  }
  async function importFiles(files) {
    let last = null;
    for (const f of files) { const a = await addAny(f); if (a) last = a; }
    if (last) { fit(last); setStatus("「" + last.name + "」を表示しました", 3000); }
  }

  window.FWImport = importFiles;
  // 名前で探して、表示する・入れ替える(共有フォルダのオルソ画像で使う)
  window.FWArea = {
    has: n => areas.some(a => a.ov && a.name === n),
    isOn: n => areas.some(a => a.ov && a.name === n && a.on),
    set: (n, v) => { let c = false; for (const a of areas) if (a.ov && a.name === n && a.on !== v) { a.on = v; c = true; } if (c) { save(); refresh(); } },
    show: n => { const a = areas.find(x => x.ov && x.name === n); if (!a) return false; FWArea.set(n, true); fit(a); return true; },
    replace: async f => { const n = f.name.replace(/\.[^.]+$/, ""), old = areas.filter(x => x.ov && x.name === n), a = await addAny(f); if (!a) return false; old.forEach(dropPhotos); areas = areas.filter(x => !old.includes(x)); save(); refresh(); fit(a); return true; }
  };
  // その場所を含む施業地の名前(ドローン写真を優先し、なければ一番狭いもの)
  window.FWAreaAt = (x, y) => {
    let best = "", bs = Infinity;
    for (const a of areas) for (const b of a.ov ? a.ov.map(o => o.b) : [bboxOf(a.fc)].filter(Boolean).map(b => [b.w, b.s, b.e, b.n])) {
      if (x < b[0] || x > b[2] || y < b[1] || y > b[3]) continue;
      const s = (b[2] - b[0]) * (b[3] - b[1]) * (a.ov ? 1e-6 : 1); if (s < bs) { bs = s; best = a.name; }
    }
    return best;
  };

  function renderList() {
    const box = $("areaList"); if (!box) return;
    $("areaCount").textContent = areas.length;
    box.innerHTML = areas.length ? "" : '<div class="note">まだ読み込んでいません。</div>';
    for (const a of areas) {
      const row = document.createElement("div"); row.className = "muni";
      const cb = document.createElement("input"); cb.type = "checkbox"; cb.checked = a.on; cb.style.cssText = "width:22px;height:22px";
      cb.onchange = () => { a.on = cb.checked; save(); refresh(); };
      const sp = document.createElement("span"); sp.textContent = a.name;
      const go = document.createElement("button"); go.textContent = "表示"; go.onclick = () => fit(a);
      const del = document.createElement("button"); del.textContent = "削除";
      del.onclick = () => { if (confirm("「" + a.name + "」を削除します。よろしいですか?")) { dropPhotos(a); areas = areas.filter(x => x !== a); save(); refresh(); } };
      row.append(cb, sp, go, del); box.append(row);
      if (a.ov) {
        row.style.borderBottom = "0"; const r2 = document.createElement("label"); r2.className = "ovop"; r2.append("写真の濃さ");
        const sl = document.createElement("input"); sl.type = "range"; sl.min = 10; sl.max = 100; sl.value = Math.round((a.op == null ? 1 : a.op) * 100);
        sl.oninput = () => { a.op = sl.value / 100; for (const o of a.ov) if (map.getLayer("ov-" + o.id)) map.setPaintProperty("ov-" + o.id, "raster-opacity", a.op); };
        sl.onchange = save; r2.append(sl); box.append(r2);
      }
    }
    if (window.fwOrthoDraw) fwOrthoDraw();   // 共有フォルダ側の「表示・非表示」も合わせる
  }

  $("areaBtn").onclick = () => $("areaFile").click();
  $("areaFile").onchange = async e => { const fs = [...e.target.files]; e.target.value = ""; if (fs.length) await importFiles(fs); };

  // 名前に頼らず、中身の先頭でKMZ(写真入り)かKMLかを見分ける
  async function addAny(f) {
    const h = new Uint8Array(await f.slice(0, 2).arrayBuffer());
    return h[0] === 0x50 && h[1] === 0x4b ? addKmz(f) : addFile(f.name, await f.text());
  }
  // 他のアプリ(LINEなど)から「共有」されたファイルを受け取る
  async function takeShared() {
    if (!/[?&]shared=1/.test(location.search) || !("caches" in window)) return;
    history.replaceState(null, "", location.pathname);
    const c = await caches.open("fw-share"); let last = null;
    for (const req of await c.keys()) {
      const r = await c.match(req); const name = decodeURIComponent(req.url.split("/").pop());
      const a = await addAny(new File([await r.blob()], name)); if (a) last = a;
      await c.delete(req);
    }
    if (last) { fit(last); setStatus("「" + last.name + "」を表示しました", 3000); }
  }

  // Androidアプリ版: 他のアプリ(LINEなど)で「開く」ように渡されたファイルを受け取る
  async function takeNative() {
    try {
      if (!window.FWNative) return;
      const arr = JSON.parse(window.FWNative.takePending() || "[]"); let last = null;
      let old = false;
      for (const f of arr) {
        let a;
        if (f.b64) { const s = atob(f.b64), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); a = await addAny(new File([u], f.name)); }
        else { a = addFile(f.name, f.text); if (/<GroundOverlay/.test(f.text || "")) old = true; }
        if (a) last = a;
      }
      if (last) { fit(last); setStatus("「" + last.name + "」を表示しました", 3000); }
      if (old) setStatus("このアプリの版では、写真を受け取れません。☰メニューの「施業地・ドローン写真を読み込む」から入れてください", 9000);
    } catch (e) {}
  }
  window.fwNativeCheck = takeNative;

  // 地図の準備ができるまで、層の追加を繰り返し試す
  let tries = 0;
  const iv = setInterval(() => {
    try { initLayers(); } catch (e) { if (++tries < 300) return; }
    clearInterval(iv);
    if (map.getSource("areas")) { map.on("moveend", toTop); takeShared(); takeNative(); }
  }, 200);
  renderList();
})();
