/* 共有フォルダ(管理者マップを開ける人だけ): 写真つきメモ・記録をGoogleドライブへ送る/読み込む */
(() => {
  const $ = id => document.getElementById(id);
  const member = () => !!(window.FWRindo && FWRindo.member());
  function refresh() { const b = $("shareBox"); if (b) b.classList.toggle("hidden", !member()); }
  refresh(); setInterval(refresh, 1500);

  const ask = o => FWRindo.ask(o);
  const toB64 = blob => new Promise((res, rej) => { const f = new FileReader(); f.onload = () => res(String(f.result).split(",")[1]); f.onerror = rej; f.readAsDataURL(blob); });
  const fromB64 = b => { const s = atob(b), a = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return a; };
  const fmtT = t => { const d = new Date(t), p = FWKmz.p2; return (d.getMonth() + 1) + "/" + d.getDate() + " " + p(d.getHours()) + ":" + p(d.getMinutes()); };
  const fmtS = n => n > 1048576 ? (n / 1048576).toFixed(1) + "MB" : Math.max(1, Math.round(n / 1024)) + "KB";
  const esc = s => String(s).replace(/[<>&"]/g, c => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" }[c]));

  async function upload(onlyToday) {
    closeDlg(); setStatus("共有フォルダへ送る準備をしています…", 0);
    let r;
    try { r = await FWKmz.build(onlyToday); } catch (e) { setStatus("", 0); alert("作成に失敗しました"); return; }
    if (!r.nMemo && !r.nTrack) { setStatus("", 0); alert("送るメモ・記録がありません。"); return; }
    if (!navigator.onLine) { setStatus("", 0); alert("電波のある場所で、もう一度お試しください。"); return; }
    try {
      setStatus("送っています(" + fmtS(r.blob.size) + ")…", 0);
      const d = new Date(), p = FWKmz.p2;
      const name = d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + "-" + p(d.getHours()) + p(d.getMinutes());
      const j = await ask({ a: "put", fname: name, data: await toB64(r.blob) });
      setStatus("", 0);
      if (j.ok) setStatus("共有フォルダへ送りました(メモ" + r.nMemo + "件・写真" + r.nPhoto + "枚・記録" + r.nTrack + "本)", 6000);
      else alert(j.msg || "送れませんでした");
    } catch (e) { setStatus("", 0); alert("送れませんでした。電波のある場所で、もう一度お試しください。"); }
  }
  $("shareUp").onclick = () => {
    if (!member()) return;
    openDlg(`<h3>共有フォルダへ送る</h3><div class="note">このアプリのメモ(写真つき)と移動の記録を、会社の共有フォルダへ送ります。送ったあとも、この端末のメモは残ります。</div>
      <div class="act"><button class="alt" id="sAll">すべて</button><button class="alt" id="sToday">今日の分だけ</button></div>
      <div class="act"><button id="sC">閉じる</button></div>`);
    $("sAll").onclick = () => upload(false); $("sToday").onclick = () => upload(true); $("sC").onclick = closeDlg;
  };

  async function pick(f) {
    closeDlg(); setStatus("読み込んでいます…", 0);
    try {
      const j = await ask({ a: "get", id: f.id });
      if (!j.ok) { setStatus("", 0); alert(j.msg || "読み込めませんでした"); return; }
      const file = new File([fromB64(j.data)], j.name || f.name, { type: "application/vnd.google-earth.kmz" });
      setStatus("", 0); await FWImport([file]);
    } catch (e) { setStatus("", 0); alert("読み込めませんでした。電波のある場所で、もう一度お試しください。"); }
  }
  /* ---- オルソ画像(共有フォルダの中の「オルソ画像」に入れたKMZ) ---- */
  let orthos = ls.get("fw-ortho", []), got = ls.get("fw-ortho-got", {}), looked = 0;
  const base = n => n.replace(/\.[^.]+$/, "");
  function drawOrtho() {
    const box = $("orthoList"); if (!box) return;
    $("orthoCount").textContent = orthos.length ? orthos.length + "件" : "";
    box.innerHTML = orthos.length ? "" : '<div class="note">' + (looked ? "まだ入っていません。" : "電波のある場所で開くと、一覧が出ます。") + "</div>";
    for (const f of orthos) {
      const n = base(f.name), has = FWArea.has(n), on = has && FWArea.isOn(n), old = has && got[n] && got[n] < f.t;
      const row = document.createElement("div"); row.className = "muni";
      const sp = document.createElement("span"); sp.innerHTML = esc(n) + '<small class="md">' + fmtS(f.size) + (old ? " / 新しい写真があります" : has ? (on ? " / 表示中" : " / 非表示") : "") + "</small>";
      const add = (t, fn, off) => { const b = document.createElement("button"); b.textContent = t; b.onclick = fn; b.disabled = !!off; row.append(b); };
      row.append(sp);
      if (has) {
        add("表示", () => { if (!FWArea.show(n)) drawOrtho(); });
        add("非表示", () => { FWArea.set(n, false); setStatus("「" + n + "」を隠しました", 1800); }, !on);
      }
      if (!has || old) add(old ? "更新" : "読み込む", () => getOrtho(f, n));
      box.append(row);
    }
  }
  window.fwOrthoDraw = drawOrtho;
  async function getOrtho(f, n) {
    if (!navigator.onLine) { alert("電波のある場所で、もう一度お試しください。"); return; }
    setStatus("オルソ画像を読み込んでいます(" + fmtS(f.size) + ")…", 0);
    try {
      const j = await ask({ a: "get", box: "ortho", id: f.id });
      if (!j.ok) { setStatus("", 0); alert(j.msg || "読み込めませんでした"); return; }
      const ok = await FWArea.replace(new File([fromB64(j.data)], j.name || f.name, { type: "application/vnd.google-earth.kmz" }));
      if (ok) { got[n] = f.t; ls.set("fw-ortho-got", got); setStatus("「" + n + "」を表示しました", 3000); }
    } catch (e) { setStatus("", 0); alert("読み込めませんでした。電波のある場所で、もう一度お試しください。"); }
    drawOrtho();
  }
  async function lookOrtho() {
    drawOrtho(); if (!member() || !navigator.onLine || Date.now() - looked < 60e3) return;
    try { const j = await ask({ a: "list", box: "ortho" }); if (j.ok) { orthos = (j.files || []).sort((a, b) => a.name.localeCompare(b.name, "ja")); looked = Date.now(); ls.set("fw-ortho", orthos); drawOrtho(); } } catch (e) {}
  }
  $("orthoTree").addEventListener("toggle", () => { if ($("orthoTree").open) lookOrtho(); });
  $("menuBtn").addEventListener("click", () => { if ($("orthoTree").open) lookOrtho(); else drawOrtho(); });

  $("shareDown").onclick = async () => {
    if (!member()) return;
    if (!navigator.onLine) { alert("電波のある場所で、もう一度お試しください。"); return; }
    setStatus("共有フォルダを見ています…", 0);
    let j;
    try { j = await ask({ a: "list" }); } catch (e) { setStatus("", 0); alert("通信できませんでした"); return; }
    setStatus("", 0);
    if (!j.ok) { alert(j.msg || "読み込めませんでした"); return; }
    const files = j.files || [];
    openDlg('<h3>共有フォルダから読み込む</h3><div class="note">新しい順に40件まで出ます。押すと、地図に読み込みます。</div><div id="shList">' +
      (files.length ? "" : "<p>まだ何も送られていません。</p>") + '</div><div class="act"><button id="shC">閉じる</button></div>');
    const box = $("shList");
    files.forEach(f => {
      const row = document.createElement("div"); row.className = "muni";
      const sp = document.createElement("span"); sp.innerHTML = esc(f.name) + '<br><small>' + fmtT(f.t) + " / " + fmtS(f.size) + "</small>";
      const b = document.createElement("button"); b.textContent = "読み込む"; b.onclick = () => pick(f);
      row.append(sp, b); box.append(row);
    });
    $("shC").onclick = closeDlg;
  };
})();
