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
    env: { ...process.env, PORT: String(port), REDIS_URL: "redis://127.0.0.1:1", ROOM_CREATE_PER_IP: "100000" },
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

// ---------------------------------------------------------------------------------------------
// Security, identity, rooms and rules of the room itself

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Everything `socket` receives as `event` during the next `ms` milliseconds. */
function collect(socket, event, ms = 400) {
  const seen = [];
  const listener = (data) => seen.push(data);
  socket.on(event, listener);
  return sleep(ms).then(() => {
    socket.off(event, listener);
    return seen;
  });
}

const raw = (id) => {
  const socket = io(`http://127.0.0.1:${port}`, { transports: ["websocket"] });
  sockets.push(socket);
  return socket;
};

/** Connects and registers; resolves with the socket and what the server answered. */
async function registered(id, token) {
  const socket = raw();
  await next(socket, "connect");
  const answer = Promise.race([next(socket, "player_registered"), next(socket, "register_rejected")]);
  socket.emit("register_player", { playerId: id, token });
  return { socket, answer: await answer };
}

let standardGames = 0;
async function startStandard() {
  const n = ++standardGames;
  const white = await player(`std-white-${n}`);
  const black = await player(`std-black-${n}`);
  const created = next(white, "room_created");
  white.emit("create_room", {});
  const { roomId } = await created;
  const started = next(black, "start_game");
  black.emit("join_room", { roomId });
  await started;
  const play = async (socket, from, to, extra = {}) => {
    const seen = next(white, "move");
    socket.emit("move", { from, to, ...extra });
    return seen;
  };
  return { roomId, white, black, play, whiteId: `std-white-${n}`, blackId: `std-black-${n}` };
}

const GARBAGE_PAYLOADS = [
  undefined,
  null,
  0,
  42,
  -1,
  "text",
  "x".repeat(50_000),
  true,
  [],
  [1, 2, 3],
  {},
  { roomId: 5, playerId: 5, pId: {}, message: {}, from: 1, to: [], promotion: {}, token: 7, askId: 9 },
  { roomId: { a: 1 }, customData: "nope" },
  { roomId: "x".repeat(5000), message: "y".repeat(5000), playerId: "z".repeat(5000) },
  { customData: { rows: "many", cols: -4, placedPieces: 5, customPieces: "no" } },
  { customData: { rows: 8, cols: 8, placedPieces: { "0,0": 5, "1,1": { color: 7 } } } },
  { customData: { placedPieces: null, customPieces: [null, 1, "a", { logic: 5 }] } },
  { from: "a1", to: "a2", historyIndex: "last" },
];

const EVENTS = [
  "register_player",
  "find_match",
  "cancel_search",
  "request_computer_move",
  "offer_draw",
  "accept_draw",
  "decline_draw",
  "request_fen",
  "request_history",
  "request_game_status",
  "create_room",
  "join_room",
  "probe_room",
  "move",
  "answer_ask",
  "resign",
  "leave_room",
  "chat_message",
  "request_rematch",
  "find_next_game",
];

test("A1: no payload can crash the server", async () => {
  for (const event of EVENTS) {
    const { socket } = await registered(`fuzz-${event}`);
    for (const payload of GARBAGE_PAYLOADS) {
      socket.emit(event, payload);
      socket.emit(event, payload, "not a callback");
      socket.emit(event, payload, () => {});
    }
    socket.emit(event);
    socket.emit(event, () => {});
    socket.emit(event, () => {}, () => {});
    await sleep(60);
    socket.close(); // (so that nobody stays in the quick match queue)
  }
  assert.equal(server.exitCode, null, "the server process is still running");
  // ... and still answers
  const { answer } = await registered("after-the-fuzz");
  assert.equal(answer.playerId, "after-the-fuzz");
  const { socket } = await registered("after-the-fuzz-2");
  const status = await new Promise((resolve) => socket.emit("request_game_status", resolve));
  assert.equal(status, null);
});

test("A1: register_player without an id gets one made up by the server", async () => {
  const socket = raw();
  await next(socket, "connect");
  const answer = next(socket, "player_registered");
  socket.emit("register_player");
  const { playerId, token } = await answer;
  assert.match(playerId, /^p_/);
  assert.ok(token.length > 20);
});

test("A2: an id can only be taken over with its token, and no other id is ever sent", async () => {
  const { white, black, play, roomId, whiteId, blackId } = await startStandard();
  await play(white, "e2", "e4");

  // the opponent's id is nowhere in what white sees
  const seen = [];
  white.onAny((event, data) => seen.push(JSON.stringify([event, data])));
  const chat = next(white, "chat_message");
  black.emit("chat_message", { message: "hello" });
  const message = await chat;
  assert.equal(message.message, "hello");
  assert.equal(message.fromSelf, false);
  assert.equal(typeof message.sender, "string");
  assert.notEqual(message.playerId, blackId);
  const offered = next(white, "draw_offered");
  black.emit("offer_draw");
  assert.deepEqual(await offered, { from: "black" });
  assert.ok(!seen.some((s) => s.includes(blackId)), "black's id was sent to white");

  // somebody who learnt the id registers with it: refused, and cannot act for black
  const attacker = await registered(blackId);
  assert.equal(attacker.answer.reason, "invalid_token");
  const ended = collect(white, "game_ended");
  attacker.socket.emit("resign");
  attacker.socket.emit("join_room", { roomId });
  assert.deepEqual(await ended, []);

  // the real owner with a real token gets in (also from a second browser tab)
  const mine = await registered(whiteId + "-token");
  assert.ok(mine.answer.token);
  const again = await registered(whiteId + "-token", mine.answer.token);
  assert.equal(again.answer.playerId, whiteId + "-token");
  const wrong = await registered(whiteId + "-token", mine.answer.token.replace(/.$/, "A"));
  assert.equal(wrong.answer.reason, "invalid_token");
  // a token of another id is no proof either
  const other = await registered(whiteId + "-token-2", mine.answer.token);
  assert.equal(other.answer.playerId, whiteId + "-token-2");
});

test("A10: a room code cannot be created twice, ended games stay ended, bot rooms belong to one player", async () => {
  const { white, black, roomId, play } = await startStandard();
  const intruder = await player("intruder-1");
  const refused = next(intruder, "error");
  intruder.emit("create_room", { roomId });
  assert.equal((await refused).message, "Room already exists");
  // the game goes on as before
  assert.equal((await play(white, "e2", "e4")).san, "e4");

  // a human room cannot be made to look like somebody's computer room
  const refusedBot = next(intruder, "error");
  intruder.emit("create_room", { roomId: "COMPUTER-victim" });
  assert.equal((await refusedBot).message, "Invalid room code");

  // a finished game is not reopened by somebody who joins after the other player left
  const ended = next(black, "game_ended");
  white.emit("resign");
  await ended;
  white.close();
  await sleep(100);
  const stranger = await player("stranger-1");
  const looked = next(stranger, "rejoin_game");
  const started = collect(stranger, "start_game");
  stranger.emit("join_room", { roomId });
  const view = await looked;
  assert.equal(view.color, "");
  assert.equal(view.status, "ended");
  assert.deepEqual(await started, []);

  // somebody else's computer game cannot be joined or reset
  const owner = await player("bot-owner-1");
  const joined = next(owner, "joined_room");
  owner.emit("join_room", { roomId: "COMPUTER-bot-owner-1", isComputer: true });
  assert.equal((await joined).roomId, "COMPUTER-BOT-OWNER-1");
  const attacker = await player("bot-attacker-1");
  for (const attempt of [{ roomId: "COMPUTER-bot-owner-1", forceNew: true }, { roomId: "COMPUTER-bot-owner-1" }]) {
    const error = next(attacker, "error");
    attacker.emit("join_room", { ...attempt, isComputer: true });
    assert.equal((await error).message, "Not your computer game");
  }
});

test("B16: only the owner of a computer game can have the computer move", async () => {
  const owner = await player("bot-owner-2");
  const joined = next(owner, "joined_room");
  owner.emit("join_room", { roomId: "COMPUTER-bot-owner-2", isComputer: true });
  const { roomId } = await joined;
  const stranger = await player("bot-stranger-2");
  const answer = next(stranger, "computer_move_result");
  stranger.emit("request_computer_move", { roomId, difficulty: 800 });
  assert.equal((await answer).reason, "not_your_game");

  // nor can a player of a human game
  const { white, black, play, roomId: humanRoom } = await startStandard();
  await play(white, "e2", "e4");
  const refused = next(black, "computer_move_result");
  black.emit("request_computer_move", { roomId: humanRoom, difficulty: 800 });
  assert.equal((await refused).reason, "not_your_game");
  const moves = await collect(white, "move");
  assert.deepEqual(moves, []);
});

test("B17: only games against the computer can be rewound, and moves say where they were played from", async () => {
  const { white, black, play } = await startStandard();
  const first = await play(white, "e2", "e4");
  assert.equal(first.historyIndex, -1);
  assert.equal(first.moveNumber, 1);
  const second = await play(black, "e7", "e5");
  assert.equal(second.historyIndex, 0);

  // white tries to wipe the history
  const wiped = await play(white, "d2", "d4", { historyIndex: -1 });
  assert.equal(wiped.historyIndex, 1);
  assert.equal(wiped.moveNumber, 3);
  const history = next(white, "receive_history");
  white.emit("request_history");
  assert.deepEqual((await history).history, ["e4", "e5", "d4"]);

  // a computer game does allow it
  const owner = await player("bot-owner-3");
  const joined = next(owner, "joined_room");
  owner.emit("join_room", { roomId: "COMPUTER-bot-owner-3", isComputer: true });
  const { roomId } = await joined;
  const mine = next(owner, "move");
  owner.emit("move", { from: "e2", to: "e4" });
  assert.equal((await mine).moveNumber, 1);
  // (the computer does not answer here: it would be black's move)
  const back = next(owner, "error");
  owner.emit("move", { from: "d2", to: "d4" });
  assert.equal((await back).message, "Not your turn");
  void roomId;
});

test("B18: a draw needs an offer from the other player", async () => {
  const { white, black, play } = await startStandard();
  await play(white, "e2", "e4");
  const status = (socket) => new Promise((resolve) => socket.emit("request_game_status", resolve));

  black.emit("accept_draw");
  await sleep(150);
  assert.equal(await status(white), "playing");

  white.emit("offer_draw");
  await next(black, "draw_offered");
  white.emit("accept_draw"); // own offer
  await sleep(150);
  assert.equal(await status(white), "playing");

  const ended = next(white, "game_ended");
  black.emit("accept_draw");
  assert.deepEqual(await ended, { reason: "Draw Accepted", result: "0", status: "ended" });
});

test("B22: the server writes down moves itself", async () => {
  const { white, black, play } = await startStandard();
  const moved = await play(white, "e2", "e4", { fen: "GARBAGE<script>", san: "x".repeat(100_000) });
  assert.equal(moved.san, "e4");
  assert.match(moved.fen, /^rnbqkbnr\/pppppppp\/8\/8\/4P3\/8\/PPPP1PPP\/RNBQKBNR b KQkq/);

  const custom = await startGame(project({ a2: ["white", "pawn"], e1: ["white", "king"], e8: ["black", "king"] }));
  const sent = next(custom.white, "move");
  custom.white.emit("move", { from: "a2", to: "a3", san: "<img src=x>", fen: "GARBAGE" });
  const told = await sent;
  assert.equal(told.san, "a2 -> a3");
  assert.doesNotMatch(told.fen, /GARBAGE/);
  void black;
});

test("B3: custom games promote only to allowed pieces", async () => {
  const match = await startGame(project({ a7: ["white", "pawn"], e1: ["white", "king"], e8: ["black", "king"] }));
  const refused = next(match.white, "error");
  match.white.emit("move", { from: "a7", to: "a8", promotion: "king" });
  assert.equal((await refused).message, "Invalid move");
  const done = next(match.white, "move");
  match.white.emit("move", { from: "a7", to: "a8", promotion: "rook" });
  assert.equal(occupied((await done).boardState).a8, "white rook");

  // without a choice the pawn becomes a queen
  const auto = await startGame(project({ a7: ["white", "pawn"], e1: ["white", "king"], e8: ["black", "king"] }));
  assert.equal(occupied((await auto.move(auto.white, "a7", "a8")).boardState).a8, "white queen");
});

test("B23: chat is a short string, rate limited, and spectators can talk too", async () => {
  const { white, black, roomId } = await startStandard();
  const spectator = await player("spectator-1");
  const watching = next(spectator, "rejoin_game");
  spectator.emit("join_room", { roomId });
  assert.equal((await watching).color, "");

  const seen = collect(black, "chat_message", 600);
  white.emit("chat_message", { message: { evil: true } });
  white.emit("chat_message", { message: 12 });
  white.emit("chat_message", { message: "   " });
  white.emit("chat_message", { message: "x".repeat(501) });
  white.emit("chat_message", { message: "  hi there  " });
  const delivered = await seen;
  assert.equal(delivered.length, 1);
  assert.equal(delivered[0].message, "hi there");

  // spectators are heard (and marked), and a flood is cut off
  const heard = next(white, "chat_message");
  spectator.emit("chat_message", { message: "nice game" });
  const fromSpectator = await heard;
  assert.equal(fromSpectator.message, "nice game");
  assert.equal(fromSpectator.sender, "spectator");

  await sleep(10_100); // the limit counts ten seconds
  const flood = collect(black, "chat_message", 600);
  for (let i = 0; i < 12; i++) white.emit("chat_message", { message: `m${i}` });
  assert.equal((await flood).length, 5);

  // somebody who comes back sees the chat with labels, not ids
  const rejoined = next(white, "rejoin_game");
  white.emit("join_room", { roomId });
  const { chatMessages } = await rejoined;
  assert.ok(chatMessages.length >= 3);
  assert.ok(chatMessages.filter((m) => !m.fromSelf).every((m) => !String(m.playerId).includes("std-")));
  assert.ok(chatMessages.some((m) => m.fromSelf));
});

test("B24: threefold repetition ends standard and custom games", async () => {
  const shuffle = ["g1f3", "g8f6", "f3g1", "f6g8", "g1f3", "g8f6", "f3g1", "f6g8"];
  const { white, black, play } = await startStandard();
  const ended = next(white, "game_ended");
  for (const [i, uci] of shuffle.entries()) {
    await play(i % 2 ? black : white, uci.slice(0, 2), uci.slice(2));
  }
  assert.deepEqual(await ended, { reason: "Draw by Repetition", result: "0", status: "ended" });

  // (a rook that has moved is another position than the start: the third time comes at the 10th move)
  const rooks = [["a1", "b1"], ["a8", "b8"], ["b1", "a1"], ["b8", "a8"]];
  const custom = await startGame(
    project({ a1: ["white", "rook"], a8: ["black", "rook"], e1: ["white", "king"], e8: ["black", "king"] }),
  );
  const customEnded = next(custom.white, "game_ended");
  for (const [i, [from, to]] of [...rooks, ...rooks, ...rooks].slice(0, 10).entries()) {
    await custom.move(i % 2 ? custom.black : custom.white, from, to);
  }
  const result = await customEnded;
  assert.equal(result.reason, "threefold-repetition");
  assert.equal(result.result, "0");
});

test("B19: a rematch of a custom game is a custom game with swapped colors", async () => {
  const match = await startGame(
    project({ a1: ["white", "rook"], e1: ["white", "king"], e8: ["black", "king"] }),
  );
  const ended = next(match.black, "game_ended");
  match.white.emit("resign");
  await ended;
  const accepted = Promise.all([next(match.white, "rematch_accepted"), next(match.black, "rematch_accepted")]);
  match.white.emit("request_rematch");
  await next(match.black, "rematch_requested");
  match.black.emit("request_rematch");
  const [{ newRoomId }] = await accepted;

  const rejoined = next(match.white, "rejoin_game");
  match.white.emit("join_room", { roomId: newRoomId });
  const view = await rejoined;
  assert.equal(view.isCustom, true);
  assert.equal(view.color, "black");
  assert.equal(view.status, "playing");
  assert.equal(occupied(view.boardState).a1, "white rook");
});

test("B21: quick match works without Redis and never matches a player with themself", async () => {
  const lonely = await player("quick-1");
  const searching = next(lonely, "quick_search_started");
  lonely.emit("find_match");
  await searching;
  lonely.emit("find_match");
  lonely.emit("find_match");
  assert.deepEqual(await collect(lonely, "match_found", 500), []);

  const other = await player("quick-2");
  const found = Promise.all([next(lonely, "match_found"), next(other, "match_found")]);
  other.emit("find_match");
  const [a, b] = await found;
  assert.equal(a.roomId, b.roomId);
  assert.notEqual(a.color, b.color);
});

test("B14: the kind of a room can be asked before registering", async () => {
  const match = await startGame(project({ e1: ["white", "king"], e8: ["black", "king"] }));
  const stranger = raw();
  await next(stranger, "connect");
  const answer = await new Promise((resolve) => stranger.emit("probe_room", { roomId: match.roomId }, resolve));
  assert.equal(answer.isCustom, true);
  assert.equal(answer.color, "");
  assert.ok(answer.boardState.squares);
  const none = await new Promise((resolve) => stranger.emit("probe_room", { roomId: "NOSUCHROOM" }, resolve));
  assert.equal(none, null);
});

test("B15 and C8: leaving a room, or making a new one, ends the game for the opponent", async () => {
  const { white, black, roomId } = await startStandard();
  const told = next(white, "game_ended");
  black.emit("leave_room", { roomId });
  assert.deepEqual(await told, { reason: "Resigned", result: "w", status: "ended", by: "black" });

  const second = await startStandard();
  const resigned = next(second.black, "game_ended");
  const created = next(second.white, "room_created");
  second.white.emit("create_room", {});
  const { roomId: newRoom } = await created;
  assert.equal((await resigned).result, "b");
  assert.notEqual(newRoom, second.roomId);
  // the old room no longer hears the player
  const heard = collect(second.black, "chat_message");
  second.white.emit("chat_message", { message: "anybody there?" });
  assert.deepEqual(await heard, []);
});

test("D52: finished games get no more positions", async () => {
  const { white, black } = await startStandard();
  const ended = next(black, "game_ended");
  white.emit("resign");
  await ended;
  assert.deepEqual(await collect(black, "receive_fen", 5600), []);
});

test("B25: the HTTP API does not leak, is not an open proxy and limits feedback", async () => {
  const url = (path) => `http://127.0.0.1:${port}${path}`;
  const post = (path, body, headers = {}) =>
    fetch(url(path), { method: "POST", headers: { "content-type": "application/json", ...headers }, body });

  const chat = await post("/api/chat", JSON.stringify({ message: "hi" }));
  assert.equal(chat.status, 404);
  const noBody = await fetch(url("/api/chat"), { method: "POST" });
  assert.ok(noBody.status < 500);
  assert.doesNotMatch(await noBody.text(), /at |node_modules/);

  const broken = await post("/api/feedback", "{not json");
  assert.equal(broken.status, 400);
  assert.doesNotMatch(await broken.text(), /at |node_modules|SyntaxError/);
  assert.equal((await post("/api/feedback", JSON.stringify({}))).status, 400);

  // too many in a short time
  const statuses = [];
  for (let i = 0; i < 8; i++) statuses.push((await post("/api/feedback", JSON.stringify({ message: "hello" }))).status);
  assert.ok(statuses.includes(429), `no 429 in ${statuses}`);

  // a page of another site is not allowed to read answers
  const cors = await fetch(url("/api/feedback"), { method: "OPTIONS", headers: { origin: "https://evil.example", "access-control-request-method": "POST" } });
  assert.equal(cors.headers.get("access-control-allow-origin"), null);
  const own = await fetch(url("/api/feedback"), { method: "OPTIONS", headers: { origin: "http://localhost:3000", "access-control-request-method": "POST" } });
  assert.equal(own.headers.get("access-control-allow-origin"), "http://localhost:3000");
});

// ---------------------------------------------------------------------------------------------
// Restarts of the server with Redis (needs a redis-server binary)

import { existsSync } from "node:fs";

const hasRedis = ["/usr/bin/redis-server", "/usr/local/bin/redis-server"].find((p) => existsSync(p));

function spawnProcess(command, args, env, ready) {
  const child = spawn(command, args, { cwd: serverDir, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  child.stderr.on("data", (d) => (output += d));
  return new Promise((resolve, reject) => {
    child.stdout.on("data", (d) => {
      output += d;
      if (output.includes(ready)) resolve(child);
    });
    child.on("exit", (code) => reject(new Error(`${command} exited with ${code}\n${output}`)));
  });
}

test("B20: a custom game continues where it was after the server restarts", { skip: !hasRedis }, async () => {
  const redisPort = 6400 + Math.floor(Math.random() * 500);
  const redis = await spawnProcess(hasRedis, ["--port", String(redisPort), "--save", "", "--appendonly", "no"], {}, "Ready to accept");
  const children = [redis];
  const env = (p) => ({ PORT: String(p), REDIS_URL: `redis://127.0.0.1:${redisPort}` });
  const connect = async (p, id, token) => {
    const socket = io(`http://127.0.0.1:${p}`, { transports: ["websocket"] });
    sockets.push(socket);
    await next(socket, "connect");
    const answer = next(socket, "player_registered");
    socket.emit("register_player", { playerId: id, token });
    return { socket, ...(await answer) };
  };
  try {
    const portA = port + 600;
    const first = await spawnProcess(process.execPath, ["new_server.js"], env(portA), "Server running on port");
    children.push(first);
    const rooks = project(
      { a2: ["white", "pawn"], a1: ["white", "rook"], e1: ["white", "king"], e8: ["black", "king"], h8: ["black", "rook"] },
    );
    const w = await connect(portA, "redis-white");
    const b = await connect(portA, "redis-black");
    const created = next(w.socket, "room_created");
    w.socket.emit("create_room", { customData: rooks });
    const { roomId } = await created;
    const started = next(b.socket, "start_game");
    b.socket.emit("join_room", { roomId });
    await started;

    const play = async (who, from, to) => {
      const seen = next(w.socket, "move");
      who.socket.emit("move", { from, to });
      return seen;
    };
    await play(w, "a2", "a4");
    await play(b, "h8", "h5");
    const last = await play(w, "a1", "a3");
    assert.equal(last.turn, "b");

    await sleep(300); // (the move is saved right after it is sent)
    first.kill();
    await new Promise((resolve) => first.once("exit", resolve));
    const portB = port + 601;
    const second = await spawnProcess(process.execPath, ["new_server.js"], env(portB), "Server running on port");
    children.push(second);

    // the same players, with the tokens the first server gave them
    const rejoined = (async () => {
      const socket = io(`http://127.0.0.1:${portB}`, { transports: ["websocket"] });
      sockets.push(socket);
      await next(socket, "connect");
      const again = next(socket, "rejoin_game");
      socket.emit("register_player", { playerId: "redis-white", token: w.token });
      return { socket, state: await again };
    })();
    const { state } = await rejoined;
    assert.equal(state.isCustom, true);
    assert.equal(state.status, "playing");
    assert.equal(state.turn, "b");
    assert.equal(state.color, "white");
    assert.equal(state.history.length, 3);
    assert.deepEqual(state.boardState.squares, last.boardState.squares);
    assert.equal(state.boardState.turn, "black");
    assert.deepEqual(state.boardState.history, last.boardState.history);

    // black moves on from there, and the rook that moved before stays a piece that has moved
    const black = await connect(portB, "redis-black", b.token);
    const told = next(black.socket, "move");
    black.socket.emit("move", { from: "h5", to: "h6" });
    const after = await told;
    assert.equal(occupied(after.boardState).h6, "black rook");
    assert.equal(occupied(after.boardState).a3, "white rook");
    assert.equal(after.boardState.squares.a3.hasMoved, true);
    assert.equal(after.turn, "w");
  } finally {
    children.forEach((child) => child.kill());
  }
});

test("B21: with Redis a player searching twice is not matched with themself", { skip: !hasRedis }, async () => {
  const redisPort = 6900 + Math.floor(Math.random() * 400);
  const redis = await spawnProcess(hasRedis, ["--port", String(redisPort), "--save", "", "--appendonly", "no"], {}, "Ready to accept");
  const p = port + 700;
  let srv;
  try {
    srv = await spawnProcess(process.execPath, ["new_server.js"], { PORT: String(p), REDIS_URL: `redis://127.0.0.1:${redisPort}` }, "Server running on port");
    const connect = async (id) => {
      const socket = io(`http://127.0.0.1:${p}`, { transports: ["websocket"] });
      sockets.push(socket);
      await next(socket, "connect");
      const answer = next(socket, "player_registered");
      socket.emit("register_player", { playerId: id });
      await answer;
      return socket;
    };
    const one = await connect("rq-1");
    one.emit("find_match");
    one.emit("find_match");
    assert.deepEqual(await collect(one, "match_found", 500), []);
    const two = await connect("rq-2");
    const found = Promise.all([next(one, "match_found"), next(two, "match_found")]);
    two.emit("find_match");
    const [a, b] = await found;
    assert.equal(a.roomId, b.roomId);
  } finally {
    srv?.kill();
    redis.kill();
  }
});

// ---------------------------------------------------------------------------------------------
// Second round: quick match, finished rooms, limits, project validation

/** Connects to the server on `where`, registers (a token comes back to rejoin with) and resolves { socket, id, token }. */
async function connectTo(where, id, token) {
  const socket = io(`http://127.0.0.1:${where}`, { transports: ["websocket"] });
  sockets.push(socket);
  await next(socket, "connect");
  const answer = next(socket, "player_registered");
  socket.emit("register_player", { playerId: id, token });
  const registration = await answer;
  return { socket, id, token: registration.token };
}

test("N10: a player who closed the page is not matched, whatever they do next", async () => {
  const gone = await connectTo(port, "n10-gone");
  const searching = next(gone.socket, "quick_search_started");
  gone.socket.emit("find_match");
  await searching;
  gone.socket.close();
  await sleep(100);
  // the same player is back (a new socket), but not searching
  const back = await connectTo(port, "n10-gone", gone.token);
  const waiting = await connectTo(port, "n10-waiting");
  waiting.socket.emit("find_match");
  assert.deepEqual(await collect(back.socket, "match_found", 400), []);
  assert.deepEqual(await collect(waiting.socket, "match_found", 100), []);
  // somebody who searches now is matched with the one who waits
  const third = await connectTo(port, "n10-third");
  const found = Promise.all([next(waiting.socket, "match_found"), next(third.socket, "match_found")]);
  third.socket.emit("find_match");
  const [a, b] = await found;
  assert.equal(a.roomId, b.roomId);

  // cancelling takes a player out of the queue, too
  const quitter = await connectTo(port, "n10-quitter");
  quitter.socket.emit("find_match");
  const cancelled = next(quitter.socket, "search_cancelled");
  quitter.socket.emit("cancel_search");
  await cancelled;
  const other = await connectTo(port, "n10-other");
  other.socket.emit("find_match");
  assert.deepEqual(await collect(quitter.socket, "match_found", 400), []);
});

test("N10: with Redis a player who closed the page is not matched either", { skip: !hasRedis }, async () => {
  const redisPort = 6900 + Math.floor(Math.random() * 400);
  const redis = await spawnProcess(hasRedis, ["--port", String(redisPort), "--save", "", "--appendonly", "no"], {}, "Ready to accept");
  const p = port + 750;
  let srv;
  try {
    srv = await spawnProcess(process.execPath, ["new_server.js"], { PORT: String(p), REDIS_URL: `redis://127.0.0.1:${redisPort}` }, "Server running on port");
    const gone = await connectTo(p, "n10r-gone");
    const searching = next(gone.socket, "quick_search_started");
    gone.socket.emit("find_match");
    await searching;
    gone.socket.close();
    await sleep(150);
    const back = await connectTo(p, "n10r-gone", gone.token);
    const waiting = await connectTo(p, "n10r-waiting");
    waiting.socket.emit("find_match");
    assert.deepEqual(await collect(back.socket, "match_found", 500), []);
    const third = await connectTo(p, "n10r-third");
    const found = Promise.all([next(waiting.socket, "match_found"), next(third.socket, "match_found")]);
    third.socket.emit("find_match");
    const [a, b] = await found;
    assert.equal(a.roomId, b.roomId);
  } finally {
    srv?.kill();
    redis.kill();
  }
});

test("N11: after a game ends, a player who reconnects is still in the room for rematch and chat", async () => {
  const white = await connectTo(port, "n11-white");
  const black = await connectTo(port, "n11-black");
  const created = next(white.socket, "room_created");
  white.socket.emit("create_room", {});
  const { roomId } = await created;
  const started = next(black.socket, "start_game");
  black.socket.emit("join_room", { roomId });
  await started;
  const ended = next(black.socket, "game_ended");
  white.socket.emit("resign");
  await ended;

  // white's page reloads or the connection is cut: a new socket, the same player
  white.socket.close();
  await sleep(100);
  const again = io(`http://127.0.0.1:${port}`, { transports: ["websocket"] });
  sockets.push(again);
  await next(again, "connect");
  const rejoined = next(again, "rejoin_game");
  again.emit("register_player", { playerId: white.id, token: white.token });
  const view = await rejoined;
  assert.equal(view.status, "ended");
  assert.equal(view.color, "white");
  assert.equal(view.result, "b");

  // chat and the rematch reach the returned player
  const heard = next(again, "chat_message");
  black.socket.emit("chat_message", { message: "gg" });
  assert.equal((await heard).message, "gg");
  // the finished game is not played on
  const moves = collect(again, "move", 300);
  black.socket.emit("move", { from: "e7", to: "e5" });
  white.socket.emit("move", { from: "e2", to: "e4" });
  again.emit("move", { from: "e2", to: "e4" });
  assert.deepEqual(await moves, []);

  const asked = next(again, "rematch_requested");
  black.socket.emit("request_rematch");
  assert.equal((await asked).from, "black");
  const accepted = Promise.all([next(again, "rematch_accepted"), next(black.socket, "rematch_accepted")]);
  again.emit("request_rematch");
  const [{ newRoomId }] = await accepted;
  assert.notEqual(newRoomId, roomId);
});

// A server with small limits and quick cleanups
let limitedServer;
let limitedPort;
async function limited() {
  if (!limitedServer) {
    limitedPort = port + 800;
    limitedServer = await spawnProcess(
      process.execPath,
      ["new_server.js"],
      {
        PORT: String(limitedPort),
        REDIS_URL: "redis://127.0.0.1:1",
        MAX_ROOMS: "6",
        ROOM_CREATE_PER_IP: "4",
        CHAT_HISTORY_LIMIT: "3",
        MAX_ROOM_MEMBERS: "3",
        ENDED_ROOM_IDLE_MS: "300",
        ROOM_SWEEP_MS: "100",
      },
      "Server running on port",
    );
    after(() => limitedServer.kill());
  }
  return limitedPort;
}

test("N12: chat history is capped, rooms are capped per address and in total, finished rooms are removed", async () => {
  const p = await limited();
  const a = await connectTo(p, "n12-a");
  const b = await connectTo(p, "n12-b");
  const created = next(a.socket, "room_created");
  a.socket.emit("create_room", {});
  const { roomId } = await created;
  const started = next(b.socket, "start_game");
  b.socket.emit("join_room", { roomId });
  await started;

  // chat history
  for (let i = 1; i <= 5; i++) {
    const heard = next(b.socket, "chat_message");
    a.socket.emit("chat_message", { message: `m${i}` });
    await heard;
  }
  const probe = connectTo(p, "n12-reader");
  const reader = await probe;
  const watching = next(reader.socket, "rejoin_game");
  reader.socket.emit("join_room", { roomId });
  assert.deepEqual((await watching).chatMessages.map((m) => m.message), ["m3", "m4", "m5"]);

  // room members: players and spectators together
  const crowd = await connectTo(p, "n12-crowd");
  const full = next(crowd.socket, "error");
  crowd.socket.emit("join_room", { roomId });
  assert.equal((await full).code, "room_full");

  // finished rooms stay for a while (rematch) and then go
  const ended = next(b.socket, "game_ended");
  a.socket.emit("resign");
  await ended;
  const ask = (code) => new Promise((resolve) => reader.socket.emit("probe_room", { roomId: code }, resolve));
  assert.ok(await ask(roomId));
  await sleep(700);
  assert.equal(await ask(roomId), null);

  // creating rooms: per address, 4 so far in this server (a's room above is the first)
  const maker = await connectTo(p, "n12-maker");
  let last;
  for (let i = 0; i < 3; i++) {
    const made = next(maker.socket, "room_created");
    maker.socket.emit("create_room", {});
    last = await made;
  }
  assert.ok(last.roomId);
  const refused = next(maker.socket, "error");
  maker.socket.emit("create_room", {});
  const error = await refused;
  assert.equal(error.code, "rate_limited");
  assert.match(error.message, /Too many rooms/);
});

test("N12: when the server holds its limit of rooms a new room is refused with a clear error", async () => {
  // its own server: the limit counts every room that exists
  const p = port + 850;
  const srv = await spawnProcess(process.execPath, ["new_server.js"], { PORT: String(p), REDIS_URL: "redis://127.0.0.1:1", MAX_ROOMS: "2" }, "Server running on port");
  try {
    const players = await Promise.all(["n12f-1", "n12f-2", "n12f-3"].map((id) => connectTo(p, id)));
    for (const { socket } of players.slice(0, 2)) {
      const made = next(socket, "room_created");
      socket.emit("create_room", {});
      await made;
    }
    const refused = next(players[2].socket, "error");
    players[2].socket.emit("create_room", {});
    const error = await refused;
    assert.equal(error.code, "server_full");
    // somebody who already has a room can start over: their old room goes first
    const again = next(players[0].socket, "room_created");
    players[0].socket.emit("create_room", {});
    assert.ok((await again).roomId);
  } finally {
    srv.kill();
  }
});

/** Sends a project to create_room and resolves with the error message or "created". */
async function tryProject(customData) {
  const { socket } = await connectTo(port, `n14-${++games}-${Math.random().toString(36).slice(2, 8)}`);
  const answer = Promise.race([
    next(socket, "room_created").then(() => "created"),
    next(socket, "error").then((e) => e),
  ]);
  socket.emit("create_room", { customData });
  const result = await answer;
  socket.close();
  return result;
}

test("N14/N15: projects with a board, pieces or logic that are too big are refused", async () => {
  const tooBig = async (customData, pattern) => {
    const result = await tryProject(customData);
    assert.equal(result.code, "invalid_setup", JSON.stringify(result));
    assert.match(result.message, pattern);
  };
  // the largest board with letters for its files is fine, one more column is not
  assert.equal(await tryProject({ ...project({ a1: ["white", "king"] }), cols: 26, rows: 32 }), "created");
  await tooBig({ ...project({}), cols: 27 }, /columns/);
  await tooBig({ ...project({}), rows: 33 }, /rows/);
  await tooBig({ ...project({}), cols: 0 }, /columns/);
  await tooBig({ ...project({}), gridType: "weird" }, /grid/);

  // pieces: more than the board has squares
  const crowded = {};
  for (let x = 0; x < 3; x++) for (let y = 0; y < 3; y++) crowded[`${x},${y}`] = { color: "white", type: "pawn" };
  await tooBig({ rows: 2, cols: 2, placedPieces: crowded }, /too many pieces/);
  await tooBig({ ...project({}), placedPieces: { "0,0": 5 } }, /invalid piece/);
  await tooBig({ ...project({}), placedPieces: { "../../x": { color: "white", type: "pawn" } } }, /square/);
  const kinds = Array.from({ length: 65 }, (_, i) => ({ type: `k${i}`, name: `k${i}`, moves: [] }));
  await tooBig({ ...project({}), customPieces: kinds }, /custom pieces/);
  await tooBig({ ...project({}), customPieces: [{ type: "k", moves: new Array(1001).fill({ kind: "run", x: 0, y: 1 }) }] }, /too many moves/);

  // logic: the number of blocks, how long a chain of blocks is, and nesting of the values in them
  const blocks = (n) =>
    Array.from({ length: n }, (_, i) => ({ instanceId: `b${i}`, type: "effect", id: "kill", childId: i + 1 < n ? `b${i + 1}` : undefined, socketValues: {} }));
  const spread = (n) => Array.from({ length: n }, (_, i) => ({ instanceId: `b${i}`, type: "effect", id: "kill", socketValues: {} }));
  await tooBig({ ...project({}), customPieces: [{ type: "k", name: "k", logic: spread(201) }] }, /logic blocks/);
  await tooBig({ ...project({}), customPieces: [{ type: "k", name: "k", logic: blocks(60) }] }, /nested deeper/);
  let deep = { x: 1 };
  for (let i = 0; i < 100; i++) deep = { deep };
  await tooBig({ ...project({}), customPieces: [{ type: "k", name: "k", logic: [{ instanceId: "a", type: "effect", id: "kill", socketValues: deep }] }] }, /too large or too deeply/);
  await tooBig({ ...project({}), squareLogic: { a1: { logic: spread(201) } } }, /logic blocks/);
  // a chain that loops back is stopped by the engine, it is not an error of the project
  const loop = [
    { instanceId: "t", type: "trigger", id: "on-move", childId: "e", socketValues: {} },
    { instanceId: "e", type: "effect", id: "kill", childId: "t", socketValues: {} },
  ];
  assert.equal(await tryProject({ ...project({ a1: ["white", "king"] }), customPieces: [{ type: "k", name: "k", logic: loop }] }), "created");
  // a piece with 200 blocks in a chain of 50 is within the limits
  assert.equal(await tryProject({ ...project({ a1: ["white", "king"] }), customPieces: [{ type: "k", name: "k", logic: blocks(50) }] }), "created");
});
