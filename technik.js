/* APC 4.1 Beta – Technik-Check (Variante A «Ein Tipp»): Squat, Liegestütz oder Plank Hold direkt filmen oder Video auswählen, Körperpunkte erkennen, Haltung messen, ein Tipp.
   Eigenständige Datei: Der Rest der App ruft nur APCTechnik.kachel(), .bind(), .open() und .leave() auf.
   - Das Video wird nur auf dem Gerät ausgewertet: nie hochgeladen, nie gespeichert.
   - Gespeichert werden nur Messwerte (apc.technik.v1, mit Cloud-Abgleich); der Verlauf steht unter Fortschritt → Analytics → Technik.
   - Erkennung: pose/ (Modelle von Google MediaPipe, Apache-Lizenz 2.0; Rechenkern pose.wasm, Quelle pose/pose.c). Keine fremden Server. */
(function(){
  'use strict';
  const KEY = 'apc.technik.v1', MAX = 60;
  /* Vorläufige Zielwerte – vom Athletiktrainer bestätigen lassen. Nur hier ändern. */
  const ZIEL = { knie:90, neigung:45, ferse:.15, innen:.12, schief:8, ellbogen:95, linie:15 };   // innen: Knie weiter innen als der Fuss, in Schulterbreiten; schief: Schultern in Grad; Liegestütz – ellbogen: Winkel ganz unten, linie: Abweichung der Hüfte von der geraden Linie in Grad
  const MIN_SEK = 3, MAX_SEK = 30, MAX_BILDER = 260;
  const el = id => document.getElementById(id);
  const load = () => { try { const a = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(a) ? a : []; } catch(e){ return []; } };
  const save = L => { try { localStorage.setItem(KEY, JSON.stringify(L.slice(-MAX))); return true; } catch(e){ return false; } };
  const day = iso => { try { return new Date(iso).toLocaleDateString(window.APC_LOCALE || 'de-CH', { day:'2-digit', month:'2-digit', year:'numeric' }); } catch(e){ return ''; } };

  /* ---------- Körpererkennung ---------- */
  const sig = v => 1 / (1 + Math.exp(-v));
  const Pose = (() => {
    let ready = null, X, punkte, person, anchors, cv, cx;
    async function get(name, onBytes){
      const r = await fetch('pose/' + name); if (!r.ok) throw new Error('laden');
      if (!r.body || !r.body.getReader){ const b = new Uint8Array(await r.arrayBuffer()); onBytes(b.length); return b; }
      const rd = r.body.getReader(), parts = []; let n = 0;
      for (;;){ const { done, value } = await rd.read(); if (done) break; parts.push(value); n += value.length; onBytes(value.length); }
      const out = new Uint8Array(n); let o = 0; parts.forEach(p => { out.set(p, o); o += p.length; }); return out;
    }
    function net(b){
      const hl = new DataView(b.buffer, b.byteOffset).getUint32(0, true), H = JSON.parse(new TextDecoder().decode(b.subarray(4, 4 + hl))), body = b.subarray(4 + hl);
      const need = n => { const p = X.alloc(n); if (!p) throw new Error('speicher'); return p; };
      const W = need(H.n * 4), A = need(H.arena * 4), P = need(H.prog.length * 4), src = need(body.length);
      new Uint8Array(X.memory.buffer, src, body.length).set(body); X.expand(src, W, H.n, H.sparse);
      new Int32Array(X.memory.buffer, P, H.prog.length).set(H.prog);
      return { size:H.size, input:() => new Float32Array(X.memory.buffer, A + H.input * 4, H.size * H.size * 3),
        run:() => { X.run(P, A, W); return H.out.map(o => new Float32Array(X.memory.buffer, A + o[0] * 4, o[1])); } };
    }
    function init(onProgress){
      if (ready) return ready;
      let sum = 0; const TOTAL = 8.34e6, add = n => { sum += n; onProgress && onProgress(Math.min(1, sum / TOTAL)); };
      ready = (async () => {
        if (typeof WebAssembly !== 'object') throw new Error('alt');
        const [w, a, b] = await Promise.all([get('pose.wasm', add), get('punkte.bin', add), get('person.bin', add)]);
        let m; try { m = await WebAssembly.instantiate(w, {}); } catch(e){ throw new Error('alt'); }
        X = m.instance.exports; punkte = net(a); person = net(b);
        anchors = []; [[28, 2], [14, 2], [7, 6]].forEach(([n, k]) => { for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) for (let i = 0; i < k; i++) anchors.push([(x + .5) / n, (y + .5) / n]); });
        cv = document.createElement('canvas'); cx = cv.getContext('2d', { willReadFrequently:true });
      })();
      ready.catch(() => { ready = null; });
      return ready;
    }
    /* Quadratischen, evtl. gedrehten Ausschnitt lesen (Rand schwarz) */
    function crop(src, roi, net, lo, hi){
      const n = net.size; if (cv.width !== n){ cv.width = cv.height = n; }
      cx.setTransform(1, 0, 0, 1, 0, 0); cx.fillStyle = '#000'; cx.fillRect(0, 0, n, n);
      const s = n / roi.size; cx.translate(n / 2, n / 2); cx.rotate(-roi.rot); cx.scale(s, s); cx.translate(-roi.x, -roi.y);
      cx.drawImage(src, 0, 0, src.videoWidth || src.width, src.videoHeight || src.height);
      const d = cx.getImageData(0, 0, n, n).data, f = net.input(), k = (hi - lo) / 255;
      for (let i = 0, j = 0; i < d.length; i += 4){ f[j++] = d[i] * k + lo; f[j++] = d[i + 1] * k + lo; f[j++] = d[i + 2] * k + lo; }
    }
    const roiOf = (c, p) => { const dx = p[0] - c[0], dy = p[1] - c[1]; let r = Math.PI / 2 - Math.atan2(-dy, dx); r -= 2 * Math.PI * Math.floor((r + Math.PI) / (2 * Math.PI)); return { x:c[0], y:c[1], size:Math.hypot(dx, dy) * 2 * 1.25, rot:r }; };
    function finden(src){
      const w = src.videoWidth || src.width, h = src.videoHeight || src.height, S = Math.max(w, h);
      crop(src, { x:w / 2, y:h / 2, size:S, rot:0 }, person, -1, 1);
      const [box, sc] = person.run(); let b = 0; for (let i = 1; i < sc.length; i++) if (sc[i] > sc[b]) b = i;
      if (sig(sc[b]) < .5) return null;
      const pt = k => [(box[b * 12 + 4 + 2 * k] / 224 + anchors[b][0] - .5) * S + w / 2, (box[b * 12 + 5 + 2 * k] / 224 + anchors[b][1] - .5) * S + h / 2];
      return roiOf(pt(0), pt(1));
    }
    function messen(src, roi){
      crop(src, roi, punkte, 0, 1);
      const [L, flag, H] = punkte.run(); if (sig(flag[0]) < .5) return null;
      const c = Math.cos(roi.rot), s = Math.sin(roi.rot), out = [];
      for (let i = 0; i < 35; i++){
        let x = L[i * 5] / 256, y = L[i * 5 + 1] / 256;
        const hx = Math.floor(x * 64), hy = Math.floor(y * 64);   // Verfeinerung mit der Wärmekarte (7 × 7)
        if (hx >= 0 && hy >= 0 && hx < 64 && hy < 64){
          let sw = 0, sx = 0, sy = 0, mx = 0;
          for (let v = Math.max(0, hy - 3); v < Math.min(64, hy + 4); v++) for (let u = Math.max(0, hx - 3); u < Math.min(64, hx + 4); u++){ const q = sig(H[(v * 64 + u) * 39 + i]); sw += q; sx += q * u; sy += q * v; if (q > mx) mx = q; }
          if (mx >= .5 && sw > 0){ x = sx / sw / 64; y = sy / sw / 64; }
        }
        const dx = (x - .5) * roi.size, dy = (y - .5) * roi.size;
        out.push([roi.x + dx * c - dy * s, roi.y + dx * s + dy * c, Math.min(sig(L[i * 5 + 3]), sig(L[i * 5 + 4]))]);
      }
      return { p:out.slice(0, 33), roi:roiOf(out[33], out[34]) };
    }
    let last = null;
    return { init, reset(){ last = null; }, bild(src){   // ein Bild: Punkte (Bildpixel) oder null
      let r = last ? messen(src, last) : null;
      if (!r){ const roi = finden(src); if (roi) r = messen(src, roi); }
      last = r ? r.roi : null; return r ? r.p : null; } };
  })();

  /* ---------- Auswertung (nur Zahlen, ohne Bild) ---------- */
  const med = a => { const b = a.slice().sort((x, y) => x - y); return b.length ? b[b.length >> 1] : 0; };
  const pct = (a, q) => { const b = a.slice().sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.floor(b.length * q))]; };
  function auswerten(F){
    const G = F.filter(f => f.p); if (G.length < 10 || G.length < F.length * .6) return { fehler:'person' };
    const vis = ids => G.reduce((s, f) => s + ids.reduce((q, i) => q + f.p[i][2], 0) / ids.length, 0) / G.length;
    const li = [11, 23, 25, 27, 29, 31], re = [12, 24, 26, 28, 30, 32], links = vis(li) >= vis(re), S = links ? li : re;
    if (vis([S[1], S[2], S[3]]) < .5 || vis([S[3], S[5]]) < .4) return { fehler:'koerper' };
    const arm = links ? [13, 15] : [14, 16], ids = S.concat(arm);
    // glätten: Median über 3 Bilder, dann leicht mitteln
    const at = (k, i, c) => G[Math.max(0, Math.min(G.length - 1, k))].p[i][c];
    const m1 = G.map((f, k) => ids.map(i => [0, 1].map(c => med([at(k - 1, i, c), at(k, i, c), at(k + 1, i, c)]))));
    const Q = m1.map((a, k) => { const b = m1[Math.max(0, k - 1)], d = m1[Math.min(m1.length - 1, k + 1)]; return a.map((p, i) => [0, 1].map(c => (b[i][c] + 4 * p[c] + d[i][c]) / 6)); });
    const dir = med(Q.map(q => q[5][0] - q[4][0])) >= 0 ? 1 : -1, deg = 180 / Math.PI;
    const M = Q.map((q, k) => {
      const [sh, hi, kn, an, fe, ze] = q, a = Math.atan2(hi[1] - kn[1], hi[0] - kn[0]), b = Math.atan2(an[1] - kn[1], an[0] - kn[0]);
      let w = Math.abs(a - b) * deg; if (w > 180) w = 360 - w;
      return { t:G[k].t, knie:w, neig:Math.atan2((sh[0] - hi[0]) * dir, hi[1] - sh[1]) * deg, hub:(ze[1] - fe[1]) / (Math.hypot(kn[0] - an[0], kn[1] - an[1]) || 1), q };
    });
    if (M.filter(m => liegtFlach(m.q[0], m.q[3])).length > M.length / 2) return { fehler:'stand' };   // liegt: kein Squat
    const stand = pct(M.map(m => m.knie), .85); if (stand < 140) return { fehler:'stand' };
    const steht = M.map((m, k) => k).filter(k => M[k].knie > stand - 12);
    const breit = med(steht.map(k => { const p = G[k].p, r = Math.hypot((p[11][0] + p[12][0] - p[23][0] - p[24][0]) / 2, (p[11][1] + p[12][1] - p[23][1] - p[24][1]) / 2) || 1; return Math.hypot(p[11][0] - p[12][0], p[11][1] - p[12][1]) / r; }));
    if (breit > .5) return { fehler:'seite' };
    const nullHub = med(steht.map(k => M[k].hub)), reps = [];
    let on = -1, lo = 0;
    const ende = (k) => {
      if (M[lo].knie > 135) return;
      const fen = M.slice(on, k + 1).filter(m => m.knie < M[lo].knie + 12);
      const r = { t:M[lo].t, k:Math.round(M[lo].knie), l:Math.round(Math.max(0, M[lo].neig)), h:+(med(fen.map(m => m.hub)) - nullHub).toFixed(2), f:[] };
      if (r.l > ZIEL.neigung) r.f.push('kipp'); if (r.k > ZIEL.knie) r.f.push('tief'); if (r.h > ZIEL.ferse) r.f.push('ferse');
      reps.push(r);
    };
    for (let k = 0; k < M.length; k++){
      if (on < 0){ if (M[k].knie < stand - 35){ on = lo = k; } }
      else { if (M[k].knie < M[lo].knie) lo = k; if (M[k].knie > stand - 20){ ende(k); on = -1; } }
    }
    if (on >= 0 && M[M.length - 1].knie > M[lo].knie + 30) ende(M.length - 1);   // letzte Wiederholung am Videoende
    if (!reps.length) return { fehler:'squat' };
    return { reps, kurve:M };
  }
  /* Ansicht von vorne (APC 4.1): Knie gegenüber den Füssen und Schultern. Tiefe und Neigung sind von vorne nicht messbar. */
  const VORN = [11, 12, 23, 24, 25, 26, 27, 28, 31, 32];   // je links, rechts: Schulter, Hüfte, Knie, Knöchel, Fussspitze
  const schulterBreite = p => { const r = Math.hypot((p[11][0] + p[12][0] - p[23][0] - p[24][0]) / 2, (p[11][1] + p[12][1] - p[23][1] - p[24][1]) / 2) || 1; return Math.hypot(p[11][0] - p[12][0], p[11][1] - p[12][1]) / r; };
  function vornMass(q, B, H){   // B = Schulterbreite im Stand, H = Höhe Hüfte über Knöchel im Stand
    const m = q[6][0] < q[7][0] ? 1 : -1;
    return { hoch:((q[6][1] + q[7][1] - q[2][1] - q[3][1]) / 2) / (H || 1), li:(q[4][0] - q[6][0]) * m / (B || 1), re:(q[7][0] - q[5][0]) * m / (B || 1), schief:Math.atan2(Math.abs(q[0][1] - q[1][1]), Math.abs(q[0][0] - q[1][0]) || 1) * 180 / Math.PI };
  }
  function auswertenVorn(F){
    const G = F.filter(f => f.p); if (G.length < 10 || G.length < F.length * .6) return { fehler:'person' };
    const vis = ids => G.reduce((s, f) => s + ids.reduce((q, i) => q + f.p[i][2], 0) / ids.length, 0) / G.length;
    if (vis([23, 24, 25, 26]) < .5 || vis([27, 28, 31, 32]) < .4) return { fehler:'koerper' };
    const at = (k, i, c) => G[Math.max(0, Math.min(G.length - 1, k))].p[i][c];
    const m1 = G.map((f, k) => VORN.map(i => [0, 1].map(c => med([at(k - 1, i, c), at(k, i, c), at(k + 1, i, c)]))));
    const Q = m1.map((a, k) => { const b = m1[Math.max(0, k - 1)], d = m1[Math.min(m1.length - 1, k + 1)]; return a.map((p, i) => [0, 1].map(c => (b[i][c] + 4 * p[c] + d[i][c]) / 6)); });
    const hoehe = Q.map(q => (q[6][1] + q[7][1] - q[2][1] - q[3][1]) / 2), H = pct(hoehe, .85), steht = Q.map((q, k) => k).filter(k => hoehe[k] > H * .93);
    if (med(steht.map(k => schulterBreite(G[k].p))) <= .5) return { fehler:'vorne' };
    const B = med(steht.map(k => Math.hypot(Q[k][0][0] - Q[k][1][0], Q[k][0][1] - Q[k][1][1]))), M = Q.map((q, k) => Object.assign({ t:G[k].t, q }, vornMass(q, B, H))), reps = [];
    let on = -1, lo = 0;
    const ende = k => {
      if (M[lo].hoch > .75) return;
      const fen = M.slice(on, k + 1).filter(m => m.hoch < M[lo].hoch + .1), z = a => +a.toFixed(2);
      const r = { t:M[lo].t, li:z(med(fen.map(m => m.li))), re:z(med(fen.map(m => m.re))), s:Math.round(med(fen.map(m => m.schief))), f:[] };
      r.i = Math.max(r.li, r.re); if (r.i > ZIEL.innen) r.f.push('innen'); if (r.s > ZIEL.schief) r.f.push('schief'); reps.push(r);
    };
    for (let k = 0; k < M.length; k++){
      if (on < 0){ if (M[k].hoch < .82) on = lo = k; }
      else { if (M[k].hoch < M[lo].hoch) lo = k; if (M[k].hoch > .9){ ende(k); on = -1; } }
    }
    if (on >= 0 && M[M.length - 1].hoch > M[lo].hoch + .2) ende(M.length - 1);
    if (!reps.length) return { fehler:'squat' };
    return { reps, kurve:M };
  }
  /* Liegestütz von der Seite (APC 4.1): Ellbogenwinkel und gerade Linie Schulter – Hüfte – Fuss (auf den Knien: bis zum Knie) */
  const winkel = (a, m, b) => { let w = Math.abs(Math.atan2(a[1] - m[1], a[0] - m[0]) - Math.atan2(b[1] - m[1], b[0] - m[0])) * 180 / Math.PI; return w > 180 ? 360 - w : w; };
  const liegtFlach = (sh, an) => Math.abs(sh[1] - an[1]) < Math.abs(sh[0] - an[0]) * .8;
  function liegeMass(q, knie){   // q: Schulter, Hüfte, Knie, Knöchel, Ellbogen, Handgelenk; linie: + Hüfte hängt, − Hüfte zu hoch
    const [sh, hi, kn, an, eb, ha] = q, fu = knie ? kn : an, y = sh[1] + (fu[1] - sh[1]) * (hi[0] - sh[0]) / ((fu[0] - sh[0]) || 1);
    return { arm:winkel(sh, eb, ha), linie:(180 - winkel(sh, hi, fu)) * (hi[1] >= y ? 1 : -1), flach:liegtFlach(sh, fu), knie };
  }
  const LI = [11, 23, 25, 27, 13, 15], RE = [12, 24, 26, 28, 14, 16];
  /* Beide Beine liegen seitlich übereinander: pro Bild das sicherer erkannte nehmen */
  const liegePunkte = (p, S) => { const B = p[25][2] + p[27][2] >= p[26][2] + p[28][2] ? LI : RE; return [S[0], B[1], B[2], B[3], S[4], S[5]].map(i => p[i]); };
  function auswertenLiege(F){
    const G = F.filter(f => f.p); if (G.length < 10 || G.length < F.length * .5) return { fehler:'person' };
    const vis = ids => G.reduce((s, f) => s + ids.reduce((q, i) => q + f.p[i][2], 0) / ids.length, 0) / G.length, S = vis([11, 13, 15]) >= vis([12, 14, 16]) ? LI : RE, P = G.map(f => liegePunkte(f.p, S));
    const sicht = ids => P.reduce((s, q) => s + ids.reduce((a, i) => a + q[i][2], 0) / ids.length, 0) / P.length;
    if (sicht([0, 1, 2, 3]) < .5 || sicht([4, 5]) < .4) return { fehler:'koerper' };
    const at = (k, i, c) => P[Math.max(0, Math.min(P.length - 1, k))][i][c];
    const m1 = G.map((f, k) => [0, 1, 2, 3, 4, 5].map(i => [0, 1].map(c => med([at(k - 1, i, c), at(k, i, c), at(k + 1, i, c)]))));
    const Q = m1.map((a, k) => { const b = m1[Math.max(0, k - 1)], d = m1[Math.min(m1.length - 1, k + 1)]; return a.map((p, i) => [0, 1].map(c => (b[i][c] + 4 * p[c] + d[i][c]) / 6)); });
    const flach = Q.map((q, k) => k).filter(k => liegtFlach(Q[k][0], Q[k][2]));
    if (flach.length < 10 || flach.length < G.length * .3) return { fehler:'lage' };
    if (med(flach.map(k => schulterBreite(G[k].p))) > .6) return { fehler:'seite' };
    const knie = med(flach.map(k => winkel(Q[k][1], Q[k][2], Q[k][3]))) < 135, M = Q.map((q, k) => Object.assign({ t:G[k].t, q }, liegeMass(q, knie)));
    const oben = pct(flach.map(k => M[k].arm), .85), reps = []; if (oben < 135) return { fehler:'stand' };
    let on = -1, lo = 0, weg = 0;
    const ende = k => {
      if (M[lo].arm > 130) return;
      const r = { t:M[lo].t, k:Math.round(M[lo].arm), w:Math.round(med(M.slice(on, k + 1).map(m => m.linie))), f:[] }; r.o = -r.w;
      if (r.w > ZIEL.linie) r.f.push('haengt'); if (r.o > ZIEL.linie) r.f.push('hoch'); if (r.k > ZIEL.ellbogen) r.f.push('flach'); reps.push(r);
    };
    for (let k = 0; k < M.length; k++){
      if (!M[k].flach){ if (++weg > 4) on = -1; continue; } weg = 0;   // aufstehen oder hinlegen zählt nicht, einzelne Aussetzer schon
      if (on < 0){ if (M[k].arm < oben - 35) on = lo = k; }
      else { if (M[k].arm < M[lo].arm) lo = k; if (M[k].arm > oben - 20){ ende(k); on = -1; } }
    }
    if (on >= 0 && M[M.length - 1].arm > M[lo].arm + 30) ende(M.length - 1);
    if (!reps.length) return { fehler:'squat' };
    return { reps, kurve:M };
  }
  /* Plank Hold von der Seite (APC 4.1): gerade Linie und Haltezeit in Abschnitten von 5 Sekunden */
  const ABSCHNITT = 5;
  const imPlank = (q, fu) => liegtFlach(q[0], fu) && q[4][1] - q[0][1] > Math.hypot(q[0][0] - fu[0], q[0][1] - fu[1]) * .09;   // Schultern klar über den Ellbogen, nicht flach am Boden
  function auswertenPlank(F){
    const G = F.filter(f => f.p); if (G.length < 10 || G.length < F.length * .3) return { fehler:'person' };
    const vis = ids => G.reduce((s, f) => s + ids.reduce((q, i) => q + f.p[i][2], 0) / ids.length, 0) / G.length, S = vis([11, 13, 15]) >= vis([12, 14, 16]) ? LI : RE, P = G.map(f => liegePunkte(f.p, S));
    const at = (k, i, c) => P[Math.max(0, Math.min(P.length - 1, k))][i][c];
    const Q = G.map((f, k) => [0, 1, 2, 3, 4, 5].map(i => [0, 1].map(c => med([at(k - 1, i, c), at(k, i, c), at(k + 1, i, c)]))));
    const flach = Q.map((q, k) => k).filter(k => liegtFlach(Q[k][0], Q[k][2])); if (flach.length < 8) return { fehler:'lage' };
    const sicht = flach.reduce((s, k) => s + (P[k][0][2] + P[k][1][2] + P[k][2][2] + P[k][3][2]) / 4, 0) / flach.length; if (sicht < .45) return { fehler:'koerper' };
    if (med(flach.map(k => schulterBreite(G[k].p))) > .6) return { fehler:'seite' };
    const knie = med(flach.map(k => winkel(Q[k][1], Q[k][2], Q[k][3]))) < 135;
    const M = Q.map((q, k) => { const m = Object.assign({ t:G[k].t, q }, liegeMass(q, knie)); m.flach = imPlank(q, knie ? q[2] : q[3]); return m; });
    // längste gehaltene Strecke; kurze Aussetzer der Erkennung (bis 1,5 s) unterbrechen nicht
    let best = null, von = -1, bis = -1; const ende = () => { if (von >= 0 && (!best || M[bis].t - M[von].t > M[best[1]].t - M[best[0]].t)) best = [von, bis]; };
    M.forEach((m, k) => { if (!m.flach) return; if (von < 0 || m.t - M[bis].t > 1.5){ ende(); von = k; } bis = k; }); ende();
    const lang = best ? Math.round(M[best[1]].t - M[best[0]].t) : 0; if (lang < ABSCHNITT) return { fehler:'squat' };
    const t0 = M[best[0]].t, reps = [];
    for (let a = 0; a < lang; ){
      let b = Math.min(lang, a + ABSCHNITT); if (lang - b < 2) b = lang;   // Rest unter 2 s gehört zum letzten Abschnitt
      const T = M.filter(m => m.flach && m.t >= t0 + a && m.t <= t0 + b + .01), w = T.length ? Math.round(med(T.map(m => m.linie))) : 0;
      reps.push({ t:t0 + (a + b) / 2, a, b, w, o:-w, f:w > ZIEL.linie ? ['haengt'] : -w > ZIEL.linie ? ['hoch'] : [] }); a = b;
    }
    return { reps, kurve:M };
  }
  /* Ergebnis: Anzahl (beim Plank Sekunden) und davon sauber */
  const summe = (R, art) => art === 'plank' ? [R.reduce((s, x) => s + (x.f.length ? 0 : x.b - x.a), 0), R.reduce((s, x) => s + x.b - x.a, 0)] : [R.filter(x => !x.f.length).length, R.length];
  function tipp(reps, art0){
    const plank = art0 === 'plank', liege = art0 === 'liege' || plank, vorn = art0 === 'vorne';
    const n = reps.length, zahl = { kipp:0, tief:0, ferse:0, innen:0, schief:0, haengt:0, hoch:0, flach:0 }; reps.forEach(r => r.f.forEach(f => zahl[f]++));
    const art = (liege ? ['haengt', 'hoch', 'flach'] : vorn ? ['innen', 'schief'] : ['ferse', 'kipp', 'tief']).sort((a, b) => zahl[b] - zahl[a])[0], hit = reps.map((r, i) => r.f.includes(art) ? i + 1 : 0).filter(Boolean);
    if (!hit.length) return { art:'ok', h:'Genau so weiter', d:plank ? 'Der Körper war die ganze Zeit gerade.' : liege ? 'Alle Liegestütze waren sauber.' : 'Alle Squats waren sauber.', i:vorn || plank ? 0 : reps.reduce((b, r, i) => r.k < reps[b].k ? i : b, 0) };
    const spaet = n >= 4 && hit.length < n && hit[0] > n / 2;   // Fehler erst in der zweiten Hälfte
    const wo = plank ? (hit.length === n ? 'Die ganze Zeit' : hit[hit.length - 1] === n && hit.length === n - hit[0] + 1 ? `Ab Sekunde ${+reps[hit[0] - 1].a}` : 'Zwischendurch') : hit.length === n ? (liege ? 'Bei allen Liegestützen' : 'Bei allen Squats') : hit.length === 1 ? `Bei ${liege ? 'Liegestütz' : 'Squat'} ${hit[0]}` : `Bei ${liege ? 'Liegestütz' : 'Squat'} ${hit.slice(0, -1).join(', ')} und ${hit[hit.length - 1]}`;
    const T = { kipp:['Brust oben lassen', 'Brust oben lassen, auch wenn du müde wirst', 'kippst du nach vorne.'],
      tief:['Geh etwas tiefer', 'Bleib tief, auch wenn du müde wirst', 'gehst du zu wenig tief.'],
      ferse:['Fersen am Boden lassen', 'Fersen am Boden lassen, auch wenn du müde wirst', 'heben die Fersen ab.'],
      innen:['Knie nach aussen drücken', 'Knie nach aussen drücken, auch wenn du müde wirst', 'kippen die Knie nach innen.'],
      schief:['Schultern gerade halten', 'Schultern gerade halten, auch wenn du müde wirst', 'sind die Schultern schief.'],
      haengt:['Bauch und Gesäss anspannen', 'Bauch und Gesäss anspannen, auch wenn du müde wirst', 'hängt die Hüfte durch.'],
      hoch:['Hüfte tiefer, Körper gerade halten', 'Körper gerade halten, auch wenn du müde wirst', 'ist die Hüfte zu hoch.'],
      flach:['Geh tiefer Richtung Boden', 'Bleib tief, auch wenn du müde wirst', 'gehst du zu wenig tief.'] }[art];
    const feld = { kipp:'l', tief:'k', ferse:'h', innen:'i', schief:'s', haengt:'w', hoch:'o', flach:'k' }[art];
    return { art, h:T[spaet ? 1 : 0], d:`${wo} ${T[2]}`, i:hit.map(x => x - 1).reduce((b, i) => reps[i][feld] > reps[b][feld] ? i : b, hit[0] - 1) };
  }

  /* ---------- Bildschirm ---------- */
  let app = null, uebung = 'squat', ansicht = 'seite', strom = null, sperre = null, perKamera = false, lauf = 0, url = '', raf = 0;
  const istPlank = () => uebung === 'plank', liegt = () => uebung !== 'squat', modus = () => liegt() ? uebung : ansicht;
  const je = (squat, liege, plank) => istPlank() ? plank : liegt() ? liege : squat;
  /* Abweichende Meldungen beim Liegestütz */
  const FEHLER_LIEGE = {
    kurz:['Video zu kurz', 'Das Video sollte mindestens 3 Sekunden lang sein und einen ganzen Liegestütz zeigen.'],
    koerper:['Nicht der ganze Körper im Bild', 'Stell die Kamera quer und weiter weg. Kopf, Hände und Füsse müssen immer zu sehen sein.'],
    seite:['Bitte von der Seite filmen', 'Beim Liegestütz muss die Kamera genau seitlich stehen, etwa auf Höhe des Körpers.'],
    lage:['Keine Liegestützposition erkannt', 'Geh in die Liegestützposition, bevor die Aufnahme beginnt, und bleib bis zum Schluss seitlich zur Kamera.'],
    stand:['Arme nicht gestreckt', 'Beginne mit gestreckten Armen und drück dich nach jedem Liegestütz ganz hoch.'],
    squat:['Kein Liegestütz erkannt', 'Zeig im Video mindestens einen ganzen Liegestütz: runter und wieder ganz hoch.']
  };
  const FEHLER_PLANK = {
    kurz:['Video zu kurz', 'Halte den Plank mindestens 5 Sekunden.'],
    lang:['Video zu lang', 'Höchstens 2 Minuten. Kürze das Video in der Fotos-App und wähle es nochmals aus.'],
    koerper:FEHLER_LIEGE.koerper,
    seite:['Bitte von der Seite filmen', 'Beim Plank muss die Kamera genau seitlich stehen, etwa auf Höhe des Körpers.'],
    lage:['Kein Plank erkannt', 'Geh in den Unterarmstütz, bevor die Aufnahme beginnt, und bleib seitlich zur Kamera.'],
    squat:['Kein Plank erkannt', 'Halte den Unterarmstütz mindestens 5 Sekunden, seitlich zur Kamera.']
  };
  const FEHLER = {
    erlaubnis:['Kamera nicht erlaubt', 'Erlaube APC den Zugriff auf die Kamera: APC schliessen, neu öffnen und bei der Frage auf «Erlauben» tippen. Sonst in den Einstellungen des Geräts unter Safari → Kamera.'],
    kamera:['Kamera nicht bereit', 'Die Kamera lässt sich nicht öffnen. Schliess andere Apps mit Kamera oder wähle ein Video aus.'],
    aufnahme:['Aufnahme unterbrochen', 'Lass die App während der Aufnahme offen und versuche es nochmals.'],
    laden:['Erkennung nicht geladen', 'Beim ersten Mal braucht der Technik-Check Internet (rund 8 MB). Danach geht es auch offline.'],
    alt:['Gerät zu alt', 'Der Technik-Check braucht iPadOS oder iOS 16.4 oder neuer.'],
    speicher:['Zu wenig Speicher', 'Schliess andere Apps, öffne APC neu und versuche es nochmals.'],
    video:['Video nicht lesbar', 'Das Video lässt sich auf diesem Gerät nicht abspielen. Nimm ein Video aus der Fotos-App.'],
    kurz:['Video zu kurz', 'Das Video sollte mindestens 3 Sekunden lang sein und einen ganzen Squat zeigen.'],
    lang:['Video zu lang', 'Höchstens 30 Sekunden. Kürze das Video in der Fotos-App und wähle es nochmals aus.'],
    person:['Niemand erkannt', 'Achte auf genug Licht und darauf, dass nur eine Person im Bild ist.'],
    koerper:['Nicht der ganze Körper im Bild', 'Stell die Kamera weiter weg. Kopf und Schuhe müssen immer zu sehen sein, auch ganz unten.'],
    seite:['Bitte von der Seite filmen', 'Der Schalter steht auf «Seitlich». Dreh dich zur Seite oder stell den Schalter auf «Von vorne».'],
    vorne:['Bitte von vorne filmen', 'Der Schalter steht auf «Von vorne». Dreh dich zur Kamera oder stell den Schalter auf «Seitlich».'],
    stand:['Kein Stand erkannt', 'Beginne im Stehen und richte dich nach jedem Squat ganz auf.'],
    squat:['Kein Squat erkannt', 'Zeig im Video mindestens einen ganzen Squat: runter und wieder ganz hoch.'],
    sonst:['Das hat nicht geklappt', 'Versuche es nochmals oder nimm ein anderes Video.']
  };
  const style = () => { if (el('tk-css')) return; const s = document.createElement('style'); s.id = 'tk-css'; s.textContent = `
#screen-technik>.inner{margin:0 auto auto;max-width:1180px;align-items:stretch;gap:16px}
.tk-head{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}.tk-head h1{margin:0}
.tk{display:grid;grid-template-columns:minmax(0,1.6fr) minmax(0,1fr);gap:18px;align-items:start}
.tk-col{display:flex;flex-direction:column;gap:14px;min-width:0}
.tk-box{background:var(--panel);border:1px solid var(--line);border-radius:16px;padding:16px 18px;display:flex;flex-direction:column;gap:10px}
.tk-box h2{margin:0;font-size:1.35rem}.tk-box p{margin:0}
.tk-up{position:relative;min-height:380px;border:2px dashed var(--ice);border-radius:18px;background:var(--panel);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;text-align:center;padding:24px}
.tk-up h2{margin:0;font-size:1.9rem}.tk-up p{margin:0;max-width:30em}
.tk-pick{position:relative;overflow:hidden}.tk-pick input{position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer;font-size:0}.tk-pick:focus-within{outline:3px solid var(--ice);outline-offset:3px}
.tk-seg{display:inline-flex;align-self:center;background:var(--panel-2);border:1px solid var(--line);border-radius:12px;padding:4px;gap:4px}.tk-seg button{min-height:46px;padding:0 20px;border:0;border-radius:9px;background:none;color:var(--text);font:700 1.05rem var(--f-body,Barlow,sans-serif);cursor:pointer}.tk-seg button[aria-pressed=true]{background:var(--ice);color:#061220}html[data-theme="light"] .tk-seg button[aria-pressed=true]{color:#fff}
.tk-wahl{align-items:center;display:flex;gap:12px;flex-wrap:wrap;justify-content:center}
.tk-cam{position:relative;background:#000;border-radius:16px;overflow:hidden;width:100%;height:max(300px,calc(100dvh - 350px));border:6px solid var(--line)}.tk-cam.gut{border-color:#3FE0A5}.tk-cam.zahl{border-color:#F4C64E}.tk-cam.rec{border-color:#FF4458}
.tk-cam video{width:100%;height:100%;object-fit:contain;display:block}.tk-cam.spiegel video{transform:scaleX(-1)}.tk-cam canvas{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;pointer-events:none}
.tk-zahl{position:absolute;left:14px;bottom:14px;background:rgba(9,17,31,.9);color:#fff;border-radius:12px;padding:8px 16px;font:800 1.9rem/1.15 var(--f-display)}.tk-zahl:empty{display:none}.tk-zahl.ok{color:#3FE0A5}.tk-zahl.no{color:#F4C64E}
.tk-gross{position:absolute;inset:0;display:grid;place-items:center end;padding:0 22px;font:800 min(26vw,30vh,260px)/1 var(--f-display);color:#fff;text-shadow:0 4px 30px #000;pointer-events:none}
.tk-cam.rec .tk-gross{place-items:end end;padding:8px 22px;font-size:84px}
.tk-hin{position:absolute;left:50%;top:12px;transform:translateX(-50%);width:max-content;max-width:calc(100% - 24px);background:rgba(9,17,31,.9);color:#fff;border-radius:12px;padding:12px 16px;font-weight:700;font-size:1.25rem;text-align:center}
.tk-vid{position:relative;background:#000;border-radius:16px;overflow:hidden;display:grid;place-items:center;width:fit-content;max-width:100%;margin-inline:auto}
.tk-vid video{display:block;max-width:100%;max-height:60vh;width:auto;height:auto}.tk-vid canvas{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
.tk-bar{height:12px;border-radius:6px;background:var(--panel-2);overflow:hidden}.tk-bar i{display:block;height:100%;width:0;background:var(--ice)}
.tk-ctl{display:flex;gap:12px;align-items:center}.tk-ctl input{flex:1;min-width:0;height:44px;accent-color:var(--ice)}
.tk-tip{background:#F4C64E;color:#171204;border-radius:16px;padding:18px 20px}.tk-tip.ok{background:#3FE0A5}
.tk-tip b{font-size:1rem}.tk-tip h2{color:#171204;text-shadow:none!important;margin:8px 0;font-size:clamp(1.7rem,3vw,2.5rem);line-height:1.06}.tk-tip p{margin:0;color:#171204}
.tk-reps{display:grid;grid-template-columns:repeat(auto-fill,minmax(38px,1fr));gap:7px}
.tk-reps button{min-height:46px;border:3px solid transparent;border-radius:10px;font:700 1.05rem var(--f-body,Barlow,sans-serif);background:#3FE0A5;color:#061220;cursor:pointer}.tk-reps button.no{background:#F4C64E}.tk-reps button[aria-pressed=true]{border-color:var(--text)}
.tk-row{display:flex;justify-content:space-between;gap:12px;border-top:1px solid var(--line);padding-top:8px}.tk-row:first-of-type{border-top:0;padding-top:0}
.tk-check{width:100%;min-height:48px;align-items:center;background:none;border:0;border-top:1px solid var(--line);padding:6px 2px;color:var(--text);font:inherit;text-align:left;cursor:pointer}.tk-check:first-of-type{border-top:0}.tk-check b{display:inline-flex;align-items:center;gap:8px;white-space:nowrap}
.tk-panel{width:min(560px,100%)}.tk-an .td-val{font-size:1.9rem}.tk-an-t{width:100%;max-width:880px}
.tk-small{font-size:.9rem;color:var(--muted);margin:0}.tk-good{color:var(--ok)}.tk-bad{color:var(--gold)}
html[data-theme="light"] .tk-good{color:#0A7A55}html[data-theme="light"] .tk-bad{color:#8A5A00}
.tk-seg#tk-ueb{align-self:flex-start}.tk-seg#tk-ueb button{padding:0 26px;font-size:1.15rem}
.tk-tile{width:100%;display:flex;align-items:center;gap:16px;text-align:left;padding:14px 18px;border-radius:16px;border:1.5px solid var(--ice);background:var(--panel);color:var(--text);cursor:pointer;font:inherit;min-height:84px}
.tk-tile svg{flex:none;width:56px;height:56px}.tk-tile b{display:block;font-family:var(--f-display);font-weight:800;font-size:1.4rem;text-transform:uppercase;letter-spacing:.03em}.tk-tile small{color:var(--muted);font-size:.95rem}
@media (min-width:821px){.tk-hin{left:14px;transform:none}}
@media (max-width:820px){.tk-cam{height:max(300px,calc(100dvh - 410px))}.tk-hin{font-size:1rem}.tk{grid-template-columns:minmax(0,1fr)}.tk-up{min-height:260px}.tk-vid video{max-height:52vh}}`; document.head.appendChild(s); };
  const ICON = '<svg viewBox="0 0 56 56" aria-hidden="true"><circle cx="33" cy="10" r="5.5" fill="var(--ice)"/><path d="M50 21H31L19 34L34 37L29 51H38" fill="none" stroke="var(--ice)" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  const ICON_LIEGE = '<svg viewBox="0 0 56 56" aria-hidden="true"><circle cx="46" cy="18" r="5.5" fill="var(--ice)"/><path d="M5 42L38 26L31 34L38 43M5 42V46" fill="none" stroke="var(--ice)" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const ICON_PLANK = '<svg viewBox="0 0 56 56" aria-hidden="true"><circle cx="47" cy="22" r="5.5" fill="var(--ice)"/><path d="M5 41L38 29V42H49M5 41V45" fill="none" stroke="var(--ice)" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const icon = () => je(ICON, ICON_LIEGE, ICON_PLANK);
  function kachel(){ style(); const L = load(), x = L[L.length - 1];
    return `<div class="cu-head"><h2>Technik-Check</h2></div><button class="tk-tile" id="btn-technik">${ICON}<span><b>Squat, Liegestütz, Plank</b><small>${x ? `Letzter Check: ${+x.ok} von ${+x.n}${x.u === 'plank' ? ' s' : ''} sauber` : 'Direkt filmen und einen Tipp bekommen'}</small></span></button>`; }
  function bind(o){ if (o) app = o; const b = el('btn-technik'); if (b) b.onclick = () => { uebung = 'squat'; open(); }; }
  /* Auswahl der Übung zuoberst im Technik-Check */
  const auswahl = () => `<div class="tk-seg" id="tk-ueb" role="group" aria-label="Übung"><button data-ueb="squat" aria-pressed="${!liegt()}">Squat</button><button data-ueb="liege" aria-pressed="${uebung === 'liege'}">Liegestütz</button><button data-ueb="plank" aria-pressed="${istPlank()}">Plank</button></div>`;
  const bindAuswahl = () => document.querySelectorAll('[data-ueb]').forEach(b => { b.onclick = () => { if (uebung === b.dataset.ueb) return; uebung = b.dataset.ueb; open(); }; });
  function leave(){ lauf++; cancelAnimationFrame(raf); kameraAus(); if (url){ URL.revokeObjectURL(url); url = ''; } Pose.reset(); const s = el('screen-technik'); if (s) s.innerHTML = ''; }
  const kopf = t => `<div class="tk-head"><h1>${t}</h1><button class="btn btn-ghost btn-small" id="tk-back"><span class="arrow back" aria-hidden="true"></span> Trainings</button></div>`;
  const kopfCam = t => kopf(t).replace('Trainings</button>', 'Zurück</button>');   // aus dem Kamerabild zurück zu «Squat filmen»
  const zurueck = () => { el('tk-back').onclick = () => app.zurueck(); };
  const schalter = () => `<div class="tk-seg" role="group" aria-label="Ansicht"><button data-ans="seite" aria-pressed="${ansicht === 'seite'}">Seitlich</button><button data-ans="vorne" aria-pressed="${ansicht === 'vorne'}">Von vorne</button></div>`;
  const bindSchalter = danach => document.querySelectorAll('[data-ans]').forEach(b => { b.onclick = () => { if (ansicht === b.dataset.ans) return; ansicht = b.dataset.ans; document.querySelectorAll('[data-ans]').forEach(x => x.setAttribute('aria-pressed', x.dataset.ans === ansicht)); danach(); }; });
  const wahl = `<div class="tk-wahl"><button class="btn btn-primary" id="tk-film">Jetzt filmen</button><span class="btn btn-ghost tk-pick">Video auswählen<input type="file" accept="video/*" id="tk-file" aria-label="Video auswählen"></span></div>`;
  const bindWahl = () => { el('tk-file').onchange = e => { const f = e.target.files && e.target.files[0]; if (f){ perKamera = false; pruefen(f); } }; el('tk-film').onclick = kamera; };

  /* ---------- Verlauf (Technik-Check und Analytics → Technik) ---------- */
  const artVon = x => x.u === 'liege' || x.u === 'plank' ? x.u : x.a === 'v' ? 'vorne' : 'seite';
  const NAME = { seite:'Squat seitlich', vorne:'Squat von vorne', liege:'Liegestütz', plank:'Plank Hold' };
  const sauber = x => `${+x.ok} von ${+x.n}${x.u === 'plank' ? ' s' : ''} sauber`;
  const gueltig = x => x && typeof x.at === 'string' && x.n > 0 && Array.isArray(x.r);
  const checkZeile = (x, ansichtZeigen) => `<button class="tk-row tk-check" data-check="${x.at.replace(/[^0-9TZ:.-]/g, '')}"><span><span data-noi18n>${day(x.at)}</span>${ansichtZeigen && (x.u || 'squat') === 'squat' ? ` · <span>${x.a === 'v' ? 'Von vorne' : 'Seitlich'}</span>` : ''}</span><b class="${x.ok === x.n ? 'tk-good' : 'tk-bad'}"><span>${sauber(x)}</span> <span class="arrow" aria-hidden="true"></span></b></button>`;
  const bindZeilen = wo => wo.querySelectorAll('[data-check]').forEach(b => { b.onclick = () => zeigeCheck(b.dataset.check, wo, b); });
  /* Messwerte einer Wiederholung als Zeilen */
  function werte(x, art){
    const z = (name, wert, gut) => `<div class="tk-row"><span>${name}</span><b class="${gut ? 'tk-good' : 'tk-bad'}">${wert}</b></div>`, f = k => x.f.includes(k);
    return `<div class="tk-col" style="gap:8px;margin-top:4px">${art === 'plank' ? z('Abschnitt', `${+x.a} bis ${+x.b} s`, !x.f.length) + z('Körperlinie', f('haengt') ? 'Hüfte hängt' : f('hoch') ? 'Hüfte zu hoch' : 'Gerade', !x.f.length) + z('Abweichung', Math.abs(+x.w) + '°', !x.f.length)
      : art === 'liege' ? z('Ellbogen ganz unten', +x.k + '°', !f('flach')) + z('Körperlinie', f('haengt') ? 'Hüfte hängt' : f('hoch') ? 'Hüfte zu hoch' : 'Gerade', !f('haengt') && !f('hoch'))
      : art === 'vorne' ? z('Linkes Knie', x.li > ZIEL.innen ? 'Nach innen' : 'Über dem Fuss', x.li <= ZIEL.innen) + z('Rechtes Knie', x.re > ZIEL.innen ? 'Nach innen' : 'Über dem Fuss', x.re <= ZIEL.innen) + z('Schultern', f('schief') ? 'Schief' : 'Gerade', !f('schief'))
      : z('Kniewinkel ganz unten', +x.k + '°', !f('tief')) + z('Neigung Oberkörper', +x.l + '°', !f('kipp')) + z('Fersen', f('ferse') ? 'Heben ab' : 'Am Boden', !f('ferse'))}</div>`;
  }
  const knoepfe = (R, art) => R.map((r, i) => `<button class="${r.f.length ? 'no' : ''}" data-r="${i}" aria-label="${art === 'plank' ? `Sekunde ${+r.a} bis ${+r.b}` : `${art === 'liege' ? 'Liegestütz' : 'Squat'} ${i + 1}`} ansehen">${art === 'plank' ? +r.b : i + 1}</button>`).join('');
  /* Ein gespeicherter Check: Ergebnis, Tipp und jede Wiederholung (ohne Video, das wird nie gespeichert) */
  function zeigeCheck(at, wo, knopf){
    const x = load().find(e => gueltig(e) && e.at === at); if (!x) return;
    const art = artVon(x), R = x.r.map(r => Object.assign({}, r, { f:Array.isArray(r.f) ? r.f : [], i:Math.max(+r.li || 0, +r.re || 0), o:-(+r.w || 0) })), T = tipp(R, art);
    const ov = document.createElement('div'); ov.className = 'overlay td-ov';
    ov.innerHTML = `<div class="panel td-panel tk-panel" role="dialog" aria-modal="true" aria-labelledby="tk-oh"><div class="td-phead"><div><p class="eyebrow"><span>${NAME[art]}</span> · <span data-noi18n>${day(x.at)}</span></p><h2 id="tk-oh">${sauber(x)}</h2></div><button class="td-x" data-zu aria-label="Schliessen"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
      <div class="tk-tip${T.art === 'ok' ? ' ok' : ''}"><b>Tipp</b><h2>${T.h}</h2><p>${T.d}</p></div>
      <div class="tk-reps">${knoepfe(R, art)}</div><div data-werte></div></div>`;
    const zu = () => { ov.remove(); if (knopf && knopf.isConnected) knopf.focus(); }, B = [...ov.querySelectorAll('[data-r]')];
    const waehl = i => { B.forEach((b, k) => b.setAttribute('aria-pressed', k === i)); ov.querySelector('[data-werte]').innerHTML = werte(R[i], art); };
    B.forEach(b => { b.onclick = () => waehl(+b.dataset.r); }); ov.querySelector('[data-zu]').onclick = zu;
    ov.onclick = e => { if (e.target === ov) zu(); }; ov.onkeydown = e => { if (e.key === 'Escape') zu(); };
    wo.appendChild(ov); waehl(Math.min(T.i, R.length - 1)); ov.querySelector('[data-zu]').focus();
  }
  /* Kurve: Anteil sauberer Wiederholungen pro Check, 0 bis 100 % */
  function kurve(S){
    const schmal = innerWidth < 560, W = schmal ? 340 : 640, H = schmal ? 200 : 230, l = 48, r = 22, o = 34, u = 38, x = i => S.length < 2 ? (l + W - r) / 2 : l + 24 + i * (W - l - r - 24) / (S.length - 1), y = v => o + (1 - v) * (H - o - u), P = S.map((e, i) => [x(i), y(e.ok / e.n)]), f = n => n.toFixed(1), jede = Math.ceil(S.length / (schmal ? 4 : 6));
    const kurz = iso => new Date(iso).toLocaleDateString(window.APC_LOCALE || 'de-CH', { day:'2-digit', month:'2-digit' });
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Verlauf: Anteil sauberer Wiederholungen" data-noi18n>${[0, .5, 1].map(v => `<line x1="${l}" x2="${W - r}" y1="${f(y(v))}" y2="${f(y(v))}" stroke="var(--line)"/><text x="${l - 10}" y="${f(y(v) + 5)}" fill="var(--muted)" font-size="15" text-anchor="end">${v * 100}%</text>`).join('')}
      ${P.length > 1 ? `<polyline points="${P.map(p => f(p[0]) + ',' + f(p[1])).join(' ')}" fill="none" stroke="var(--ice)" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round"/>` : ''}
      ${P.map((p, i) => { const z = i % jede === 0 && (i === S.length - 1 || S.length - 1 - i >= jede) || i === S.length - 1; return `<circle cx="${f(p[0])}" cy="${f(p[1])}" r="7" fill="${S[i].ok === S[i].n ? 'var(--ok)' : 'var(--panel)'}" stroke="${S[i].ok === S[i].n ? 'var(--ok)' : 'var(--ice)'}" stroke-width="3"/>${z ? `<text x="${f(p[0])}" y="${f(p[1] - 14)}" fill="var(--text)" font-size="16" font-weight="700" text-anchor="middle">${+S[i].ok}/${+S[i].n}</text><text x="${f(p[0])}" y="${H - 10}" fill="var(--muted)" font-size="14" text-anchor="middle">${kurz(S[i].at)}</text>` : ''}`; }).join('')}</svg>`;
  }
  /* Inhalt für Analytics → Technik */
  let alleZeigen = {};
  function verlauf(){
    style(); const L = load().filter(gueltig).sort((a, b) => a.at < b.at ? -1 : 1);
    if (!L.length) return `<section class="an-box"><p class="eyebrow">Technik-Check</p><h3>Noch kein Technik-Check</h3><p class="muted">Nach dem ersten Check erscheinen hier die Ergebnisse, ab dem zweiten auch die Kurven.</p><button class="btn btn-primary btn-small" id="tk-hin1">Technik-Check öffnen <span class="arrow" aria-hidden="true"></span></button></section>`;
    return ['seite', 'vorne', 'liege', 'plank'].map(art => {
      const S = L.filter(x => artVon(x) === art); if (!S.length) return '';
      const a = S[S.length - 1], b = S[S.length - 2], d = b ? Math.round((a.ok / a.n - b.ok / b.n) * 100) : 0, Z = S.slice().reverse(), alle = alleZeigen[art] || Z.length <= 5;
      return `<section class="an-box tk-an"><div class="td-top"><h3>${NAME[art]}</h3><span class="muted">${S.length} ${S.length === 1 ? 'Check' : 'Checks'}</span></div>
        <div class="td-val"><span>${sauber(a)}</span>${b ? `<em class="${d > 0 ? 'up' : 'down'}"><span data-noi18n>${d > 0 ? '▲' : d < 0 ? '▼' : '='}</span> <span>${d > 0 ? 'besser als beim letzten Check' : d < 0 ? 'schwächer als beim letzten Check' : 'gleich wie beim letzten Check'}</span></em>` : ''}</div>
        ${S.length > 1 ? kurve(S.slice(-20)) : '<p class="muted">Ab dem zweiten Check entsteht eine Kurve.</p>'}
        <div>${(alle ? Z : Z.slice(0, 5)).map(x => checkZeile(x)).join('')}</div>${alle ? '' : `<button class="btn btn-ghost btn-small" data-alle="${art}">Alle Checks anzeigen</button>`}</section>`; }).join('') + '<p class="tk-small tk-an-t">Tippe einen Check an, um jede Wiederholung zu sehen. Videos werden nie gespeichert.</p>';
  }
  function bindVerlauf(wo, neu, start){ bindZeilen(wo); wo.querySelectorAll('[data-alle]').forEach(b => { b.onclick = () => { alleZeigen[b.dataset.alle] = 1; neu(); }; }); const h = el('tk-hin1'); if (h) h.onclick = start; }

  function open(){
    style(); app.still();
    leave(); ansicht = 'seite'; const L = load().filter(x => (x.u || 'squat') === uebung).slice(-5).reverse(), li = liegt();
    el('screen-technik').innerHTML = `<div class="inner">${kopf('Technik-Check')}${auswahl()}
      <div class="tk"><div class="tk-up">${icon().replace('<svg', '<svg width="84" height="84"')}<h2>${je('Squat filmen', 'Liegestütz filmen', 'Plank filmen')}</h2><p class="muted">${li ? 'Von der Seite gefilmt. Die Aufnahme startet und stoppt von selbst.' : 'Im Kamerabild wählst du «Seitlich» oder «Von vorne». Die Aufnahme startet und stoppt von selbst.'}</p>${wahl}</div>
      <div class="tk-col">
        <div class="tk-box"><h2>So wird das Video gut</h2>
          <p><b>${li ? 'Genau von der Seite.' : 'Seitlich oder von vorne.'}</b> <span class="muted">${li ? 'Gerät quer, gerade und tief aufstellen, etwa 3 Meter entfernt.' : 'Gerät gerade und fest aufstellen, etwa 3 Meter entfernt.'}</span></p>
          <p><b>Ganzer Körper im Bild.</b> <span class="muted">${li ? je('', 'Kopf, Hände und Füsse müssen immer zu sehen sein.', 'Kopf, Ellbogen und Füsse müssen immer zu sehen sein.') : 'Von den Schuhen bis zum Kopf, auch ganz unten.'}</span></p>
          <p><b>Nur eine Person.</b> <span class="muted">${je('Im Stehen beginnen und nach jedem Squat ganz aufrichten.', 'Mit gestreckten Armen beginnen und jedes Mal ganz hochdrücken.', 'Ellbogen unter die Schultern, Körper gerade, so lange halten wie möglich.')}</span></p></div>
        ${L.length ? `<div class="tk-box"><h2>Letzte Checks</h2>${L.map(x => checkZeile(x, true)).join('')}</div>` : ''}
        <p class="tk-small">Das Video bleibt auf diesem Gerät und wird nicht gespeichert. Gespeichert werden nur die Messwerte. Du findest sie auch unter Fortschritt → Analytics → Technik.</p>
      </div></div></div>`;
    zurueck(); bindWahl(); bindAuswahl(); bindZeilen(el('screen-technik')); app.show('technik');
  }
  function fehler(art){
    const f = je({}, FEHLER_LIEGE, FEHLER_PLANK)[art] || FEHLER[art] || FEHLER.sonst; leave();
    el('screen-technik').innerHTML = `<div class="inner">${kopf('Technik-Check')}<div class="tk-up" role="alert"><h2>${f[0]}</h2><p class="muted">${f[1]}</p>${wahl}</div></div>`;
    zurueck(); bindWahl();
  }
  /* ---------- Direkt filmen (APC 4.1) ----------
     Livebild ohne Ton mit Linien, Winkeln und Zähler, laufende Prüfung des Standorts, 10 Sekunden Countdown, 20 Sekunden Aufnahme, danach sofort Auswertung. */
  const COUNTDOWN = 10, DAUER = 20, SEITE = 'apc.technik.kamera';
  function kameraAus(){ if (strom){ strom.getTracks().forEach(t => { t.onended = null; t.stop(); }); strom = null; } if (sperre){ try { sperre.release(); } catch(e){} sperre = null; } }
  function standort(p, w, h){   // Rückmeldung zum Kamerabild: [Text, gut?]
    if (!p) return ['Stell dich ins Bild', false];
    const im = i => p[i][2] > .5 && p[i][0] > w * .01 && p[i][0] < w * .99 && p[i][1] > h * .01 && p[i][1] < h * .985;
    if (liegt()){
      const S = p[13][2] + p[15][2] >= p[14][2] + p[16][2] ? LI : RE;
      if (!im(0) || !im(S[0]) || !im(S[5]) || !(im(27) || im(28))) return [je('', 'Geh weiter weg: Kopf, Hände und Füsse müssen zu sehen sein', 'Geh weiter weg: Kopf, Ellbogen und Füsse müssen zu sehen sein'), false];
      const q = liegePunkte(p, S); if (istPlank() ? !imPlank(q, q[3]) : !liegtFlach(q[0], q[2])) return [je('', 'Geh seitlich in die Liegestützposition', 'Geh seitlich in den Unterarmstütz'), false];
      if (schulterBreite(p) > .6) return ['Dreh dich zur Seite', false];
      return ['Gut so, ganzer Körper im Bild', true];
    }
    if (!im(0) || !(im(27) || im(28)) || !(im(31) || im(32))) return ['Geh weiter weg: Kopf und Schuhe müssen zu sehen sein', false];
    const r = Math.hypot((p[11][0] + p[12][0] - p[23][0] - p[24][0]) / 2, (p[11][1] + p[12][1] - p[23][1] - p[24][1]) / 2) || 1;
    const breit = Math.hypot(p[11][0] - p[12][0], p[11][1] - p[12][1]) / r > .5;
    if (ansicht === 'vorne' ? !breit : breit) return [ansicht === 'vorne' ? 'Dreh dich zur Kamera' : 'Dreh dich zur Seite', false];
    return ['Gut so, ganzer Körper im Bild', true];
  }
  /* Live: Punkte eines Bildes in Winkel umrechnen und Squats mitzählen (grob; die genaue Auswertung folgt aus der Aufnahme) */
  function liveMessung(){
    let seite = 0, alt = null, unten = false, tief = null, n = 0;
    return { neu(){ unten = false; tief = null; n = 0; }, bild(p, w, spiegel){
      const v = ids => ids.reduce((s, i) => s + p[i][2], 0); seite = seite * .8 + (v([11, 23, 25, 27]) - v([12, 24, 26, 28])) * .2;
      let q = (seite >= 0 ? [11, 23, 25, 27, 29, 31, 13, 15] : [12, 24, 26, 28, 30, 32, 14, 16]).map(i => [spiegel ? w - p[i][0] : p[i][0], p[i][1]]);
      if (alt) q = q.map((a, i) => { const d = Math.hypot(a[0] - alt[i][0], a[1] - alt[i][1]) > w * .15 ? 1 : .65; return [0, 1].map(c => alt[i][c] + (a[c] - alt[i][c]) * d); }); alt = q;
      const [sh, hi, kn, an, fe, ze] = q, D = 180 / Math.PI, dir = ze[0] >= fe[0] ? 1 : -1;
      let k = Math.abs(Math.atan2(hi[1] - kn[1], hi[0] - kn[0]) - Math.atan2(an[1] - kn[1], an[0] - kn[0])) * D; if (k > 180) k = 360 - k;
      const m = { t:0, knie:k, neig:Math.atan2((sh[0] - hi[0]) * dir, hi[1] - sh[1]) * D, q }; let r = null;
      if (k < 125){ unten = true; if (!tief || k < tief.knie) tief = m; }
      else if (unten && k > 145){ n++; r = { n, f:tief.neig > ZIEL.neigung ? 'kipp' : tief.knie > ZIEL.knie ? 'tief' : '' }; unten = false; tief = null; }
      return { m, r };
    } };
  }
  function liveLiege(){
    let seite = 0, alt = null, beug = 170, unten = false, tief = null, werte = [], weg = 0, n = 0;
    return { neu(){ unten = false; tief = null; n = 0; }, bild(p, w, spiegel){
      const v = ids => ids.reduce((s, i) => s + p[i][2], 0); seite = seite * .8 + (v([11, 13, 15]) - v([12, 14, 16])) * .2;
      let q = liegePunkte(p, seite >= 0 ? LI : RE).map(a => [spiegel ? w - a[0] : a[0], a[1]]);
      if (alt) q = q.map((a, i) => { const d = Math.hypot(a[0] - alt[i][0], a[1] - alt[i][1]) > w * .15 ? 1 : .65; return [0, 1].map(c => alt[i][c] + (a[c] - alt[i][c]) * d); }); alt = q;
      beug = beug * .9 + winkel(q[1], q[2], q[3]) * .1; const m = Object.assign({ t:0, q }, liegeMass(q, beug < 135)); let r = null;
      if (!m.flach){ if (++weg > 4){ unten = false; tief = null; } }
      else if (weg = 0, m.arm < 120){ if (!unten) werte = []; unten = true; werte.push(m.linie); if (!tief || m.arm < tief.arm) tief = m; }
      else if (unten && m.arm > 142){ const l = med(werte); n++; r = { n, f:l > ZIEL.linie ? 'haengt' : l < -ZIEL.linie ? 'hoch' : tief.arm > ZIEL.ellbogen ? 'flach' : '' }; unten = false; tief = null; }
      return { m, r };
    } };
  }
  /* Plank live: Sekunden mitzählen; zuEnde() meldet, wenn die Position nach mindestens 5 Sekunden verlassen wurde */
  function livePlank(){
    let seite = 0, alt = null, beug = 170, start = 0, letzt = 0, sek = -1, werte = [];
    return { neu(){ start = letzt = 0; sek = -1; werte = []; }, zuEnde(){ return start > 0 && letzt - start >= ABSCHNITT * 1000 && performance.now() - letzt > 3000; }, bild(p, w, spiegel){
      const v = ids => ids.reduce((s, i) => s + p[i][2], 0), jetzt = performance.now(); seite = seite * .8 + (v([11, 13, 15]) - v([12, 14, 16])) * .2;
      let q = liegePunkte(p, seite >= 0 ? LI : RE).map(a => [spiegel ? w - a[0] : a[0], a[1]]);
      if (alt) q = q.map((a, i) => { const d = Math.hypot(a[0] - alt[i][0], a[1] - alt[i][1]) > w * .15 ? 1 : .5; return [0, 1].map(c => alt[i][c] + (a[c] - alt[i][c]) * d); }); alt = q;
      beug = beug * .9 + winkel(q[1], q[2], q[3]) * .1; const m = Object.assign({ t:0, q }, liegeMass(q, beug < 135)); m.flach = imPlank(q, m.knie ? q[2] : q[3]); let r = null;
      if (m.flach){
        if (!start || (jetzt - letzt > 1500 && letzt - start < ABSCHNITT * 1000)){ start = jetzt; sek = -1; werte = []; } letzt = jetzt; werte.push(m.linie); if (werte.length > 9) werte.shift();
        const s = Math.floor((jetzt - start) / 1000); if (s !== sek){ sek = s; const l = med(werte); r = { n:s, f:l > ZIEL.linie ? 'haengt' : l < -ZIEL.linie ? 'hoch' : '' }; }
      }
      return { m, r };
    } };
  }
  function liveVorn(){
    let alt = null, H = 0, B = 0, unten = false, tief = null, n = 0;
    return { neu(){ unten = false; tief = null; n = 0; }, bild(p, w, spiegel){
      let q = VORN.map(i => [spiegel ? w - p[i][0] : p[i][0], p[i][1]]);
      if (alt) q = q.map((a, i) => { const d = Math.hypot(a[0] - alt[i][0], a[1] - alt[i][1]) > w * .15 ? 1 : .65; return [0, 1].map(c => alt[i][c] + (a[c] - alt[i][c]) * d); }); alt = q;
      const h = (q[6][1] + q[7][1] - q[2][1] - q[3][1]) / 2; H = Math.max(h, H * .998); if (h > H * .95 || !B) B = Math.hypot(q[0][0] - q[1][0], q[0][1] - q[1][1]);
      const m = Object.assign({ t:0, q }, vornMass(q, B, H)); let r = null;
      if (m.hoch < .75){ unten = true; if (!tief || m.hoch < tief.hoch) tief = m; }
      else if (unten && m.hoch > .88){ n++; r = { n, f:Math.max(tief.li, tief.re) > ZIEL.innen ? 'innen' : tief.schief > ZIEL.schief ? 'schief' : '' }; unten = false; tief = null; }
      return { m, r };
    } };
  }
  const malen = (c, v, K, t) => ({ liege:linienLiege, plank:linienLiege, vorne:linienVorn }[modus()] || linien)(c, v, K, t);
  const neuLive = () => istPlank() ? livePlank() : liegt() ? liveLiege() : ansicht === 'vorne' ? liveVorn() : liveMessung();
  async function kamera(){
    leave(); const ich = ++lauf, stop = () => ich !== lauf;
    let vorne = true; try { vorne = localStorage.getItem(SEITE) !== 'hinten'; } catch(e){}
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) return fehler('kamera');
    el('screen-technik').innerHTML = `<div class="inner">${kopfCam(je('Squat filmen', 'Liegestütz filmen', 'Plank filmen'))}<div class="tk-cam${vorne ? ' spiegel' : ''}" id="tk-cam"><video id="tk-live" muted playsinline autoplay></video><canvas id="tk-lc"></canvas><div class="tk-zahl" id="tk-n" role="status"></div><div class="tk-gross" id="tk-gross" data-noi18n></div><div class="tk-hin" id="tk-hin" role="status">Kamera wird geöffnet</div></div>
      <div class="tk-wahl">${liegt() ? '' : schalter()}<button class="btn btn-primary" id="tk-los" disabled>Start</button><button class="btn btn-ghost" id="tk-dreh">Kamera wechseln</button></div>
      <p class="tk-small" style="text-align:center">${istPlank() ? 'Nach «Start» hast du 10 Sekunden. Halte so lange du kannst, höchstens 2 Minuten. Die Aufnahme stoppt, wenn du aufhörst.' : 'Nach «Start» hast du 10 Sekunden, um dich hinzustellen. Danach filmt die App 20 Sekunden.'}</p></div>`;
    el('tk-back').onclick = open; const v = el('tk-live'), box = el('tk-cam'), hin = el('tk-hin'), gross = el('tk-gross'), los = el('tk-los'), dreh = el('tk-dreh');
    bindSchalter(() => {});   // schon bedienbar, bevor die Kamera offen ist
    dreh.onclick = () => { try { localStorage.setItem(SEITE, vorne ? 'hinten' : 'vorne'); } catch(e){} kamera(); };
    let s; try { s = await navigator.mediaDevices.getUserMedia({ audio:false, video:{ facingMode:vorne ? 'user' : 'environment', width:{ ideal:1280 }, height:{ ideal:720 }, frameRate:{ ideal:30 } } }); }
    catch(e){ if (!stop()) fehler(e && (e.name === 'NotAllowedError' || e.name === 'SecurityError') ? 'erlaubnis' : 'kamera'); return; }
    if (stop()){ s.getTracks().forEach(t => t.stop()); return; }
    strom = s; v.muted = true; v.srcObject = s; try { await v.play(); } catch(e){} if (stop()) return;
    s.getVideoTracks()[0].onended = () => { if (!stop()) fehler('aufnahme'); };
    try { if (navigator.wakeLock) navigator.wakeLock.request('screen').then(w => { if (stop()) w.release(); else sperre = w; }, () => {}); } catch(e){}
    los.disabled = false; hin.textContent = 'Stell dich ins Bild';
    const warten = ms => new Promise(r => setTimeout(r, ms));
    let phase = 'bereit'; let live = neuLive(); const num = el('tk-n'), lc = el('tk-lc');
    bindSchalter(() => { live = neuLive(); num.textContent = ''; });
    (async () => {   // Livebild mit Linien; fehlt die Erkennung, geht Filmen trotzdem
      try { await Pose.init(); } catch(e){ return; }
      let gute = 0;
      while (!stop() && phase !== 'ende'){
        const ab = performance.now();
        if (v.videoWidth && v.readyState >= 2){
          const p = Pose.bild(v), W = v.videoWidth, [t, gut] = standort(p, W, v.videoHeight); gute = gut ? 3 : Math.max(0, gute - 1);
          if (phase !== 'film'){ const h = gute && !gut ? hin.dataset.t : t; if (h && hin.dataset.t !== h) hin.textContent = hin.dataset.t = h; box.classList.toggle('gut', gute > 0); }
          if (p && (gute || phase === 'film')){ const { m, r } = live.bild(p, W, vorne); malen(lc, v, [m, m], 0); if (r){ num.className = 'tk-zahl ' + (r.f ? 'no' : 'ok'); num.textContent = `${istPlank() ? `${r.n} s` : `${liegt() ? 'Liegestütz' : 'Squat'} ${r.n}`}: ${{ kipp:'Brust höher', tief:'tiefer', flach:'tiefer', innen:'Knie nach aussen', schief:'Schultern gerade', haengt:'Bauch anspannen', hoch:'Hüfte tiefer', '':'gut' }[r.f]}`; } }
          else lc.getContext('2d').clearRect(0, 0, lc.width, lc.height);
        }
        await warten(Math.max(12, (performance.now() - ab) * .4));   // Luft für Kamera und Aufnahme lassen
      }
    })();
    los.onclick = async () => {
      if (phase !== 'bereit') return; phase = 'zahl'; dreh.hidden = true; { const g = box.parentNode.querySelector('.tk-seg'); if (g) g.hidden = true; } los.disabled = true; box.classList.add('zahl');
      box.scrollIntoView({ block:'center' });
      for (let i = COUNTDOWN; i > 0; i--){ gross.textContent = i; await warten(1000); if (stop()) return; }
      phase = 'film'; live.neu(); num.textContent = ''; box.classList.remove('zahl', 'gut'); box.classList.add('rec'); hin.textContent = je('Los! Mach jetzt deine Squats', 'Los! Mach jetzt deine Liegestütze', 'Los! Halte den Plank'); los.textContent = 'Fertig'; los.disabled = false;
      let rec; const teile = [], art = ['video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find(t => { try { return MediaRecorder.isTypeSupported(t); } catch(e){ return false; } });
      try { rec = new MediaRecorder(s, Object.assign({ videoBitsPerSecond:istPlank() ? 2.5e6 : 6e6 }, art ? { mimeType:art } : {})); rec.ondataavailable = e => { if (e.data && e.data.size) teile.push(e.data); }; rec.start(); } catch(e){ return fehler('kamera'); }
      const ab = Date.now(); let fertig = false; los.onclick = () => { fertig = true; };
      const dauer = istPlank() ? 120 : DAUER;
      while (!fertig && Date.now() - ab < dauer * 1000){ gross.textContent = istPlank() ? Math.floor((Date.now() - ab) / 1000) : Math.ceil(dauer - (Date.now() - ab) / 1000); if (istPlank() && live.zuEnde()) fertig = true; await warten(100); if (stop()){ try { rec.stop(); } catch(e){} return; } }
      phase = 'ende'; los.disabled = true; gross.textContent = ''; hin.textContent = 'Aufnahme fertig';
      try { await new Promise((r, x) => { const z = setTimeout(() => x(new Error('aufnahme')), 6000); rec.onstop = () => { clearTimeout(z); r(); }; rec.stop(); }); } catch(e){ if (!stop()) fehler('aufnahme'); return; }
      if (stop()) return;
      const film = new Blob(teile, { type:rec.mimeType || art || 'video/mp4' }); if (!film.size) return fehler('aufnahme');
      perKamera = true; pruefen(film);
    };
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden && strom) fehler('aufnahme'); });
  const warte = (ziel, ok, ms) => new Promise((res, rej) => { const z = setTimeout(() => { ab(); rej(new Error('video')); }, ms), a = () => { ab(); res(); }, b = () => { ab(); rej(new Error('video')); }, ab = () => { clearTimeout(z); ziel.removeEventListener(ok, a); ziel.removeEventListener('error', b); }; ziel.addEventListener(ok, a); ziel.addEventListener('error', b); });
  async function springe(v, t){
    if (Math.abs(v.currentTime - t) < .001 && v.readyState >= 2) return;
    let neu = null; if (v.requestVideoFrameCallback) neu = new Promise(r => v.requestVideoFrameCallback(r));
    const da = warte(v, 'seeked', 6000); v.currentTime = t; await da;
    if (neu) await Promise.race([neu, new Promise(r => setTimeout(r, 90))]);   // Safari zeigt das neue Bild teils erst kurz nach «seeked»
  }
  async function pruefen(file){
    leave(); const ich = ++lauf, stop = () => ich !== lauf;
    el('screen-technik').innerHTML = `<div class="inner">${kopf(je('Squat wird ausgewertet', 'Liegestütz wird ausgewertet', 'Plank wird ausgewertet'))}<div class="tk-box"><div class="tk-row"><b id="tk-st" role="status">Erkennung wird geladen</b><b id="tk-pc" data-noi18n>0%</b></div><div class="tk-bar"><i id="tk-i"></i></div><p class="tk-small">Lass die App offen, bis die Auswertung fertig ist.</p><button class="btn btn-ghost btn-small" id="tk-ab">Abbrechen</button></div><div class="tk-vid" id="tk-vid"><video id="tk-v" muted playsinline preload="auto"></video><canvas id="tk-c"></canvas></div></div>`;
    zurueck(); el('tk-ab').onclick = open;
    const zeig = p => { const a = el('tk-pc'), b = el('tk-i'); if (a){ a.textContent = Math.round(p * 100) + '%'; b.style.width = p * 100 + '%'; } };
    try {
      const v = el('tk-v'); v.muted = true; url = URL.createObjectURL(file); const meta = warte(v, 'loadedmetadata', 15000); v.src = url; v.load(); await meta; if (stop()) return;
      if (!v.videoWidth) throw new Error('video');
      if (!isFinite(v.duration)){ const d = warte(v, 'durationchange', 5000); v.currentTime = 1e7; await d; }
      const D = v.duration; if (D < MIN_SEK) throw new Error('kurz'); if (D > (istPlank() ? 125 : MAX_SEK + .5)) throw new Error('lang');
      try { await Promise.race([v.play(), new Promise(r => setTimeout(r, 1500))]); } catch(e){} v.pause();   // iPad: weckt den Video-Decoder
      await Pose.init(p => { if (!stop()) zeig(p * .1); }); if (stop()) return;
      el('tk-st').textContent = 'Bewegung wird gemessen';
      const n = Math.min(MAX_BILDER, Math.floor(D * (istPlank() ? 5 : 15))), F = []; let patzer = 0;
      for (let i = 0; i < n; i++){
        const t = Math.min(D - .05, (i + .5) * D / n);
        try { await springe(v, t); patzer = 0; } catch(e){ if (++patzer > 2) throw e; continue; }
        if (stop()) return;
        const p = Pose.bild(v); F.push({ t, p }); zeig(.1 + .9 * (i + 1) / n);
        if (p && i % 2 === 0) zeichne(el('tk-c'), v, [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32].map(k => p[k]));
        await new Promise(r => setTimeout(r, 0)); if (stop()) return;
        if (i === Math.floor(n * .3) && F.every(f => !f.p)) throw new Error('person');
      }
      let A = istPlank() ? auswertenPlank(F) : liegt() ? auswertenLiege(F) : perKamera && ansicht === 'vorne' ? auswertenVorn(F) : auswerten(F);
      if (!perKamera && !liegt()){ ansicht = 'seite'; if (A.fehler === 'seite'){ ansicht = 'vorne'; A = auswertenVorn(F); } }   // ausgewähltes Video: Ansicht selbst erkennen
      if (A.fehler) throw new Error(A.fehler);
      ergebnis(v, A);
    } catch(e){ if (stop()) return; const m = e && e.message; if (!FEHLER[m] && !FEHLER_LIEGE[m] && !FEHLER_PLANK[m]) { try { console.error('Technik-Check', e); } catch(_){} } fehler(e instanceof TypeError && /fetch|load/i.test(m) ? 'laden' : m); }
  }
  /* Punkte während der Messung */
  function zeichne(c, v, P){ if (!c) return; if (c.width !== v.videoWidth){ c.width = v.videoWidth; c.height = v.videoHeight; } const g = c.getContext('2d'), r = Math.max(c.width, c.height) / 170; g.clearRect(0, 0, c.width, c.height); g.fillStyle = '#7FE3FF'; P.forEach(p => { if (p[2] > .4){ g.beginPath(); g.arc(p[0], p[1], r, 0, 7); g.fill(); } }); }
  /* Linien, Winkel und Lot zur Zeit t */
  function linien(c, v, K, t){
    let a = 0, b = K.length - 1; while (b - a > 1){ const m = (a + b) >> 1; if (K[m].t <= t) a = m; else b = m; }
    const u = Math.max(0, Math.min(1, (t - K[a].t) / ((K[b].t - K[a].t) || 1))), mix = (x, y) => x + (y - x) * u;
    if (c.width !== v.videoWidth){ c.width = v.videoWidth; c.height = v.videoHeight; }
    const g = c.getContext('2d'), W = c.width, H = c.height, s = Math.max(W, H) / 900, q = K[a].q.map((p, i) => [mix(p[0], K[b].q[i][0]), mix(p[1], K[b].q[i][1])]);
    const [sh, hi, kn, an, fe, ze, el2, ha] = q, knie = Math.round(mix(K[a].knie, K[b].knie)), neig = Math.max(0, Math.round(mix(K[a].neig, K[b].neig)));
    g.clearRect(0, 0, W, H); g.lineCap = g.lineJoin = 'round';
    const zug = (P, f, w) => { g.strokeStyle = f; g.lineWidth = w * s; g.beginPath(); P.forEach((p, i) => i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])); g.stroke(); };
    g.setLineDash([9 * s, 8 * s]); zug([hi, [hi[0], hi[1] - Math.hypot(sh[0] - hi[0], sh[1] - hi[1]) * 1.1]], '#fff', 3); g.setLineDash([]);
    [['rgba(5,12,24,.55)', 10], ['#7FE3FF', 5]].forEach(([f, w]) => { zug([ze, fe, an, kn, hi, sh], f, w); zug([sh, el2, ha], f, w * .8); });
    q.forEach(p => { g.beginPath(); g.arc(p[0], p[1], 8 * s, 0, 7); g.fillStyle = '#fff'; g.fill(); g.lineWidth = 3 * s; g.strokeStyle = '#0B84A8'; g.stroke(); });
    const tr = window.APC_t || (x => x), vorn = kn[0] >= hi[0];
    const schild = (txt, x, y, f, rechts) => { const z = Math.max(s, W / (Math.min(c.clientWidth, c.clientHeight * W / H) || W) * 15 / 24); g.font = `700 ${24 * z}px Barlow, sans-serif`; const w = g.measureText(txt).width + 24 * z, h = 42 * z; x = rechts ? x + 26 * s : x - w - 26 * s; x = Math.max(6, Math.min(W - w - 6, x)); y = Math.max(6, Math.min(H - h - 6, y - h / 2)); g.fillStyle = 'rgba(9,17,31,.92)'; g.beginPath(); if (g.roundRect) g.roundRect(x, y, w, h, 9 * s); else g.rect(x, y, w, h); g.fill(); g.fillStyle = f; g.textBaseline = 'middle'; g.fillText(txt, x + 12 * z, y + h / 2); };
    schild(tr(`Knie ${knie}°`), kn[0], kn[1], '#fff', vorn);
    schild(tr(`Neigung ${neig}°`), Math.min(hi[0], sh[0]) * (vorn ? 1 : 0) + Math.max(hi[0], sh[0]) * (vorn ? 0 : 1), (hi[1] + sh[1]) / 2, neig > ZIEL.neigung ? '#F4C64E' : '#3FE0A5', !vorn);
  }
  /* Von vorne: pro Bein Hüfte – Knie – Fuss, in der Hocke grün oder gelb; gestrichelt das Lot über dem Fuss */
  function linienVorn(c, v, K, t){
    let a = 0, b = K.length - 1; while (b - a > 1){ const m = (a + b) >> 1; if (K[m].t <= t) a = m; else b = m; }
    const u = Math.max(0, Math.min(1, (t - K[a].t) / ((K[b].t - K[a].t) || 1))), mix = (x, y) => x + (y - x) * u, wert = k => mix(K[a][k], K[b][k]);
    if (c.width !== v.videoWidth){ c.width = v.videoWidth; c.height = v.videoHeight; }
    const g = c.getContext('2d'), W = c.width, H = c.height, s = Math.max(W, H) / 900, q = K[a].q.map((p, i) => [mix(p[0], K[b].q[i][0]), mix(p[1], K[b].q[i][1])]), hocke = wert('hoch') < .8;
    g.clearRect(0, 0, W, H); g.lineCap = g.lineJoin = 'round';
    const zug = (P, f, w) => { g.strokeStyle = f; g.lineWidth = w * s; g.beginPath(); P.forEach((p, i) => i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])); g.stroke(); };
    const doppelt = (P, f) => { zug(P, 'rgba(5,12,24,.55)', 11); zug(P, f, 6); };
    [6, 7].forEach(i => { g.setLineDash([9 * s, 8 * s]); zug([q[i], [q[i][0], q[i - 2][1] - 40 * s]], '#fff', 3); }); g.setLineDash([]);
    doppelt([q[0], q[1], q[3], q[2], q[0]], hocke && wert('schief') > ZIEL.schief ? '#F4C64E' : '#7FE3FF');
    const tr = window.APC_t || (x => x), z = Math.max(s, W / (Math.min(c.clientWidth, c.clientHeight * W / H) || W) * 15 / 24);
    [['li', 0], ['re', 1]].forEach(([k, i]) => {
      const innen = wert(k) > ZIEL.innen, f = !hocke ? '#7FE3FF' : innen ? '#F4C64E' : '#3FE0A5'; doppelt([q[2 + i], q[4 + i], q[6 + i], q[8 + i]], f);
      if (hocke && innen){ const txt = tr('Knie nach innen'), kn = q[4 + i], rechts = kn[0] > q[5 - i][0]; g.font = `700 ${22 * z}px Barlow, sans-serif`; const w = g.measureText(txt).width + 22 * z, h = 38 * z, x = Math.max(6, Math.min(W - w - 6, rechts ? kn[0] + 34 * s : kn[0] - w - 34 * s)), y = kn[1] - h / 2; g.fillStyle = 'rgba(9,17,31,.92)'; g.beginPath(); if (g.roundRect) g.roundRect(x, y, w, h, 9 * s); else g.rect(x, y, w, h); g.fill(); g.fillStyle = f; g.textBaseline = 'middle'; g.fillText(txt, x + 11 * z, y + h / 2); }
    });
    q.forEach(p => { g.beginPath(); g.arc(p[0], p[1], 8 * s, 0, 7); g.fillStyle = '#fff'; g.fill(); g.lineWidth = 3 * s; g.strokeStyle = '#0B84A8'; g.stroke(); });
  }
  /* Liegestütz: Körperlinie grün oder gelb, gestrichelt die gerade Linie, Ellbogenwinkel */
  function linienLiege(c, v, K, t){
    let a = 0, b = K.length - 1; while (b - a > 1){ const m = (a + b) >> 1; if (K[m].t <= t) a = m; else b = m; }
    const u = Math.max(0, Math.min(1, (t - K[a].t) / ((K[b].t - K[a].t) || 1))), mix = (x, y) => x + (y - x) * u;
    if (c.width !== v.videoWidth){ c.width = v.videoWidth; c.height = v.videoHeight; }
    const g = c.getContext('2d'), W = c.width, H = c.height, s = Math.max(W, H) / 900, q = K[a].q.map((p, i) => [mix(p[0], K[b].q[i][0]), mix(p[1], K[b].q[i][1])]), [sh, hi, kn, an, eb, ha] = q, fu = K[a].knie ? kn : an;
    g.clearRect(0, 0, W, H); if (!K[a].flach) return; g.lineCap = g.lineJoin = 'round';
    const zug = (P, f, w) => { g.strokeStyle = f; g.lineWidth = w * s; g.beginPath(); P.forEach((p, i) => i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])); g.stroke(); };
    const l = mix(K[a].linie, K[b].linie), arm = Math.round(mix(K[a].arm, K[b].arm)), f = Math.abs(l) > ZIEL.linie ? '#F4C64E' : '#3FE0A5', koerper = K[a].knie ? [an, kn, hi, sh] : [an, hi, sh];
    zug(koerper, 'rgba(5,12,24,.55)', 11); zug(koerper, f, 6); zug([sh, eb, ha], 'rgba(5,12,24,.55)', 10); zug([sh, eb, ha], '#7FE3FF', 5);
    g.setLineDash([9 * s, 8 * s]); zug([sh, fu], '#fff', 3); g.setLineDash([]);
    [sh, hi, fu, eb, ha].forEach(p => { g.beginPath(); g.arc(p[0], p[1], 8 * s, 0, 7); g.fillStyle = '#fff'; g.fill(); g.lineWidth = 3 * s; g.strokeStyle = '#0B84A8'; g.stroke(); });
    const tr = window.APC_t || (x => x), z = Math.max(s, W / (Math.min(c.clientWidth, c.clientHeight * W / H) || W) * 15 / 24);
    const schild = (txt, x, y, farbe) => { g.font = `700 ${24 * z}px Barlow, sans-serif`; const w = g.measureText(txt).width + 24 * z, h = 42 * z; x = Math.max(6, Math.min(W - w - 6, x - w / 2)); y = Math.max(6, Math.min(H - h - 6, y)); g.fillStyle = 'rgba(9,17,31,.92)'; g.beginPath(); if (g.roundRect) g.roundRect(x, y, w, h, 9 * s); else g.rect(x, y, w, h); g.fill(); g.fillStyle = farbe; g.textBaseline = 'middle'; g.fillText(txt, x + 12 * z, y + h / 2); };
    if (!istPlank()) schild(tr(`Ellbogen ${arm}°`), ha[0], ha[1] + 24 * s, '#fff');
    schild(tr(l > ZIEL.linie ? 'Hüfte hängt' : l < -ZIEL.linie ? 'Hüfte zu hoch' : 'Körper gerade'), hi[0], Math.min(hi[1], sh[1]) - 42 * z - 40 * s, f);
  }
  function ergebnis(v, A){
    const li = liegt(), vorn = !li && ansicht === 'vorne', R = A.reps, [ok, n] = summe(R, modus()), T = tipp(R, modus()), D = v.duration;
    const L = load(); L.push({ at:new Date().toISOString(), u:uebung, a:vorn ? 'v' : 's', n, ok, tipp:T.art, z:ZIEL, r:R.map(r => istPlank() ? { a:r.a, b:r.b, w:r.w, f:r.f } : li ? { k:r.k, w:r.w, f:r.f } : vorn ? { li:r.li, re:r.re, s:r.s, f:r.f } : { k:r.k, l:r.l, h:r.h, f:r.f }) }); const da = save(L);
    const inner = el('screen-technik').firstElementChild, vid = el('tk-vid');
    inner.innerHTML = `${kopf(`${ok} von ${n} ${istPlank() ? 'Sekunden waren' : li ? (n === 1 ? 'Liegestütz war' : 'Liegestützen waren') : n === 1 ? 'Squat war' : 'Squats waren'} sauber`)}<div class="tk"><div class="tk-col" id="tk-l"><div class="tk-ctl"><button class="btn btn-primary btn-small" id="tk-play">Abspielen</button><input type="range" id="tk-r" min="0" max="${D}" step="0.01" aria-label="Stelle im Video"></div></div>
      <div class="tk-col"><div class="tk-tip${T.art === 'ok' ? ' ok' : ''}"><b>Dein Tipp für den nächsten Satz</b><h2>${T.h}</h2><p>${T.d}</p></div>
      <div class="tk-box"><b>${je('Deine Squats', 'Deine Liegestütze', 'Dein Plank in Sekunden')}</b><div class="tk-reps">${knoepfe(R, modus())}</div><div id="tk-d"></div></div>
      <button class="btn btn-primary" id="tk-neu">Nächsten Satz prüfen</button>
      <p class="tk-small">Richtwerte zum Testen, noch nicht von einem Athletiktrainer bestätigt. Die Winkel sind aus dem Video geschätzt und ersetzen keinen Trainer.</p>${da ? '' : '<p class="tk-small">Die Messwerte konnten nicht gespeichert werden.</p>'}</div></div>`;
    el('tk-l').prepend(vid); zurueck(); el('tk-neu').onclick = perKamera ? kamera : open;
    const c = el('tk-c'), r = el('tk-r'), pl = el('tk-play'); let geplant = null;
    const mal = () => malen(c, v, A.kurve, v.currentTime);
    const tick = () => { if (v.paused || v.ended) return; r.value = v.currentTime; mal(); raf = requestAnimationFrame(tick); };
    // beim Schieben immer nur einen Sprung gleichzeitig, danach den letzten Wunsch nachholen
    const zu = t => { t = Math.max(0, Math.min(D - .04, t)); if (v.seeking){ geplant = t; return; } if (Math.abs(v.currentTime - t) < .001) return mal(); v.currentTime = t; };
    v.onseeked = () => { mal(); if (geplant !== null){ const t = geplant; geplant = null; zu(t); } };
    v.onplay = () => { pl.textContent = 'Pause'; raf = requestAnimationFrame(tick); }; v.onpause = v.onended = () => { pl.textContent = 'Abspielen'; mal(); };
    const waehl = i => { v.pause(); document.querySelectorAll('#tk-l ~ * .tk-reps button').forEach((b, k) => b.setAttribute('aria-pressed', k === i)); const x = R[i];
      el('tk-d').innerHTML = werte(x, modus()); r.value = x.t; zu(x.t); };
    document.querySelectorAll('.tk-reps button').forEach(b => { b.onclick = () => waehl(+b.dataset.r); });
    r.oninput = () => { v.pause(); zu(+r.value); };
    pl.onclick = () => { if (v.paused){ if (v.currentTime > D - .15) v.currentTime = 0; v.play().catch(() => {}); } else v.pause(); };
    waehl(T.i); mal(); el('screen-technik').scrollTop = 0;
  }
  window.APCTechnik = { kachel, bind, open, leave, verlauf, bindVerlauf, _:{ auswerten, auswertenVorn, auswertenLiege, auswertenPlank, tipp, Pose, ZIEL } };
})();
