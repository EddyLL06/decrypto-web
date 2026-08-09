import { useEffect, useMemo, useRef, useState } from "react";
import { io } from "socket.io-client";
import type {
  ActionResult,
  Code,
  GameSettings,
  PlayerRole,
  RoomView,
  TeamId,
} from "../shared/types";

const socket = io({ autoConnect: true });
const TEAM_IDS: TeamId[] = ["amber", "cyan"];
const TEAM_LABEL: Record<TeamId, string> = { amber: "Amber Signal", cyan: "Cyan Signal" };
type JoinResponse = ActionResult & { roomCode?: string };
type Session = { roomCode: string; username: string; reconnectToken: string };

export function App() {
  const [room, setRoom] = useState<RoomView | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [error, setError] = useState("");
  const [rulesOpen, setRulesOpen] = useState(false);
  const sessionRef = useRef<Session | null>(null);

  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  useEffect(() => {
    const onState = (next: RoomView) => {
      setRoom(next);
      setError("");
    };
    const onError = (message: string) => setError(message);
    const onConnect = () => {
      const saved = sessionRef.current;
      if (!saved) return;
      socket.emit("room:join", saved, (result: JoinResponse) => {
        if (!result.ok) setError(result.error ?? "Could not reconnect.");
      });
    };
    socket.on("room:state", onState);
    socket.on("room:error", onError);
    socket.on("connect", onConnect);

    const code = new URLSearchParams(window.location.search).get("room")?.toUpperCase();
    if (code) {
      const raw = localStorage.getItem(`cipher-relay:${code}`);
      if (raw) {
        try {
          const saved = JSON.parse(raw) as Session;
          sessionRef.current = saved;
          setSession(saved);
          socket.emit("room:join", saved, (result: JoinResponse) => {
            if (!result.ok) setError(result.error ?? "Could not reconnect.");
          });
        } catch {
          localStorage.removeItem(`cipher-relay:${code}`);
        }
      }
    }
    return () => {
      socket.off("room:state", onState);
      socket.off("room:error", onError);
      socket.off("connect", onConnect);
    };
  }, []);

  const enterRoom = (username: string, roomCode?: string) => {
    setError("");
    const event = roomCode ? "room:join" : "room:create";
    const normalizedCode = roomCode?.trim().toUpperCase();
    const stored = normalizedCode ? localStorage.getItem(`cipher-relay:${normalizedCode}`) : null;
    let reconnectToken: string | undefined;
    if (stored) {
      try {
        const saved = JSON.parse(stored) as Session;
        if (saved.username.toLocaleLowerCase() === username.trim().toLocaleLowerCase()) reconnectToken = saved.reconnectToken;
      } catch { /* ignore an invalid local session */ }
    }
    socket.emit(event, { username, roomCode: normalizedCode, reconnectToken }, (result: JoinResponse) => {
      if (!result.ok || !result.roomCode || !result.reconnectToken) {
        setError(result.error ?? "Could not enter the room.");
        return;
      }
      const next = { roomCode: result.roomCode, username: username.trim(), reconnectToken: result.reconnectToken };
      localStorage.setItem(`cipher-relay:${result.roomCode}`, JSON.stringify(next));
      window.history.replaceState({}, "", `?room=${result.roomCode}`);
      sessionRef.current = next;
      setSession(next);
    });
  };

  const leaveRoom = () => {
    socket.emit("room:leave");
    setRoom(null);
    setSession(null);
    sessionRef.current = null;
    setError("");
    window.history.replaceState({}, "", window.location.pathname);
  };

  return (
    <div className="app-shell">
      <div className="noise" aria-hidden="true" />
      {room ? (
        <GameRoom room={room} onLeave={leaveRoom} onError={setError} onRules={() => setRulesOpen(true)} />
      ) : (
        <Home onEnter={enterRoom} error={error} onRules={() => setRulesOpen(true)} />
      )}
      {error && room && <Toast message={error} onClose={() => setError("")} />}
      <RulesModal open={rulesOpen} onClose={() => setRulesOpen(false)} />
    </div>
  );
}

function Home({ onEnter, error, onRules }: { onEnter: (username: string, roomCode?: string) => void; error: string; onRules: () => void }) {
  const [username, setUsername] = useState("");
  const [roomCode, setRoomCode] = useState(new URLSearchParams(window.location.search).get("room") ?? "");
  const [mode, setMode] = useState<"join" | "create">(roomCode ? "join" : "create");

  return (
    <main className="home">
      <nav className="home-nav">
        <Brand />
        <button className="text-button" onClick={onRules}>How to play</button>
      </nav>
      <section className="hero">
        <div className="hero-copy">
          <p className="eyebrow">Two teams · One compromised frequency</p>
          <h1>Say enough.<br /><em>Reveal nothing.</em></h1>
          <p className="hero-lede">
            Send coded clues your team can decode before the other side learns your language.
            No account, no download—just a name and a room code.
          </p>
          <div className="feature-row" aria-label="Game features">
            <span>4–8 players</span><span>Live rooms</span><span>Private keywords</span>
          </div>
        </div>
        <div className="entry-card">
          <div className="tabs" role="tablist" aria-label="Room action">
            <button className={mode === "create" ? "active" : ""} onClick={() => setMode("create")}>Create room</button>
            <button className={mode === "join" ? "active" : ""} onClick={() => setMode("join")}>Join room</button>
          </div>
          <form onSubmit={(event) => { event.preventDefault(); onEnter(username, mode === "join" ? roomCode : undefined); }}>
            <label>
              Your call sign
              <input value={username} onChange={(event) => setUsername(event.target.value)} placeholder="e.g. Night Owl" minLength={2} maxLength={20} autoFocus autoComplete="nickname" />
            </label>
            {mode === "join" && (
              <label>
                Room code
                <input className="code-input" value={roomCode} onChange={(event) => setRoomCode(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 5))} placeholder="ABCDE" minLength={5} maxLength={5} autoComplete="off" />
              </label>
            )}
            {error && <p className="form-error" role="alert">{error}</p>}
            <button className="primary-button wide" disabled={username.trim().length < 2 || (mode === "join" && roomCode.length !== 5)}>
              {mode === "create" ? "Open a secure room" : "Tune into room"}<span aria-hidden="true">→</span>
            </button>
          </form>
          <p className="privacy-note">Rooms live only in memory and vanish after the server restarts.</p>
        </div>
      </section>
      <footer className="home-footer"><span>UNOFFICIAL ONLINE ADAPTATION</span><span>CIPHER RELAY / SIGNAL 01</span></footer>
    </main>
  );
}

function GameRoom({ room, onLeave, onError, onRules }: { room: RoomView; onLeave: () => void; onError: (message: string) => void; onRules: () => void }) {
  const act = (event: string, payload: unknown = {}, success?: () => void) => {
    socket.emit(event, payload, (result: ActionResult) => {
      if (!result.ok) onError(result.error ?? "That action could not be completed.");
      else success?.();
    });
  };
  const copyCode = async () => {
    await navigator.clipboard.writeText(room.roomCode).catch(() => undefined);
  };

  return (
    <main className={`room-page phase-${room.phase}`}>
      <header className="room-header">
        <Brand compact />
        <div className="room-code-block">
          <span>ROOM</span><button onClick={copyCode} title="Copy room code">{room.roomCode} <small>copy</small></button>
        </div>
        <div className="header-actions">
          <button className="text-button" onClick={onRules}>Rules</button>
          <button className="text-button danger" onClick={onLeave}>Leave</button>
        </div>
      </header>

      {room.phase !== "lobby" && <Scoreboard room={room} />}

      <section className="game-content">
        {room.phase === "lobby" && <Lobby room={room} act={act} />}
        {room.phase === "clue" && <CluePhase room={room} act={act} />}
        {room.phase === "guess" && <GuessPhase room={room} act={act} />}
        {room.phase === "reveal" && <RevealPhase room={room} act={act} />}
        {room.phase === "tiebreaker" && <Tiebreaker room={room} act={act} />}
        {room.phase === "finished" && <Finished room={room} />}
      </section>
    </main>
  );
}

function Lobby({ room, act }: { room: RoomView; act: (event: string, payload?: unknown) => void }) {
  const isHost = room.me.isHost;
  const seated = room.players.filter((player) => player.team).length;
  return (
    <div className="lobby-layout">
      <section className="lobby-intro">
        <p className="eyebrow">Briefing room · {room.players.length}/8 agents</p>
        <h2>Choose your frequency.</h2>
        <p>Each team needs one fixed Encryptor and at least one Guesser. Teams must be balanced before launch.</p>
        <div className="role-key">
          <div><b>Encryptor</b><span>Sees the secret code and writes clues every round.</span></div>
          <div><b>Guesser</b><span>Edits and locks the team’s shared guesses.</span></div>
        </div>
        {isHost && <TimerSettings settings={room.settings} onChange={(settings) => act("settings:update", settings)} />}
      </section>
      <section className="team-grid">
        {TEAM_IDS.map((team) => {
          const players = room.players.filter((player) => player.team === team);
          const encryptorTaken = players.some((player) => player.role === "encryptor" && player.id !== room.me.id);
          return (
            <article className={`team-lobby ${team}`} key={team}>
              <div className="team-title"><span className="signal-dot" />{TEAM_LABEL[team]}<small>{players.length} agents</small></div>
              <div className="seat-actions">
                <button className={room.me.team === team && room.me.role === "encryptor" ? "selected" : ""} disabled={encryptorTaken} onClick={() => act("player:seat", { team, role: "encryptor" satisfies PlayerRole })}>Encryptor</button>
                <button className={room.me.team === team && room.me.role === "guesser" ? "selected" : ""} onClick={() => act("player:seat", { team, role: "guesser" satisfies PlayerRole })}>Guesser</button>
              </div>
              <div className="player-list">
                {players.length ? players.map((player) => (
                  <div className={`player-row ${!player.connected ? "offline" : ""}`} key={player.id}>
                    <span className="avatar">{player.username.slice(0, 1).toUpperCase()}</span>
                    <span>{player.username}{player.id === room.me.id && <small> you</small>}</span>
                    <span className={`role-badge ${player.role}`}>{player.role}</span>
                    {player.isHost && <span title="Host">◆</span>}
                  </div>
                )) : <p className="empty-team">No agents tuned in yet.</p>}
              </div>
            </article>
          );
        })}
        <div className="launch-row">
          {isHost ? (
            <button className="primary-button" onClick={() => act("game:start")} disabled={room.players.length < 4 || seated !== room.players.length}>Launch transmission <span>→</span></button>
          ) : <p>Waiting for <b>{room.players.find((player) => player.isHost)?.username}</b> to launch the game.</p>}
        </div>
      </section>
    </div>
  );
}

function TimerSettings({ settings, onChange }: { settings: GameSettings; onChange: (settings: GameSettings) => void }) {
  return (
    <div className="timer-settings">
      <label className="toggle-row"><input type="checkbox" checked={settings.timerEnabled} onChange={(event) => onChange({ ...settings, timerEnabled: event.target.checked })} /><span className="toggle" />Use turn timers</label>
      {settings.timerEnabled && <div className="timer-fields">
        <label>Clues <select value={settings.clueSeconds} onChange={(event) => onChange({ ...settings, clueSeconds: Number(event.target.value) })}>{[60, 90, 120, 180, 300, 600].map((n) => <option key={n} value={n}>{formatDuration(n)}</option>)}</select></label>
        <label>Guesses <select value={settings.guessSeconds} onChange={(event) => onChange({ ...settings, guessSeconds: Number(event.target.value) })}>{[60, 90, 120, 180, 300, 600].map((n) => <option key={n} value={n}>{formatDuration(n)}</option>)}</select></label>
      </div>}
    </div>
  );
}

function Scoreboard({ room }: { room: RoomView }) {
  return (
    <div className="scoreboard">
      {TEAM_IDS.map((team) => <div className={`score-team ${team}`} key={team}>
        <span className="signal-dot" /><b>{TEAM_LABEL[team]}</b>
        <div><span title="Interceptions">▲ {room.teams[team].score.interceptions}/2</span><span title="Miscommunications">× {room.teams[team].score.miscommunications}/2</span></div>
      </div>)}
      <div className="round-stamp"><span>ROUND</span><strong>{String(room.round).padStart(2, "0")}</strong><small>/ 08</small></div>
    </div>
  );
}

function PhaseHeading({ eyebrow, title, description, room }: { eyebrow: string; title: string; description: string; room: RoomView }) {
  return <div className="phase-heading"><div><p className="eyebrow">{eyebrow}</p><h2>{title}</h2><p>{description}</p></div><Countdown deadline={room.deadline} /></div>;
}

function CluePhase({ room, act }: { room: RoomView; act: (event: string, payload?: unknown) => void }) {
  const team = room.me.team!;
  const [clues, setClues] = useState<[string, string, string]>(room.clueDraft ?? ["", "", ""]);
  useEffect(() => { if (room.clueDraft) setClues(room.clueDraft); }, [room.round]);
  const submitted = room.teams[team].clueSubmitted;
  const update = (index: number, value: string) => {
    const next = clues.map((clue, i) => i === index ? value : clue) as [string, string, string];
    setClues(next);
    socket.emit("clue:update", next);
  };

  return <div>
    <PhaseHeading eyebrow="Phase 01 · Encode simultaneously" title={room.me.role === "encryptor" ? "Build your transmission." : "The encryptors are writing."} description={room.me.role === "encryptor" ? "Give one public clue for each digit. Your teammates know the keywords; your opponents hear every clue." : "Study your keyword bank. Both teams’ clues will appear when both encryptors lock in."} room={room} />
    <div className="play-grid">
      <KeywordRack words={room.teams[team].keywords ?? []} />
      <section className="work-panel">
        {room.me.role === "encryptor" ? submitted ? <WaitingCard title="Transmission locked" body="Your clues are sealed. Waiting for the other encryptor." /> : <>
          <div className="secret-code"><span>YOUR SECRET CODE</span>{room.currentCode?.map((digit, index) => <b key={index}>{digit}</b>)}</div>
          <div className="clue-fields">{clues.map((clue, index) => <label key={index}><span>Clue {index + 1} <small>→ keyword {room.currentCode?.[index]}</small></span><input value={clue} maxLength={100} onChange={(event) => update(index, event.target.value)} placeholder={["A precise association", "A subtle connection", "A careful final hint"][index]} /></label>)}</div>
          <button className="primary-button wide" disabled={clues.some((clue) => !clue.trim())} onClick={() => act("clue:submit", clues)}>Lock all three clues <span>→</span></button>
        </> : <WaitingCard title="Maintain radio silence" body={`${room.teams.amber.clueSubmitted ? "Amber is ready." : "Amber is encoding…"} ${room.teams.cyan.clueSubmitted ? "Cyan is ready." : "Cyan is encoding…"}`} />}
      </section>
    </div>
    <History room={room} />
  </div>;
}

function GuessPhase({ room, act }: { room: RoomView; act: (event: string, payload?: unknown) => void }) {
  const team = room.me.team!;
  const [ownGuess, setOwnGuess] = useState<Code>(room.draft?.ownGuess ?? [0, 0, 0]);
  const [interceptGuess, setInterceptGuess] = useState<Code>([0, 0, 0]);
  useEffect(() => {
    if (room.draft) {
      setOwnGuess(room.draft.ownGuess);
    }
  }, [room.draft?.ownGuess.join("")]);
  const locked = room.teams[team].guessLocked;
  const interceptLocked = room.teams[team].interceptLocked;
  const current = room.rounds.at(-1)!;
  const broadcast = (own: Code) => socket.emit("guess:update", { ownGuess: own });
  return <div>
    <PhaseHeading eyebrow="Phase 02 · Decode simultaneously" title="Read between the signals." description={room.round === 1 ? "Decode your own encryptor’s clues. Interceptions begin next round." : "Decode your own clues and intercept the opposing code. Your Encryptor or any Guesser can lock the interception first."} room={room} />
    <div className="clue-broadcasts">{TEAM_IDS.map((id) => <ClueCard key={id} team={id} clues={current.teams[id].clues ?? ["", "", ""]} />)}</div>
    <div className="play-grid compact">
      <KeywordRack words={room.teams[team].keywords ?? []} />
      <section className="work-panel">
        {locked ? <WaitingCard title="Answers locked" body="Your team is committed. The reveal begins when the other team locks in." /> : room.me.role === "encryptor" ? room.round === 1 ? <WaitingCard title="No reactions" body="Your guessers are discussing the shared answer. Interceptions begin next round." /> : interceptLocked ? <WaitingCard title="Interception locked" body={`Your team submitted ${formatCode(room.draft?.interceptGuess ?? [0, 0, 0])}. Waiting for your guessers to lock the team code.`} /> : <InterceptPicker team={team} value={interceptGuess} onChange={setInterceptGuess} onSubmit={() => act("intercept:submit", interceptGuess)} /> : <>
          <CodePicker label={`Decode ${TEAM_LABEL[team]}`} hint="Match your encryptor’s clues" value={ownGuess} onChange={(next) => { setOwnGuess(next); broadcast(next); }} />
          {room.round > 1 && (interceptLocked ? <p className="shared-note"><span>●</span> Interception locked at {formatCode(room.draft?.interceptGuess ?? [0, 0, 0])} by the first teammate to submit.</p> : <InterceptPicker team={team} value={interceptGuess} onChange={setInterceptGuess} onSubmit={() => act("intercept:submit", interceptGuess)} />)}
          <p className="shared-note"><span>●</span> Live shared answer — every guesser on your team can edit it.</p>
          <button className="primary-button wide" disabled={!validCode(ownGuess) || (room.round > 1 && !interceptLocked && !validCode(interceptGuess))} onClick={() => act("guess:lock", { ownGuess, interceptGuess })}>{room.round > 1 && !interceptLocked ? "Lock team answers" : "Lock team code"} <span>→</span></button>
        </>}
      </section>
    </div>
    <History room={room} />
  </div>;
}

function RevealPhase({ room, act }: { room: RoomView; act: (event: string, payload?: unknown) => void }) {
  const round = room.rounds.at(-1)!;
  return <div>
    <PhaseHeading eyebrow="Transmission resolved" title="The codes are exposed." description="Record the pattern. Every old clue can help you intercept the next signal." room={room} />
    <RoundReveal round={round} />
    <div className="continue-row">{room.me.isHost ? <button className="primary-button" onClick={() => act("game:next-round")}>Begin round {room.round + 1} <span>→</span></button> : <p>Waiting for the host to begin the next round.</p>}</div>
    <History room={room} excludeCurrent />
  </div>;
}

function Tiebreaker({ room, act }: { room: RoomView; act: (event: string, payload?: unknown) => void }) {
  const team = room.me.team!;
  const [words, setWords] = useState<[string, string, string, string]>(room.draft?.tiebreakerWords ?? ["", "", "", ""]);
  const locked = room.teams[team].tiebreakerLocked;
  return <div>
    <PhaseHeading eyebrow="Final protocol · Keyword tiebreaker" title="Name their four keywords." description="The token score is tied. Each team gets one final attempt to identify the opposing keyword bank." room={room} />
    <div className="play-grid"><KeywordRack words={room.teams[team].keywords ?? []} /><section className="work-panel">
      {room.me.role === "encryptor" ? <WaitingCard title="Guessers only" body="Your teammates are preparing the final shared answer." /> : locked ? <WaitingCard title="Final answer locked" body="Waiting for the opposing team." /> : <>
        <div className="tiebreaker-fields">{words.map((word, index) => <label key={index}>Enemy keyword {index + 1}<input value={word} maxLength={40} onChange={(event) => { const next = words.map((v, i) => i === index ? event.target.value : v) as typeof words; setWords(next); socket.emit("tiebreaker:update", next); }} /></label>)}</div>
        <button className="primary-button wide" disabled={words.some((word) => !word.trim())} onClick={() => act("tiebreaker:submit", words)}>Lock final words <span>→</span></button>
      </>}
    </section></div>
    <History room={room} />
  </div>;
}

function Finished({ room }: { room: RoomView }) {
  const winner = room.outcome?.winner;
  const title = winner ? `${TEAM_LABEL[winner]} wins.` : "Shared victory.";
  const reason: Record<string, string> = {
    interceptions: "Two successful interceptions broke the opposing signal.",
    miscommunications: "Two opposing miscommunications ended the transmission.",
    points: "The tiebreak score—interceptions minus miscommunications—decided the game.",
    "keyword-tiebreaker": "The final keyword identification decided the game.",
    "shared-victory": "The final keyword guesses were still tied. Both teams share the victory.",
  };
  return <div>
    <section className={`victory-card ${winner ?? "shared"}`}><p className="eyebrow">Mission complete · {room.round} rounds</p><h2>{title}</h2><p>{reason[room.outcome?.reason ?? "shared-victory"]}</p><div className="final-points">{TEAM_IDS.map((team) => <div key={team}><span>{TEAM_LABEL[team]}</span><strong>{room.outcome?.points[team] ?? 0}</strong><small>token points</small>{room.outcome?.keywordHits && <small>{room.outcome.keywordHits[team]} keyword hits</small>}</div>)}</div></section>
    <RoundReveal round={room.rounds.at(-1)!} />
    <History room={room} excludeCurrent />
  </div>;
}

function KeywordRack({ words }: { words: string[] }) {
  return <aside className="keyword-rack"><div className="panel-label">YOUR KEYWORD BANK <span>PRIVATE</span></div><div className="keywords">{words.map((word, index) => <div key={word}><span>0{index + 1}</span><strong>{word}</strong></div>)}</div><p>Only your team can see these words.</p></aside>;
}

function ClueCard({ team, clues }: { team: TeamId; clues: [string, string, string] }) {
  return <article className={`clue-card ${team}`}><div><span className="signal-dot" />{TEAM_LABEL[team]}</div><ol>{clues.map((clue, index) => <li key={index}><span>0{index + 1}</span>{clue}</li>)}</ol></article>;
}

function CodePicker({ label, hint, value, onChange }: { label: string; hint: string; value: Code; onChange: (value: Code) => void }) {
  return <fieldset className="code-picker"><legend>{label}<small>{hint}</small></legend><div>{value.map((digit, index) => <select aria-label={`${label}, digit ${index + 1}`} key={index} value={digit || ""} onChange={(event) => onChange(value.map((v, i) => i === index ? Number(event.target.value) : v) as Code)}><option value="">—</option>{[1, 2, 3, 4].map((number) => <option key={number} value={number}>{number}</option>)}</select>)}</div>{value.some(Boolean) && !validCode(value) && <p>Use three different digits.</p>}</fieldset>;
}

function InterceptPicker({ team, value, onChange, onSubmit }: { team: TeamId; value: Code; onChange: (value: Code) => void; onSubmit: () => void }) {
  const enemy = team === "amber" ? "cyan" : "amber";
  return <div className="intercept-picker"><CodePicker label={`Intercept ${TEAM_LABEL[enemy]}`} hint="First submitted answer is used" value={value} onChange={onChange} /><button className="primary-button wide" disabled={!validCode(value)} onClick={onSubmit}>Submit interception <span>→</span></button><p className="shared-note"><span>●</span> Your Encryptor and Guessers can submit. The first valid interception is final.</p></div>;
}

function RoundReveal({ round }: { round: RoomView["rounds"][number] }) {
  return <div className="reveal-grid">{TEAM_IDS.map((team) => { const data = round.teams[team]; const enemy = team === "amber" ? "cyan" : "amber"; const enemyIntercept = round.teams[enemy].interceptGuess; return <article className={`reveal-card ${team}`} key={team}><header><span className="signal-dot" /><h3>{TEAM_LABEL[team]}</h3><div className="revealed-code">{data.code?.map((digit, i) => <b key={i}>{digit}</b>)}</div></header><ol>{data.clues?.map((clue, index) => <li key={index}><span>{String(index + 1).padStart(2, "0")}</span><b>{clue}</b><small>→ {data.code?.[index]}</small></li>)}</ol><div className="result-lines"><p className={data.ownCorrect ? "success" : "failure"}>Own guess {formatCode(data.ownGuess)} · {data.ownCorrect ? "decoded" : "miscommunication"}</p>{data.intercepted !== null && <p className={round.teams[enemy].intercepted ? "failure" : "neutral"}>Enemy guessed {formatCode(enemyIntercept)} · {round.teams[enemy].intercepted ? "intercepted" : "missed"}</p>}</div></article>; })}</div>;
}

function History({ room, excludeCurrent = false }: { room: RoomView; excludeCurrent?: boolean }) {
  const history = room.rounds.filter((round) => round.teams.amber.code && (!excludeCurrent || round.number !== room.round)).slice().reverse();
  if (!history.length) return null;
  return <section className="history"><div className="section-title"><span>DECODED ARCHIVE</span><small>Public clue history, indexed by number</small></div><div className="history-table-wrap"><table className="history-table"><thead><tr><th scope="col">ROUND</th><th scope="col">TEAM</th>{[1, 2, 3, 4].map((digit) => <th scope="col" key={digit}>{digit}</th>)}</tr></thead><tbody>{history.flatMap((round) => TEAM_IDS.map((team, teamIndex) => { const data = round.teams[team]; return <tr key={`${round.number}-${team}`} className={team}>{teamIndex === 0 && <th scope="rowgroup" rowSpan={2}>R{String(round.number).padStart(2, "0")}</th>}<th scope="row">{TEAM_LABEL[team]}</th>{[1, 2, 3, 4].map((digit) => { const clueIndex = data.code?.indexOf(digit) ?? -1; return <td key={digit}>{clueIndex >= 0 ? data.clues?.[clueIndex] : <span aria-label={`No clue for ${digit}`}>—</span>}</td>; })}</tr>; }))}</tbody></table></div></section>;
}

function WaitingCard({ title, body }: { title: string; body: string }) {
  return <div className="waiting-card"><div className="radar" aria-hidden="true"><span /></div><h3>{title}</h3><p>{body}</p></div>;
}

function Countdown({ deadline }: { deadline: number | null }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!deadline) return;
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [deadline]);
  if (!deadline) return <div className="timer-display off"><span>NO TIMER</span><b>∞</b></div>;
  const seconds = Math.max(0, Math.ceil((deadline - now) / 1000));
  return <div className={`timer-display ${seconds <= 15 ? "urgent" : ""}`}><span>TIME LEFT</span><b>{String(Math.floor(seconds / 60)).padStart(2, "0")}:{String(seconds % 60).padStart(2, "0")}</b></div>;
}

function RulesModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (open) ref.current?.showModal(); else ref.current?.close(); }, [open]);
  return <dialog ref={ref} onClose={onClose} className="rules-modal"><button className="modal-close" onClick={onClose} aria-label="Close rules">×</button><p className="eyebrow">Field manual</p><h2>How to play Cipher Relay</h2><div className="rules-copy">
    <section><b>01</b><div><h3>Know your role</h3><p>Each team has four private keywords numbered 1–4. Its fixed Encryptor sees a secret three-digit code; the Guessers never do. Each code uses three different digits.</p></div></section>
    <section><b>02</b><div><h3>Encode together</h3><p>Both Encryptors simultaneously write three clues in code order. When both lock in, every clue becomes public. A clue must concern a keyword’s meaning—not its spelling, length, pronunciation, position, translation, or private information. Never use a keyword itself, and never repeat a clue during the game.</p></div></section>
    <section><b>03</b><div><h3>Decode and intercept</h3><p>Both teams simultaneously submit a shared guess for their own code and, from round 2 onward, an interception guess for the opponent’s code. Any Guesser can edit the shared code; the Encryptor or a Guesser may submit an interception, and the first valid submission is final. Wrongly decoding your own code earns one Miscommunication; correctly guessing the opponent’s earns one Interception.</p></div></section>
    <section><b>04</b><div><h3>Win the signal war</h3><p>Two Interceptions win. Two Miscommunications lose. Finish and score the entire round even if both sides cross a threshold. A game lasts at most eight rounds.</p></div></section>
    <section><b>05</b><div><h3>Break a tie</h3><p>If outcomes conflict, both teams hit a threshold together, or round 8 ends without a winner, each Interception is +1 and each Miscommunication is −1. If still tied, teams name the opponent’s four keywords; most correct wins. If that is also tied, victory is shared.</p></div></section>
  </div><p className="rules-note">This is an unofficial adaptation with original words and artwork. It is not affiliated with the tabletop game’s publisher.</p></dialog>;
}

function Brand({ compact = false }: { compact?: boolean }) {
  return <div className={`brand ${compact ? "compact" : ""}`}><span className="brand-mark"><i /><i /><i /></span><span><b>CIPHER</b><em>RELAY</em></span></div>;
}

function Toast({ message, onClose }: { message: string; onClose: () => void }) {
  return <div className="toast" role="alert"><span>!</span><p>{message}</p><button onClick={onClose} aria-label="Dismiss">×</button></div>;
}

function validCode(code: Code): boolean { return code.every((digit) => digit >= 1 && digit <= 4) && new Set(code).size === 3; }
function formatCode(code: Code | null): string { return code?.every(Boolean) ? code.join("–") : "—"; }
function formatDuration(seconds: number): string { return seconds < 60 ? `${seconds}s` : `${seconds / 60} min`; }
