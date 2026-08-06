import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT) || 3000;

const require = createRequire(import.meta.url);
const WORD_BANK = require(path.join(PUBLIC_DIR, 'words.cjs'));
const WORD_LOOKUP = new Map(WORD_BANK.map((w) => [w.toLowerCase(), w]));

const PHASE_SECONDS = { clue: 90, guess: 75, result: 20 };
const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROOM_CODE_LENGTH = 5;
const MAX_PLAYERS = 8;
const MAX_PER_TEAM = 4;
const MIN_PER_TEAM = 2;

const rooms = new Map();

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const now = () => Date.now();
const randInt = (n) => Math.floor(Math.random() * n);
const otherTeam = (t) => (t === 'A' ? 'B' : 'A');

function cleanName(raw) {
  return String(raw || '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 20) || 'Player';
}

function cleanClue(raw) {
  return String(raw || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 24);
}

function isValidCustomWord(word) {
  return /^[A-Za-z][A-Za-z' -]{0,23}$/.test(word);
}

function randomRoomCode() {
  let code = '';
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
    code += ROOM_ALPHABET[randInt(ROOM_ALPHABET.length)];
  }
  return code;
}

function createRoom(hostName) {
  let code;
  do { code = randomRoomCode(); } while (rooms.has(code));
  const player = {
    id: crypto.randomUUID(),
    name: cleanName(hostName),
    team: null,
    isHost: true,
    joinedAt: now(),
    lastSeen: now(),
  };
  const room = {
    code,
    createdAt: now(),
    lastActivity: now(),
    phase: 'lobby',
    phaseStartedAt: now(),
    round: 0,
    players: new Map([[player.id, player]]),
    words: { A: [], B: [] },
    clueIndex: { A: -1, B: -1 },
    clueGivers: { A: null, B: null },
    clues: { A: { clue: '', target: null }, B: { clue: '', target: null } },
    clueSubmitted: { A: false, B: false },
    guesses: { A: { own: null, opp: null }, B: { own: null, opp: null } },
    guessSubmitted: { A: false, B: false },
    tokens: { A: { intercepts: 0, decryptFails: 0 }, B: { intercepts: 0, decryptFails: 0 } },
    winner: null,
    result: null,
  };
  rooms.set(code, room);
  return { room, player };
}

function touch(room) { room.lastActivity = now(); }
function getRoom(code) { return rooms.get(code) || null; }

function requireRoom(code) {
  const room = getRoom(code);
  if (!room) throw new HttpError(404, 'Room not found');
  return room;
}

function requirePlayer(room, playerId) {
  const player = room.players.get(playerId);
  if (!player) throw new HttpError(400, 'You are not in this room');
  return player;
}

function requirePhase(room, phase) {
  if (room.phase !== phase) throw new HttpError(400, `Cannot do that during ${room.phase}`);
}

function requireHost(room, playerId) {
  const player = requirePlayer(room, playerId);
  if (!player.isHost) throw new HttpError(403, 'Only the host can do that');
  return player;
}

function teamOrder(room, team) {
  return [...room.players.values()]
    .filter((p) => p.team === team)
    .sort((a, b) => a.joinedAt - b.joinedAt);
}

function teamCount(room, team) {
  return teamOrder(room, team).length;
}

function pickClueGiver(room, team) {
  const order = teamOrder(room, team);
  if (!order.length) return null;
  room.clueIndex[team] = (room.clueIndex[team] + 1) % order.length;
  return order[room.clueIndex[team]].id;
}

function startRound(room, round, at) {
  room.round = round;
  room.clues = { A: { clue: '', target: null }, B: { clue: '', target: null } };
  room.clueSubmitted = { A: false, B: false };
  room.guesses = { A: { own: null, opp: null }, B: { own: null, opp: null } };
  room.guessSubmitted = { A: false, B: false };
  room.result = null;
  room.winner = null;
  room.clueGivers = { A: pickClueGiver(room, 'A'), B: pickClueGiver(room, 'B') };
  room.phase = 'clue';
  room.phaseStartedAt = at;

  if (!room.clueGivers.A && !room.clueGivers.B) {
    room.winner = 'draw';
    room.phase = 'over';
  } else if (!room.clueGivers.A) {
    room.winner = 'B';
    room.phase = 'over';
  } else if (!room.clueGivers.B) {
    room.winner = 'A';
    room.phase = 'over';
  }
}

function resolveRound(room, at) {
  const A = room.tokens.A;
  const B = room.tokens.B;

  if (!room.clueSubmitted.A || room.clues.A.target === null || room.guesses.A.own !== room.clues.A.target) {
    A.decryptFails++;
  }
  if (room.clueSubmitted.B && room.clues.B.target !== null && room.guesses.A.opp === room.clues.B.target) {
    A.intercepts++;
  }
  if (!room.clueSubmitted.B || room.clues.B.target === null || room.guesses.B.own !== room.clues.B.target) {
    B.decryptFails++;
  }
  if (room.clueSubmitted.A && room.clues.A.target !== null && room.guesses.B.opp === room.clues.A.target) {
    B.intercepts++;
  }

  room.result = {
    round: room.round,
    clues: {
      A: { clue: room.clues.A.clue, target: room.clues.A.target },
      B: { clue: room.clues.B.clue, target: room.clues.B.target },
    },
    guesses: {
      A: { own: room.guesses.A.own, opp: room.guesses.A.opp },
      B: { own: room.guesses.B.own, opp: room.guesses.B.opp },
    },
    outcomes: {
      A: {
        decryptCorrect: room.clueSubmitted.A && room.clues.A.target !== null && room.guesses.A.own === room.clues.A.target,
        interceptSuccess: room.clueSubmitted.B && room.clues.B.target !== null && room.guesses.A.opp === room.clues.B.target,
      },
      B: {
        decryptCorrect: room.clueSubmitted.B && room.clues.B.target !== null && room.guesses.B.own === room.clues.B.target,
        interceptSuccess: room.clueSubmitted.A && room.clues.A.target !== null && room.guesses.B.opp === room.clues.A.target,
      },
    },
    tokens: { A: { ...A }, B: { ...B } },
  };

  const aWin = A.intercepts >= 2;
  const bWin = B.intercepts >= 2;
  if (aWin && bWin) {
    room.winner = 'draw';
    room.phase = 'over';
  } else if (aWin) {
    room.winner = 'A';
    room.phase = 'over';
  } else if (bWin) {
    room.winner = 'B';
    room.phase = 'over';
  } else if (A.decryptFails >= 2) {
    room.winner = 'B';
    room.phase = 'over';
  } else if (B.decryptFails >= 2) {
    room.winner = 'A';
    room.phase = 'over';
  } else {
    room.phase = 'result';
    room.phaseStartedAt = at;
  }
}

function advanceTimers(room, at) {
  room.lastActivity = at;

  if (room.phase === 'clue' && at >= room.phaseStartedAt + PHASE_SECONDS.clue * 1000) {
    for (const t of ['A', 'B']) {
      if (!room.clueSubmitted[t]) {
        room.clueSubmitted[t] = true;
        room.clues[t] = { clue: '', target: null };
      }
    }
    room.phase = 'guess';
    room.phaseStartedAt = at;
  }

  if (room.phase === 'guess' && at >= room.phaseStartedAt + PHASE_SECONDS.guess * 1000) {
    for (const t of ['A', 'B']) {
      if (!room.guessSubmitted[t]) {
        room.guessSubmitted[t] = true;
        room.guesses[t] = { own: null, opp: null };
      }
    }
    resolveRound(room, at);
  }

  if (room.phase === 'result' && at >= room.phaseStartedAt + PHASE_SECONDS.result * 1000) {
    startRound(room, room.round + 1, at);
  }
}

function publicState(room, viewerId) {
  advanceTimers(room, now());

  const viewer = room.players.get(viewerId) || null;
  const myTeam = viewer ? viewer.team : null;
  const other = myTeam ? otherTeam(myTeam) : null;
  const isTimedPhase = room.phase === 'clue' || room.phase === 'guess' || room.phase === 'result';
  const deadline = isTimedPhase ? room.phaseStartedAt + PHASE_SECONDS[room.phase] * 1000 : null;

  const players = [...room.players.values()]
    .sort((a, b) => a.joinedAt - b.joinedAt)
    .map((p) => ({ id: p.id, name: p.name, team: p.team, isHost: p.isHost }));

  const state = {
    roomCode: room.code,
    phase: room.phase,
    round: room.round,
    phaseStartedAt: room.phaseStartedAt,
    phaseDeadline: deadline,
    phaseSeconds: deadline ? Math.max(0, Math.ceil((deadline - now()) / 1000)) : null,
    players,
    myPlayerId: viewerId,
    myName: viewer ? viewer.name : null,
    myTeam,
    amClueGiver: myTeam ? room.clueGivers[myTeam] === viewerId : false,
    clueGiverName: myTeam && room.clueGivers[myTeam] ? (room.players.get(room.clueGivers[myTeam])?.name ?? null) : null,
    tokens: { A: { ...room.tokens.A }, B: { ...room.tokens.B } },
    myWords: myTeam ? [...room.words[myTeam]] : null,
    teamsReady: { A: room.words.A.length === 3, B: room.words.B.length === 3 },
    otherTeamReady: myTeam ? room.words[other].length === 3 : null,
  };

  if (room.phase === 'clue') {
    if (myTeam) {
      state.myClueSubmitted = room.clueSubmitted[myTeam];
      state.otherClueSubmitted = room.clueSubmitted[other];
      state.myClue = room.clueSubmitted[myTeam] && state.amClueGiver
        ? { clue: room.clues[myTeam].clue, target: room.clues[myTeam].target }
        : null;
    }
  } else if (room.phase === 'guess') {
    state.revealedClues = { A: { clue: room.clues.A.clue }, B: { clue: room.clues.B.clue } };
    if (myTeam) {
      state.myGuessSubmitted = room.guessSubmitted[myTeam];
      state.otherGuessSubmitted = room.guessSubmitted[other];
      state.myGuesses = room.guessSubmitted[myTeam] ? { ...room.guesses[myTeam] } : null;
    }
  } else if (room.phase === 'result' || room.phase === 'over') {
    state.revealedClues = { A: { clue: room.clues.A.clue }, B: { clue: room.clues.B.clue } };
    state.result = room.result;
    state.winner = room.winner;
  }

  return state;
}

function removePlayer(room, playerId) {
  const player = room.players.get(playerId);
  if (!player) return;
  room.players.delete(playerId);
  if (player.isHost && room.players.size) {
    const next = [...room.players.values()].sort((a, b) => a.joinedAt - b.joinedAt)[0];
    next.isHost = true;
  }
  touch(room);
  if (!room.players.size) rooms.delete(room.code);
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

const ok = (res, data) => sendJson(res, 200, data);
const fail = (res, status, message) => sendJson(res, status, { error: message });

async function readBody(req) {
  let data = '';
  for await (const chunk of req) {
    data += chunk;
    if (data.length > 65536) throw new HttpError(413, 'Request too large');
  }
  if (!data) return {};
  try {
    return JSON.parse(data);
  } catch {
    throw new HttpError(400, 'Invalid JSON');
  }
}

async function handleApi(req, res, pathname, url, method) {
  const body = method === 'POST' ? await readBody(req) : {};
  let m;

  if (method === 'POST' && pathname === '/api/rooms') {
    const { room, player } = createRoom(body.name);
    return ok(res, { roomCode: room.code, playerId: player.id, isHost: player.isHost, phase: room.phase });
  }

  if ((m = pathname.match(/^\/api\/rooms\/([A-Z0-9]{5})\/join$/)) && method === 'POST') {
    const room = requireRoom(m[1]);
    if (room.phase !== 'lobby') throw new HttpError(400, 'This game has already started');
    if (room.players.size >= MAX_PLAYERS) throw new HttpError(400, 'Room is full');
    const player = {
      id: crypto.randomUUID(),
      name: cleanName(body.name),
      team: null,
      isHost: false,
      joinedAt: now(),
      lastSeen: now(),
    };
    room.players.set(player.id, player);
    touch(room);
    return ok(res, { roomCode: room.code, playerId: player.id, isHost: false, phase: room.phase });
  }

  if ((m = pathname.match(/^\/api\/rooms\/([A-Z0-9]{5})$/)) && method === 'GET') {
    const room = requireRoom(m[1]);
    return ok(res, publicState(room, String(url.searchParams.get('playerId') || '')));
  }

  if ((m = pathname.match(/^\/api\/rooms\/([A-Z0-9]{5})\/team$/)) && method === 'POST') {
    const room = requireRoom(m[1]);
    advanceTimers(room, now());
    requirePhase(room, 'lobby');
    const player = requirePlayer(room, body.playerId);
    const team = body.team ?? null;
    if (team !== 'A' && team !== 'B' && team !== null) throw new HttpError(400, 'Invalid team');
    if (team && team !== player.team && teamCount(room, team) >= MAX_PER_TEAM) throw new HttpError(400, 'That team is full');
    player.team = team;
    touch(room);
    return ok(res, { team: player.team });
  }

  if ((m = pathname.match(/^\/api\/rooms\/([A-Z0-9]{5})\/start$/)) && method === 'POST') {
    const room = requireRoom(m[1]);
    advanceTimers(room, now());
    requirePhase(room, 'lobby');
    requireHost(room, body.playerId);
    if (teamCount(room, 'A') < MIN_PER_TEAM || teamCount(room, 'B') < MIN_PER_TEAM) {
      throw new HttpError(400, 'Both teams need at least 2 players');
    }
    room.phase = 'setup';
    room.phaseStartedAt = now();
    touch(room);
    return ok(res, { phase: room.phase });
  }

  if ((m = pathname.match(/^\/api\/rooms\/([A-Z0-9]{5})\/words$/)) && method === 'POST') {
    const room = requireRoom(m[1]);
    advanceTimers(room, now());
    requirePhase(room, 'setup');
    const player = requirePlayer(room, body.playerId);
    if (!player.team) throw new HttpError(400, 'Pick a team first');
    const team = player.team;
    const action = body.action;

    if (action === 'add') {
      const raw = String(body.word || '').trim().slice(0, 24);
      if (!raw) throw new HttpError(400, 'Enter a word');
      const lower = raw.toLowerCase();
      const isCustom = body.custom === true;
      if (!isCustom && !WORD_LOOKUP.has(lower)) throw new HttpError(400, 'That word is not in the word bank');
      if (isCustom && !isValidCustomWord(raw)) throw new HttpError(400, 'Custom words can only contain letters, spaces, hyphens and apostrophes');
      const used = [...room.words.A, ...room.words.B].some((w) => w.toLowerCase() === lower);
      if (used) throw new HttpError(400, 'That word is already used by a team');
      if (room.words[team].length >= 3) throw new HttpError(400, 'Your team already has 3 words');
      room.words[team].push(WORD_LOOKUP.get(lower) || raw);
    } else if (action === 'remove') {
      const index = Number(body.index);
      if (!Number.isInteger(index) || index < 0 || index >= room.words[team].length) throw new HttpError(400, 'Bad word index');
      room.words[team].splice(index, 1);
    } else if (action === 'clear') {
      room.words[team] = [];
    } else {
      throw new HttpError(400, 'Unknown action');
    }

    touch(room);
    return ok(res, {
      words: [...room.words[team]],
      teamsReady: { A: room.words.A.length === 3, B: room.words.B.length === 3 },
    });
  }

  if ((m = pathname.match(/^\/api\/rooms\/([A-Z0-9]{5})\/begin$/)) && method === 'POST') {
    const room = requireRoom(m[1]);
    advanceTimers(room, now());
    requirePhase(room, 'setup');
    requireHost(room, body.playerId);
    if (room.words.A.length !== 3 || room.words.B.length !== 3) throw new HttpError(400, 'Both teams must pick 3 words first');
    startRound(room, 1, now());
    touch(room);
    return ok(res, { phase: room.phase, round: room.round });
  }

  if ((m = pathname.match(/^\/api\/rooms\/([A-Z0-9]{5})\/clue$/)) && method === 'POST') {
    const room = requireRoom(m[1]);
    advanceTimers(room, now());
    requirePhase(room, 'clue');
    const player = requirePlayer(room, body.playerId);
    if (!player.team) throw new HttpError(400, 'You are not on a team');
    const team = player.team;
    if (room.clueGivers[team] !== player.id) throw new HttpError(403, 'Only this round\u2019s clue-giver can submit');
    if (room.clueSubmitted[team]) throw new HttpError(400, 'Your clue is already in');
    const target = Number(body.target);
    if (![1, 2, 3].includes(target)) throw new HttpError(400, 'Pick a code word number (1, 2 or 3)');
    const clue = cleanClue(body.clue);
    if (!clue) throw new HttpError(400, 'Write a clue first');
    if (/[0-9]/.test(clue)) throw new HttpError(400, 'Clues cannot contain numbers');
    if (room.words[team].some((w) => w.toLowerCase() === clue.toLowerCase())) {
      throw new HttpError(400, 'The clue cannot be one of your team\u2019s code words');
    }
    room.clues[team] = { clue, target };
    room.clueSubmitted[team] = true;
    if (room.clueSubmitted.A && room.clueSubmitted.B) {
      room.phase = 'guess';
      room.phaseStartedAt = now();
    }
    touch(room);
    return ok(res, { submitted: true, phase: room.phase });
  }

  if ((m = pathname.match(/^\/api\/rooms\/([A-Z0-9]{5})\/guess$/)) && method === 'POST') {
    const room = requireRoom(m[1]);
    advanceTimers(room, now());
    requirePhase(room, 'guess');
    const player = requirePlayer(room, body.playerId);
    if (!player.team) throw new HttpError(400, 'You are not on a team');
    const team = player.team;
    if (room.guessSubmitted[team]) throw new HttpError(400, 'Your guesses are already in');
    const own = Number(body.own);
    const opp = Number(body.opp);
    if (![1, 2, 3].includes(own) || ![1, 2, 3].includes(opp)) throw new HttpError(400, 'Pick a number for both questions');
    room.guesses[team] = { own, opp };
    room.guessSubmitted[team] = true;
    if (room.guessSubmitted.A && room.guessSubmitted.B) resolveRound(room, now());
    touch(room);
    return ok(res, { submitted: true, phase: room.phase });
  }

  if ((m = pathname.match(/^\/api\/rooms\/([A-Z0-9]{5})\/next$/)) && method === 'POST') {
    const room = requireRoom(m[1]);
    advanceTimers(room, now());
    requirePhase(room, 'result');
    requireHost(room, body.playerId);
    startRound(room, room.round + 1, now());
    touch(room);
    return ok(res, { phase: room.phase, round: room.round });
  }

  if ((m = pathname.match(/^\/api\/rooms\/([A-Z0-9]{5})\/restart$/)) && method === 'POST') {
    const room = requireRoom(m[1]);
    requirePhase(room, 'over');
    requireHost(room, body.playerId);
    room.words = { A: [], B: [] };
    room.tokens = { A: { intercepts: 0, decryptFails: 0 }, B: { intercepts: 0, decryptFails: 0 } };
    room.clueIndex = { A: -1, B: -1 };
    room.round = 0;
    room.result = null;
    room.winner = null;
    room.phase = 'setup';
    room.phaseStartedAt = now();
    touch(room);
    return ok(res, { phase: room.phase });
  }

  if ((m = pathname.match(/^\/api\/rooms\/([A-Z0-9]{5})\/leave$/)) && method === 'POST') {
    const room = getRoom(m[1]);
    if (room) {
      const player = room.players.get(body.playerId);
      if (player && player.team && room.phase === 'clue' && room.clueGivers[player.team] === player.id && !room.clueSubmitted[player.team]) {
        room.clueSubmitted[player.team] = true;
        room.clues[player.team] = { clue: '', target: null };
        if (room.clueSubmitted.A && room.clueSubmitted.B) {
          room.phase = 'guess';
          room.phaseStartedAt = now();
        }
      }
      removePlayer(room, body.playerId);
    }
    return ok(res, { ok: true });
  }

  throw new HttpError(404, 'Not found');
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.cjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

function serveStatic(req, res, pathname) {
  let rel;
  try {
    rel = decodeURIComponent(pathname === '/' ? 'index.html' : pathname.slice(1));
  } catch {
    return fail(res, 400, 'Bad path');
  }
  const filePath = path.join(PUBLIC_DIR, rel);
  if (!filePath.startsWith(PUBLIC_DIR + path.sep)) return fail(res, 403, 'Forbidden');
  fs.readFile(filePath, (err, data) => {
    if (err) return fail(res, 404, 'Not found');
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
    });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    if (req.method === 'GET' && url.pathname === '/health') return ok(res, { ok: true });
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url.pathname, url, req.method);
    return serveStatic(req, res, url.pathname);
  } catch (err) {
    if (err instanceof HttpError) return sendJson(res, err.status, { error: err.message });
    console.error(err);
    return sendJson(res, 500, { error: 'Server error' });
  }
});

setInterval(() => {
  const emptyCutoff = now() - 10 * 60 * 1000;
  const idleCutoff = now() - 24 * 60 * 60 * 1000;
  for (const [code, room] of rooms) {
    if ((room.players.size === 0 && room.lastActivity < emptyCutoff) || (room.players.size > 0 && room.lastActivity < idleCutoff)) {
      rooms.delete(code);
    }
  }
}, 5 * 60 * 1000).unref();

server.listen(PORT, () => {
  console.log(`Decrypto listening on http://localhost:${PORT} (${WORD_BANK.length.toLocaleString()} words)`);
});
