// Study flow (REB 26-12-004): the screens of "Study Procedures and Instruments", in order. Nothing is sent anywhere;
// the participant saves a result file and uploads it. ?test runs the same flow before the study opens and marks the
// file as test data; ?test&level=<id> plays one level (for the research team's own checks).
import { Game } from './game.js';

const LIMIT_S = 240, GIVE_UP_S = 120, TRIES = 3, BREAK_AFTER = 6, MIN_FPS = 20, STORE = 'wayfinding-study';
const $ = (id) => document.getElementById(id), card = $('card'), panel = $('panel');
const query = new URLSearchParams(location.search), TEST = query.has('test');
const getJSON = async (u) => { const r = await fetch(u); if (!r.ok) throw new Error(`${u}: ${r.status}`); return r.json(); };
const cfg = await getJSON('config.json');
let game = null, S = null;                                          // S: the session, stored from the first level on

const save = () => { try { localStorage.setItem(STORE, JSON.stringify(S)); } catch (e) { /* private mode: no resume */ } };
const forget = () => { try { localStorage.removeItem(STORE); } catch (e) { /* nothing stored */ } };
const stored = () => { try { return JSON.parse(localStorage.getItem(STORE)); } catch (e) { return null; } };

// ---------------------------------------------------------------- screens
function show(htmlText, over = false) {
  card.innerHTML = htmlText; panel.className = over ? 'over' : ''; panel.hidden = false; panel.scrollTop = 0;
  for (const id of ['cross', 'hud', 'hint']) $(id).hidden = true;
}
const click = (id) => new Promise((res) => { $(id).onclick = () => res(); });
const picked = (name) => { const e = card.querySelector(`input[name=${name}]:checked`); return e ? e.value : null; };
const radios = (name, legend, options) => `<fieldset><legend>${legend}</legend>${options.map((o) =>
  `<label><input type="radio" name="${name}" value="${o}"> ${o}</label>`).join('')}</fieldset>`;
const scale = (name, legend) => `<fieldset class="scale"><legend>${legend}</legend><div class="row"><span class="end">Strongly disagree</span>${
  [1, 2, 3, 4, 5, 6, 7].map((v) => `<label><input type="radio" name="${name}" value="${v}">${v}</label>`).join('')}<span class="end">Strongly agree</span></div></fieldset>`;
function stop(text) { forget(); if (game) game.unload(); show(`<h1>Thank you</h1><p>${text}</p><p>You can close this page. Nothing was kept.</p>`); return new Promise(() => {}); }

async function consent() {
  const text = await (await fetch('consent.html')).text();
  show(`<h1>Finding the Way in Small 3D Game Levels: An Online Study</h1>
    <p><a href="Information_and_Consent.pdf" target="_blank">PDF copy of this page</a></p>${text}<h2>Consent</h2>
    <label class="check"><input type="checkbox" id="agree"> I am 18 years or older, I have read the information above, and I agree to take part.</label>
    ${radios('reuse', 'Optional: I agree that my anonymous data may be used in future research by this team on game levels and wayfinding.', ['Yes', 'No'])}
    ${radios('publish', 'Optional: I agree that my anonymous gameplay data may be published in a public research dataset.', ['Yes', 'No'])}
    <button id="go" disabled>I agree — start the study</button>`);
  $('agree').onchange = () => { $('go').disabled = !$('agree').checked; };
  await click('go');
  return { future_research: picked('reuse') === 'Yes', public_dataset: picked('publish') === 'Yes' };
}

async function questions() {
  show(`<h1>Short questions</h1>
    ${radios('colour', 'Do you have difficulty telling colours apart (for example red, green, blue and yellow)?', ['Yes', 'No', 'Not sure'])}
    ${radios('seen', "Before today, had you seen this project's game levels, demonstration videos or paper, or been told about its research questions?", ['Yes', 'No'])}
    ${radios('games', 'How often do you play first-person or 3D video games?', ['Never or almost never', 'A few times a year', 'A few times a month', 'Weekly or more'])}
    <p class="error" id="err"></p><button id="go">Continue</button>`);
  for (;;) {
    await click('go');
    if (picked('colour') && picked('seen')) break;
    $('err').textContent = 'Please answer the first two questions.';
  }
  if (picked('colour') !== 'No') await stop('The levels use coloured keys and doors, so this study needs people who can easily tell colours apart. Thank you for your interest.');
  if (picked('seen') === 'Yes') await stop('This study needs people who have not seen the project before. Thank you for your interest.');
  return picked('games');
}

const unsuitable = () => stop('Sorry, your computer or browser cannot run this study smoothly. Thank you for your interest.');
async function equipment() {
  show('<h1>Equipment check</h1><p>Loading a test scene, then measuring for about 10 seconds. Please keep this window in front.</p><p id="state">Loading…</p>');
  if (!('requestPointerLock' in document.body) || !matchMedia('(any-pointer: fine)').matches) await unsuitable();
  try { game = new Game($('view')); } catch (e) { await unsuitable(); }
  await loadLevel('levels/practice.json');
  $('state').textContent = 'Measuring…'; panel.className = 'over';
  let fps = null;
  for (const r of [game.ratio, 1, 0.75]) {                          // lower the resolution before turning anyone away
    if (r > game.ratio) continue;
    game.setPixelRatio(r); await game.measure(1); fps = await game.measure(fps ? 3 : 8);
    if (fps.median >= 40) break;
  }
  if (fps.median < MIN_FPS && !query.has('anyfps')) await unsuitable();
}

async function loadLevel(url) {
  for (;;) {
    try {
      await Promise.race([game.load(url), new Promise((_, rej) => { setTimeout(() => rej(new Error('timeout')), 90000); })]);
      return;
    } catch (e) {
      console.error(e);
      show('<h1>The level did not load</h1><p>Please check your internet connection and try again. Your progress is kept.</p><button id="go">Try again</button>');
      await click('go'); show('<p>Loading…</p>');
    }
  }
}

// Mouse capture: the game runs only while the mouse is captured; Esc or leaving the window pauses it.
const noLock = TEST && query.has('nolock');
function capture() {
  if (noLock) return Promise.resolve(true);
  return new Promise((res) => {
    const canvas = game.renderer.domElement;
    const done = (ok) => { document.removeEventListener('pointerlockchange', a); document.removeEventListener('pointerlockerror', b); clearTimeout(t); res(ok); };
    const a = () => done(document.pointerLockElement === canvas), b = () => done(false), t = setTimeout(() => done(document.pointerLockElement === canvas), 2000);
    document.addEventListener('pointerlockchange', a); document.addEventListener('pointerlockerror', b);
    try { const p = canvas.requestPointerLock(); if (p && p.catch) p.catch(() => done(false)); } catch (e) { done(false); }
  });
}

// Play the loaded level; `intro` is the text of the start card. Resolves with the level's record.
async function play(title, intro, { practice = false, hint = null } = {}) {
  let pausedMs = 0, focusLost = 0;
  show(`<h1>${title}</h1>${intro}<p class="error" id="err"></p><button id="go">Start</button>`, true);
  for (;;) { await click('go'); if (await capture()) break; $('err').textContent = 'Click Start again so that the game can use your mouse.'; }
  const inGame = () => { panel.hidden = true; $('cross').hidden = $('hud').hidden = false; $('hint').hidden = !hint; };
  return new Promise((resolve) => {
    let over = false, pausedAt = 0;
    const tick = () => {
      const left = Math.max(0, Math.ceil(LIMIT_S - game.time));
      const h = `${title} · ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')} left · Esc: pause${!practice && game.time >= GIVE_UP_S ? ' or give up' : ''}${
        game.held.length ? ' · Keys' + game.held.map((c) => `<i style="background:${c}"></i>`).join('') : ''}`;
      if (h !== $('hud').innerHTML) $('hud').innerHTML = h;
      if (hint) $('hint').textContent = hint();
    };
    const pause = () => {
      if (over || !game.running) return;
      game.pause(); pausedAt = performance.now(); if (document.pointerLockElement) document.exitPointerLock();
      show(`<h1>Paused</h1><p>The clock is stopped.</p>
        <p><label>Mouse speed <input type="range" id="sens" min="0.3" max="2.5" step="0.1" value="${game.sensitivity}"></label></p>
        <p class="error" id="err"></p><button id="go">Continue</button><button id="again" class="plain">Restart level</button>${
        !practice && game.time >= GIVE_UP_S ? '<button id="give" class="plain">Give up</button>' : ''}
        <p>"Restart level" puts you back at the start. The time of the level keeps counting.</p>`, true);
      $('sens').oninput = () => { game.sensitivity = +$('sens').value; };
      const back = async (restart) => {
        if (!await capture()) { if ($('err')) $('err').textContent = 'Please wait a second, then click again.'; return; }
        pausedMs += performance.now() - pausedAt; if (restart) game.restart(); inGame(); game.resume();
      };
      $('go').onclick = () => back(false); $('again').onclick = () => back(true);
      if ($('give')) $('give').onclick = () => { pausedMs += performance.now() - pausedAt; game.end('gave_up'); };
    };
    const onLock = () => { if (!noLock && document.pointerLockElement !== game.renderer.domElement) pause(); };
    const onBlur = () => { if (game.running) { focusLost++; pause(); } };
    const onKey = (e) => { if (noLock && e.code === 'Escape') pause(); };
    document.addEventListener('pointerlockchange', onLock); addEventListener('blur', onBlur); addEventListener('keydown', onKey);
    inGame();
    game.start(LIMIT_S, (rec) => {
      over = true; document.removeEventListener('pointerlockchange', onLock); removeEventListener('blur', onBlur); removeEventListener('keydown', onKey);
      if (document.pointerLockElement) document.exitPointerLock();
      resolve({ ...rec, paused_s: Math.round(pausedMs / 100) / 10, focus_lost: focusLost });
    }, tick);
    if (!noLock && document.pointerLockElement !== game.renderer.domElement) pause();
  });
}

const HOWTO = `<p>In each level, your goal is a <b>green glowing portal</b>. Coloured doors open only with the key of the same colour.</p>
  <p>Move with <b>W A S D</b>, look with the <b>mouse</b>, jump with <b>Space</b>. Press <b>Esc</b> to pause. If you get stuck, the Restart button puts you
  back at the start of the level.</p>`;
async function practice() {
  for (let k = 1; k <= TRIES; k++) {
    if (k > 1) { show('<p>Loading…</p>'); await loadLevel('levels/practice.json'); }
    const hint = () => { const h = game.held.length > 0, P = game.P;
      if (!h) return game.path < 4 ? 'Look with the mouse, walk with W A S D' : 'Find the blue key and walk into it';
      if (game.gates.some((g) => Math.hypot(g.f.x - P.x, g.f.z - P.z) < 6)) return 'The blue door is open now';
      return 'Find the green portal. Jump over the gap with Space'; };
    const r = await play('Practice level', HOWTO + (k > 1 ? `<p>Try ${k} of ${TRIES}.</p>` : ''), { practice: true, hint });
    if (r.exit_reached) return;
  }
  await stop('The practice level was not completed, so the study ends here. Thank you for trying.');
}

function sessionCode() {
  const abc = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789', out = [];
  while (out.length < 9) { const b = crypto.getRandomValues(new Uint8Array(1))[0]; if (b < abc.length * 8) out.push(abc[b % abc.length]); }
  return [0, 3, 6].map((i) => out.slice(i, i + 3).join('')).join('-');
}
const browserName = () => { const u = navigator.userAgent; return /Edg\//.test(u) ? 'Edge' : /OPR\//.test(u) ? 'Opera' : /Firefox\//.test(u) ? 'Firefox' : /Chrome\//.test(u) ? 'Chrome' : /Safari\//.test(u) ? 'Safari' : 'Other'; };

async function levels() {
  const n = S.order.length;
  while (S.levels.length < n) {
    const i = S.levels.length, id = S.order[i];
    if (S.playing === i) {                                          // the page was closed or reloaded during this level
      S.levels.push({ level: id, interrupted: true }); S.playing = null; save(); continue;
    }
    show(`<h1>Level ${i + 1} of ${n}</h1><p>Loading…</p>`); await loadLevel(`levels/${id}.json`);
    const intro = '<p>Find the green glowing portal.</p>';
    const started = play(`Level ${i + 1} of ${n}`, intro);
    const mark = setInterval(() => { if (game.time > 0 && S.playing !== i) { S.playing = i; save(); } }, 200);
    const rec = await started; clearInterval(mark); game.unload();
    show(`<h1>${rec.exit_reached ? 'Exit reached' : rec.gave_up ? 'Level ended' : 'Time is up'}</h1>
      ${scale('knew', 'I knew where to go.')}${scale('clutter', 'This level felt cluttered.')}<button id="go">Continue</button>`);
    S.levels.push({ level: id, ...rec, knew_where: null, cluttered: null }); S.playing = null; save();   // safe before the answers
    await click('go');
    Object.assign(S.levels[i], { knew_where: +picked('knew') || null, cluttered: +picked('clutter') || null }); save();
    if (i + 1 === BREAK_AFTER) { show('<h1>Halfway</h1><p>You have finished 6 of 12 levels. Take a break if you like.</p><button id="go">Continue</button>'); await click('go'); }
  }
}

async function endQuestions() {
  if (S.end) return;
  show(`<h1>Last questions</h1>
    ${radios('discomfort', 'Did you feel any discomfort (for example dizziness, nausea or eye strain) while playing?', ['None', 'Mild', 'Moderate', 'Strong'])}
    <fieldset><legend>Any comments about the study? (optional; please do not include your name or other personal information)</legend><textarea id="comment"></textarea></fieldset>
    <button id="go">Continue</button>`);
  await click('go'); S.end = { discomfort: picked('discomfort'), comment: $('comment').value.trim() }; save();
}

async function debrief() {
  const v = await getJSON('versions.json');
  show(`<h1>Thank you for taking part</h1>
    <p>What we studied: the levels you played were designed by a computer program that uses AI language models. The program revised its own
    levels, keeping changes only when simulated players (computer programs that walk through a level from a first-person view) found their way
    more easily. As explained at the start, some of the levels you played were first versions and the others were revised versions. The list
    below shows which was which. We want to know whether the revised levels are also easier for people, and whether the places where simulated
    players get lost are the places where people get lost.</p>
    <ol>${S.order.map((id) => `<li>${v[id]} version</li>`).join('')}</ol>
    <p>Please do not tell other potential participants which levels were compared until the study closes on ${cfg.closing_date_text || '[closing date]'}.</p>
    <p>Questions: Kaijie Xu (kaijie.xu2@mail.mcgill.ca) or Clark Verbrugge (clark.verbrugge@mcgill.ca). Ethical concerns: the Research Ethics
    Board Office, daniel.tesolin@mcgill.ca or 514-398-6193, REB file 26-12-004.</p>
    <p><b>One last step: please save and upload your result file.</b></p><button id="go">Continue to the upload</button>`);
  await click('go');
}

function upload() {
  const link = (u, t) => (u ? `<a href="${u}" target="_blank" rel="noopener">${t}</a>` : `[${t}: not set]`);
  show(`<h1>Upload</h1>
    <p>Your session code is:</p><p class="code">${S.session}</p>
    <p>If you would like your data to be deleted later, enter this code in the ${link(cfg.deletion_form_url, 'deletion form')} before ${cfg.deletion_date_text || '[deletion date]'}.
    Please write the code down or take a picture of it.</p>
    <ol><li>Click "Save result file". A small file (about 1 MB) is saved on your computer.<br><button id="file">Save result file</button></li>
    <li>Open the upload folder in a <b>private (incognito) browser window</b>, so that the upload is not linked to your Microsoft account:
      ${link(cfg.upload_url, 'McGill OneDrive upload link')} (right-click the link to open it in a private window, or copy it).
      <br><button id="copy" class="plain">Copy upload link</button> <button id="copycode" class="plain">Copy session code</button>
      <br>Choose the file. The page asks for a first name and a last name: type your session code in both (not your name). Click Upload.</li>
    <li>You are done. The page has removed the saved progress from this browser; you may delete the result file from your computer. You may now
      close this page.</li></ol>`);
  const { playing, ratio, schedule_row, ...data } = S;              // the file holds only what the consent page lists
  const text = JSON.stringify({ study: 'REB 26-12-004', ...data });
  $('file').onclick = () => {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    a.download = `${TEST ? 'TEST_' : ''}wayfinding_${S.session}.json`; a.click(); forget(); $('file').textContent = 'Save result file again';
  };
  $('copy').onclick = () => navigator.clipboard.writeText(cfg.upload_url).then(() => { $('copy').textContent = 'Link copied'; });
  $('copycode').onclick = () => navigator.clipboard.writeText(S.session).then(() => { $('copycode').textContent = 'Code copied'; });
}

// ---------------------------------------------------------------- run
async function main() {
  $('test').hidden = !TEST;
  if (TEST && query.get('level')) {                                 // research team: look at one level
    game = new Game($('view')); await loadLevel(`levels/${query.get('level')}.json`);
    const r = await play(query.get('level') === 'practice' ? 'Practice level' : 'Level', HOWTO); window.__last = r;
    show(`<h1>${r.exit_reached ? 'Exit reached' : 'Ended'}</h1><p>${r.time_s} s, ${r.distance_m} m, ${r.fps_median} frames per second</p>`); return;
  }
  const old = stored();
  if (old && old.order && !!old.test === TEST) {
    show(`<h1>Welcome back</h1><p>This browser has unfinished progress in the study (${old.levels.length} of ${old.order.length} levels).</p>
      <button id="go">Continue where I stopped</button><button id="drop" class="plain">Delete my progress and leave</button>`);
    const go = await Promise.race([click('go').then(() => true), click('drop').then(() => false)]);
    if (!go) await stop('Your saved progress has been deleted from this browser.');
    S = old;
    if (S.levels.length < S.order.length) { show('<p>Loading…</p>'); game = new Game($('view')); game.setPixelRatio(S.ratio); }
  } else {
    const ready = cfg.closing_date && cfg.upload_url && cfg.deletion_form_url;
    if (!TEST && !ready) { show('<h1>The study is not open yet</h1><p>Please come back later.</p>'); return; }
    if (!TEST && new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto' }).format(new Date()) > cfg.closing_date) { show('<h1>The study is closed</h1><p>Thank you for your interest.</p>'); return; }
    const agreed = await consent(), games = await questions(); await equipment(); await practice();
    const rows = await getJSON('schedule.json'), row = crypto.getRandomValues(new Uint32Array(1))[0] % rows.length;
    S = { ...(TEST ? { test: true } : {}), session: sessionCode(), consent: agreed, plays_3d_games: games, browser: browserName(),
          screen: [screen.width, screen.height], ratio: game.ratio, schedule_row: row, order: rows[row], levels: [], playing: null, end: null };
    save();
  }
  await levels(); await endQuestions(); if (game) game.unload(); await debrief(); upload();
}
if (TEST) window.__study = { game: () => game, session: () => S };
main().catch((e) => { console.error(e); show('<h1>Something went wrong</h1><p>Please reload the page. Your progress is kept in this browser.</p>'); });
