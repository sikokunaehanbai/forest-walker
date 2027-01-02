/* 自社の山: 管理者マップを開ける人のうち、許可された人だけに表示する
   ・山の一覧や区域は、このリポジトリに置かない。非公開の場所から、許可された端末だけに渡される
   ・端末には暗号化して保存し、鍵は取り出せない形(CryptoKey)で持つ
   ・許可が外れた端末では、次に通信できたときにデータを消す */
(() => {
  const $ = id => document.getElementById(id);
  const box = $("yamaBox"); if (!box || !window.FWRindo) return;
  const GRACE = 30 * 864e5, AGAIN = 10 * 6e4;   // 通信なしで使える期間 / 続けて確かめない間隔
  const KUBUN = { "伐って植える山": "#e07b00", "広葉樹の山": "#7cb518", "残す山": "#00695c", "混交林": "#8e24aa" }, PLAIN = "#2e9e4f";   // 区分が決まるまでは一色
  let st = null, geo = null, loaded = false, allow = false, on = ls.get("fw-yama-on", true), selId = -1, busy = false, asked = 0, askedBy = "", gen = 0;

  /* ---- 端末内の保存 ---- */
  const db = () => new Promise((res, rej) => { const r = indexedDB.open("fw-yama", 1); r.onupgradeneeded = () => r.result.createObjectStore("kv"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  async function kv(mode, fn) { const d = await db(); try { return await new Promise((res, rej) => { const t = d.transaction("kv", mode), q = fn(t.objectStore("kv")); t.oncomplete = () => res(q.result); t.onerror = t.onabort = () => rej(t.error); }); } finally { d.close(); } }
  const save = () => kv("readwrite", s => s.put(st, "st"));
  async function wipe() { gen++; st = null; geo = null; asked = 0; hide(); render(); try { await kv("readwrite", s => s.clear()); } catch (e) {} }

  /* ---- 復号 ---- */
  const b64 = s => { const t = atob(s), a = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) a[i] = t.charCodeAt(i); return a; };
  async function build(s) {
    const raw = await crypto.subtle.decrypt({ name: "AES-GCM", iv: s.enc.slice(0, 12) }, s.key, s.enc.slice(12));
    const j = JSON.parse(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream("gzip"))).text());
    const ring = d => { let x = 0, y = 0; const o = []; for (let q = 0; q < d.length; q += 2) { x += d[q]; y += d[q + 1]; o.push([x / 1e6, y / 1e6]); } return o; };
    return { type: "FeatureCollection", features: j.f.map((a, i) => ({
      type: "Feature", id: i, properties: { i, no: a[0], o: a[1], k: a[2], c: a[3], ha: a[4], sp: a[5], pl: a[6], cut: a[7], t: a[8], q: a[9], ku: a[10] },
      geometry: { type: "MultiPolygon", coordinates: a[11].map(p => p.map(ring)) }
    })) };
  }

  /* ---- 許可の確認と受け取り ---- */
  const fresh = () => !!st && Date.now() - st.last < GRACE;
  const usable = () => allow && fresh() && !!geo;
  async function sync() {
    const did = FWRindo.did();
    if (busy || !allow || !did || !navigator.onLine || (askedBy === did && Date.now() - asked < AGAIN)) return;
    busy = true; const g = gen;
    try {
      const j = await FWRindo.ask({ a: "yama", ver: st && st.did === did ? st.ver : "" });
      if (g !== gen || FWRindo.did() !== did) return;   // 待っている間に利用が止まった・人が替わった
      if (j && j.allow === false) { await wipe(); asked = Date.now(); askedBy = did; return; }
      if (j && j.ok && j.allow === undefined) { asked = Date.now(); askedBy = did; }   // サーバーが未対応: しばらく聞き直さない
      if (!j || !j.ok || j.allow !== true) return;      // 通信の失敗や未対応の返事では、何も変えない
      if (j.data) {
        const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]), iv = crypto.getRandomValues(new Uint8Array(12));
        const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, b64(j.data))), enc = new Uint8Array(12 + ct.length); enc.set(iv); enc.set(ct, 12);
        const s = { did, ver: j.ver, last: Date.now(), key, enc }, n = await build(s);
        if (g !== gen) return;
        st = s; geo = n; hide();
      } else if (st && st.ver === j.ver) st.last = Date.now();
      else return;
      asked = Date.now(); askedBy = did; await save(); if (g !== gen) { await kv("readwrite", s => s.clear()); return; }
      if (!geo) geo = await build(st);
    } catch (e) {} finally { busy = false; show(); render(); if (allow && FWRindo.did() !== did) sync(); }
  }
  /* rindo.js から、利用の状態が変わるたびに呼ばれる */
  async function update(ok) {
    allow = ok;
    if (ok && !loaded) {
      loaded = true;
      try { const s = (await kv("readonly", q => q.get("st"))) || null; if (s && s.did === FWRindo.did() && !st) { st = s; if (fresh()) geo = await build(s); } } catch (e) {}
    }
    if (st && st.did !== FWRindo.did() && ok) await wipe();   // 別の人で入り直した
    show(); render(); sync();
  }

  /* ---- 地図 ---- */
  const LAY = ["yama-fill", "yama-line", "yama-q", "yama-sel"];
  function show() {
    if (!usable()) { hide(); return; }
    if (!map.isStyleLoaded() && !map.getSource("areas")) { setTimeout(show, 300); return; }
    try {
      if (!map.getSource("yama")) {
        const before = ["rindo-casing", "area-fill"].find(l => map.getLayer(l));
        const col = ["match", ["get", "ku"], ...Object.entries(KUBUN).flat(), PLAIN], join = { "line-join": "round" };
        const w = ["interpolate", ["linear"], ["zoom"], 9, 1, 13, 2, 17, 4];
        map.addSource("yama", { type: "geojson", data: geo });
        map.addLayer({ id: "yama-fill", type: "fill", source: "yama", paint: { "fill-color": col, "fill-opacity": 0.3 } }, before);
        map.addLayer({ id: "yama-line", type: "line", source: "yama", filter: ["!=", ["get", "q"], 1], layout: join, paint: { "line-color": col, "line-width": w } }, before);
        map.addLayer({ id: "yama-q", type: "line", source: "yama", filter: ["==", ["get", "q"], 1], layout: join, paint: { "line-color": "#d84315", "line-width": w, "line-dasharray": [2, 1.5] } }, before);
        map.addLayer({ id: "yama-sel", type: "line", source: "yama", filter: ["==", ["get", "i"], -1], layout: join, paint: { "line-color": "#ff2d2d", "line-width": 4 } }, before);
      }
      for (const l of LAY) map.setLayoutProperty(l, "visibility", on ? "visible" : "none");
    } catch (e) { setTimeout(show, 500); }
  }
  function hide() { if (selId >= 0) { clear(); closeSheet(); } for (const l of LAY) if (map.getLayer(l)) map.removeLayer(l); if (map.getSource("yama")) map.removeSource("yama"); }
  function clear() { if (selId < 0) return; selId = -1; if (map.getLayer("yama-sel")) map.setFilter("yama-sel", ["==", ["get", "i"], -1]); }
  const jdate = s => { const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(s); return m ? +m[1] + "年" + +m[2] + "月" + +m[3] + "日" : s; };
  function hit(pt) {
    if (!on || !usable() || !map.getLayer("yama-fill")) return false;
    const f = map.queryRenderedFeatures(pt, { layers: ["yama-fill"] })[0]; if (!f) return false;
    const p = f.properties, at = map.unproject(pt); closeSheet(); selId = p.i; map.setFilter("yama-sel", ["==", ["get", "i"], p.i]);
    const row = (k, v) => v ? `<b>${k}</b><span>${esc(String(v))}</span>` : "";
    $("sheetBody").innerHTML = `<div class="sub">自社の山</div><h2>${esc(p.o + " " + (p.k ? p.k + " " : "") + p.c)}</h2><div class="kv">` +
      row("区分", p.ku) + row("登記の面積", p.ha ? (p.ha >= 0.01 ? (+p.ha).toFixed(2) + " ha" : Math.round(p.ha * 1e4) + " ㎡") : "") + row("地目", p.t) + row("樹種", p.sp) +
      row("植栽日", p.pl && jdate(p.pl)) + row("伐採日", p.cut && jdate(p.cut)) + row("台帳番号", p.no) + row("確認", p.q ? "所有の確認が必要" : "") +
      `</div><div class="note">社内だけの情報です。社外の人に見せたり、渡したりしないでください。境界は参考の位置です。</div>
      <div class="act"><button class="alt" id="ymFude">この場所の筆を見る</button></div>`;
    $("sheet").classList.remove("hidden");
    $("ymFude").onclick = () => {
      const lay = fillLayerIds().filter(i => map.getLayer(i)), q = lay.length ? map.queryRenderedFeatures(map.project(at), { layers: lay })[0] : null;
      if (q) showParcel(q); else setStatus("この場所の筆は見つかりません。地図を拡大してください", 3000);
    };
    return true;
  }

  /* ---- メニュー ---- */
  function turn(v) {   // メニューのチェックと、地図の右のボタンの両方から使う
    on = v; ls.set("fw-yama-on", on); if (!on && selId >= 0) { clear(); closeSheet(); } show(); render();
    setStatus(on ? "自社の山を表示しました" : "自社の山を隠しました", 1800);
  }
  $("ymBtn").onclick = () => turn(!on);
  function render() {
    $("ymBtn").classList.toggle("hidden", !usable()); $("ymBtn").classList.toggle("on", on);   // 見られない端末には、ボタンも出さない
    if (!usable()) { box.innerHTML = ""; return; }
    box.innerHTML = `<label class="row"><input type="checkbox" id="chkYama"> 自社の山を表示(${geo.features.length}筆)</label><p class="note">色の付いた区域を押すと、地番や樹種が出ます。区分の色は、だいだい=伐って植える山、黄緑=広葉樹の山、紫=混交林、深緑=残す山、緑=区分がまだの山です。赤茶の点線は、所有の確認が必要な山です。地図の右にある山のマークのボタンでも、表示を切り替えられます。</p><button class="wide" id="ymUp">台帳の変更を取り込む</button>`;
    $("chkYama").checked = on;
    $("chkYama").onchange = e => turn(e.target.checked);
    $("ymUp").onclick = pull;
  }
  /* 台帳を直したあとに押す: サーバーで台帳を読み直し、この端末にも受け取る */
  async function pull() {
    if (!navigator.onLine) { alert("電波のある場所で、もう一度お試しください。"); return; }
    const b = $("ymUp"); b.disabled = true; b.textContent = "取り込んでいます…(数十秒かかることがあります)";
    let m;
    try {
      const j = await FWRindo.ask({ a: "yama", up: 1 });
      if (j && j.ok && j.allow === true && j.n) { asked = 0; await sync(); m = "台帳を取り込みました。地図に出る山は " + j.n + "筆です。" + (j.none ? "\n場所の図がまだない山が " + j.none + "筆あります。" : ""); }
      else if (j && j.allow === false) { asked = 0; await sync(); m = "自社の山を見る許可がありません。"; }
      else m = "取り込めませんでした。地図は前のままです。\n" + ((j && j.msg) || "");
    } catch (e) { m = "取り込めませんでした。電波のある場所で、もう一度お試しください。"; }
    render(); alert(m);
  }
  setInterval(() => { if (geo && !usable()) { show(); render(); } }, 6e4);   // 開いたままでも、期限が過ぎたら隠す
  window.FWYama = { update, wipe, hit, clear };
  update(FWRindo.member());
})();
