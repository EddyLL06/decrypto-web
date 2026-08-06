import assert from 'node:assert/strict';

const BASE = process.env.BASE || 'http://localhost:3457';

async function api(path, body) {
  const res = await fetch(BASE + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {}),
  });
  const data = await res.json().catch(() => ({}));
  assert.ok(res.ok, `${path} failed (${res.status}): ${JSON.stringify(data)}`);
  return data;
}

async function state(code, playerId) {
  const res = await fetch(`${BASE}/api/rooms/${code}?playerId=${playerId}`);
  assert.equal(res.status, 200);
  return res.json();
}

// Static files
const home = await fetch(BASE + '/');
assert.equal(home.status, 200);
assert.ok((await home.text()).includes('DECRYPTO'));
const words = await fetch(BASE + '/words.cjs');
assert.equal(words.status, 200);
const wordsText = await words.text();
assert.ok(wordsText.includes('WORD_BANK'));

// Full game: create room, join 4 players, pick teams
const alice = await api('/api/rooms', { name: 'Alice' });
const code = alice.roomCode;
assert.match(code, /^[A-Z0-9]{5}$/);
const bob = await api(`/api/rooms/${code}/join`, { name: 'Bob' });
const carol = await api(`/api/rooms/${code}/join`, { name: 'Carol' });
const dave = await api(`/api/rooms/${code}/join`, { name: 'Dave' });

await api(`/api/rooms/${code}/team`, { playerId: alice.playerId, team: 'A' });
await api(`/api/rooms/${code}/team`, { playerId: bob.playerId, team: 'A' });
await api(`/api/rooms/${code}/team`, { playerId: carol.playerId, team: 'B' });
await api(`/api/rooms/${code}/team`, { playerId: dave.playerId, team: 'B' });

await api(`/api/rooms/${code}/start`, { playerId: alice.playerId });
for (const w of ['rocket', 'ocean', 'tiger']) {
  await api(`/api/rooms/${code}/words`, { playerId: alice.playerId, action: 'add', word: w });
}

// Duplicate word across teams must be rejected
await assert.rejects(
  api(`/api/rooms/${code}/words`, { playerId: carol.playerId, action: 'add', word: 'rocket' }),
  /already used/,
);
// Unknown word must be rejected
await assert.rejects(
  api(`/api/rooms/${code}/words`, { playerId: carol.playerId, action: 'add', word: 'zzzqqq' }),
  /not in the word bank/,
);

for (const w of ['castle', 'river', 'piano']) {
  await api(`/api/rooms/${code}/words`, { playerId: carol.playerId, action: 'add', word: w });
}

// Joining after start must fail
await assert.rejects(api(`/api/rooms/${code}/join`, { name: 'Eve' }), /already started/);

await api(`/api/rooms/${code}/begin`, { playerId: alice.playerId });
let s = await state(code, alice.playerId);
assert.equal(s.phase, 'clue');
assert.equal(s.round, 1);
assert.equal(s.clueGiverName, 'Alice');

// Clue cannot be one of your own code words
await assert.rejects(
  api(`/api/rooms/${code}/clue`, { playerId: alice.playerId, target: 1, clue: 'rocket' }),
  /cannot be one/,
);

// Round 1: A clues word 1, B clues word 2
await api(`/api/rooms/${code}/clue`, { playerId: alice.playerId, target: 1, clue: 'sunshine' });
await api(`/api/rooms/${code}/clue`, { playerId: carol.playerId, target: 2, clue: 'waterfall' });
s = await state(code, alice.playerId);
assert.equal(s.phase, 'guess');
assert.equal(s.revealedClues.A.clue, 'sunshine');
assert.equal(s.revealedClues.B.clue, 'waterfall');
assert.equal(s.revealedClues.A.target, undefined);

// A decrypts correctly and intercepts B; B decrypts correctly but misses A
await api(`/api/rooms/${code}/guess`, { playerId: alice.playerId, own: 1, opp: 2 });
await api(`/api/rooms/${code}/guess`, { playerId: carol.playerId, own: 2, opp: 3 });
s = await state(code, alice.playerId);
assert.equal(s.phase, 'result');
assert.equal(s.tokens.A.intercepts, 1);
assert.equal(s.tokens.A.decryptFails, 0);
assert.equal(s.tokens.B.intercepts, 0);
assert.equal(s.tokens.B.decryptFails, 0);

await api(`/api/rooms/${code}/next`, { playerId: alice.playerId });
s = await state(code, bob.playerId);
assert.equal(s.phase, 'clue');
assert.equal(s.round, 2);
assert.equal(s.clueGiverName, 'Bob');

// Round 2: Bob clues word 3, Dave clues word 1; A intercepts again and wins
await api(`/api/rooms/${code}/clue`, { playerId: bob.playerId, target: 3, clue: 'mountain' });
await api(`/api/rooms/${code}/clue`, { playerId: dave.playerId, target: 1, clue: 'bridge' });
s = await state(code, bob.playerId);
assert.equal(s.phase, 'guess');
await api(`/api/rooms/${code}/guess`, { playerId: bob.playerId, own: 3, opp: 1 });
await api(`/api/rooms/${code}/guess`, { playerId: dave.playerId, own: 1, opp: 2 });
s = await state(code, bob.playerId);
assert.equal(s.phase, 'over');
assert.equal(s.winner, 'A');
assert.equal(s.tokens.A.intercepts, 2);
assert.equal(s.tokens.A.decryptFails, 0);

console.log('SMOKE PASS');
