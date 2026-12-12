// Plays custom games against the real server over socket.io. Needs `npm run build` first
// (`npm test` does both). Redis is pointed at a dead port, so games live in memory only.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { io } from "socket.io-client";

const serverDir = fileURLToPath(new URL("..", import.meta.url));
const port = 4500 + Math.floor(Math.random() * 500);
const sockets = [];
let server;

before(async () => {
  server = spawn(process.execPath, ["new_server.js"], {
    cwd: serverDir,
    env: { ...process.env, PORT: String(port), REDIS_URL: "redis://127.0.0.1:1" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  server.stderr.on("data", (d) => (output += d));
  await new Promise((resolve, reject) => {
    server.stdout.on("data", (d) => {
      output += d;
      if (output.includes("Server running on port")) resolve();
    });
    server.on("exit", (code) => reject(new Error(`server exited with ${code}\n${output}`)));
  });
});

after(() => {
  sockets.forEach((s) => s.close());
  server.kill();
});

function next(socket, event) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no "${event}" event`)), 5000);
    socket.once(event, (data) => {
      clearTimeout(timer);
      resolve(data);
    });
  });
}

async function player(id) {
  const socket = io(`http://127.0.0.1:${port}`, { transports: ["websocket"] });
  sockets.push(socket);
  await next(socket, "connect");
  socket.emit("register_player", { playerId: id });
  return socket;
}

let games = 0;
async function startGame(customData) {
  const n = ++games;
  const white = await player(`white-${n}`);
  const black = await player(`black-${n}`);
  const created = next(white, "room_created");
  white.emit("create_room", { customData });
  const { roomId } = await created;
  const started = next(black, "start_game");
  black.emit("join_room", { roomId });
  const { boardState } = await started;

  const move = (socket, from, to) => {
    const done = next(white, "move");
    const refused = next(socket, "error").then(
      ({ message }) => assert.fail(`${from}-${to} refused: ${message}`),
      () => done,
    );
    socket.emit("move", { from, to });
    return Promise.race([done, refused]);
  };
  const rejected = async (socket, from, to) => {
    const error = next(socket, "error");
    socket.emit("move", { from, to });
    return (await error).message;
  };
  return { white, black, boardState, move, rejected };
}

/** Which piece stands where, e.g. { a1: "white rook" }. */
const occupied = (boardState) =>
  Object.fromEntries(
    Object.entries(boardState.squares)
      .filter(([, p]) => p)
      .map(([square, p]) => [square, `${p.color} ${p.type}`]),
  );

// Project format: squares are "column,row" with row 0 at the top
const at = (square) => `${square.charCodeAt(0) - 97},${8 - Number(square.slice(1))}`;
const project = (pieces, customPieces = []) => ({
  rows: 8,
  cols: 8,
  gridType: "square",
  customPieces,
  placedPieces: Object.fromEntries(
    Object.entries(pieces).map(([square, [color, type]]) => [at(square), { color, type }]),
  ),
});

/** A piece that moves like a king-sized step or along files, with one block run by `trigger`. */
const custom = (type, trigger, effect, socketValues = {}) => ({
  type,
  name: type,
  moves: [{ kind: "run", x: 0, y: 1, count: "n", modifier: "sym" }],
  logic: [
    { instanceId: "t", type: "trigger", id: trigger, childId: "e", socketValues: {} },
    { instanceId: "e", type: "effect", id: effect, socketValues },
  ],
});

test("standard pieces: legal moves, rejections and checkmate", async () => {
  const back = ["rook", "knight", "bishop", "queen", "king", "bishop", "knight", "rook"];
  const pieces = {};
  back.forEach((type, i) => {
    const file = String.fromCharCode(97 + i);
    pieces[`${file}1`] = ["white", type];
    pieces[`${file}2`] = ["white", "pawn"];
    pieces[`${file}7`] = ["black", "pawn"];
    pieces[`${file}8`] = ["black", type];
  });
  const { white, black, move, rejected } = await startGame(project(pieces));

  assert.equal(await rejected(black, "e7", "e5"), "Not your turn");
  assert.equal(await rejected(white, "e2", "e5"), "Invalid move");
  assert.equal(await rejected(white, "a1", "a2"), "Invalid move");

  await move(white, "f2", "f3");
  await move(black, "e7", "e5");
  await move(white, "g2", "g4");
  const ended = next(white, "game_ended");
  const last = await move(black, "d8", "h4");
  assert.equal(last.gameStatus, "ended");
  assert.deepEqual(await ended, { reason: "checkmate", result: "b", status: "ended" });
});

test("a move block slides the piece on the server", async () => {
  const slider = custom("slider", "on-move", "move", {
    direction: "Move direction",
    distance: 1,
    edge: "Stop",
  });
  const { white, move } = await startGame(
    project({ a1: ["white", "slider"], h8: ["black", "king"], h1: ["white", "king"] }, [slider]),
  );
  const { boardState, turn } = await move(white, "a1", "a3");
  assert.equal(occupied(boardState).a4, "white slider");
  assert.equal(occupied(boardState).a3, undefined);
  assert.deepEqual(boardState.history.at(-1).to, "a4");
  assert.equal(turn, "b");
});

test("explode and transformation blocks run", async () => {
  const bomb = custom("bomb", "on-move", "explode", { radius: 1 });
  const morph = custom("morph", "on-move", "transformation", { target: "queen" });
  const { white, black, move } = await startGame(
    project(
      {
        a1: ["white", "bomb"],
        b2: ["black", "pawn"],
        h2: ["white", "morph"],
        e1: ["white", "king"],
        e8: ["black", "king"],
      },
      [bomb, morph],
    ),
  );

  // an on-move explosion goes off around the square the piece starts from, as in local play
  const exploded = occupied((await move(white, "a1", "a4")).boardState);
  assert.equal(exploded.b2, undefined);

  await move(black, "e8", "d8");
  const transformed = occupied((await move(white, "h2", "h5")).boardState);
  assert.equal(transformed.h5, "white queen");
});

test("an if block picks its branch", async () => {
  const picky = custom("picky", "on-move", "if", { left: 1, op: "==", right: 1 });
  picky.logic[1].thenChildId = "boom";
  picky.logic.push({ instanceId: "boom", type: "effect", id: "kill", socketValues: {} });
  const { white, move } = await startGame(
    project({ a1: ["white", "picky"], e1: ["white", "king"], e8: ["black", "king"] }, [picky]),
  );
  // the piece kills itself
  const { boardState } = await move(white, "a1", "a3");
  assert.deepEqual(Object.keys(occupied(boardState)).sort(), ["e1", "e8"]);
});

test("tell-user and ask-user pieces can still move", async () => {
  const talker = custom("talker", "on-move", "tell-user", { message: "hi" });
  const asker = custom("asker", "on-move", "ask-user", { question: "?", options: "yes,no" });
  const { white, black, move } = await startGame(
    project(
      {
        a1: ["white", "talker"],
        h8: ["black", "asker"],
        e1: ["white", "king"],
        e8: ["black", "king"],
      },
      [talker, asker],
    ),
  );
  assert.equal(occupied((await move(white, "a1", "a3")).boardState).a3, "white talker");
  assert.equal(occupied((await move(black, "h8", "h6")).boardState).h6, "black asker");
});

test("a clone block leaves new pieces behind", async () => {
  // Takes a queen: a copy of itself where it came from, and an egg, which nobody placed, beside it
  const alien = custom("alien", "on-captured", "clone", {
    piece: "This piece",
    where: "Where it came from",
    side: "Same side",
  });
  alien.logic[0].socketValues = { by: "Queen" };
  alien.logic[1].childId = "egg";
  alien.logic.push({
    instanceId: "egg",
    type: "effect",
    id: "clone",
    socketValues: { piece: "egg", where: "Offset", right: 1, forward: 0, side: "Opponent" },
  });
  const egg = { type: "egg", name: "egg", moves: alien.moves, logic: [] };
  const { white, move } = await startGame(
    project(
      { a1: ["white", "alien"], a3: ["black", "queen"], e1: ["white", "king"], e8: ["black", "king"] },
      [alien, egg],
    ),
  );
  const { boardState } = await move(white, "a1", "a3");
  assert.deepEqual(occupied(boardState), {
    a1: "white alien",
    a3: "white alien",
    b3: "black egg",
    e1: "white king",
    e8: "black king",
  });
});
