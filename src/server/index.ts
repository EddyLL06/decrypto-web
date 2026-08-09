import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { createServer } from "node:http";
import { Server } from "socket.io";
import { GameError, GameRoom } from "./game.js";
import type { Code, GameSettings, PlayerRole, TeamId } from "../shared/types.js";

const app = express();
const httpServer = createServer(app);
const allowedOrigin = process.env.CLIENT_ORIGIN || "http://localhost:5173";
const io = new Server(httpServer, {
  cors: process.env.NODE_ENV === "production" ? undefined : { origin: allowedOrigin },
  maxHttpBufferSize: 100_000,
});
const rooms = new Map<string, GameRoom>();
const phaseTimers = new Map<string, NodeJS.Timeout>();

app.disable("x-powered-by");
app.get("/health", (_request, response) => response.json({ ok: true }));

const clientPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../client");
app.use(express.static(clientPath));
app.get("/{*path}", (_request, response, next) => {
  if (process.env.NODE_ENV !== "production") return next();
  response.sendFile(path.join(clientPath, "index.html"));
});

function makeRoomCode(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  do {
    code = Array.from({ length: 5 }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join("");
  } while (rooms.has(code));
  return code;
}

function sendState(room: GameRoom): void {
  for (const player of room.players.values()) {
    if (player.connected) io.to(player.socketId).emit("room:state", room.getView(player.id));
  }
  scheduleDeadline(room);
}

function scheduleDeadline(room: GameRoom): void {
  const existing = phaseTimers.get(room.code);
  if (existing) clearTimeout(existing);
  phaseTimers.delete(room.code);
  if (!room.deadline) return;
  const timer = setTimeout(() => {
    room.expirePhase();
    sendState(room);
  }, Math.max(0, room.deadline - Date.now()) + 25);
  phaseTimers.set(room.code, timer);
}

function roomForSocket(socket: Parameters<typeof io.on>[1] extends (socket: infer S) => void ? S : never): GameRoom {
  const room = rooms.get(socket.data.roomCode);
  if (!room || !socket.data.playerId) throw new GameError("Join a room first.");
  return room;
}

function withAction(socket: any, action: () => void, ack?: (result: { ok: boolean; error?: string }) => void): void {
  try {
    const room = roomForSocket(socket);
    action();
    sendState(room);
    ack?.({ ok: true });
  } catch (error) {
    const message = error instanceof GameError ? error.message : "Something went wrong.";
    ack?.({ ok: false, error: message });
    if (!ack) socket.emit("room:error", message);
  }
}

io.on("connection", (socket) => {
  socket.on("room:create", (payload: { username: string }, ack) => {
    try {
      const code = makeRoomCode();
      const room = new GameRoom(code, { username: payload.username, socketId: socket.id });
      rooms.set(code, room);
      const player = room.host;
      socket.data.roomCode = code;
      socket.data.playerId = player.id;
      socket.join(code);
      ack({ ok: true, roomCode: code, reconnectToken: player.reconnectToken });
      sendState(room);
    } catch (error) {
      ack({ ok: false, error: error instanceof GameError ? error.message : "Could not create the room." });
    }
  });

  socket.on("room:join", (payload: { roomCode: string; username: string; reconnectToken?: string }, ack) => {
    try {
      const code = String(payload.roomCode ?? "").trim().toUpperCase();
      const room = rooms.get(code);
      if (!room) throw new GameError("Room not found. Check the five-character code.");
      const player = room.addOrReconnect(payload.username, socket.id, payload.reconnectToken);
      socket.data.roomCode = code;
      socket.data.playerId = player.id;
      socket.join(code);
      ack({ ok: true, roomCode: code, reconnectToken: player.reconnectToken });
      sendState(room);
    } catch (error) {
      ack({ ok: false, error: error instanceof GameError ? error.message : "Could not join the room." });
    }
  });

  socket.on("player:seat", (payload: { team: TeamId; role: PlayerRole }, ack) =>
    withAction(socket, () => roomForSocket(socket).chooseSeat(socket.data.playerId, payload.team, payload.role), ack));
  socket.on("settings:update", (settings: GameSettings, ack) =>
    withAction(socket, () => roomForSocket(socket).updateSettings(socket.data.playerId, settings), ack));
  socket.on("game:start", (_payload, ack) =>
    withAction(socket, () => roomForSocket(socket).start(socket.data.playerId), ack));
  socket.on("clue:update", (clues: string[]) =>
    withAction(socket, () => roomForSocket(socket).updateClues(socket.data.playerId, clues)));
  socket.on("clue:submit", (clues: string[], ack) =>
    withAction(socket, () => roomForSocket(socket).submitClues(socket.data.playerId, clues), ack));
  socket.on("guess:update", (payload: { ownGuess: Code }) =>
    withAction(socket, () => roomForSocket(socket).updateGuess(socket.data.playerId, payload.ownGuess)));
  socket.on("guess:lock", (payload: { ownGuess: Code; interceptGuess: Code }, ack) =>
    withAction(socket, () => roomForSocket(socket).lockGuess(socket.data.playerId, payload.ownGuess, payload.interceptGuess), ack));
  socket.on("intercept:submit", (interceptGuess: Code, ack) =>
    withAction(socket, () => roomForSocket(socket).submitIntercept(socket.data.playerId, interceptGuess), ack));
  socket.on("game:next-round", (_payload, ack) =>
    withAction(socket, () => roomForSocket(socket).nextRound(socket.data.playerId), ack));
  socket.on("tiebreaker:update", (words: string[]) =>
    withAction(socket, () => roomForSocket(socket).updateTiebreaker(socket.data.playerId, words)));
  socket.on("tiebreaker:submit", (words: string[], ack) =>
    withAction(socket, () => roomForSocket(socket).submitTiebreaker(socket.data.playerId, words), ack));
  socket.on("room:leave", () => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || !socket.data.playerId) return;
    room.removeLobbyPlayer(socket.data.playerId);
    socket.leave(room.code);
    socket.data.roomCode = undefined;
    socket.data.playerId = undefined;
    sendState(room);
  });

  socket.on("disconnect", () => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || !socket.data.playerId) return;
    room.disconnect(socket.data.playerId);
    sendState(room);
    if ([...room.players.values()].every((player) => !player.connected)) {
      setTimeout(() => {
        const latest = rooms.get(room.code);
        if (latest && [...latest.players.values()].every((player) => !player.connected)) {
          rooms.delete(room.code);
          const timer = phaseTimers.get(room.code);
          if (timer) clearTimeout(timer);
          phaseTimers.delete(room.code);
        }
      }, 30 * 60 * 1000);
    }
  });
});

const port = Number(process.env.PORT) || 3001;
httpServer.listen(port, "0.0.0.0", () => {
  console.log(`Cipher Relay server listening on http://localhost:${port}`);
});
