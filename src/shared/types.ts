export const TEAM_IDS = ["amber", "cyan"] as const;
export type TeamId = (typeof TEAM_IDS)[number];
export type PlayerRole = "encryptor" | "guesser";
export type GamePhase = "lobby" | "clue" | "guess" | "reveal" | "tiebreaker" | "finished";
export type Code = [number, number, number];

export interface GameSettings {
  timerEnabled: boolean;
  clueSeconds: number;
  guessSeconds: number;
}

export interface PlayerView {
  id: string;
  username: string;
  team: TeamId | null;
  role: PlayerRole | null;
  connected: boolean;
  isHost: boolean;
}

export interface TeamView {
  id: TeamId;
  name: string;
  score: { interceptions: number; miscommunications: number };
  keywords: string[] | null;
  clueSubmitted: boolean;
  guessLocked: boolean;
  interceptLocked: boolean;
  tiebreakerLocked: boolean;
}

export interface RoundTeamView {
  clues: [string, string, string] | null;
  code: Code | null;
  ownGuess: Code | null;
  interceptGuess: Code | null;
  ownCorrect: boolean | null;
  intercepted: boolean | null;
}

export interface RoundView {
  number: number;
  teams: Record<TeamId, RoundTeamView>;
}

export interface DraftView {
  ownGuess: Code;
  interceptGuess: Code;
  tiebreakerWords: [string, string, string, string];
}

export interface GameOutcome {
  winner: TeamId | null;
  reason: "interceptions" | "miscommunications" | "points" | "keyword-tiebreaker" | "shared-victory";
  points: Record<TeamId, number>;
  keywordHits?: Record<TeamId, number>;
}

export interface RoomView {
  roomCode: string;
  phase: GamePhase;
  round: number;
  hostId: string;
  me: PlayerView;
  players: PlayerView[];
  teams: Record<TeamId, TeamView>;
  settings: GameSettings;
  deadline: number | null;
  currentCode: Code | null;
  clueDraft: [string, string, string] | null;
  draft: DraftView | null;
  rounds: RoundView[];
  outcome: GameOutcome | null;
}

export interface ActionResult {
  ok: boolean;
  error?: string;
  reconnectToken?: string;
}
