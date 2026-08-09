import { describe, expect, it } from "vitest";
import { GameError, GameRoom } from "../src/server/game";
import type { Code, TeamId } from "../src/shared/types";

function setup(now: () => number = Date.now) {
  const room = new GameRoom("ABCDE", { username: "Host", socketId: "s1" }, () => 0.37, now);
  const host = room.host;
  const cyanEncryptor = room.addOrReconnect("Cipher", "s2");
  const amberGuesser = room.addOrReconnect("Amber Guess", "s3");
  const cyanGuesser = room.addOrReconnect("Cyan Guess", "s4");
  room.chooseSeat(host.id, "amber", "encryptor");
  room.chooseSeat(cyanEncryptor.id, "cyan", "encryptor");
  room.chooseSeat(amberGuesser.id, "amber", "guesser");
  room.chooseSeat(cyanGuesser.id, "cyan", "guesser");
  return { room, host, cyanEncryptor, amberGuesser, cyanGuesser };
}

function codeFor(room: GameRoom, playerId: string): Code {
  return room.getView(playerId).currentCode!;
}

function wrongCode(code: Code): Code {
  return [code[1], code[0], code[2]];
}

function submitClues(room: GameRoom, amberEncryptorId: string, cyanEncryptorId: string) {
  room.submitClues(amberEncryptorId, ["one", "two", "three"]);
  room.submitClues(cyanEncryptorId, ["north", "east", "west"]);
}

function playRound(
  context: ReturnType<typeof setup>,
  guesses: { amberOwn?: Code; amberIntercept?: Code; cyanOwn?: Code; cyanIntercept?: Code } = {},
) {
  const { room, host, cyanEncryptor, amberGuesser, cyanGuesser } = context;
  const amberCode = codeFor(room, host.id);
  const cyanCode = codeFor(room, cyanEncryptor.id);
  submitClues(room, host.id, cyanEncryptor.id);
  room.lockGuess(amberGuesser.id, guesses.amberOwn ?? amberCode, guesses.amberIntercept ?? cyanCode);
  room.lockGuess(cyanGuesser.id, guesses.cyanOwn ?? cyanCode, guesses.cyanIntercept ?? wrongCode(amberCode));
}

describe("GameRoom", () => {
  it("requires balanced teams with one fixed encryptor each", () => {
    const { room, host } = setup();
    expect(() => room.chooseSeat(host.id, "cyan", "encryptor")).toThrow(GameError);
    room.start(host.id);
    expect(room.phase).toBe("clue");
    expect(room.round).toBe(1);
    expect(room.getView(host.id).currentCode).toHaveLength(3);
  });

  it("keeps codes and keywords private while clues are being written", () => {
    const { room, host, amberGuesser } = setup();
    room.start(host.id);
    const encryptorView = room.getView(host.id);
    const guesserView = room.getView(amberGuesser.id);
    expect(encryptorView.currentCode).not.toBeNull();
    expect(guesserView.currentCode).toBeNull();
    expect(guesserView.teams.amber.keywords).toHaveLength(4);
    expect(guesserView.teams.cyan.keywords).toBeNull();
    expect(guesserView.rounds[0].teams.amber.clues).toBeNull();
  });

  it("does not allow interceptions in round one", () => {
    const context = setup();
    context.room.start(context.host.id);
    playRound(context);
    expect(context.room.phase).toBe("reveal");
    expect(context.room.scores.amber.interceptions).toBe(0);
    expect(context.room.scores.cyan.interceptions).toBe(0);
    expect(context.room.scores.amber.miscommunications).toBe(0);
  });

  it("awards interceptions and ends at two", () => {
    const context = setup();
    context.room.start(context.host.id);
    playRound(context);
    context.room.nextRound(context.host.id);
    playRound(context);
    expect(context.room.scores.amber.interceptions).toBe(1);
    expect(context.room.phase).toBe("reveal");
    context.room.nextRound(context.host.id);
    playRound(context);
    expect(context.room.phase).toBe("finished");
    expect(context.room.outcome?.winner).toBe("amber");
    expect(context.room.outcome?.reason).toBe("interceptions");
  });

  it("assigns a miscommunication for an incorrect own-team code", () => {
    const context = setup();
    context.room.start(context.host.id);
    const amberCode = codeFor(context.room, context.host.id);
    playRound(context, { amberOwn: wrongCode(amberCode) });
    expect(context.room.scores.amber.miscommunications).toBe(1);
  });

  it("auto-submits safe timeout defaults when timers expire", () => {
    let clock = 10_000;
    const context = setup(() => clock);
    context.room.updateSettings(context.host.id, { timerEnabled: true, clueSeconds: 30, guessSeconds: 30 });
    context.room.start(context.host.id);
    context.room.updateClues(context.host.id, ["started", "", ""]);
    clock += 30_001;
    context.room.expirePhase();
    expect(context.room.phase).toBe("guess");
    const view = context.room.getView(context.amberGuesser.id);
    expect(view.rounds[0].teams.amber.clues).toEqual(["started", "[no clue]", "[no clue]"]);
  });

  it("accepts partial shared drafts but validates the final locked code", () => {
    const context = setup();
    context.room.start(context.host.id);
    submitClues(context.room, context.host.id, context.cyanEncryptor.id);
    expect(() => context.room.updateGuess(context.amberGuesser.id, [1, 0, 0], [0, 0, 0])).not.toThrow();
    expect(context.room.getView(context.amberGuesser.id).draft?.ownGuess).toEqual([1, 0, 0]);
    expect(() => context.room.lockGuess(context.amberGuesser.id, [1, 0, 0], [0, 0, 0])).toThrow(GameError);
  });

  it("uses the first interception submitted by either the encryptor or a guesser", () => {
    const context = setup();
    context.room.start(context.host.id);
    playRound(context);
    context.room.nextRound(context.host.id);
    const amberCode = codeFor(context.room, context.host.id);
    const cyanCode = codeFor(context.room, context.cyanEncryptor.id);
    submitClues(context.room, context.host.id, context.cyanEncryptor.id);

    const encryptorIntercept = wrongCode(cyanCode);
    context.room.submitIntercept(context.host.id, encryptorIntercept);
    expect(context.room.getView(context.host.id).teams.amber.interceptLocked).toBe(true);
    expect(() => context.room.submitIntercept(context.amberGuesser.id, cyanCode)).toThrow(GameError);

    context.room.lockGuess(context.amberGuesser.id, amberCode, cyanCode);
    context.room.lockGuess(context.cyanGuesser.id, cyanCode, wrongCode(amberCode));
    const amberRound = context.room.getView(context.host.id).rounds.at(-1)!.teams.amber;
    expect(amberRound.interceptGuess).toEqual(encryptorIntercept);
    expect(amberRound.intercepted).toBe(false);
  });

  it("allows a guesser to submit an interception before the team code is locked", () => {
    const context = setup();
    context.room.start(context.host.id);
    playRound(context);
    context.room.nextRound(context.host.id);
    const amberCode = codeFor(context.room, context.host.id);
    const cyanCode = codeFor(context.room, context.cyanEncryptor.id);
    submitClues(context.room, context.host.id, context.cyanEncryptor.id);

    context.room.submitIntercept(context.amberGuesser.id, cyanCode);
    context.room.lockGuess(context.amberGuesser.id, amberCode, wrongCode(cyanCode));
    context.room.lockGuess(context.cyanGuesser.id, cyanCode, wrongCode(amberCode));
    expect(context.room.scores.amber.interceptions).toBe(1);
  });

  it("reconnects a disconnected username only with its browser token", () => {
    const context = setup();
    context.room.disconnect(context.amberGuesser.id);
    expect(() => context.room.addOrReconnect(context.amberGuesser.username, "new-socket")).toThrow(GameError);
    const rejoined = context.room.addOrReconnect(
      context.amberGuesser.username,
      "new-socket",
      context.amberGuesser.reconnectToken,
    );
    expect(rejoined.id).toBe(context.amberGuesser.id);
    expect(rejoined.connected).toBe(true);
  });

  it.each<[TeamId]>([["amber"], ["cyan"]])("shows a shared guess draft only to %s guessers", (team) => {
    const context = setup();
    context.room.start(context.host.id);
    submitClues(context.room, context.host.id, context.cyanEncryptor.id);
    const player = team === "amber" ? context.amberGuesser : context.cyanGuesser;
    const encryptor = team === "amber" ? context.host : context.cyanEncryptor;
    expect(context.room.getView(player.id).draft).not.toBeNull();
    expect(context.room.getView(encryptor.id).draft).toBeNull();
  });
});
