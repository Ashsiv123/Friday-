{
'use strict';
/* ---------- small helpers ---------- */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
const DAY = 864e5;
// A study day runs from 4am to 4am, so late-night revision counts as the same day.
const dayOf = t => { const d = new Date(+new Date(t) - 4 * 36e5); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY; };
const today = () => dayOf(Date.now());
const shuffle = a => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
// Text with $maths$, **bold** and `code`. Everything else is escaped.
const rich = s => String(s ?? '').split(/(\$\$[\s\S]+?\$\$|(?<!\\)\$[^$\n]+?\$)/).map((p, i) => {
  if (i % 2) {
    const block = p.startsWith('$$');
    try { return katex.renderToString(p.slice(block ? 2 : 1, block ? -2 : -1), { output: 'mathml', displayMode: block, throwOnError: false }); } catch { return esc(p); }
  }
  return esc(p.replace(/\\\$/g, '$')).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`(.+?)`/g, '<code>$1</code>').replace(/\n/g, '<br>');
}).join('');
let toastT;
const toast = m => { $('#toast').textContent = m; clearTimeout(toastT); toastT = setTimeout(() => $('#toast').textContent = '', 3200); };

/* ---------- storage: one record in IndexedDB ---------- */
const fresh = () => ({ v: 1, lectures: [], cards: {}, hidden: {}, log: [], session: null, seeded: false, set: { per: 15, keep: 0.9 } });
let S = fresh(), stored = true, db;
const open = () => new Promise((ok, no) => { const r = indexedDB.open('recall', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const load = async () => { try { db = await open(); return await new Promise((ok, no) => { const r = db.transaction('kv').objectStore('kv').get('state'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }); } catch { stored = false; } };
const save = () => { if (!stored) return; try { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(JSON.parse(JSON.stringify(S)), 'state'); t.onabort = () => toast('Could not save. Check your phone has free space.'); } catch { stored = false; } };

/* ---------- scheduling (FSRS) ---------- */
let F;
// One 10-minute step: a wrong answer returns later in the same session, then the gaps are days.
const setup = () => F = FSRS.fsrs({ request_retention: S.set.keep, learning_steps: ['10m'], relearning_steps: ['10m'], enable_fuzz: true, maximum_interval: 365 });
const cardOf = k => { const c = S.cards[k]; return c ? { ...c, due: new Date(c.due), last_review: c.last_review ? new Date(c.last_review) : undefined } : FSRS.createEmptyCard(); };
const gap = (due, now) => { const d = Math.round((due - now) / DAY); return due - now < 36e5 ? 'this session' : d <= 1 ? '1 day' : d < 14 ? d + ' days' : d < 60 ? Math.round(d / 7) + ' weeks' : Math.round(d / 30.4) + ' months'; };

/* ---------- questions ---------- */
const lid = (m, l) => m + '\u241f' + l;
const keyOf = (L, q) => lid(L.module, L.lecture) + '\u241f' + q.id;
let Q = new Map();
const index = () => { Q = new Map(); for (const L of S.lectures) for (const q of L.questions) Q.set(keyOf(L, q), { q, L }); };
const live = L => L.questions.map(q => keyOf(L, q)).filter(k => !S.hidden[k]);
const isNew = k => !S.cards[k];
const isDue = k => { const c = S.cards[k]; return !!c && !S.hidden[k] && Q.has(k) && (c.state !== 2 || dayOf(c.due) <= today()); };
const dueKeys = L => (L ? live(L) : [...Q.keys()]).filter(isDue);

// Checks a quiz file and returns tidy lectures, or throws a message a person can act on.
const parse = text => {
  let d; const t = text.trim().replace(/^```\w*\s*/, '').replace(/```$/, '');
  try { d = JSON.parse(t); } catch { throw Error('That is not a quiz file. It should start with { and end with }.'); }
  const list = Array.isArray(d) ? d : d?.lectures || [d];
  if (!list.length) throw Error('That file has no lectures in it.');
  return list.map(L => {
    if (!L || !L.module || !L.lecture || !Array.isArray(L.questions) || !L.questions.length) throw Error('Each lecture needs a module, a lecture name and some questions.');
    const ids = new Set();
    return { module: String(L.module), lecture: String(L.lecture), sample: !!L.sample, questions: L.questions.map((q, i) => {
      const at = `${L.lecture}, question ${i + 1}: `, type = q?.type || 'choice', id = String(q?.id ?? i + 1);
      if (!q?.q) throw Error(at + 'the question text is missing.');
      if (ids.has(id)) throw Error(at + `the id "${id}" is used twice.`); ids.add(id);
      const o = { id, type, q: String(q.q), explain: String(q.explain || ''), topic: String(q.topic || 'General'), ref: String(q.ref || '') };
      if (/^data:image\/(png|jpeg|webp|gif);base64,[\w+/=]+$/.test(q.image || '')) o.image = q.image;
      if (type === 'choice') {
        if (!Array.isArray(q.options) || q.options.length < 2) throw Error(at + 'it needs at least two options.');
        if (!Number.isInteger(q.answer) || !(q.answer in q.options)) throw Error(at + 'the answer must be the position of the right option, counting from 0.');
        o.options = q.options.map(String); o.answer = q.answer; o.fixed = !!q.fixed;
      } else if (type === 'number') {
        if (!Number.isFinite(q.answer)) throw Error(at + 'the answer must be a number.');
        o.answer = q.answer; o.tolerance = Math.abs(+q.tolerance) || 0; o.unit = String(q.unit || '');
      } else if (type === 'recall') {
        if (!q.answer) throw Error(at + 'the answer is missing.'); o.answer = String(q.answer);
      } else throw Error(at + `"${type}" is not a question type this app knows.`);
      return o;
    }) };
  });
};
const addLectures = list => {
  let added = 0, updated = 0;
  for (const L of list) { const i = S.lectures.findIndex(x => lid(x.module, x.lecture) === lid(L.module, L.lecture)); if (i < 0) { S.lectures.push(L); added++; } else { S.lectures[i] = L; updated++; } }
  index(); return { added, updated };
};

/* ---------- sessions ---------- */
let cur = null, back = null;
const begin = (mode, keys, title) => { S.session = { mode, title, main: keys, again: [], done: 0, right: 0, first: {} }; back = null; next(); };
const next = () => {
  const s = S.session, ok = k => Q.has(k) && !S.hidden[k];
  s.main = s.main.filter(ok); s.again = s.again.filter(a => ok(a.k));
  // A missed question returns once its 10 minutes are up, or when nothing else is left.
  const ripe = s.again.findIndex(a => a.due <= Date.now());
  const k = ripe >= 0 ? s.again[ripe].k : s.main[0] ?? s.again[0]?.k;
  if (!k) return finish();
  const { q } = Q.get(k);
  cur = { k, order: q.type === 'choice' ? (q.fixed ? q.options.map((_, i) => i) : shuffle(q.options.map((_, i) => i))) : null, shown: false, ok: null, pick: null, typed: '' };
  save(); drawQ(); scrollTo(0, 0);
};
const reveal = (ok, pick) => {
  if (cur.shown) return; cur.shown = true; cur.ok = ok; cur.pick = pick; cur.now = new Date();
  cur.opts = F.repeat(cardOf(cur.k), cur.now); drawQ();
  requestAnimationFrame(() => $('.ex,.op.ok')?.scrollIntoView({ block: 'nearest' }));
};
const rate = r => {
  const s = S.session, k = cur.k, prac = s.mode === 'practise';
  back = { k, card: S.cards[k], log: S.log.length, s: JSON.stringify(s), cur };
  const again = s.again.some(a => a.k === k);
  s.main = s.main.filter(x => x !== k); s.again = s.again.filter(a => a.k !== k);
  const good = r > 1;
  if (!(k in s.first)) { s.first[k] = good; if (good) s.right++; }
  if (prac) { if (!good) s.again.push({ k, due: Date.now() + 6e5 }); }
  else {
    const c = cur.opts[r].card; S.cards[k] = JSON.parse(JSON.stringify(c));
    S.log.push({ t: +cur.now, k, r, again });
    if (c.due - cur.now < 36e5) s.again.push({ k, due: +c.due });
  }
  s.done++; next();
};
const undo = () => {
  if (!back) return; const b = back; back = null;
  if (b.card) S.cards[b.k] = b.card; else if (S.session.mode !== 'practise') delete S.cards[b.k];
  S.log.length = b.log; S.session = JSON.parse(b.s); cur = b.cur; save(); drawQ();
};
const finish = () => {
  const s = S.session, n = Object.keys(s.first).length, missed = Object.keys(s.first).filter(k => !s.first[k] && Q.has(k)); S.session = null; cur = null; save();
  const soon = missed.slice(0, 8).map(k => `<div class="row"><span><strong>${rich(Q.get(k).q.q)}</strong><span class="m s">${esc(Q.get(k).q.ref || Q.get(k).q.topic)}</span></span></div>`).join('');
  $('#app').innerHTML = `<main><div class="top"><div class="in"><p class="eb">Session finished</p><h1>${n ? `${s.right} of ${n}` : 'All clear'}</h1>${n ? '<h2>right first time</h2>' : ''}<p>${s.mode === 'practise' ? 'This was practice, so your schedule has not changed.' : missed.length ? 'The ones you missed come back soon.' : 'Each question comes back just before you are likely to forget it.'}</p></div></div>
  <div class="in">${soon ? `<section><h2>Worth another look</h2>${soon}</section>` : ''}<section><button class="btn" data-a="tab" data-v="today">Done</button></section></div></main>`;
  scrollTo(0, 0);
};

/* ---------- screens ---------- */
const ICON = {
  today: '<path d="M4 6h16v14H4zM4 10h16M8 3v4M16 3v4"/>', lectures: '<path d="M4 5h7v15H4zM13 5h7v15h-7zM7 9h1M16 9h1"/>', progress: '<path d="M5 20v-7M12 20V5M19 20v-11"/>', add: '<path d="M12 5v14M5 12h14"/>'
};
let tab = 'today';
const nav = () => `<nav><div>${Object.entries({ today: 'Today', lectures: 'Lectures', progress: 'Progress', add: 'Add' }).map(([k, n]) => `<button data-a="tab" data-v="${k}"${k === tab ? ' aria-current="page"' : ''}><svg viewBox="0 0 24 24" aria-hidden="true">${ICON[k]}</svg>${n}</button>`).join('')}</div></nav>`;
const page = (top, body) => { $('#app').innerHTML = `<main><div class="top"><div class="in">${top}</div></div><div class="in">${body}</div></main>${nav()}`; };
const note = () => stored ? '' : '<section><p class="ex">Your progress cannot be saved in this window. Open the installed app to keep it.</p></section>';
const kind = L => { const ks = live(L); return { all: true, due: ks.some(isDue), fresh: ks.length > 0 && ks.every(isNew), going: ks.some(isNew) && !ks.every(isNew), done: ks.length > 0 && ks.every(k => S.cards[k]?.state === 2) }; };
const lecRow = L => {
  const ks = live(L), nu = ks.filter(isNew).length, du = ks.filter(isDue).length, n = ks.filter(k => S.cards[k]?.state === 2).length, k = kind(L);
  return `<button class="card" data-a="lec" data-v="${S.lectures.indexOf(L)}"><span class="eb">${esc(L.module)}</span><strong>${esc(L.lecture)}</strong><span class="tags">${du ? `<span class="tag d">${du} due</span>` : ''}${k.fresh ? '<span class="tag n">Not started</span>' : nu ? `<span class="tag n">${nu} new</span>` : ''}${k.done ? '<span class="tag k">Learned</span>' : ''}${L.sample ? '<span class="tag">Sample</span>' : ''}</span><span class="m s">${plural(ks.length, 'question')}, ${n} learned</span><span class="meter" style="display:block"><i style="width:${ks.length ? n / ks.length * 100 : 0}%"></i></span></button>`;
};
const cards = Ls => `<div class="cards">${Ls.map(lecRow).join('')}</div>`;
const streak = () => { const days = new Set(S.log.map(l => dayOf(l.t))); let n = 0, d = today(); if (!days.has(d)) d--; while (days.has(d)) { n++; d--; } return n; };
const learned = () => Object.values(S.cards).filter(c => c.state === 2).length;
const tiles = a => `<div class="tiles">${a.map(([n, t, c]) => `<div style="--c:var(--${c})"><b>${n}</b>${t}</div>`).join('')}</div>`;
let filt = 'all', find = '', mod = '';
const found = () => { const f = find.trim().toLowerCase(), Ls = S.lectures.filter(L => kind(L)[filt] && (!mod || L.module === mod) && (!f || (L.module + ' ' + L.lecture + ' ' + L.questions.map(q => q.topic).join(' ')).toLowerCase().includes(f)));
  return `<section><h2>${plural(Ls.length, 'lecture')}</h2>${Ls.length ? cards(Ls) : '<p class="m">Nothing matches. Try another filter or search.</p>'}</section>`; };
const SCREENS = {
  today() {
    const due = dueKeys(), t = today(), bars = Array(14).fill(0);
    for (const k of Q.keys()) { const c = S.cards[k]; if (c && !S.hidden[k]) { const d = Math.max(0, c.state === 2 ? dayOf(c.due) - t : 0); if (d < 14) bars[d]++; } }
    const top = Math.max(...bars, 1), fresh = S.lectures.filter(L => live(L).some(isNew)), nu = [...Q.keys()].filter(k => isNew(k) && !S.hidden[k]).length;
    const wd = i => i ? new Date((t + i) * DAY).toLocaleDateString('en-GB', { weekday: 'narrow', timeZone: 'UTC' }) : 'Now';
    page('<div class="brand"><img src="logo.svg" alt="" width="84" height="84"><div><p class="eb">Lecture quizzes</p><h1>Friday</h1><p>Quizzes that come back until they stick.</p></div></div>',
      `<div class="hero"><div><p class="eb">Today</p><h2>${due.length ? plural(due.length, 'question') + ' to review' : 'No reviews due'}</h2><p class="m">${due.length ? 'These are the ones you are closest to forgetting.' : fresh.length ? 'Take a quiz below when you finish a lecture.' : 'You are up to date.'}</p>
      ${S.session ? '<button class="btn" data-a="resume">Carry on with your quiz</button>' : due.length ? '<button class="btn" data-a="review">Start review</button>' : ''}</div>${tiles([[due.length, 'Due now', 'good'], [nu, 'New', 'cyan'], [streak(), 'Day streak', 'amber'], [learned(), 'Learned', 'violet']])}</div>` + note() +
      (fresh.length ? `<section><h2>Finished a lecture? Take its quiz</h2>${cards(fresh.slice(0, 6))}</section>` : `<section class="stack"><h2>${S.lectures.length ? 'Ready for more?' : 'Add your first lecture'}</h2><p class="m">${S.lectures.length ? 'You have started every quiz. Add another after your next lecture.' : 'Load a quiz file and it will appear here.'}</p><button class="btn alt" data-a="tab" data-v="add">Add a quiz</button></section>`) +
      (bars.some(Boolean) ? `<section><h2>Next two weeks</h2><div class="bars" role="img" aria-label="Reviews due over the next 14 days: ${bars.join(', ')}">${bars.map((n, i) => `<div>${n || ''}<i style="height:${n / top * 62}%"></i>${wd(i)}</div>`).join('')}</div></section>` : ''));
  },
  lectures() {
    const mods = [...new Set(S.lectures.map(L => L.module))], ks = S.lectures.map(kind); if (!mods.includes(mod)) mod = '';
    page('<p class="eb">All modules</p><h1>Lectures</h1>', S.lectures.length ? `<div class="pills">${[['all', 'All', 'pen'], ['due', 'Due', 'amber'], ['fresh', 'Not started', 'cyan'], ['going', 'In progress', 'violet'], ['done', 'Learned', 'good']].map(([k, n, c]) => `<button style="--c:var(--${c})" data-a="filt" data-v="${k}" aria-pressed="${filt === k}">${n}<small>${ks.filter(x => x[k]).length}</small></button>`).join('')}</div>
      <div class="find"><input id="find" type="search" placeholder="Search lectures" aria-label="Search lectures or topics" autocomplete="off" value="${esc(find)}"><select id="mod" aria-label="Module"><option value="">All modules</option>${mods.map(m => `<option${m === mod ? ' selected' : ''}>${esc(m)}</option>`).join('')}</select></div><div id="list">${found()}</div>` : '<section class="stack"><p>No lectures yet.</p><button class="btn" data-a="tab" data-v="add">Add a quiz</button></section>');
  },
  progress() {
    const firsts = S.log.filter(l => !l.again), right = firsts.filter(l => l.r > 1).length, by = topics();
    page('<p class="eb">How you are doing</p><h1>Progress</h1>', `<div style="margin-top:24px">${tiles([[firsts.length ? Math.round(right / firsts.length * 100) + '%' : '0%', 'Right first time', 'good'], [firsts.length, 'Answers', 'cyan'], [streak(), 'Day streak', 'amber'], [learned(), 'Learned', 'violet']])}</div>` +
      `<section><h2>Topics, weakest first</h2>${by.length ? by.map(x => `<div class="row"><span><strong>${esc(x.t)}</strong><span class="m s">${esc(x.m)}, ${x.ok} of ${x.n} right</span><div class="meter"><i style="width:${x.ok / x.n * 100}%"></i></div></span></div>`).join('') : '<p class="m">Take a quiz and your topics will show up here.</p>'}</section>
      ${by.length ? '<section class="stack"><p class="m">Want more questions on what you find hardest? Copy this and paste it to Claude.</p><button class="btn alt" data-a="weak">Copy my weak topics</button></section>' : ''}`);
  },
  add() {
    const hid = Object.keys(S.hidden).length;
    page('<p class="eb">New lecture</p><h1>Add a quiz</h1><p>Load the quiz file Claude made for your lecture.</p>',
      `<section class="stack"><div class="btn file" style="display:grid;place-items:center">Choose a quiz file<input type="file" id="qfile" accept=".json,application/json,text/plain" multiple aria-label="Choose a quiz file"></div>
      <details id="pasteBox"><summary>Paste it instead</summary><div class="stack"><label for="paste">Quiz text</label><textarea id="paste" spellcheck="false" autocapitalize="off"></textarea><button class="btn alt" data-a="paste">Add pasted quiz</button></div></details></section>
      <section class="stack"><h2>Backup</h2><p class="m">Your progress is kept only on this device. Save a copy now and then.</p><button class="btn alt" data-a="backup">Save a backup</button><div class="btn alt file" style="display:grid;place-items:center">Restore a backup<input type="file" id="bfile" accept=".json,application/json,text/plain" aria-label="Restore a backup"></div></section>
      <section class="stack"><h2>Settings</h2><div><label for="per">New questions in each quiz</label><select id="per">${[5, 10, 15, 20, 999].map(n => `<option value="${n}"${n === S.set.per ? ' selected' : ''}>${n === 999 ? 'All of them' : 'Up to ' + n}</option>`).join('')}</select></div>
      <div><label for="keep">How much to remember</label><select id="keep">${[[.85, '85%, fewer reviews'], [.9, '90%, recommended'], [.95, '95%, many more reviews']].map(([v, n]) => `<option value="${v}"${v === S.set.keep ? ' selected' : ''}>${n}</option>`).join('')}</select></div>
      ${hid ? `<button class="btn alt" data-a="unhide">Bring back ${plural(hid, 'hidden question')}</button>` : ''}${S.lectures.some(L => L.sample) ? '<button class="btn alt" data-a="nosample">Remove the sample lectures</button>' : ''}</section>`);
  }
};
const topics = () => {
  const m = new Map();
  for (const l of S.log) { const x = Q.get(l.k); if (!x || l.again) continue; const id = lid(x.L.module, x.q.topic), e = m.get(id) || { t: x.q.topic, m: x.L.module, n: 0, ok: 0 }; e.n++; if (l.r > 1) e.ok++; m.set(id, e); }
  return [...m.values()].sort((a, b) => a.ok / a.n - b.ok / b.n || b.n - a.n);
};
const draw = () => { SCREENS[tab](); };
const go = t => { tab = t; draw(); scrollTo(0, 0); };

const ask = (title, body, buttons) => { const d = $('#dlg'); d.innerHTML = `<div class="stack"><h2>${title}</h2>${body}${buttons}<button class="btn alt" data-a="close">Cancel</button></div>`; d.showModal(); };
const lecSheet = i => {
  const L = S.lectures[i], ks = live(L), nu = ks.filter(isNew).length, du = ks.filter(isDue).length;
  ask(esc(L.lecture), `<p class="m">${esc(L.module)}</p>`,
    (nu ? `<button class="btn" data-a="quiz" data-v="${i}">Take the quiz (${plural(Math.min(nu, S.set.per), 'new question')})</button>` : '') +
    (du ? `<button class="btn${nu ? ' alt' : ''}" data-a="revlec" data-v="${i}">Review ${plural(du, 'due question')}</button>` : '') +
    (nu < ks.length ? `<button class="btn alt" data-a="practise" data-v="${i}">Practise everything</button>` : '') + `<button class="btn warn" data-a="del" data-v="${i}">Delete this lecture</button>`);
};

const drawQ = () => {
  const s = S.session, { q, L } = Q.get(cur.k), left = s.main.length + s.again.length, again = s.again.some(a => a.k === cur.k); let body = '', dock = '';
  if (q.type === 'choice') body = cur.order.map(i => { const c = !cur.shown ? '' : i === q.answer ? ' ok' : i === cur.pick ? ' no' : '';
    return `<button class="op${c}" data-a="pick" data-v="${i}"${cur.shown ? ' disabled' : ''}><span>${rich(q.options[i])}</span>${c === ' ok' ? '<em>Right answer</em>' : c ? '<em>Your answer</em>' : ''}</button>`; }).join('');
  if (q.type === 'number') body = cur.shown ? `${cur.ok ? '' : `<div class="op no"><span>${esc(cur.typed)} ${esc(q.unit)}</span><em>Your answer</em></div>`}<div class="op ok"><span>${q.answer} ${esc(q.unit)}</span><em>Right answer</em></div>` : `<form id="numform" class="stack"><label for="num">Your answer</label><div class="num"><input id="num" inputmode="text" autocomplete="off" autocapitalize="off" enterkeyhint="done">${q.unit ? `<span>${esc(q.unit)}</span>` : ''}</div><button class="btn">Check</button></form>`;
  if (q.type === 'recall') { if (cur.shown) body = `<div class="op ok"><span>${rich(q.answer)}</span></div>`; else dock = '<button class="btn" data-a="flip">Show answer</button>'; }
  if (cur.shown) {
    body += q.explain || q.ref ? `<div class="ex">${rich(q.explain)}${q.ref ? `<p class="m s" style="margin-top:8px">Look back at: ${esc(q.ref)}</p>` : ''}</div>` : '';
    body += '<button class="ln" data-a="hide">Hide this question for good</button>';
    const prac = s.mode === 'practise', b = (r, n, c = '') => `<button class="${c}" data-a="rate" data-v="${r}">${n}<small>${prac ? (r === 1 ? 'again' : 'next') : gap(cur.opts[r].card.due, cur.now)}</small></button>`;
    if (cur.ok === false) dock = `<button class="btn" data-a="rate" data-v="1">Continue</button><p class="m s" style="text-align:center;margin-top:8px">You will see this again this session</p><button class="ln" data-a="count">I slipped, count it as right</button>`;
    else if (prac && q.type !== 'recall') dock = '<button class="btn" data-a="rate" data-v="3">Next question</button>';
    else dock = `<p class="s">${q.type === 'recall' ? 'How well did you know it?' : 'Right. How hard was it?'}</p><div class="rate">${b(1, 'Again', 'a') + b(2, 'Hard') + b(3, 'Good', 'g') + b(4, 'Easy')}</div>`;
  }
  $('#app').innerHTML = `<div class="in qz"><div class="qh"><button class="ic" data-a="leave" aria-label="Leave quiz"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button><div class="meter" role="img" aria-label="${left} left"><i style="width:${s.done / (s.done + left) * 100}%"></i></div><span class="s m">${left} left</span><button class="ic" data-a="undo" aria-label="Undo last answer"${back ? '' : ' disabled'}><svg viewBox="0 0 24 24"><path d="M9 7L4 12l5 5M4 12h10a6 6 0 016 6"/></svg></button></div>
  <p class="m s">${esc(L.lecture)}, ${esc(q.topic)}${again ? ' <span class="tag d">Second look</span>' : ''}</p><div class="q">${rich(q.q)}${q.image ? `<img src="${q.image}" alt="Diagram for this question">` : ''}</div>${body}</div>${dock ? `<div class="dock"><div class="in">${dock}</div></div>` : ''}`;
};

/* ---------- actions ---------- */
const copy = async (text, msg) => { try { await navigator.clipboard.writeText(text); toast(msg); } catch { ask('Copy this', `<pre>${esc(text)}</pre>`, ''); } };
const tryAdd = text => { try { const r = addLectures(parse(text)); save(); toast(r.added ? plural(r.added, 'lecture') + ' added' : 'Lecture updated, progress kept'); go('today'); } catch (e) { ask('That did not load', `<p>${esc(e.message)}</p>`, ''); } };
let pending;
const A = {
  filt: v => { filt = v; const x = $('.pills').scrollLeft; draw(); $('.pills').scrollLeft = x; },
  tab: v => go(v), close() {}, resume() { next(); }, leave() { save(); go('today'); }, undo, flip: () => reveal(null),
  lec: v => lecSheet(+v), review: () => begin('review', shuffle(dueKeys()), 'Review'),
  quiz: v => { const L = S.lectures[v]; begin('quiz', live(L).filter(isNew).slice(0, S.set.per), L.lecture); },
  revlec: v => begin('review', shuffle(dueKeys(S.lectures[v]))), practise: v => begin('practise', shuffle(live(S.lectures[v]))),
  pick: v => reveal(+v === Q.get(cur.k).q.answer, +v), rate: v => rate(+v), count: () => { cur.ok = true; drawQ(); },
  hide: () => { S.hidden[cur.k] = 1; back = null; toast('Hidden. You can bring it back from Add.'); next(); },
  unhide: () => { S.hidden = {}; save(); draw(); toast('Questions are back'); },
  del: v => ask('Delete this lecture?', `<p>${esc(S.lectures[v].lecture)} and your progress on it will be removed. You cannot undo this.</p>`, `<button class="btn warn" data-a="delyes" data-v="${v}">Delete</button>`),
  delyes: v => { drop(S.lectures[v]); save(); draw(); toast('Lecture deleted'); },
  nosample: () => { S.lectures.filter(L => L.sample).forEach(drop); save(); draw(); toast('Sample lectures removed'); },
  paste: () => tryAdd($('#paste').value),
  weak: () => copy('Write me new quiz questions for my Friday app on my weakest topics:\n' + topics().slice(0, 5).map(x => `- ${x.m}: ${x.t} (${x.ok} of ${x.n} right)`).join('\n'), 'Copied. Paste it to Claude.'),
  async backup() {
    const text = JSON.stringify({ recallBackup: 1, state: S }), file = new File([text], 'friday-backup.json', { type: 'application/json' });
    if (self !== top) return copy(text, 'Backup copied. Paste it into a note.');
    try { if (navigator.canShare?.({ files: [file] })) return await navigator.share({ files: [file] }); } catch (e) { if (e.name === 'AbortError') return; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1e4);
  },
  restoreyes: () => { S = { ...fresh(), ...pending, session: null }; setup(); index(); save(); go('today'); toast('Backup restored'); }
};
const drop = L => { for (const q of L.questions) { const k = keyOf(L, q); delete S.cards[k]; delete S.hidden[k]; S.log = S.log.filter(l => l.k !== k); } S.lectures = S.lectures.filter(x => x !== L); S.session = null; index(); };
document.addEventListener('click', e => { const b = e.target.closest('[data-a]'); if (!b || b.disabled) return; if ($('#dlg').open) $('#dlg').close(); A[b.dataset.a](b.dataset.v); });
document.addEventListener('submit', e => { e.preventDefault(); if (e.target.id !== 'numform') return;
  const raw = $('#num').value.trim(), n = Number(raw.replace(/,/g, '').replace(/\u2212/g, '-')), q = Q.get(cur.k).q;
  if (!raw || !Number.isFinite(n)) return toast('Type a number, such as 12.5 or 3e-4');
  cur.typed = raw; reveal(Math.abs(n - q.answer) <= q.tolerance + 1e-9 * Math.max(1e-9, Math.abs(q.answer)), null); });
document.addEventListener('input', e => { if (e.target.id === 'find') { find = e.target.value; $('#list').innerHTML = found(); } });
document.addEventListener('change', async e => { const i = e.target;
  if (i.id === 'mod') { mod = i.value; $('#list').innerHTML = found(); }
  if (i.id === 'per') { S.set.per = +i.value; save(); } if (i.id === 'keep') { S.set.keep = +i.value; setup(); save(); }
  if (i.id === 'qfile' && i.files.length) { try { const all = []; for (const f of i.files) all.push(...parse(await f.text())); tryAdd(JSON.stringify(all)); } catch (x) { ask('That did not load', `<p>${esc(x.message)}</p>`, ''); } }
  if (i.id === 'bfile' && i.files[0]) { try { const d = JSON.parse(await i.files[0].text()); if (!d.recallBackup || !d.state?.cards) throw 0; d.state.lectures = d.state.lectures.length ? parse(JSON.stringify(d.state.lectures)) : []; pending = d.state; ask('Restore this backup?', '<p>It replaces the quizzes and progress on this device.</p>', '<button class="btn" data-a="restoreyes">Restore</button>'); } catch { ask('That did not load', '<p>That is not a Friday backup file.</p>', ''); } i.value = ''; }
});

/* ---------- sample content ---------- */
const SAMPLE = [{ module: 'Sample module', lecture: 'How memory works', sample: true, questions: [
  { id: 'a1', topic: 'Spacing', q: 'You have four hours to revise a topic before an exam in a month. Which plan should help you remember the most?', options: ['One four-hour session tonight', 'Four one-hour sessions spread over the month', 'One four-hour session the night before', 'Reading the notes once a day without testing'], answer: 1, explain: 'This is the **spacing effect**: the same study time usually lasts longer in memory when it is spread out.', ref: 'Slide 4, 12:30 (sample)' },
  { id: 'a2', topic: 'Retrieval', q: 'What is the testing effect?', options: ['Exams make people study for longer', 'Recalling something strengthens memory more than rereading it', 'People do better on tests they have already seen', 'Short tests are more accurate than long ones'], answer: 1, explain: 'Pulling an answer out of memory is itself a learning event, which is why this app asks before it tells.' },
  { id: 'a3', topic: 'Forgetting', type: 'recall', q: 'Describe the shape of the forgetting curve.', answer: 'Steep at first, then flattening out: most forgetting happens soon after learning.', explain: 'Hermann Ebbinghaus measured it on himself and published the results in 1885.' },
  { id: 'a4', topic: 'Spacing', q: 'You get a question right several times in a row. What should happen to the gap before you see it again?', options: ['It should shrink', 'It should stay the same', 'It should grow'], answer: 2, fixed: true, explain: 'Each successful recall makes the memory more stable, so it can wait longer.' }
] }, { module: 'Sample module', lecture: 'Questions with numbers and equations', sample: true, questions: [
  { id: 'b1', topic: 'Forces', type: 'number', q: 'A $5\\,\\mathrm{kg}$ mass accelerates at $2.5\\,\\mathrm{m/s^2}$. What is the net force on it?', answer: 12.5, tolerance: 0.05, unit: 'N', explain: 'Use $F = ma = 5 \\times 2.5 = 12.5\\,\\mathrm{N}$.' },
  { id: 'b2', topic: 'Differentiation', q: 'What is $\\frac{d}{dx}\\left(x^2 e^x\\right)$?', options: ['$2x e^x$', '$x^2 e^x$', '$(x^2 + 2x)e^x$', '$(x^2 + 2)e^x$'], answer: 2, explain: 'By the product rule: $2x e^x + x^2 e^x = (x^2 + 2x)e^x$.' },
  { id: 'b3', topic: 'Integration', type: 'number', q: 'Evaluate $$\\int_0^3 x^2\\,dx$$', answer: 9, explain: '$\\left[\\tfrac{x^3}{3}\\right]_0^3 = 9$.' }
] }];

/* ---------- start ---------- */
const start = async d => {
  const had = await load(); if (had?.v) S = { ...fresh(), ...had };
  if (!S.seeded) { S.lectures.push(...parse(JSON.stringify(SAMPLE))); S.seeded = true; }
  setup(); index(); save(); if (SCREENS[d?.tab]) tab = d.tab; draw(); if (d?.paste && $('#paste')) { $('#pasteBox').open = true; $('#paste').value = d.paste; }
  navigator.storage?.persist?.().catch(() => {});
};
const hot = window.claude?.hot; hot?.snapshot?.(() => ({ tab, paste: $('#paste')?.value || '' }));
hot?.ready ? hot.ready(start) : start(hot?.data);
if (self === top && 'serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
// Refresh the due count when the app is reopened on a new day.
document.addEventListener('visibilitychange', () => { if (!document.hidden && tab === 'today' && $('.hero')) draw(); });
}
