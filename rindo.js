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
  const wipe = async () => { if (window.FWYama) FWYama.wipe(); st = null; geo = null; ready = false; hide(); try { await kv("readwrite", s => s.clear()); } catch (e) {} render(); };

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
    } catch (e) { setTimeout(show, 500); }
  }
  function hide() { for (const l of LAY) if (map.getLayer(l)) map.removeLayer(l); if (map.getSource("rindo")) map.removeSource("rindo"); }
  function clear() { if (selId < 0) return; selId = -1; if (map.getLayer("rindo-sel")) map.setFilter("rindo-sel", ["==", ["get", "i"], -1]); }
  const near = pt => on && map.getLayer("rindo-line") ? map.queryRenderedFeatures([[pt.x - 10, pt.y - 10], [pt.x + 10, pt.y + 10]], { layers: ["rindo-line"] }) : [];
  /* パソコン: 線に近づいたら矢印にする(押すと情報が出る範囲と同じ) */
  let arrow = false, moveAt = null;
  function point(v) {
    const s = map.getCanvas().style;
    if (v && !arrow && s.cursor === "") { s.cursor = "default"; arrow = true; }
    else if (!v && arrow) { if (s.cursor === "default") s.cursor = ""; arrow = false; }
  }
  map.on("mousemove", e => {
    if (e.originalEvent.buttons || (window.FWMeasure && FWMeasure.on())) { point(false); return; }
    if (!moveAt) requestAnimationFrame(() => { const p = moveAt; moveAt = null; if (!(window.FWMeasure && FWMeasure.on())) point(near(p).length > 0); });
    moveAt = e.point;
  });
  map.on("mouseout", () => point(false)); map.on("dragstart", () => point(false));
  function hit(pt) {   // 林道の線の近く(指1本ぶん)を押したら、林道の情報を出す
    const fs = near(pt);
    if (!fs.length) return false;
    const p = fs[0].properties; closeSheet();
    selId = p.i; map.setFilter("rindo-sel", ["==", ["get", "i"], p.i]);
    const wd = w => esc(w) + (/^[\d.～~\- ]+$/.test(w) ? " m" : "");
    const row = (k, v) => v ? `<b>${k}</b><span>${v}</span>` : "";
    $("sheetBody").innerHTML = `<div class="sub">林道名</div><h2>${esc(p.n || "(名前の登録なし)")}</h2><div class="kv">` +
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
  function turn(v) {   // 表示・非表示(メニューのチェックと、地図の右のボタンの両方から使う)
    on = v; ls.set("fw-rindo-on", on); if (!on) point(false); if (!on && selId >= 0) { clear(); closeSheet(); } show(); render();
    if (on && !ready) setStatus("林道の利用確認が必要です。電波のある場所で、アプリを開いてください", 5000);
    else setStatus(on ? "林道を表示しました" : "林道を隠しました", 1800);
  }
  $("rdBtn").onclick = () => turn(!on);
  function render() {
    if (st) {
      box.innerHTML = `<label class="row"><input type="checkbox" id="chkRindo"> 林道を表示</label><p class="note">${esc(st.name)}さんとして利用中です。青い線を押すと、林道名や幅員が出ます。地図の右にある道のマークのボタンでも、表示を切り替えられます。</p><button class="wide" id="rdDel">この端末から林道データを消す</button>`;
      $("chkRindo").checked = on;
      $("chkRindo").onchange = e => turn(e.target.checked);
      $("rdDel").onclick = async () => { if (!confirm("この端末から林道データを消します。もう一度見るには、パスワードが必要です。")) return; const d = st.did; if (navigator.onLine) ask({ a: "release", did: d }).catch(() => {}); await wipe(); };
    } else box.innerHTML = "";
    $("rdBtn").classList.toggle("hidden", !st); $("rdBtn").classList.toggle("on", !!st && on);
    $("rindoSec").classList.toggle("hidden", !st);   // 認証していない端末には、何も出さない
    if (window.FWYama) FWYama.update(okNow());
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
        const old = st && st.did, did = crypto.randomUUID(), j = await ask({ a: "open", pw, did });
        if (j.ok) {
          on = true; ls.set("fw-rindo-on", true); await take(j, did); render();
          if (old) ask({ a: "release", did: old }).catch(() => {});   // 入れ直したときは前の登録を外し、台数を増やさない
          closeDlg(); $("menu").classList.add("hidden"); setStatus("林道を表示しました", 3000); return; }
        $("rdMsg").textContent = old && /いっぱい/.test(j.msg || "") ? "パスワードは合っています。この端末は登録済みなので、「閉じる」を押せばそのまま使えます。" : j.msg || "見られませんでした";
      } catch (e) { $("rdMsg").textContent = "読み込めませんでした。電波のある場所で、もう一度お試しください。"; }
      b.disabled = false;
    };
  }

  /* 共有フォルダ(share.js)の入口: 認証できている端末だけ */
  const okNow = () => !!st && Date.now() - st.last < GRACE;
  async function shareAsk(o) {
    if (!okNow()) return { ok: false, msg: "利用の確認が必要です。電波のある場所で、アプリを開き直してください" };
    const j = await ask(Object.assign({}, o, { did: st.did }));
    if (j && j.stop) { await check(); return { ok: false, msg: "共有フォルダの利用が止められています" }; }
    return j;
  }
  window.FWRindo = { hit, clear, member: okNow, ask: shareAsk, did: () => st && st.did };
  if (!RINDO_URL) return;
  /* 入口: メニューの一番下の版の表示を、続けて5回押す */
  let taps = [];
  $("ver").addEventListener("click", () => {
    const t = Date.now(); taps = taps.filter(x => t - x < 3000); taps.push(t);
    if (taps.length >= 5) { taps = []; login(); }   // 登録済みの端末でも出す(閉じても、まちがえても、今の登録はそのまま)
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
