import { randomBytes } from "node:crypto";
import {
  type Code,
  type DraftView,
  type GameOutcome,
  type GamePhase,
  type GameSettings,
  type PlayerRole,
  type PlayerView,
  type RoomView,
  TEAM_IDS,
  type TeamId,
} from "../shared/types.js";
import { WORDS } from "./words.js";

const TEAM_NAMES: Record<TeamId, string> = { amber: "Amber Signal", cyan: "Cyan Signal" };
const otherTeam = (team: TeamId): TeamId => (team === "amber" ? "cyan" : "amber");
const freshCode = (random: () => number): Code => {
  const digits = shuffle([1, 2, 3, 4], random);
  return [digits[0], digits[1], digits[2]];
};
const sameCode = (a: Code, b: Code) => a.every((digit, index) => digit === b[index]);
const emptyCode = (): Code => [0, 0, 0];
const defaultDraft = (): DraftInternal => ({
  ownGuess: emptyCode(),
  interceptGuess: emptyCode(),
  tiebreakerWords: ["", "", "", ""],
});

interface PlayerInternal {
  id: string;
  username: string;
  reconnectToken: string;
  socketId: string;
  team: TeamId | null;
  role: PlayerRole | null;
  connected: boolean;
  joinedAt: number;
}

interface DraftInternal extends DraftView {}

interface RoundTeamInternal {
  code: Code;
  clueDraft: [string, string, string];
  clues: [string, string, string] | null;
  ownGuess: Code | null;
  interceptGuess: Code | null;
  locked: boolean;
  ownCorrect: boolean | null;
  intercepted: boolean | null;
}

interface RoundInternal {
  number: number;
  teams: Record<TeamId, RoundTeamInternal>;
}

export class GameError extends Error {}

export class GameRoom {
  readonly code: string;
  phase: GamePhase = "lobby";
  round = 0;
  hostId: string;
  settings: GameSettings = { timerEnabled: false, clueSeconds: 120, guessSeconds: 120 };
  deadline: number | null = null;
  outcome: GameOutcome | null = null;
  readonly players = new Map<string, PlayerInternal>();
  readonly scores: Record<TeamId, { interceptions: number; miscommunications: number }> = {
    amber: { interceptions: 0, miscommunications: 0 },
    cyan: { interceptions: 0, miscommunications: 0 },
  };
  readonly keywords: Record<TeamId, string[]> = { amber: [], cyan: [] };
  readonly drafts: Record<TeamId, DraftInternal> = { amber: defaultDraft(), cyan: defaultDraft() };
  readonly tiebreakerLocked: Record<TeamId, boolean> = { amber: false, cyan: false };
  readonly rounds: RoundInternal[] = [];

  constructor(
    code: string,
    host: { username: string; socketId: string },
    private readonly random: () => number = Math.random,
    private readonly now: () => number = Date.now,
  ) {
    this.code = code;
    const player = this.createPlayer(host.username, host.socketId);
    this.players.set(player.id, player);
    this.hostId = player.id;
  }

  private createPlayer(username: string, socketId: string): PlayerInternal {
    return {
      id: randomBytes(8).toString("hex"),
      reconnectToken: randomBytes(18).toString("base64url"),
      username: cleanUsername(username),
      socketId,
      team: null,
      role: null,
      connected: true,
      joinedAt: this.now(),
    };
  }

  get host(): PlayerInternal {
    return this.requirePlayer(this.hostId);
  }

  get currentRound(): RoundInternal {
    const current = this.rounds.at(-1);
    if (!current) throw new GameError("The game has not started yet.");
    return current;
  }

  addOrReconnect(usernameInput: string, socketId: string, reconnectToken?: string): PlayerInternal {
    const username = cleanUsername(usernameInput);
    const named = [...this.players.values()].find(
      (player) => player.username.toLocaleLowerCase() === username.toLocaleLowerCase(),
    );
    if (named) {
      if (named.connected) throw new GameError("That username is already in this room.");
      if (reconnectToken !== named.reconnectToken) {
        throw new GameError("This seat belongs to another browser.");
      }
      named.socketId = socketId;
      named.connected = true;
      return named;
    }
    if (this.phase !== "lobby") throw new GameError("The game has already started.");
    if (this.players.size >= 8) throw new GameError("This room is full.");
    const player = this.createPlayer(username, socketId);
    this.players.set(player.id, player);
    return player;
  }

  chooseSeat(playerId: string, team: TeamId, role: PlayerRole): void {
    if (this.phase !== "lobby") throw new GameError("Teams are locked after the game starts.");
    const player = this.requirePlayer(playerId);
    if (!TEAM_IDS.includes(team)) throw new GameError("Choose a valid team.");
    if (role === "encryptor") {
      const occupied = [...this.players.values()].find(
        (candidate) => candidate.id !== playerId && candidate.team === team && candidate.role === "encryptor",
      );
      if (occupied) throw new GameError(`${TEAM_NAMES[team]} already has an encryptor.`);
    }
    player.team = team;
    player.role = role;
  }

  updateSettings(playerId: string, settings: GameSettings): void {
    this.requireHost(playerId);
    if (this.phase !== "lobby") throw new GameError("Timer settings are locked after the game starts.");
    this.settings = {
      timerEnabled: Boolean(settings.timerEnabled),
      clueSeconds: clampSeconds(settings.clueSeconds),
      guessSeconds: clampSeconds(settings.guessSeconds),
    };
  }

  start(playerId: string): void {
    this.requireHost(playerId);
    if (this.phase !== "lobby") throw new GameError("The game has already started.");
    const players = [...this.players.values()];
    if (players.length < 4) throw new GameError("At least 4 players are required.");
    if (players.some((player) => !player.team || !player.role)) {
      throw new GameError("Every player must choose a team and role.");
    }
    const counts = TEAM_IDS.map((team) => players.filter((player) => player.team === team).length);
    if (counts.some((count) => count < 2) || Math.abs(counts[0] - counts[1]) > 1) {
      throw new GameError("Teams must be balanced, with at least 2 players on each side.");
    }
    for (const team of TEAM_IDS) {
      const members = players.filter((player) => player.team === team);
      if (members.filter((player) => player.role === "encryptor").length !== 1) {
        throw new GameError(`${TEAM_NAMES[team]} needs exactly one encryptor.`);
      }
      if (!members.some((player) => player.role === "guesser")) {
        throw new GameError(`${TEAM_NAMES[team]} needs at least one guesser.`);
      }
    }
    const words = shuffle([...WORDS], this.random).slice(0, 8);
    this.keywords.amber = words.slice(0, 4);
    this.keywords.cyan = words.slice(4, 8);
    this.beginRound();
  }

  updateClues(playerId: string, clues: string[]): void {
    const { team } = this.requireEncryptor(playerId);
    if (this.phase !== "clue") throw new GameError("Clue entry is closed.");
    const values = normalizeClues(clues, true);
    this.currentRound.teams[team].clueDraft = values;
  }

  submitClues(playerId: string, clues: string[]): void {
    const { team } = this.requireEncryptor(playerId);
    if (this.phase !== "clue") throw new GameError("Clue entry is closed.");
    const current = this.currentRound.teams[team];
    if (current.clues) throw new GameError("Your clues are already locked.");
    current.clues = normalizeClues(clues, false);
    current.clueDraft = current.clues;
    if (TEAM_IDS.every((id) => this.currentRound.teams[id].clues)) this.beginGuessing();
  }

  updateGuess(playerId: string, ownGuess: Code): void {
    const { team } = this.requireGuesser(playerId);
    if (this.phase !== "guess") throw new GameError("Guessing is not open.");
    if (this.currentRound.teams[team].locked) throw new GameError("Your team has locked its answer.");
    this.drafts[team].ownGuess = validateDraftCode(ownGuess);
  }

  submitIntercept(playerId: string, interceptGuess: Code): void {
    const { team } = this.requireTeamMember(playerId);
    if (this.phase !== "guess") throw new GameError("Guessing is not open.");
    if (this.round === 1) throw new GameError("Interceptions begin in round two.");
    const current = this.currentRound.teams[team];
    if (current.interceptGuess) throw new GameError("Your team has already submitted an interception.");
    current.interceptGuess = validateCode(interceptGuess, true);
    this.drafts[team].interceptGuess = current.interceptGuess;
  }

  lockGuess(playerId: string, ownGuess: Code, interceptGuess: Code): void {
    const { team } = this.requireGuesser(playerId);
    if (this.phase !== "guess") throw new GameError("Guessing is not open.");
    const current = this.currentRound.teams[team];
    if (current.locked) throw new GameError("Your team has already locked its answer.");
    current.ownGuess = validateCode(ownGuess, true);
    if (this.round > 1 && !current.interceptGuess) {
      current.interceptGuess = validateCode(interceptGuess, true);
      this.drafts[team].interceptGuess = current.interceptGuess;
    }
    current.locked = true;
    this.drafts[team].ownGuess = current.ownGuess;
    if (TEAM_IDS.every((id) => this.currentRound.teams[id].locked)) this.resolveRound();
  }

  nextRound(playerId: string): void {
    this.requireHost(playerId);
    if (this.phase !== "reveal") throw new GameError("The next round is not ready yet.");
    this.beginRound();
  }

  updateTiebreaker(playerId: string, words: string[]): void {
    const { team } = this.requireGuesser(playerId);
    if (this.phase !== "tiebreaker") throw new GameError("The keyword tiebreaker is not active.");
    if (this.tiebreakerLocked[team]) throw new GameError("Your team has locked its keyword guesses.");
    this.drafts[team].tiebreakerWords = normalizeTiebreaker(words, true);
  }

  submitTiebreaker(playerId: string, words: string[]): void {
    const { team } = this.requireGuesser(playerId);
    if (this.phase !== "tiebreaker") throw new GameError("The keyword tiebreaker is not active.");
    this.drafts[team].tiebreakerWords = normalizeTiebreaker(words, false);
    this.tiebreakerLocked[team] = true;
    if (TEAM_IDS.every((id) => this.tiebreakerLocked[id])) this.resolveTiebreaker();
  }

  expirePhase(): void {
    if (!this.settings.timerEnabled || !this.deadline || this.now() < this.deadline) return;
    if (this.phase === "clue") {
      for (const team of TEAM_IDS) {
        const current = this.currentRound.teams[team];
        if (!current.clues) {
          current.clues = current.clueDraft.map((clue) => clue.trim() || "[no clue]") as [string, string, string];
        }
      }
      this.beginGuessing();
      return;
    }
    if (this.phase === "guess") {
      for (const team of TEAM_IDS) {
        const current = this.currentRound.teams[team];
        if (!current.locked) {
          current.ownGuess = isValidCode(this.drafts[team].ownGuess) ? this.drafts[team].ownGuess : emptyCode();
          current.interceptGuess =
            this.round === 1
              ? null
              : current.interceptGuess ?? emptyCode();
          current.locked = true;
        }
      }
      this.resolveRound();
    }
  }

  disconnect(playerId: string): void {
    const player = this.players.get(playerId);
    if (!player) return;
    player.connected = false;
    if (player.id === this.hostId) {
      const successor = [...this.players.values()]
        .filter((candidate) => candidate.connected)
        .sort((a, b) => a.joinedAt - b.joinedAt)[0];
      if (successor) this.hostId = successor.id;
    }
  }

  removeLobbyPlayer(playerId: string): void {
    if (this.phase !== "lobby") return this.disconnect(playerId);
    this.players.delete(playerId);
    if (playerId === this.hostId && this.players.size) {
      this.hostId = [...this.players.values()].sort((a, b) => a.joinedAt - b.joinedAt)[0].id;
    }
  }

  getView(playerId: string): RoomView {
    const viewer = this.requirePlayer(playerId);
    const me = this.playerView(viewer);
    const viewerTeam = viewer.team;
    const current = this.rounds.at(-1);
    const revealCurrent = this.phase === "reveal" || this.phase === "tiebreaker" || this.phase === "finished";
    return {
      roomCode: this.code,
      phase: this.phase,
      round: this.round,
      hostId: this.hostId,
      me,
      players: [...this.players.values()].map((player) => this.playerView(player)),
      teams: Object.fromEntries(
        TEAM_IDS.map((team) => [
          team,
          {
            id: team,
            name: TEAM_NAMES[team],
            score: { ...this.scores[team] },
            keywords: viewerTeam === team && this.phase !== "lobby" ? [...this.keywords[team]] : null,
            clueSubmitted: Boolean(current?.teams[team].clues),
            guessLocked: Boolean(current?.teams[team].locked),
            interceptLocked: Boolean(current?.teams[team].interceptGuess),
            tiebreakerLocked: this.tiebreakerLocked[team],
          },
        ]),
      ) as RoomView["teams"],
      settings: { ...this.settings },
      deadline: this.deadline,
      currentCode:
        viewer.role === "encryptor" && viewerTeam && this.phase === "clue" ? [...this.currentRound.teams[viewerTeam].code] as Code : null,
      clueDraft:
        viewer.role === "encryptor" && viewerTeam && this.phase === "clue"
          ? [...this.currentRound.teams[viewerTeam].clueDraft] as [string, string, string]
          : null,
      draft:
        viewerTeam && (
          (viewer.role === "guesser" && (this.phase === "guess" || this.phase === "tiebreaker"))
          || (viewer.role === "encryptor" && this.phase === "guess")
        )
          ? structuredClone(this.drafts[viewerTeam])
          : null,
      rounds: this.rounds.map((entry, index) => ({
        number: entry.number,
        teams: Object.fromEntries(
          TEAM_IDS.map((team) => {
            const data = entry.teams[team];
            const isCurrent = index === this.rounds.length - 1;
            const cluesVisible = !isCurrent || this.phase !== "clue";
            const answersVisible = !isCurrent || revealCurrent;
            return [team, {
              clues: cluesVisible && data.clues ? [...data.clues] : null,
              code: answersVisible ? [...data.code] : null,
              ownGuess: answersVisible && data.ownGuess ? [...data.ownGuess] : null,
              interceptGuess: answersVisible && data.interceptGuess ? [...data.interceptGuess] : null,
              ownCorrect: answersVisible ? data.ownCorrect : null,
              intercepted: answersVisible ? data.intercepted : null,
            }];
          }),
        ) as RoomView["rounds"][number]["teams"],
      })),
      outcome: this.outcome ? structuredClone(this.outcome) : null,
    };
  }

  private beginRound(): void {
    this.round += 1;
    this.phase = "clue";
    this.deadline = this.settings.timerEnabled ? this.now() + this.settings.clueSeconds * 1000 : null;
    for (const team of TEAM_IDS) this.drafts[team] = defaultDraft();
    const makeTeam = (): RoundTeamInternal => ({
      code: freshCode(this.random),
      clueDraft: ["", "", ""],
      clues: null,
      ownGuess: null,
      interceptGuess: null,
      locked: false,
      ownCorrect: null,
      intercepted: null,
    });
    this.rounds.push({ number: this.round, teams: { amber: makeTeam(), cyan: makeTeam() } });
  }

  private beginGuessing(): void {
    this.phase = "guess";
    this.deadline = this.settings.timerEnabled ? this.now() + this.settings.guessSeconds * 1000 : null;
  }

  private resolveRound(): void {
    for (const team of TEAM_IDS) {
      const data = this.currentRound.teams[team];
      data.ownCorrect = Boolean(data.ownGuess && sameCode(data.ownGuess, data.code));
      if (!data.ownCorrect) this.scores[team].miscommunications += 1;
      data.intercepted =
        this.round === 1
          ? null
          : Boolean(data.interceptGuess && sameCode(data.interceptGuess, this.currentRound.teams[otherTeam(team)].code));
      if (data.intercepted) this.scores[team].interceptions += 1;
    }
    this.deadline = null;
    const amberWins = this.scores.amber.interceptions >= 2 || this.scores.cyan.miscommunications >= 2;
    const cyanWins = this.scores.cyan.interceptions >= 2 || this.scores.amber.miscommunications >= 2;
    if (!amberWins && !cyanWins && this.round < 8) {
      this.phase = "reveal";
      return;
    }
    if (amberWins !== cyanWins) {
      const winner: TeamId = amberWins ? "amber" : "cyan";
      const reason = this.scores[winner].interceptions >= 2 ? "interceptions" : "miscommunications";
      this.finish(winner, reason);
      return;
    }
    this.resolvePointsOrTiebreaker();
  }

  private resolvePointsOrTiebreaker(): void {
    const points = {
      amber: this.scores.amber.interceptions - this.scores.amber.miscommunications,
      cyan: this.scores.cyan.interceptions - this.scores.cyan.miscommunications,
    };
    if (points.amber !== points.cyan) {
      this.finish(points.amber > points.cyan ? "amber" : "cyan", "points");
      return;
    }
    this.phase = "tiebreaker";
  }

  private resolveTiebreaker(): void {
    const hits = Object.fromEntries(
      TEAM_IDS.map((team) => {
        const targets = new Set(this.keywords[otherTeam(team)].map(normalizeWord));
        const guesses = new Set(this.drafts[team].tiebreakerWords.map(normalizeWord));
        return [team, [...guesses].filter((word) => targets.has(word)).length];
      }),
    ) as Record<TeamId, number>;
    if (hits.amber === hits.cyan) {
      this.finish(null, "shared-victory", hits);
    } else {
      this.finish(hits.amber > hits.cyan ? "amber" : "cyan", "keyword-tiebreaker", hits);
    }
  }

  private finish(winner: TeamId | null, reason: GameOutcome["reason"], keywordHits?: Record<TeamId, number>): void {
    this.phase = "finished";
    this.deadline = null;
    this.outcome = {
      winner,
      reason,
      points: {
        amber: this.scores.amber.interceptions - this.scores.amber.miscommunications,
        cyan: this.scores.cyan.interceptions - this.scores.cyan.miscommunications,
      },
      ...(keywordHits ? { keywordHits } : {}),
    };
  }

  private requirePlayer(playerId: string): PlayerInternal {
    const player = this.players.get(playerId);
    if (!player) throw new GameError("Player not found.");
    return player;
  }

  private requireHost(playerId: string): PlayerInternal {
    if (playerId !== this.hostId) throw new GameError("Only the host can do that.");
    return this.requirePlayer(playerId);
  }

  private requireEncryptor(playerId: string): PlayerInternal & { team: TeamId } {
    const player = this.requirePlayer(playerId);
    if (!player.team || player.role !== "encryptor") throw new GameError("Only your team’s encryptor can do that.");
    return player as PlayerInternal & { team: TeamId };
  }

  private requireGuesser(playerId: string): PlayerInternal & { team: TeamId } {
    const player = this.requirePlayer(playerId);
    if (!player.team || player.role !== "guesser") throw new GameError("Only a guesser can edit the shared answer.");
    return player as PlayerInternal & { team: TeamId };
  }

  private requireTeamMember(playerId: string): PlayerInternal & { team: TeamId } {
    const player = this.requirePlayer(playerId);
    if (!player.team || !player.role) throw new GameError("Choose a team before guessing.");
    return player as PlayerInternal & { team: TeamId };
  }

  private playerView(player: PlayerInternal): PlayerView {
    return {
      id: player.id,
      username: player.username,
      team: player.team,
      role: player.role,
      connected: player.connected,
      isHost: player.id === this.hostId,
    };
  }
}

function cleanUsername(input: string): string {
  const value = String(input ?? "").trim().replace(/\s+/g, " ");
  if (value.length < 2 || value.length > 20) throw new GameError("Username must be 2–20 characters.");
  if (!/^[\p{L}\p{N} _.-]+$/u.test(value)) throw new GameError("Username contains unsupported characters.");
  return value;
}

function clampSeconds(input: number): number {
  if (!Number.isFinite(input)) return 120;
  return Math.max(30, Math.min(600, Math.round(input)));
}

function normalizeClues(input: string[], allowEmpty: boolean): [string, string, string] {
  if (!Array.isArray(input) || input.length !== 3) throw new GameError("Enter exactly three clues.");
  const values = input.map((value) => String(value ?? "").trim().slice(0, 100)) as [string, string, string];
  if (!allowEmpty && values.some((value) => !value)) throw new GameError("All three clues are required.");
  return values;
}

function isValidCode(input: Code): boolean {
  return Array.isArray(input) && input.length === 3 && input.every((value) => Number.isInteger(value) && value >= 1 && value <= 4) && new Set(input).size === 3;
}

function validateCode(input: Code, required: boolean): Code {
  const values = [Number(input?.[0]), Number(input?.[1]), Number(input?.[2])] as Code;
  if (isValidCode(values)) return values;
  if (!required && values.every((value) => value === 0)) return emptyCode();
  throw new GameError("A code needs three different digits from 1 to 4.");
}

function validateDraftCode(input: Code): Code {
  const values = [Number(input?.[0]), Number(input?.[1]), Number(input?.[2])] as Code;
  if (values.every((value) => Number.isInteger(value) && value >= 0 && value <= 4)) return values;
  throw new GameError("Draft code digits must be between 1 and 4.");
}

function normalizeTiebreaker(input: string[], allowEmpty: boolean): [string, string, string, string] {
  if (!Array.isArray(input) || input.length !== 4) throw new GameError("Enter four keyword guesses.");
  const values = input.map((value) => String(value ?? "").trim().slice(0, 40)) as [string, string, string, string];
  if (!allowEmpty && values.some((value) => !value)) throw new GameError("All four keyword guesses are required.");
  return values;
}

function normalizeWord(value: string): string {
  return value.trim().toLocaleLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
}

function shuffle<T>(values: T[], random: () => number): T[] {
  for (let index = values.length - 1; index > 0; index -= 1) {
    const target = Math.floor(random() * (index + 1));
    [values[index], values[target]] = [values[target], values[index]];
  }
  return values;
}
