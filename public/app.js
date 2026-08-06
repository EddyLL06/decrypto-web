const LS_PLAYER = 'decrypto.playerId';
const LS_NAME = 'decrypto.name';
const LS_ROOM = 'decrypto.room';

const app = document.getElementById('app');
const header = document.getElementById('header');
const headerMeta = document.getElementById('header-meta');
const toastEl = document.getElementById('toast');

let state = null;
let mode = 'landing';
let pollTimer = null;
let lastSignature = '';
let lastPhase = '';
const draft = { target: null, own: null, opp: null, clue: '' };

function loadLocal() {
  return {
    playerId: localStorage.getItem(LS_PLAYER) || '',
    name: localStorage.getItem(LS_NAME) || '',
    room: (localStorage.getItem(LS_ROOM) || '').toUpperCase(),
  };
}

function saveLocal(playerId, name, room) {
  localStorage.setItem(LS_PLAYER, playerId);
  localStorage.setItem(LS_NAME, name);
  localStorage.setItem(LS_ROOM, room.toUpperCase());
}

function clearLocal() {
  localStorage.removeItem(LS_PLAYER);
  localStorage.removeItem(LS_NAME);
  localStorage.removeItem(LS_ROOM);
  mode = 'landing';
  state = null;
  lastSignature = '';
  lastPhase = '';
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[c]));
}

function otherTeam(team) {
  return team === 'A' ? 'B' : 'A';
}

function toast(message) {
  toastEl.textContent = message;
  toastEl.hidden = false;
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => { toastEl.hidden = true; }, 4000);
}

async function api(path, body) {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {}),
  });
  let data = {};
  try { data = await res.json(); } catch { /* ignore */ }
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

function phaseLabel(s) {
  const labels = {
    lobby: 'LOBBY',
    setup: 'CODE WORDS',
    clue: 'CLUES',
    guess: 'GUESS',
    result: 'RESULTS',
    over: 'GAME OVER',
  };
  return labels[s.phase] || s.phase;
}

function signature() {
  if (!state) return '';
  const s = state;
  return [
    s.phase, s.round, s.myTeam, s.amClueGiver, s.players.length,
    s.myClueSubmitted, s.otherClueSubmitted, s.myGuessSubmitted, s.otherGuessSubmitted,
    (s.myWords || []).join(','), s.otherTeamReady,
    JSON.stringify(s.revealedClues), JSON.stringify(s.result), s.winner,
    s.teamsReady && s.teamsReady.A, s.teamsReady && s.teamsReady.B,
  ].join('|');
}

function initialCode() {
  const hash = location.hash.replace(/^#/, '').trim().toUpperCase();
  return /^[A-Z0-9]{5}$/.test(hash) ? hash : '';
}

function landingView() {
  const saved = loadLocal();
  return `
    <section class="card center big">
      <h1>DECRYPTO</h1>
      <p class="tagline">Two teams. Three secret words each. Clue, decrypt, intercept.</p>
      <div class="field">
        <label>Your name</label>
        <input id="name-input" maxlength="20" placeholder="Player name" value="${esc(saved.name)}" autocomplete="off">
      </div>
      <button id="btn-create" class="primary">Create a room</button>
      <div class="divider">or join one</div>
      <div class="row">
        <div class="field grow">
          <label>Room code</label>
          <input id="code-input" maxlength="5" placeholder="ABCDE" value="${esc(initialCode())}" autocomplete="off">
        </div>
        <button id="btn-join" class="secondary">Join</button>
      </div>
      <p class="muted small">No account needed. Rooms live in memory and disappear if the server restarts.</p>
    </section>`;
}

function lobbyView(s) {
  const me = s.players.find((p) => p.id === s.myPlayerId);
  const teamCount = (t) => s.players.filter((p) => p.team === t).length;
  const rows = s.players.map((p) => `
    <li class="player ${p.team ? 'team-' + p.team : ''}">
      <span class="name">${esc(p.name)}</span>
      ${p.isHost ? '<span class="badge host">host</span>' : ''}
      ${p.team ? `<span class="badge team-${p.team}">Team ${p.team}</span>` : '<span class="badge">no team</span>'}
      ${p.id === s.myPlayerId ? `
        <span class="team-picker">
          <button class="tiny ${p.team === 'A' ? 'on' : ''}" data-team="A">Team A</button>
          <button class="tiny ${p.team === 'B' ? 'on' : ''}" data-team="B">Team B</button>
        </span>` : ''}
    </li>`).join('');
  const ready = teamCount('A') >= 2 && teamCount('B') >= 2;
  const start = me && me.isHost
    ? `<button id="btn-start" class="primary" ${ready ? '' : 'disabled'}>${ready ? 'Start game' : 'Need 2+ players per team'}</button>`
    : '<p class="muted">Waiting for the host to start…</p>';
  return `
    <div class="card">
      <h2>Room ${esc(s.roomCode)}</h2>
      <p class="muted">Pick a team. The host starts when both teams have at least 2 players.</p>
      <ul class="players">${rows}</ul>
      <div class="teams-bar">
        <div class="team-count team-A">Team A · ${teamCount('A')}</div>
        <div class="team-count team-B">Team B · ${teamCount('B')}</div>
      </div>
      ${start}
    </div>`;
}

function wordResults(query) {
  const q = query.toLowerCase().trim();
  if (!q) return WORD_BANK.slice(0, 100);
  const out = [];
  for (const w of WORD_BANK) {
    const lw = w.toLowerCase();
    if (lw.startsWith(q) || lw.includes(q)) {
      out.push(w);
      if (out.length >= 200) break;
    }
  }
  return out;
}

function updateWordList() {
  const list = document.getElementById('wordlist');
  if (!list) return;
  const query = document.getElementById('search') ? document.getElementById('search').value : '';
  list.innerHTML = wordResults(query).slice(0, 80)
    .map((w) => `<button class="word" data-word="${esc(w)}">${esc(w)}</button>`)
    .join('');
}

function setupView(s) {
  const me = s.players.find((p) => p.id === s.myPlayerId);
  const myWords = s.myWords || [];
  const slots = [0, 1, 2].map((i) => myWords[i]
    ? `<div class="slot"><span>${esc(myWords[i])}</span><button class="tiny danger" data-remove="${i}">✕</button></div>`
    : '<div class="slot empty">pick word…</div>').join('');
  const bothReady = s.teamsReady && s.teamsReady.A && s.teamsReady.B;
  const begin = me && me.isHost
    ? `<button id="btn-begin" class="primary" ${bothReady ? '' : 'disabled'}>${bothReady ? 'Start Round 1' : 'Waiting for both teams…'}</button>`
    : '<p class="muted">Waiting for the host to start Round 1…</p>';
  return `
    <div class="card">
      <h2>Choose your code words</h2>
      <p class="muted">Team ${esc(s.myTeam)}: pick exactly 3 secret words. The other team must never see them.</p>
      <div class="slots">${slots}</div>
      <div class="row">
        <input id="search" placeholder="Search ${WORD_BANK.length.toLocaleString()} words…" autocomplete="off">
        <button id="btn-random" class="secondary">🎲 Random</button>
      </div>
      <div class="wordlist scroll-keep" id="wordlist"></div>
      <div class="row">
        <input id="custom-word" maxlength="24" placeholder="Or type a custom word…" autocomplete="off">
        <button id="btn-custom" class="secondary">Add custom</button>
      </div>
      <p class="status">${s.otherTeamReady ? '✅ Opposing team is ready' : '⏳ Opposing team is still choosing…'}</p>
      ${begin}
    </div>`;
}

function clueView(s) {
  const words = (s.myWords || []).map((w, i) => `<div class="word-row"><b>${i + 1}</b> <span>${esc(w)}</span></div>`).join('');
  const reminder = `<div class="card"><h3>Your team's words</h3><div class="rows">${words || '<p class="muted">No words yet</p>'}</div></div>`;
  let clueCard;
  if (s.amClueGiver) {
    const targets = (s.myWords || []).map((w, i) =>
      `<button class="chip target ${draft.target === i + 1 ? 'selected' : ''}" data-target="${i + 1}">${i + 1} · ${esc(w)}</button>`).join('');
    clueCard = `
      <div class="card">
        <h2>You are the clue-giver</h2>
        <p class="muted">Secretly pick one of your team's words and write a clue for it.</p>
        <div class="targets">${targets}</div>
        <input id="clue-input" maxlength="24" placeholder="Write a clue…" value="${esc(s.myClue ? s.myClue.clue : '')}" ${s.myClueSubmitted ? 'disabled' : ''} autocomplete="off">
        <button id="clue-submit" class="primary" ${s.myClueSubmitted ? 'disabled' : ''}>Submit clue</button>
        ${s.myClueSubmitted ? '<p class="status">✅ Your clue is in.</p>' : ''}
      </div>`;
  } else {
    clueCard = `
      <div class="card">
        <h2>${esc(s.clueGiverName || 'Your team\'s clue-giver')} is writing the clue</h2>
        <p class="muted">Clues are revealed only when both teams have submitted.</p>
      </div>`;
  }
  return `${reminder}${clueCard}
    <div class="status-row">
      <span>Our clue: ${s.myClueSubmitted ? '✅ in' : '⏳ writing'}</span>
      <span>Opponents: ${s.otherClueSubmitted ? '✅ in' : '⏳ writing'}</span>
    </div>`;
}

function guessView(s) {
  const words = (s.myWords || []).map((w, i) => `<div class="word-row"><b>${i + 1}</b> <span>${esc(w)}</span></div>`).join('');
  const ownButtons = [1, 2, 3].map((n) =>
    `<button class="chip ${draft.own === n ? 'selected' : ''}" data-guess="${n}" data-guess-role="own">${n}</button>`).join('');
  const oppButtons = [1, 2, 3].map((n) =>
    `<button class="chip ${draft.opp === n ? 'selected' : ''}" data-guess="${n}" data-guess-role="opp">${n}</button>`).join('');
  const submitted = s.myGuessSubmitted
    ? `<p class="status">✅ Your team guessed #${s.myGuesses.own} for your own clue and #${s.myGuesses.opp} for theirs.</p>`
    : '';
  return `
    <div class="card">
      <h3>Both clues are in</h3>
      <div class="clue"><span class="team-label">Team A clue:</span> “${esc(s.revealedClues.A.clue || '—')}”</div>
      <div class="clue"><span class="team-label">Team B clue:</span> “${esc(s.revealedClues.B.clue || '—')}”</div>
    </div>
    <div class="card">
      <h3>Our clue — which of our words did our clue-giver mean?</h3>
      <div class="rows">${words}</div>
      <div class="targets">${ownButtons}</div>
    </div>
    <div class="card">
      <h3>Their clue — which of their hidden words did they mean?</h3>
      <p class="muted">Their words are secret. Guess by number only.</p>
      <div class="targets">${oppButtons}</div>
    </div>
    <button id="guess-submit" class="primary" ${s.myGuessSubmitted ? 'disabled' : ''}>Submit guesses</button>
    ${submitted}
    <div class="status-row">
      <span>Our guesses: ${s.myGuessSubmitted ? '✅ in' : '⏳ choosing'}</span>
      <span>Opponents: ${s.otherGuessSubmitted ? '✅ in' : '⏳ choosing'}</span>
    </div>`;
}

function resultView(s) {
  const me = s.players.find((p) => p.id === s.myPlayerId);
  const r = s.result;
  if (!r) return '<p class="center muted">Resolving…</p>';
  const card = (team) => {
    const o = r.outcomes[team];
    const clue = r.clues[team];
    const oppTeam = otherTeam(team);
    return `
      <div class="card">
        <h3>Team ${team}</h3>
        <p>Clue: “${esc(clue.clue || '—')}” → word #${clue.target ?? '—'}</p>
        <p>${team} guessed their own clue: #${r.guesses[team].own ?? '—'} ${o.decryptCorrect ? '✅' : '❌'}</p>
        <p>Team ${oppTeam} intercepted: #${r.guesses[oppTeam].opp ?? '—'} ${o.interceptSuccess ? '⚡ intercepted' : '—'}</p>
        <p class="muted">Tokens: ⚡${s.tokens[team].intercepts} intercepts · 💥${s.tokens[team].decryptFails} miscommunications</p>
      </div>`;
  };
  const next = me && me.isHost
    ? '<button id="btn-next" class="secondary">Next round now</button>'
    : '';
  return `
    <div class="grid2">${card('A')}${card('B')}</div>
    <div class="center">
      <p class="muted">Next round starts in <span data-countdown="${s.phaseDeadline}"></span>s</p>
      ${next}
    </div>`;
}

function overView(s) {
  const me = s.players.find((p) => p.id === s.myPlayerId);
  const title = s.winner === 'draw' ? 'Double interception — it\'s a draw!' : `Team ${s.winner} wins!`;
  const playAgain = me && me.isHost
    ? '<button id="btn-restart" class="primary">Play again</button>'
    : '<p class="muted">Waiting for the host to start a rematch…</p>';
  return `
    <div class="card center big">
      <h1>${esc(title)}</h1>
      <p class="muted">Final score</p>
      <div class="teams-bar">
        <div class="team-count team-A">Team A · ⚡${s.tokens.A.intercepts} · 💥${s.tokens.A.decryptFails}</div>
        <div class="team-count team-B">Team B · ⚡${s.tokens.B.intercepts} · 💥${s.tokens.B.decryptFails}</div>
      </div>
      ${playAgain}
      <button id="btn-leave" class="secondary">Leave room</button>
    </div>`;
}

function renderHeader() {
  if (mode !== 'game' || !state || !state.roomCode) {
    header.hidden = true;
    return;
  }
  header.hidden = false;
  const me = state.players.find((p) => p.id === state.myPlayerId);
  headerMeta.innerHTML = `
    <span class="room">${esc(state.roomCode)}</span>
    <span>${esc(me ? me.name : '')}${me && me.team ? ` · Team ${me.team}` : ''}</span>
    <span class="phase">${phaseLabel(state)}${state.round ? ` · Round ${state.round}` : ''}</span>
    <button id="btn-leave" class="tiny">leave</button>`;
}

function render() {
  if (mode === 'landing') {
    app.innerHTML = landingView();
    renderHeader();
    return;
  }

  const sig = signature();
  const same = sig === lastSignature;
  lastSignature = sig;

  renderHeader();

  if (!state) {
    app.innerHTML = '<p class="center muted">Loading…</p>';
    return;
  }

  if (state.phase !== lastPhase) {
    draft.target = null;
    draft.own = null;
    draft.opp = null;
    draft.clue = '';
    lastPhase = state.phase;
  }

  const active = document.activeElement;
  const activeId = active && active.id ? active.id : null;
  const activeValue = active && 'value' in active ? active.value : null;
  const selStart = active && 'selectionStart' in active ? active.selectionStart : null;
  const selEnd = active && 'selectionEnd' in active ? active.selectionEnd : null;
  const scrollKeep = document.querySelector('.scroll-keep');
  const scrollTop = scrollKeep ? scrollKeep.scrollTop : null;

  if (!same) {
    let html = '';
    switch (state.phase) {
      case 'lobby': html = lobbyView(state); break;
      case 'setup': html = setupView(state); break;
      case 'clue': html = clueView(state); break;
      case 'guess': html = guessView(state); break;
      case 'result': html = resultView(state); break;
      case 'over': html = overView(state); break;
      default: html = '<p class="center muted">Unknown phase</p>';
    }
    app.innerHTML = `<div id="phase-root">${html}</div>`;
    if (state.phase === 'setup') updateWordList();
  }

  if (activeId) {
    const el = document.getElementById(activeId);
    if (el && 'value' in el) {
      el.focus();
      if (activeValue !== null) el.value = activeValue;
      if (selStart !== null && typeof el.setSelectionRange === 'function') {
        try { el.setSelectionRange(selStart, selEnd); } catch { /* ignore */ }
      }
    }
  }
  if (scrollTop !== null) {
    const el = document.querySelector('.scroll-keep');
    if (el) el.scrollTop = scrollTop;
  }
  updateCountdowns();
}

function updateCountdowns() {
  document.querySelectorAll('[data-countdown]').forEach((el) => {
    const deadline = Number(el.dataset.countdown);
    el.textContent = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
  });
}

async function createGame() {
  const name = document.getElementById('name-input').value.trim();
  if (!name) return toast('Enter your name first');
  try {
    const data = await api('/api/rooms', { name });
    enterGame(data, name);
  } catch (err) {
    toast(err.message);
  }
}

async function joinGame() {
  const name = document.getElementById('name-input').value.trim();
  const code = (document.getElementById('code-input').value || '').trim().toUpperCase();
  if (!name) return toast('Enter your name first');
  if (!/^[A-Z0-9]{5}$/.test(code)) return toast('Enter a 5-character room code');
  try {
    const data = await api(`/api/rooms/${code}/join`, { name });
    enterGame(data, name);
  } catch (err) {
    toast(err.message);
  }
}

function enterGame(data, name) {
  saveLocal(data.playerId, name, data.roomCode);
  location.hash = data.roomCode;
  mode = 'game';
  state = null;
  lastSignature = '';
  lastPhase = '';
  startPolling();
}

function startPolling() {
  if (pollTimer) clearInterval(pollTimer);
  poll();
  pollTimer = setInterval(poll, 2000);
}

async function poll() {
  const saved = loadLocal();
  if (!saved.playerId || !saved.room || mode !== 'game') return;
  try {
    const res = await fetch(`/api/rooms/${encodeURIComponent(saved.room)}?playerId=${encodeURIComponent(saved.playerId)}`);
    if (res.status === 404) {
      clearLocal();
      toast('Room no longer exists');
      render();
      return;
    }
    if (!res.ok) return;
    state = await res.json();
    render();
  } catch { /* keep polling */ }
}

async function doAction(endpoint, extra = {}) {
  const saved = loadLocal();
  try {
    await api(`/api/rooms/${saved.room}${endpoint}`, { playerId: saved.playerId, ...extra });
    poll();
  } catch (err) {
    toast(err.message);
    poll();
  }
}

function setTeam(team) {
  doAction('/team', { team });
}

async function addWord(word) {
  const saved = loadLocal();
  try {
    await api(`/api/rooms/${saved.room}/words`, { playerId: saved.playerId, action: 'add', word });
    poll();
  } catch (err) {
    toast(err.message);
    poll();
  }
}

async function removeWord(index) {
  const saved = loadLocal();
  try {
    await api(`/api/rooms/${saved.room}/words`, { playerId: saved.playerId, action: 'remove', index });
    poll();
  } catch (err) {
    toast(err.message);
  }
}

async function randomWords() {
  const saved = loadLocal();
  const added = new Set();
  let tries = 0;
  while (added.size < 3 && tries < 80) {
    tries++;
    const word = WORD_BANK[Math.floor(Math.random() * WORD_BANK.length)];
    if (added.has(word)) continue;
    try {
      await api(`/api/rooms/${saved.room}/words`, { playerId: saved.playerId, action: 'add', word });
      added.add(word);
    } catch { /* word taken or full — try another */ }
  }
  if (added.size < 3) toast('Could not find 3 free words');
  poll();
}

async function addCustomWord() {
  const input = document.getElementById('custom-word');
  const word = (input ? input.value : '').trim();
  if (!word) return;
  const saved = loadLocal();
  try {
    await api(`/api/rooms/${saved.room}/words`, { playerId: saved.playerId, action: 'add', word, custom: true });
    if (input) input.value = '';
    poll();
  } catch (err) {
    toast(err.message);
  }
}

function selectTarget(n) {
  draft.target = n;
  document.querySelectorAll('[data-target]').forEach((el) => {
    el.classList.toggle('selected', Number(el.dataset.target) === n);
  });
}

function selectGuess(n, role) {
  draft[role] = n;
  document.querySelectorAll(`[data-guess-role="${role}"]`).forEach((el) => {
    el.classList.toggle('selected', Number(el.dataset.guess) === n);
  });
}

async function submitClue() {
  const input = document.getElementById('clue-input');
  const clue = (input ? input.value : '').trim();
  if (!draft.target) return toast('Pick a code word number first');
  if (!clue) return toast('Write a clue');
  const saved = loadLocal();
  try {
    await api(`/api/rooms/${saved.room}/clue`, { playerId: saved.playerId, target: draft.target, clue });
    draft.target = null;
    draft.clue = '';
    poll();
  } catch (err) {
    toast(err.message);
  }
}

async function submitGuess() {
  if (draft.own == null || draft.opp == null) return toast('Pick a number for both questions');
  const saved = loadLocal();
  try {
    await api(`/api/rooms/${saved.room}/guess`, { playerId: saved.playerId, own: draft.own, opp: draft.opp });
    draft.own = null;
    draft.opp = null;
    poll();
  } catch (err) {
    toast(err.message);
  }
}

async function leaveRoom() {
  const saved = loadLocal();
  if (saved.playerId && saved.room) {
    try { await api(`/api/rooms/${saved.room}/leave`, { playerId: saved.playerId }); } catch { /* ignore */ }
  }
  clearLocal();
  location.hash = '';
  render();
}

document.addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (!btn) return;
  if (btn.id === 'btn-create') return createGame();
  if (btn.id === 'btn-join') return joinGame();
  const saved = loadLocal();
  if (!saved.playerId || !saved.room) return;
  if (btn.dataset.team) return setTeam(btn.dataset.team);
  if (btn.id === 'btn-start') return doAction('/start');
  if (btn.id === 'btn-begin') return doAction('/begin');
  if (btn.dataset.word) return addWord(btn.dataset.word);
  if (btn.dataset.remove !== undefined) return removeWord(Number(btn.dataset.remove));
  if (btn.id === 'btn-random') return randomWords();
  if (btn.id === 'btn-custom') return addCustomWord();
  if (btn.dataset.target) return selectTarget(Number(btn.dataset.target));
  if (btn.id === 'clue-submit') return submitClue();
  if (btn.dataset.guess && btn.dataset.guessRole) return selectGuess(Number(btn.dataset.guess), btn.dataset.guessRole);
  if (btn.id === 'guess-submit') return submitGuess();
  if (btn.id === 'btn-next') return doAction('/next');
  if (btn.id === 'btn-restart') return doAction('/restart');
  if (btn.id === 'btn-leave') return leaveRoom();
});

document.addEventListener('input', (e) => {
  if (e.target.id === 'search') updateWordList();
});

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  if (e.target.id === 'name-input') createGame();
  if (e.target.id === 'code-input') joinGame();
  if (e.target.id === 'custom-word') addCustomWord();
  if (e.target.id === 'clue-input') submitClue();
});

const saved = loadLocal();
if (saved.playerId && saved.room) {
  mode = 'game';
  startPolling();
} else {
  mode = 'landing';
  render();
}

setInterval(updateCountdowns, 1000);
