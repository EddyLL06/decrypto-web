# Cipher Relay

Cipher Relay is an unofficial, browser-based adaptation of the team word-deduction mechanics popularized by Decrypto. Friends join a private room with only a username and five-character room code. There are no accounts and no database.

The interface, word bank, visual design, and copy are original. This project is not affiliated with or endorsed by Le Scorpion Masqué.

## Features

- 4–8 players split into two balanced teams; no spectators
- Player-selected, fixed Encryptor and Guesser roles
- Simultaneous clue writing for both teams
- Simultaneous shared team decoding and interception guesses
- Viewer-specific Socket.IO state so opponent keywords and secret codes stay server-side
- Reconnection to a disconnected seat from the same browser
- Optional host-configured clue and guess timers (30 seconds to 10 minutes)
- Complete scoring: first-round interception exception, Interceptions, Miscommunications, eight-round limit, points tiebreak, keyword tiebreak, and shared victory
- In-memory rooms with automatic cleanup after 30 minutes of total inactivity
- Responsive keyboard- and touch-friendly interface
- Railway Docker deployment and health check

## Local development

Requirements: Node.js 20–24 and npm.

```bash
npm install
npm run dev
```

Open `http://localhost:5173`. The Vite client proxies Socket.IO to the server on port 3001.

Useful commands:

```bash
npm test
npm run typecheck
npm run build
npm start
```

`npm start` serves the production client and Socket.IO server together. Build first, then open `http://localhost:3001`.

## Deploy to Railway

1. Push this repository to GitHub.
2. In Railway, choose **New Project → Deploy from GitHub repo** and select the repository.
3. Railway detects `railway.json` and builds the included Dockerfile.
4. In the service settings, generate a public domain.
5. Open the generated HTTPS URL. No environment variables or persistent volume are required.

Railway supplies `PORT` automatically. The server binds to `0.0.0.0` and exposes `/health` for deployment checks.

Run one replica only. Rooms live inside one Node process, so multiple replicas would split connected players across separate in-memory room maps unless a Socket.IO adapter and external shared state were added.

## How this version plays

Each team has exactly one fixed Encryptor and one or more Guessers. Four private keywords are numbered 1–4. Every round, each Encryptor receives a private three-digit code using three different digits and writes one clue for each digit. Both teams write at the same time; clues become public only after both Encryptors lock them.

Each team's Guessers then edit one live shared answer. They decode their own code and, starting in round 2, attempt to intercept the opponent's code. Either the Encryptor or a Guesser can submit the interception; the first valid submission is final. Both teams lock independently; nothing is revealed until both have finished.

- A wrong own-team code gives that team one Miscommunication.
- A correct opposing-team code gives that team one Interception.
- Two Interceptions win; two Miscommunications lose.
- The complete round is always scored before checking the result.
- After round 8 or a simultaneous/conflicting ending, Interceptions are worth +1 and Miscommunications −1.
- If points remain tied, each team names the opponent's four keywords. Most correct wins; an equal number shares the victory.

The built-in rule panel also summarizes clue restrictions: clues concern meaning, use public information, cannot reveal spelling/length/pronunciation/position, cannot contain a keyword or translation, and cannot be repeated during the same game. As in the physical game, people enforce semantic clue validity socially; the server cannot reliably judge meaning.

## Architecture and limitations

- `src/server/game.ts` is the authoritative pure in-memory game engine.
- `src/server/index.ts` owns rooms, reconnects, timers, and Socket.IO events.
- `src/client` is the React/Vite interface.
- `src/shared/types.ts` defines the privacy-filtered client state.
- `tests/game.test.ts` covers hidden information, round-one behavior, scoring, fixed roles, shared drafts, and timer expiry.

A reconnect token is stored in the browser and silently sent with the username and room code. A disconnected username cannot be taken from another browser that lacks that token. Clearing browser storage therefore gives up that seat. All rooms disappear on a Railway restart or redeploy, by design.
