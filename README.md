# Decrypto Web

A simple browser version of the party game **Decrypto**. No login, no database, no websockets — each room lives in the server's memory and clients sync with HTTP polling.

## How to play

1. Enter a name, then create a room or join one with its 5-character room code.
2. In the lobby, each player picks Team A or Team B. The host starts once both teams have at least 2 players.
3. Each team secretly picks 3 code words from a large word bank (or writes custom words).
4. Every round, one player per team (rotating) writes a clue for one of their team's words. Both clues are revealed only when both teams have submitted.
5. Both teams then guess simultaneously: which of their own words did their clue-giver mean, and which of the opponents' words did the opponents mean?
6. Two successful interceptions wins; two failed decryptions loses. A simultaneous double interception is a draw.

Timings: 90 seconds for clues, 75 seconds for guesses, 20 seconds to review results. Submissions are also accepted the moment both teams finish.

## Run locally

Requires Node.js 22 or newer. There are no dependencies.

```sh
npm start
```

Open http://localhost:3000.

## Word bank

The picker includes a curated starter list plus words filtered from the system word list (lowercase, 3–10 letters). Regenerate it with:

```sh
npm run words
```

Custom words are also allowed.

## Deploy on Railway

1. Push this repository to GitHub.
2. In the Railway dashboard: **New Project → Deploy from GitHub repo → select `decrypto-web`**.
3. `railway.json` already sets the start command (`node server.js`) and health check (`/health`). Railway will detect Node.
4. Set the service to **1 replica**. Game rooms are stored in memory only, so multiple instances would not share state, and a restart loses all active rooms.
5. Railway assigns a public URL automatically; you can add a custom domain in the service settings.

## Notes

- Room codes are short and there is no authentication — fine for friends, not a security boundary.
- Rooms are cleaned up after 10 minutes with no players or 24 hours of inactivity.
