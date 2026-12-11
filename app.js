'use strict';

/* ---------- Constantes ---------- */
// Palette catégorielle (thème sombre), validée daltonisme. Couleur = matière, jamais le rang.
const SLOTS = ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#0ca30c', '#9085e9', '#e66767'];
const OTHER = '#898781';
const KEY = 'espace-travail.v1';
const DAY = 86400000;
const MIN_SESSION = 30000;
// Noms de paquets Android connus des différentes versions de ReVanced
// (le nom officiel est en dernier : c'est aussi celui de ReVanced installé en root)
const CANDIDATES = {
  yt: [
    ['app.revanced.android.youtube', 'YouTube ReVanced'],
    ['app.rvx.android.youtube', 'YouTube ReVanced Extended'],
    ['app.morphe.android.youtube', 'YouTube Morphe'],
    ['com.vanced.android.youtube', 'YouTube Vanced'],
    ['com.google.android.youtube', 'YouTube (root ou officiel)'],
  ],
  ytm: [
    ['app.revanced.android.apps.youtube.music', 'YouTube Music ReVanced'],
    ['app.rvx.android.apps.youtube.music', 'YouTube Music ReVanced Extended'],
    ['app.morphe.android.apps.youtube.music', 'YouTube Music Morphe'],
    ['com.vanced.android.apps.youtube.music', 'YouTube Music Vanced'],
    ['com.google.android.apps.youtube.music', 'YouTube Music (root ou officiel)'],
  ],
};
const PKGS = [...CANDIDATES.yt, ...CANDIDATES.ytm];

const DEFAULT_SUBJECTS = [
  ['maths', 'Maths', true], ['info', 'Informatique', true], ['phys', 'Physique-Chimie', true],
  ['si', 'SI', true], ['fr', 'Français-Philo', true], ['ang', 'Anglais', true],
  ['lv2', 'LV2', false], ['tipe', 'TIPE', true],
];

function defaults() {
  return {
    v: 1,
    subjects: DEFAULT_SUBJECTS.map(([id, name, active], i) => ({ id, name, active, slot: i })),
    sessions: [],          // {id, subjectId, start (ms), dur (ms)}
    running: null,         // {subjectId, startedAt, acc, since|null}
    selected: 'maths',
    goalMode: 'weekly',    // none | weekly | daily | both
    goals: {},             // subjectId -> {w: heures, d: heures}
    music: [],             // {id, name, url}
    favMusic: null,
    musicPkg: 'app.revanced.android.youtube',
    wakeLock: true,
  };
}

let S;
try { S = Object.assign(defaults(), JSON.parse(localStorage.getItem(KEY) || '{}')); }
catch (e) { S = defaults(); }
function save() { localStorage.setItem(KEY, JSON.stringify(S)); }

/* ---------- Utilitaires ---------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const subj = id => S.subjects.find(s => s.id === id);
const colorOf = s => (s && s.slot < SLOTS.length) ? SLOTS[s.slot] : OTHER;
const pad = n => String(n).padStart(2, '0');
const sum = a => a.reduce((x, y) => x + y, 0);

function fmtClock(ms) {
  const t = Math.floor(ms / 1000);
  return `${pad(Math.floor(t / 3600))}:${pad(Math.floor(t % 3600 / 60))}:${pad(t % 60)}`;
}
function fmtHM(ms) {
  const m = Math.round(ms / 60000);
  if (m < 60) return m + ' min';
  return m % 60 ? `${Math.floor(m / 60)} h ${pad(m % 60)}` : `${m / 60} h`;
}
function fmtShortH(ms) { // pour les petites étiquettes de colonnes
  const h = ms / 3600000;
  if (h === 0) return '';
  if (h < 1) return Math.round(ms / 60000) + 'm';
  return (Math.round(h * 10) / 10).toString().replace('.', ',') + 'h';
}

function startOfDay(t) { const d = new Date(t); d.setHours(0, 0, 0, 0); return d; }
function mondayOf(t) { const d = startOfDay(t); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d; }
function addDays(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }
function ymd(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function parseYmd(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }
const DF = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' });
const DFL = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
const TF = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' });
const DAYS = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];
const DAYS_LONG = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];

/* ---------- Objectifs ---------- */
const showW = () => S.goalMode === 'weekly' || S.goalMode === 'both';
const showD = () => S.goalMode === 'daily' || S.goalMode === 'both';
function goal(id, k) { const g = S.goals[id]; return g && g[k] > 0 ? g[k] * 3600000 : 0; }
const activeSubjects = () => S.subjects.filter(s => s.active);
const totalGoal = k => sum(activeSubjects().map(s => goal(s.id, k)));

/* ---------- Chrono ---------- */
function elapsed(r = S.running) { return r ? r.acc + (r.since ? Date.now() - r.since : 0) : 0; }
function allSessions() {
  const a = S.sessions.slice();
  if (S.running) a.push({ id: '_run', subjectId: S.running.subjectId, start: S.running.startedAt, dur: elapsed() });
  return a;
}

function startTimer() {
  if (!subj(S.selected)) return;
  const now = Date.now();
  S.running = { subjectId: S.selected, startedAt: now, acc: 0, since: now };
  save(); wake(); render();
}
function pauseTimer() { const r = S.running; r.acc = elapsed(); r.since = null; save(); releaseWake(); render(); }
function resumeTimer() { S.running.since = Date.now(); save(); wake(); render(); }
function stopTimer(silent) {
  const r = S.running; if (!r) return;
  const d = elapsed(); S.running = null;
  const s = subj(r.subjectId);
  if (d >= MIN_SESSION) {
    S.sessions.push({ id: uid(), subjectId: r.subjectId, start: r.startedAt, dur: d });
    if (!silent) toast(`${s ? s.name : 'Session'} : ${fmtHM(d)} enregistré`);
  } else if (!silent) toast('Moins de 30 s : session ignorée');
  save(); releaseWake(); render();
  return d;
}
function pickSubject(id) {
  const r = S.running;
  if (r && r.subjectId !== id) {
    const wasLive = !!r.since, prev = subj(r.subjectId);
    const d = stopTimer(true);
    S.selected = id;
    if (wasLive) startTimer();
    const saved = d >= MIN_SESSION ? `${prev ? prev.name : ''} enregistré (${fmtHM(d)})` : '';
    toast([saved, wasLive ? `${subj(id).name} démarré` : ''].filter(Boolean).join(' · ') || 'Matière changée');
  } else { S.selected = id; save(); }
  render();
}

/* ---------- Écran allumé ---------- */
let wl = null;
async function wake() {
  if (!S.wakeLock || !('wakeLock' in navigator) || wl) return;
  try { wl = await navigator.wakeLock.request('screen'); wl.addEventListener('release', () => { wl = null; }); } catch (e) { }
}
function releaseWake() { if (wl) { wl.release(); wl = null; } }
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') { if (S.running && S.running.since) wake(); render(); }
});

/* ---------- Statistiques ---------- */
function rangeStats(from, nDays) {
  const f = from.getTime(), t = addDays(from, nDays).getTime();
  const by = {}, days = Array.from({ length: nDays }, () => ({}));
  let total = 0;
  for (const s of allSessions()) {
    if (s.start < f || s.start >= t) continue;
    const di = Math.round((startOfDay(s.start) - from) / DAY); // round : changement d'heure
    by[s.subjectId] = (by[s.subjectId] || 0) + s.dur;
    days[di][s.subjectId] = (days[di][s.subjectId] || 0) + s.dur;
    total += s.dur;
  }
  return { by, days, total };
}
const weekStats = mon => rangeStats(mon, 7);

/* ---------- Composants ---------- */
function barRow({ s, val, goalMs, cmp, scale, cmpLabel }) {
  const w = v => Math.min(100, (v / scale) * 100).toFixed(2);
  const color = colorOf(s);
  const done = goalMs && val >= goalMs;
  let label = fmtHM(val);
  if (goalMs) label += ` / ${fmtHM(goalMs)}` + (done ? ' <span class="ok" aria-label="objectif atteint">✓</span>' : '');
  let delta = '';
  if (cmp != null) {
    const d = val - cmp;
    delta = `<span class="bdelta">${d === 0 ? '=' : (d > 0 ? '+' : '−') + fmtHM(Math.abs(d))}</span>`;
  }
  const tip = `${s.name} · ${fmtHM(val)}` + (goalMs ? ` sur ${fmtHM(goalMs)} (${Math.round(val / goalMs * 100)} %)` : '');
  return `<div class="brow">
    <div class="bhead"><span class="dot" style="--c:${color}"></span><span class="bname">${esc(s.name)}</span><span class="bval">${label}</span>${delta}</div>
    <div class="track" data-tip="${esc(tip)}">
      <div class="fill" style="width:${w(val)}%;background:${color}"></div>
      ${goalMs ? `<div class="goal" style="left:${w(goalMs)}%"></div>` : ''}
    </div>
    ${cmp != null ? `<div class="track thin" data-tip="${esc(`${s.name} · ${cmpLabel} : ${fmtHM(cmp)}`)}"><div class="fill cmp" style="width:${w(cmp)}%"></div></div>` : ''}
  </div>`;
}
function progressBlock(label, val, goalMs) {
  const pct = goalMs ? Math.min(100, val / goalMs * 100) : 0;
  return `<div class="lbl">${label} : <b>${fmtHM(val)}</b> / ${fmtHM(goalMs)} · ${Math.round(val / goalMs * 100)} %${val >= goalMs ? ' <span class="ok">✓ atteint</span>' : ''}</div>
    <div class="track"><div class="fill" style="width:${pct}%;background:var(--accent)"></div></div>`;
}

/* ---------- Vue Chrono ---------- */
function renderChrono() {
  $('#chips').innerHTML = activeSubjects().map(s =>
    `<button class="chip ${S.selected === s.id ? 'on' : ''}" data-subj="${s.id}" style="--c:${colorOf(s)}"><span class="dot"></span>${esc(s.name)}</button>`
  ).join('');
  const r = S.running;
  const cur = subj(r ? r.subjectId : S.selected);
  const card = $('#timerCard');
  card.style.setProperty('--c', colorOf(cur));
  card.classList.toggle('live', !!(r && r.since));
  $('#curSubj').textContent = cur ? cur.name : 'Choisis une matière';
  $('#timerState').textContent = !r ? 'Prêt' : r.since ? 'En cours' : 'En pause';
  $('#controls').innerHTML = !r
    ? `<button class="btn primary big" data-act="start" ${cur ? '' : 'disabled'}>Démarrer</button>`
    : `<button class="btn big" data-act="${r.since ? 'pause' : 'resume'}">${r.since ? 'Pause' : 'Reprendre'}</button>
       <button class="btn primary big" data-act="stop">Terminer</button>`;
  const fav = S.music.find(m => m.id === S.favMusic);
  const qm = $('#quickMusic');
  qm.hidden = !fav;
  if (fav) qm.textContent = `♫  ${fav.name}`;
  updateClock();
  renderToday();
}
function updateClock() { $('#clock').textContent = fmtClock(elapsed()); }

function renderToday() {
  const today = startOfDay(Date.now());
  const st = rangeStats(today, 1);
  const list = S.subjects.filter(s => st.by[s.id] || (showD() && s.active && goal(s.id, 'd')));
  const scale = Math.max(1, ...list.map(s => Math.max(st.by[s.id] || 0, showD() ? goal(s.id, 'd') : 0)));
  let html = list.length
    ? list.map(s => barRow({ s, val: st.by[s.id] || 0, goalMs: showD() ? goal(s.id, 'd') : 0, scale })).join('')
    : `<div class="empty">Rien pour l'instant. Choisis une matière et lance le chrono.</div>`;
  const dg = showD() ? totalGoal('d') : 0;
  html += `<div class="totline"><span>Total aujourd'hui</span><b>${fmtHM(st.total)}${dg ? ' / ' + fmtHM(dg) : ''}</b></div>`;
  if (showW()) {
    const wg = totalGoal('w');
    const ws = weekStats(mondayOf(Date.now()));
    if (wg) html += `<div style="margin-top:10px" class="small">${progressBlock('Cette semaine', ws.total, wg)}</div>`;
  }
  $('#today').innerHTML = html;
}

/* ---------- Vue Rapport ---------- */
let viewWeek = mondayOf(Date.now());
let cmpWeek = null; // ymd ou null = semaine précédente

function renderReport() {
  const nowMon = mondayOf(Date.now());
  if (viewWeek > nowMon) viewWeek = nowMon;
  const mon = viewWeek;
  const A = weekStats(mon);
  let cmpMon = cmpWeek ? parseYmd(cmpWeek) : addDays(mon, -7);
  if (ymd(cmpMon) === ymd(mon)) cmpMon = addDays(mon, -7);
  const B = weekStats(cmpMon);
  const cmpLabel = 'sem. du ' + DF.format(cmpMon);

  $('#weekLabel').textContent = (ymd(mon) === ymd(nowMon) ? 'Cette semaine' : 'Semaine du ' + DF.format(mon)) +
    ` (${DF.format(mon)} – ${DF.format(addDays(mon, 6))})`;
  $('#nextWeek').disabled = mon >= nowMon;

  // Sélecteur de comparaison : semaines avec données + semaine précédente
  const keys = new Set(S.sessions.map(s => ymd(mondayOf(s.start))));
  keys.add(ymd(addDays(mon, -7)));
  keys.add(ymd(cmpMon));
  keys.delete(ymd(mon));
  $('#cmpSelect').innerHTML = [...keys].sort().reverse().map(k =>
    `<option value="${k}" ${k === ymd(cmpMon) ? 'selected' : ''}>sem. du ${DF.format(parseYmd(k))}${k === ymd(addDays(mon, -7)) ? ' (préc.)' : ''}</option>`
  ).join('');

  // Chiffre clé
  $('#hero').textContent = fmtHM(A.total);
  const d = A.total - B.total;
  $('#heroDelta').innerHTML = d === 0
    ? `= ${cmpLabel} (${fmtHM(B.total)})`
    : `<span class="${d > 0 ? 'up' : ''}">${d > 0 ? '▲ +' : '▼ −'}${fmtHM(Math.abs(d))}</span> par rapport à la ${cmpLabel} (${fmtHM(B.total)})`;
  const wg = showW() ? totalGoal('w') : 0;
  $('#heroGoal').innerHTML = wg ? progressBlock('Objectif de la semaine', A.total, wg) : '';

  // Par matière
  const list = S.subjects.filter(s => s.active || A.by[s.id] || B.by[s.id]);
  const scale = Math.max(1, ...list.map(s => Math.max(A.by[s.id] || 0, B.by[s.id] || 0, showW() ? goal(s.id, 'w') : 0)));
  $('#subjRows').innerHTML = list.map(s => barRow({
    s, val: A.by[s.id] || 0, goalMs: showW() ? goal(s.id, 'w') : 0, cmp: B.by[s.id] || 0, scale, cmpLabel,
  })).join('');
  $('#subjLegend').innerHTML =
    `<span><i class="lsw" style="background:var(--ink2)"></i>Semaine affichée (couleur de la matière)</span>
     <span><i class="lsw" style="background:var(--muted);height:4px"></i>${esc(cmpLabel)}</span>` +
    (showW() && list.some(s => goal(s.id, 'w')) ? `<span><i class="lgoal"></i>Objectif</span>` : '');

  renderDays(mon, A);
  renderEvolution(nowMon, mon, cmpMon);
  renderHistory(mon);
}

function renderDays(mon, A) {
  const dg = showD() ? totalGoal('d') : 0;
  const totals = A.days.map(x => sum(Object.values(x)));
  const max = Math.max(...totals, dg, 3600000);
  const todayIdx = ymd(mon) === ymd(mondayOf(Date.now())) ? (new Date().getDay() + 6) % 7 : -1;
  let html = A.days.map((day, i) => {
    const segs = S.subjects.filter(s => day[s.id]).map(s =>
      `<div class="seg" style="height:${(day[s.id] / max * 100).toFixed(2)}%;background:${colorOf(s)}"
        data-tip="${esc(`${s.name} · ${DAYS_LONG[i]} ${DF.format(addDays(mon, i))} · ${fmtHM(day[s.id])}`)}"></div>`).join('');
    const lbl = totals[i] ? `<span class="ctot" style="bottom:calc(${(totals[i] / max * 100).toFixed(2)}% + 4px)">${fmtShortH(totals[i])}</span>` : '';
    return `<div class="col">${segs}${lbl}</div>`;
  }).join('');
  if (dg) html += `<div class="gline" style="bottom:${(dg / max * 100).toFixed(2)}%"><span>obj. ${fmtShortH(dg)}</span></div>`;
  $('#dayCols').innerHTML = html;
  $('#dayLabels').innerHTML = DAYS.map((x, i) => `<span class="${i === todayIdx ? 'today' : ''}">${x}</span>`).join('');
  const present = S.subjects.filter(s => A.by[s.id]);
  $('#dayLegend').innerHTML = present.map(s => `<span><i class="dot" style="--c:${colorOf(s)}"></i>${esc(s.name)}</span>`).join('');
}

function renderEvolution(nowMon, mon, cmpMon) {
  const weeks = Array.from({ length: 10 }, (_, i) => addDays(nowMon, -7 * (9 - i)));
  const totals = weeks.map(w => weekStats(w).total);
  const wg = showW() ? totalGoal('w') : 0;
  const max = Math.max(...totals, wg, 3600000);
  let html = weeks.map((w, i) => {
    const sel = ymd(w) === ymd(mon), cw = ymd(w) === ymd(cmpMon);
    const h = (totals[i] / max * 100).toFixed(2);
    return `<button class="col ${sel ? 'sel' : ''} ${cw ? 'cmpw' : ''}" data-week="${ymd(w)}" aria-label="Semaine du ${DF.format(w)} : ${fmtHM(totals[i])}">
      ${totals[i] ? `<div class="seg" style="height:${h}%"></div>` : ''}
      ${sel && totals[i] ? `<span class="ctot" style="bottom:calc(${h}% + 4px)">${fmtShortH(totals[i])}</span>` : ''}
    </button>`;
  }).join('');
  if (wg) html += `<div class="gline" style="bottom:${(wg / max * 100).toFixed(2)}%"><span>obj. ${fmtShortH(wg)}</span></div>`;
  $('#evoCols').innerHTML = html;
  $('#evoLabels').innerHTML = weeks.map(w => `<span class="${ymd(w) === ymd(mon) ? 'today' : ''}">${w.getDate()}/${w.getMonth() + 1}</span>`).join('');
}

function renderHistory(mon) {
  const f = mon.getTime(), t = addDays(mon, 7).getTime();
  const list = S.sessions.filter(s => s.start >= f && s.start < t).sort((a, b) => b.start - a.start);
  if (!list.length) { $('#history').innerHTML = `<div class="empty">Aucune session cette semaine.</div>`; return; }
  let html = '', lastDay = '';
  for (const s of list) {
    const dk = ymd(new Date(s.start));
    if (dk !== lastDay) { html += `<div class="day">${DFL.format(new Date(s.start))}</div>`; lastDay = dk; }
    const sb = subj(s.subjectId) || { name: '(matière supprimée)', slot: 99 };
    html += `<div class="hitem"><span class="dot" style="--c:${colorOf(sb)}"></span>${esc(sb.name)}
      <span class="t">${TF.format(new Date(s.start))} · ${fmtHM(s.dur)}</span>
      <button class="x" data-del="${s.id}" aria-label="Supprimer">×</button></div>`;
  }
  $('#history').innerHTML = html;
}

/* ---------- Vue Musique ---------- */
function parseYT(raw) {
  try {
    const u = new URL(raw.trim());
    if (!/(^|\.)youtube\.com$|^youtu\.be$/.test(u.hostname)) return null;
    let v = null;
    const list = u.searchParams.get('list');
    if (u.hostname === 'youtu.be') v = u.pathname.slice(1);
    else if (u.pathname.startsWith('/watch')) v = u.searchParams.get('v');
    else if (/^\/(shorts|live|embed)\//.test(u.pathname)) v = u.pathname.split('/')[2];
    if (!v && !list) return null;
    return { v, list };
  } catch (e) { return null; }
}
function canonical(m, host) {
  const p = parseYT(m.url);
  if (!p) return m.url;
  return p.v ? `https://${host}/watch?v=${p.v}${p.list ? '&list=' + p.list : ''}` : `https://${host}/playlist?list=${p.list}`;
}
// Si le paquet n'est pas installé, Chrome revient sur l'appli avec #music?missing=… au lieu d'ouvrir YouTube officiel.
const missingUrl = pkg => location.origin + location.pathname + '#music?missing=' + encodeURIComponent(pkg);
function openInApp(m) {
  const host = S.musicPkg.includes('music') ? 'music.youtube.com' : 'www.youtube.com';
  const u = new URL(canonical(m, host));
  location.href = `intent://${u.host}${u.pathname}${u.search}#Intent;scheme=https;package=${S.musicPkg};S.browser_fallback_url=${encodeURIComponent(missingUrl(S.musicPkg))};end`;
}
// Chrome n'autorise que les liens « web » vers les applis : on ouvre donc la page d'accueil youtube.com / music.youtube.com.
function openAppOnly(pkg = S.musicPkg) {
  const host = pkg.includes('music') ? 'music.youtube.com' : 'www.youtube.com';
  location.href = `intent://${host}/#Intent;scheme=https;package=${pkg};S.browser_fallback_url=${encodeURIComponent(missingUrl(pkg))};end`;
}
function checkMissing(hash) {
  const m = hash.match(/missing=([^&]+)/);
  if (!m) return;
  const pkg = decodeURIComponent(m[1]);
  if (W && W.pending) {
    const c = CANDIDATES[W.kind][W.idx];
    return nextCandidate(`« ${c[1]} » n'est pas installée sur ton téléphone. On passe à la suivante.`);
  }
  setTimeout(() => alert(`L'appli « ${pkg} » n'est pas installée sur ce téléphone.\n\nDans l'onglet Musique, touche « Trouver mon appli ReVanced ».`), 300);
}
addEventListener('hashchange', () => {
  const h = location.hash;
  if (h.includes('missing=')) { showTab('music'); checkMissing(h); }
});

/* ---------- Assistant : trouver l'appli ReVanced ---------- */
let W = null;
try { W = JSON.parse(sessionStorage.getItem('wiz') || 'null'); } catch (e) { }
function setW(w) {
  W = w;
  if (w) sessionStorage.setItem('wiz', JSON.stringify(w)); else sessionStorage.removeItem('wiz');
  renderWizard();
}
function nextCandidate(msg) {
  const n = W.idx + 1;
  if (n >= CANDIDATES[W.kind].length) return setW({ step: 'none', kind: W.kind });
  setW({ step: 'try', kind: W.kind, idx: n, msg });
}
function renderWizard() {
  const el = $('#wizard'); if (!el) return;
  let h;
  if (!W) {
    h = `<h3>Appli de musique</h3>
      <p>Tes playlists s'ouvrent dans : <b>${esc(pkgName())}</b><br><span class="muted small">${esc(S.musicPkg)}</span></p>
      <p class="muted small">La musique continue en arrière-plan, et le chrono continue ici même si tu changes d'appli.</p>
      <div class="row wrap"><button class="btn" data-act="openApp">Ouvrir l'appli</button>
      <button class="btn" data-w="start">Trouver mon appli ReVanced</button></div>`;
  } else if (W.step === 'kind') {
    h = `<div class="step">Étape 1</div><h3>Tu écoutes ta musique sur…</h3>
      <div class="row"><button class="btn primary big" data-w="kind:ytm">YouTube Music</button>
      <button class="btn primary big" data-w="kind:yt">YouTube</button></div>
      <p><button class="btn sm" data-w="cancel">Annuler</button></p>`;
  } else if (W.step === 'try') {
    const list = CANDIDATES[W.kind], [pkg, label] = list[W.idx];
    h = `<div class="step">Essai ${W.idx + 1} sur ${list.length}</div>
      ${W.msg ? `<p class="muted">${esc(W.msg)}</p>` : ''}
      <p>1. Touche <b>Essayer</b>.<br>2. Si une appli s'ouvre, <b>reviens ici</b> avec le bouton retour ou le menu des applis récentes.</p>
      <div class="row"><button class="btn primary big" data-w="try">Essayer</button></div>
      <p class="muted small">On teste : ${esc(label)} (${esc(pkg)})<br><button class="btn sm" data-w="cancel" style="margin-top:8px">Annuler</button></p>`;
  } else if (W.step === 'ask') {
    h = `<div class="step">Vérification</div><h3>Une appli s'est ouverte.</h3>
      <p>Est-ce que c'était <b>ta version ReVanced</b> (celle où la musique continue écran éteint), et pas l'appli officielle ?</p>
      <div class="row"><button class="btn primary big" data-w="yes">Oui</button><button class="btn big" data-w="no">Non</button></div>`;
  } else if (W.step === 'none') {
    h = `<h3>Pas trouvée</h3>
      <p>Aucun des noms connus ne correspond à ton appli. Installe l'appli gratuite <b>Package Name Viewer 2.0</b> (Play Store), cherche ton appli ReVanced dedans, et envoie-moi le nom affiché (du genre <i>xxx.xxx.youtube.music</i>).</p>
      <button class="btn" data-w="cancel">Fermer</button>`;
  } else if (W.step === 'done') {
    h = `<h3>C'est réglé ✓</h3><p>Tes playlists s'ouvriront maintenant dans <b>${esc(pkgName())}</b>.</p>
      <button class="btn" data-w="cancel">OK</button>`;
  }
  el.innerHTML = h;
}
function wizAction(a) {
  if (a === 'start') return setW({ step: 'kind' });
  if (a === 'cancel') return setW(null);
  if (a.startsWith('kind:')) return setW({ step: 'try', kind: a.slice(5), idx: 0 });
  if (!W || !W.kind) return;
  const [pkg] = CANDIDATES[W.kind][W.idx] || [];
  if (a === 'try') { setW({ ...W, pending: true, hidden: false, msg: '' }); return openAppOnly(pkg); }
  if (a === 'yes') { S.musicPkg = pkg; save(); render(); return setW({ step: 'done' }); }
  if (a === 'no') return nextCandidate('D\'accord, ce n\'était pas la bonne. On essaie la suivante.');
}
document.addEventListener('visibilitychange', () => {
  if (!W || !W.pending) return;
  if (document.visibilityState === 'hidden') setW({ ...W, hidden: true });
  else if (W.hidden) { showTab('music'); setW({ ...W, step: 'ask', pending: false, hidden: false }); }
});
function playHere(m) {
  const p = parseYT(m.url); if (!p) return;
  const src = p.v
    ? `https://www.youtube-nocookie.com/embed/${encodeURIComponent(p.v)}?autoplay=1&playsinline=1${p.list ? '&list=' + encodeURIComponent(p.list) : ''}`
    : `https://www.youtube-nocookie.com/embed/videoseries?list=${encodeURIComponent(p.list)}&autoplay=1&playsinline=1`;
  $('#player').innerHTML = `<iframe src="${src}" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen title="${esc(m.name)}"></iframe>`;
  $('#playerCard').hidden = false;
  $('#playerCard').scrollIntoView({ behavior: 'smooth' });
}
function pkgName() {
  const p = PKGS.find(x => x[0] === S.musicPkg);
  return p ? p[1] : 'appli personnalisée';
}
function renderMusic() {
  renderWizard();
  $('#musicList').innerHTML = S.music.length ? S.music.map(m => `
    <div class="mitem">
      <button class="star ${S.favMusic === m.id ? 'on' : ''}" data-fav="${m.id}" aria-label="Favorite">${S.favMusic === m.id ? '★' : '☆'}</button>
      <span class="n">${esc(m.name)}</span>
      <button class="btn sm" data-open="${m.id}">Ouvrir</button>
      <button class="btn sm" data-here="${m.id}">Ici</button>
      <button class="x" data-mdel="${m.id}" aria-label="Supprimer">×</button>
    </div>`).join('') : `<div class="empty">Aucune playlist. Dans ReVanced : ouvre une playlist → Partager → Copier le lien, puis colle-le ci-dessous.</div>`;
}

/* ---------- Vue Réglages ---------- */
function renderSettings() {
  $$('#goalMode button').forEach(b => b.classList.toggle('on', b.dataset.goal === S.goalMode));
  $('#subjEdit').innerHTML = S.subjects.map(s => {
    const g = S.goals[s.id] || {};
    return `<div class="subj-edit ${s.active ? '' : 'off'}" data-id="${s.id}">
      <div class="row">
        <span class="dot" style="--c:${colorOf(s)}"></span>
        <input type="text" data-f="name" value="${esc(s.name)}" aria-label="Nom">
        <label class="row"><input type="checkbox" data-f="active" ${s.active ? 'checked' : ''}> active</label>
        <button class="x" data-sdel="${s.id}" aria-label="Supprimer">×</button>
      </div>
      ${S.goalMode === 'none' ? '' : `<div class="row">
        ${showW() ? `<label class="row">Semaine <input type="number" min="0" step="0.5" inputmode="decimal" data-f="w" value="${g.w || ''}" placeholder="0"> h</label>` : ''}
        ${showD() ? `<label class="row">Jour <input type="number" min="0" step="0.25" inputmode="decimal" data-f="d" value="${g.d || ''}" placeholder="0"> h</label>` : ''}
      </div>`}
    </div>`;
  }).join('');
  const list = PKGS.some(p => p[0] === S.musicPkg) ? PKGS : [...PKGS, [S.musicPkg, 'Paquet personnalisé']];
  $('#pkgList').innerHTML = list.map(([pkg, name]) => `
    <div class="pkg ${pkg === S.musicPkg ? 'on' : ''}">
      <span class="n">${esc(name)}<small>${esc(pkg)}</small></span>
      <button class="btn sm" data-test="${esc(pkg)}">Tester</button>
      ${pkg === S.musicPkg ? '<span class="cur">✓ utilisée</span>' : `<button class="btn sm" data-use="${esc(pkg)}">Utiliser</button>`}
    </div>`).join('');
  $('#wakeChk').checked = S.wakeLock;
}

/* ---------- Dialogue : ajout manuel ---------- */
function openAddSession() {
  const now = new Date();
  const inView = viewWeek.getTime() === mondayOf(now).getTime();
  const day = inView ? now : addDays(viewWeek, 0);
  const form = $('#dlgForm');
  form.innerHTML = `<h2>Ajouter une session</h2>
    <label class="field">Matière<select name="s">${activeSubjects().map(s => `<option value="${s.id}" ${s.id === S.selected ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>
    <label class="field">Date<input type="date" name="d" value="${ymd(day)}" required></label>
    <label class="field">Heure de début<input type="time" name="t" value="${pad(Math.max(0, now.getHours() - 1))}:00" required></label>
    <div class="row">
      <label class="field" style="flex:1">Heures<input type="number" name="h" min="0" max="23" value="1" inputmode="numeric"></label>
      <label class="field" style="flex:1">Minutes<input type="number" name="m" min="0" max="59" value="0" inputmode="numeric"></label>
    </div>
    <div class="dlg-actions"><button class="btn" value="cancel" formnovalidate>Annuler</button><button class="btn primary" value="ok">Ajouter</button></div>`;
  const dlg = $('#dlg');
  dlg.onclose = () => {
    if (dlg.returnValue !== 'ok') return;
    const fd = new FormData(form);
    const [y, mo, d] = fd.get('d').split('-').map(Number);
    const [hh, mm] = fd.get('t').split(':').map(Number);
    const dur = ((+fd.get('h') || 0) * 60 + (+fd.get('m') || 0)) * 60000;
    if (dur <= 0) { toast('Durée nulle : rien ajouté'); return; }
    S.sessions.push({ id: uid(), subjectId: fd.get('s'), start: new Date(y, mo - 1, d, hh, mm).getTime(), dur });
    save(); render(); toast('Session ajoutée');
  };
  dlg.returnValue = '';
  dlg.showModal();
}

/* ---------- Infobulle & toast ---------- */
const tipEl = $('#tip');
function showTip(el) {
  tipEl.textContent = el.dataset.tip; tipEl.hidden = false;
  const r = el.getBoundingClientRect(), w = tipEl.offsetWidth, h = tipEl.offsetHeight;
  let x = r.left + r.width / 2 - w / 2; x = Math.max(8, Math.min(innerWidth - w - 8, x));
  let y = r.top - h - 8; if (y < 8) y = r.bottom + 8;
  tipEl.style.left = x + 'px'; tipEl.style.top = y + 'px';
}
const hideTip = () => { tipEl.hidden = true; };
addEventListener('scroll', hideTip, { passive: true });
document.addEventListener('pointerover', e => {
  if (e.pointerType !== 'mouse') return;
  const t = e.target.closest('[data-tip]'); t ? showTip(t) : hideTip();
});
let toastT;
function toast(msg) {
  const el = $('#toast'); el.textContent = msg; el.classList.add('show');
  clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove('show'), 2600);
}

/* ---------- Navigation ---------- */
let tab = 'chrono';
function showTab(name) {
  if (!$('#view-' + name)) name = 'chrono';
  tab = name;
  $$('.view').forEach(v => { v.hidden = v.id !== 'view-' + name; });
  $$('nav.tabs button').forEach(b => b.setAttribute('aria-selected', b.dataset.tab === name));
  if (name === 'settings') renderSettings();
  render(); scrollTo(0, 0);
  history.replaceState(null, '', '#' + name);
}
function render() {
  hideTip();
  renderChrono();
  if (tab === 'report') renderReport();
  if (tab === 'music') renderMusic();
}

/* ---------- Événements ---------- */
document.addEventListener('click', e => {
  const t = e.target;
  const tipT = t.closest('[data-tip]');
  if (tipT && !t.closest('button')) { showTip(tipT); return; }
  hideTip();

  const tabB = t.closest('[data-tab]'); if (tabB) return showTab(tabB.dataset.tab);
  const sb = t.closest('[data-subj]'); if (sb) return pickSubject(sb.dataset.subj);
  const wk = t.closest('[data-week]'); if (wk) { viewWeek = parseYmd(wk.dataset.week); cmpWeek = null; return renderReport(); }
  const del = t.closest('[data-del]');
  if (del) {
    const s = S.sessions.find(x => x.id === del.dataset.del);
    if (s && confirm(`Supprimer cette session (${fmtHM(s.dur)}) ?`)) { S.sessions = S.sessions.filter(x => x !== s); save(); render(); }
    return;
  }
  const fav = t.closest('[data-fav]'); if (fav) { S.favMusic = S.favMusic === fav.dataset.fav ? null : fav.dataset.fav; save(); return render(); }
  const op = t.closest('[data-open]'); if (op) return openInApp(S.music.find(m => m.id === op.dataset.open));
  const here = t.closest('[data-here]'); if (here) return playHere(S.music.find(m => m.id === here.dataset.here));
  const md = t.closest('[data-mdel]');
  if (md) { S.music = S.music.filter(m => m.id !== md.dataset.mdel); if (S.favMusic === md.dataset.mdel) S.favMusic = null; save(); return render(); }
  const wz = t.closest('[data-w]'); if (wz) return wizAction(wz.dataset.w);
  const tst = t.closest('[data-test]'); if (tst) return openAppOnly(tst.dataset.test);
  const use = t.closest('[data-use]'); if (use) return usePkg(use.dataset.use);
  const g = t.closest('[data-goal]'); if (g) { S.goalMode = g.dataset.goal; save(); renderSettings(); return render(); }
  const sd = t.closest('[data-sdel]');
  if (sd) {
    const id = sd.dataset.sdel, n = S.sessions.filter(s => s.subjectId === id).length;
    const msg = n ? `Supprimer « ${subj(id).name} » et ses ${n} session(s) ?\n(Astuce : décocher « active » la masque sans rien perdre.)` : `Supprimer « ${subj(id).name} » ?`;
    if (S.running && S.running.subjectId === id) { toast('Arrête d\'abord le chrono de cette matière'); return; }
    if (confirm(msg)) {
      S.subjects = S.subjects.filter(s => s.id !== id);
      S.sessions = S.sessions.filter(s => s.subjectId !== id);
      delete S.goals[id];
      if (S.selected === id) S.selected = activeSubjects()[0]?.id || null;
      save(); renderSettings(); render();
    }
    return;
  }

  const a = t.closest('[data-act]'); if (!a) return;
  switch (a.dataset.act) {
    case 'start': return startTimer();
    case 'pause': return pauseTimer();
    case 'resume': return resumeTimer();
    case 'stop': return stopTimer();
    case 'favMusic': { const m = S.music.find(x => x.id === S.favMusic); if (m) openInApp(m); return; }
    case 'openApp': return openAppOnly();
    case 'testCustom': { const v = $('#pkgCustom').value.trim(); if (v) openAppOnly(v); return; }
    case 'useCustom': return usePkg($('#pkgCustom').value);
    case 'closePlayer': $('#player').innerHTML = ''; $('#playerCard').hidden = true; return;
    case 'prevWeek': viewWeek = addDays(viewWeek, -7); cmpWeek = null; return renderReport();
    case 'nextWeek': viewWeek = addDays(viewWeek, 7); cmpWeek = null; return renderReport();
    case 'addSession': return openAddSession();
    case 'addSubject': {
      const name = prompt('Nom de la matière ?'); if (!name || !name.trim()) return;
      S.subjects.push({ id: uid(), name: name.trim(), active: true, slot: nextSlot() });
      save(); renderSettings(); return render();
    }
    case 'export': {
      const blob = new Blob([JSON.stringify(S, null, 1)], { type: 'application/json' });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob); link.download = `espace-travail-${ymd(new Date())}.json`;
      link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 5000); return;
    }
    case 'import': return $('#importFile').click();
    case 'reset':
      if (confirm('Effacer TOUTES les données (sessions, réglages, playlists) ?') && confirm('Vraiment ? Ce n\'est pas réversible.')) {
        releaseWake(); S = defaults(); save(); renderSettings(); render(); toast('Données effacées');
      }
      return;
  }
});
function nextSlot() {
  const used = new Set(S.subjects.map(s => s.slot));
  for (let i = 0; i < SLOTS.length; i++) if (!used.has(i)) return i;
  return 99; // au-delà de 8 matières : gris neutre
}

$('#cmpSelect').addEventListener('change', e => { cmpWeek = e.target.value; renderReport(); });

$('#subjEdit').addEventListener('change', e => {
  const row = e.target.closest('[data-id]'); if (!row) return;
  const id = row.dataset.id, s = subj(id), f = e.target.dataset.f;
  if (f === 'name') { const v = e.target.value.trim(); if (v) s.name = v; else e.target.value = s.name; }
  else if (f === 'active') {
    s.active = e.target.checked; row.classList.toggle('off', !s.active);
    if (!s.active && S.selected === id) S.selected = activeSubjects()[0]?.id || null;
  } else if (f === 'w' || f === 'd') {
    const v = parseFloat(String(e.target.value).replace(',', '.'));
    S.goals[id] = Object.assign({}, S.goals[id], { [f]: v > 0 ? v : 0 });
  }
  save(); render();
});

function usePkg(pkg) {
  pkg = (pkg || '').trim();
  if (!/^[A-Za-z][\w]*(\.[A-Za-z_][\w]*)+$/.test(pkg)) { toast('Nom de paquet invalide (ex : app.revanced.android.youtube)'); return; }
  S.musicPkg = pkg; save(); renderSettings(); render(); toast('Appli de musique enregistrée');
}
$('#wakeChk').addEventListener('change', e => { S.wakeLock = e.target.checked; save(); if (!S.wakeLock) releaseWake(); else if (S.running?.since) wake(); });

$('#importFile').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    if (!Array.isArray(data.sessions) || !Array.isArray(data.subjects)) throw new Error();
    if (!confirm(`Remplacer les données actuelles par cette sauvegarde (${data.sessions.length} sessions) ?`)) return;
    S = Object.assign(defaults(), data); save(); renderSettings(); render(); toast('Sauvegarde importée');
  } catch (err) { toast('Fichier invalide'); }
});

$('#musicForm').addEventListener('submit', e => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const url = String(fd.get('url')).trim();
  if (!parseYT(url)) { toast('Ce lien ne ressemble pas à un lien YouTube'); return; }
  const name = String(fd.get('name')).trim() || 'Playlist ' + (S.music.length + 1);
  const m = { id: uid(), name, url };
  S.music.push(m);
  if (!S.favMusic) S.favMusic = m.id;
  save(); e.target.reset(); render(); toast('Playlist ajoutée');
});

/* ---------- Démarrage ---------- */
setInterval(() => { if (S.running && tab === 'chrono') updateClock(); }, 500);
setInterval(() => { if (S.running && tab === 'chrono') renderToday(); }, 20000);
if (S.running && S.running.since) wake();
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => { });
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => { });
const hash0 = location.hash;
showTab(hash0.slice(1).split('?')[0] || 'chrono');
checkMissing(hash0);
