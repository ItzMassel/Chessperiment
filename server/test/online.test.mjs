// Plays custom games against the real server over socket.io. Needs `npm run build` first
// (`npm test` does both). Redis is pointed at a dead port, so games live in memory only.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { io } from "socket.io-client";
import { BoardClass, Game, LogicRunner, Piece } from "../build/engine.js";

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
  return { roomId, white, black, boardState, move, rejected };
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
        b5: ["black", "pawn"],
        h2: ["white", "morph"],
        e1: ["white", "king"],
        e8: ["black", "king"],
      },
      [bomb, morph],
    ),
  );

  // an on-move explosion goes off around the square the piece lands on, as in local play
  const exploded = occupied((await move(white, "a1", "a4")).boardState);
  assert.equal(exploded.b5, undefined);
  assert.equal(exploded.b2, "black pawn");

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

/** A player's browser: its own engine, built from the server's board as the play screen does. */
function browser(boardState, customData) {
  const squares = {};
  for (const [square, p] of Object.entries(boardState.squares)) {
    if (!p) continue;
    const def = customData.customPieces.find((c) => c.name === p.type);
    const piece = def
      ? Piece.create(p.id, p.type, p.color, square, def.moves, def.logic)
      : Piece.create(p.id, p.type, p.color, square);
    if (p.variables) piece.variables = { ...p.variables };
    squares[square] = piece;
  }
  const board = new BoardClass(squares, undefined, 8, 8, "square", {});
  board.pieceDefinitions = customData.customPieces;
  const game = new Game(board);
  const asks = [];
  board.addEffectListener((e) => e.type === "ask-user" && asks.push(e.params));
  return {
    board,
    game,
    asks,
    answer: ({ askId, answer }) => assert.ok(LogicRunner.answerUser(board, askId, answer)),
    state: () => JSON.parse(JSON.stringify(board.getSquares())),
  };
}

/** A piece that asks its owner on `trigger` and then runs `then`. */
const asking = (type, trigger, then, socketValues = {}) => {
  const piece = custom(type, trigger, "ask-user", { question: "Do it?", options: "yes,no" });
  piece.logic[1].childId = "then";
  piece.logic.push({ instanceId: "then", type: "effect", id: then, socketValues });
  return piece;
};

/** Sends an answer and resolves with what both players are told. */
async function answer({ white, black }, socket, askId, value) {
  const told = Promise.all([next(white, "ask_answered"), next(black, "ask_answered")]);
  socket.emit("answer_ask", { askId, answer: value });
  const [toWhite, toBlack] = await told;
  assert.deepEqual(toWhite, toBlack);
  return toWhite;
}

async function refusedAnswer(socket, askId, value) {
  const error = next(socket, "error");
  socket.emit("answer_ask", { askId, answer: value });
  return (await error).message;
}

async function startAsking(pieces, customPieces) {
  const customData = project(
    { e1: ["white", "king"], e8: ["black", "king"], ...pieces },
    customPieces,
  );
  const match = await startGame(customData);
  const browsers = [browser(match.boardState, customData), browser(match.boardState, customData)];
  const move = async (socket, from, to) => {
    const sent = await match.move(socket, from, to);
    browsers.forEach((b) => assert.ok(b.game.forceMove(from, to)));
    return sent;
  };
  return { ...match, browsers, move };
}

const sameEverywhere = (told, browsers) => {
  for (const b of browsers) assert.deepEqual(b.state(), told.boardState.squares);
};

test("ask-user: only the owner answers, and server and browsers end up with the same board", async () => {
  const morph = asking("morph", "on-move", "transformation", { target: "queen" });
  const match = await startAsking({ a1: ["white", "morph"] }, [morph]);
  const { white, black, browsers, move } = match;
  await move(white, "a1", "a3");
  const [{ id }] = browsers[0].asks;
  assert.equal(browsers[1].asks[0].id, id);

  const refusal = "That question is not yours to answer";
  assert.equal(await refusedAnswer(black, id, "yes"), refusal);
  assert.equal(await refusedAnswer(white, id, "maybe"), refusal);
  assert.equal(await refusedAnswer(white, "ask_nothing", "yes"), refusal);

  // whoever comes back while the question is open is asked again
  const rejoined = next(white, "rejoin_game");
  white.emit("join_room", { roomId: match.roomId });
  assert.deepEqual((await rejoined).asks.map((a) => [a.id, a.color]), [[id, "white"]]);

  const told = await answer(match, white, id, "yes");
  browsers.forEach((b) => b.answer(told));
  assert.equal(occupied(told.boardState).a3, "white queen");
  assert.equal(told.gameStatus, "playing");
  sameEverywhere(told, browsers);
  assert.equal(await refusedAnswer(white, id, "yes"), refusal);

  // the game goes on from the same position
  const after = await move(black, "e8", "d8");
  sameEverywhere(after, browsers);
});

test("ask-user: a kill or an explosion after the answer reaches every board", async () => {
  for (const [effect, socketValues] of [["kill", {}], ["explode", { radius: 1 }]]) {
    const bomb = asking("bomb", "on-move", effect, socketValues);
    const match = await startAsking({ a1: ["white", "bomb"], b4: ["black", "pawn"] }, [bomb]);
    await match.move(match.white, "a1", "a3");
    const told = await answer(match, match.white, match.browsers[0].asks[0].id, "yes");
    match.browsers.forEach((b) => b.answer(told));
    const left = occupied(told.boardState);
    if (effect === "kill") assert.equal(left.a3, undefined);
    else assert.equal(left.b4, undefined);
    sameEverywhere(told, match.browsers);
  }
});

test("ask-user: a win after the answer ends the game on the server", async () => {
  // asked of the captured piece's owner, who is not the one moving
  const martyr = asking("martyr", "on-is-captured", "win");
  martyr.logic[0].socketValues = { by: "Rook" };
  const match = await startAsking({ a1: ["white", "rook"], a6: ["black", "martyr"] }, [martyr]);
  const { white, black, browsers } = match;
  await match.move(white, "a1", "a6");
  const { id, color } = browsers[0].asks[0];
  assert.equal(color, "black");
  assert.equal(await refusedAnswer(white, id, "yes"), "That question is not yours to answer");

  const ended = next(white, "game_ended");
  const told = await answer(match, black, id, "yes");
  assert.equal(told.gameStatus, "ended");
  assert.deepEqual(await ended, { reason: "custom rule", result: "b", status: "ended" });
  browsers.forEach((b) => b.answer(told));
  browsers.forEach((b) => assert.equal(b.board.winner, "black"));
  sameEverywhere(told, browsers);
});

test("a win block without a question ends the game too", async () => {
  const flag = custom("flag", "on-move", "win");
  const { white, move } = await startGame(
    project({ a1: ["white", "flag"], e1: ["white", "king"], e8: ["black", "king"] }, [flag]),
  );
  const ended = next(white, "game_ended");
  assert.equal((await move(white, "a1", "a3")).gameStatus, "ended");
  assert.deepEqual(await ended, { reason: "custom rule", result: "w", status: "ended" });
});
