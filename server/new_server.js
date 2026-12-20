import express from "express";
import http from "http";
import { Server } from "socket.io";
import cors from "cors";
import { v4 as uuidv4 } from "uuid";
import { Chess } from "chess.js";
import path from "path";
import { createRequire } from "module";
import * as os from "os";
import { fileURLToPath } from "url";
import { createClient } from "redis";
import crypto from "crypto";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const require = createRequire(import.meta.url);
// Custom games run on the client's engine, bundled by `npm run build` (see engine-entry.js)
import { BoardClass, Piece, Game as EngineGame, LogicRunner } from "./build/engine.js";

// Import Stockfish pool for efficient engine management
import { stockfishPool } from "./stockfish-pool.js";
import { serializeEngineState, restoreEngineState } from "./engine-state.js";

// Redis client initialization (optional for development)
let redisClient = null;
let redisEnabled = false;

async function initRedis() {
  return new Promise((resolve) => {
    let client = null;
    let timeoutReached = false;
    let connectionSucceeded = false;

    const timeout = setTimeout(() => {
      timeoutReached = true;
      if (!connectionSucceeded) {
        console.warn(
          "⚠️  Redis connection timeout - running without persistence. Multiplayer matchmaking will be disabled.",
        );
        console.warn(
          "   For full functionality, start Redis: docker run -d -p 6379:6379 redis",
        );
        // Disconnect the client if still trying
        if (client) {
          try {
            client.disconnect().catch(() => {});
          } catch (e) {}
        }
        resolve(false);
      }
    }, 3000); // 3 second timeout

    (async () => {
      try {
        client = createClient({
          url: process.env.REDIS_URL || "redis://localhost:6379",
        });

        client.on("error", (err) => {
          // Suppress error logs - we'll handle connection failure gracefully
          if (!timeoutReached && !redisEnabled) {
            // Only log the first error
            console.debug("Redis connection attempt failed");
          }
        });

        await client.connect();
        connectionSucceeded = true;

        if (!timeoutReached) {
          clearTimeout(timeout);
          redisClient = client;
          redisEnabled = true;
          console.log("✅ Connected to Redis");
          resolve(true);
        } else {
          // Connection succeeded after timeout - disconnect it
          try {
            await client.disconnect();
          } catch (e) {}
          resolve(false);
        }
      } catch (err) {
        if (!timeoutReached) {
          clearTimeout(timeout);
          console.warn(
            "⚠️  Redis not available - running without persistence. Multiplayer matchmaking will be disabled.",
          );
          console.warn(
            "   For full functionality, start Redis: docker run -d -p 6379:6379 redis",
          );
          resolve(false);
        }
      }
    })();
  });
}
await initRedis();

// --- Configuration -------------------------------------------------------------------------

// Origins of the web app that may talk to this server (ALLOWED_ORIGINS=a,b,c overrides them)
const DEFAULT_ORIGINS = [
  "https://chessperiment.app",
  "https://www.chessperiment.app",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
];
const PREVIEW_ORIGIN = /^https:\/\/(?:pr-\d+|beta)\.chessperiment\.app$/;
const allowedOrigins = process.env.ALLOWED_ORIGINS
  ? process.env.ALLOWED_ORIGINS.split(",").map((o) => o.trim()).filter(Boolean)
  : DEFAULT_ORIGINS;
function isAllowedOrigin(origin) {
  // Requests without an Origin header are not from a browser page
  if (!origin) return true;
  if (allowedOrigins.includes(origin)) return true;
  return !process.env.ALLOWED_ORIGINS && PREVIEW_ORIGIN.test(origin);
}
const corsOptions = {
  origin: (origin, callback) => callback(null, isAllowedOrigin(origin)),
  methods: ["GET", "POST"],
};

const MAX_BUFFER_BYTES = Number(process.env.MAX_HTTP_BUFFER_SIZE) || 1e6; // custom games carry their pieces' images
const CHAT_MAX_LENGTH = 500;
// Limits. Every one can be changed through the environment; a value that is not a positive
// number falls back to the default.
const envNumber = (name, fallback) => {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
};
const CHAT_HISTORY_LIMIT = envNumber("CHAT_HISTORY_LIMIT", 200); // messages kept per room
const MAX_ROOMS = envNumber("MAX_ROOMS", 5000); // rooms that exist at once
const MAX_ROOM_MEMBERS = envNumber("MAX_ROOM_MEMBERS", 100); // sockets (players and spectators) in one room
const ROOM_CREATE_PER_IP = envNumber("ROOM_CREATE_PER_IP", 30); // rooms one address may create ...
const ROOM_CREATE_WINDOW_MS = envNumber("ROOM_CREATE_WINDOW_MS", 10 * 60 * 1000); // ... per this long
const ROOM_IDLE_MS = envNumber("ROOM_IDLE_MS", 60 * 60 * 1000); // rooms nobody played in are removed after this
const ENDED_ROOM_IDLE_MS = envNumber("ENDED_ROOM_IDLE_MS", 30 * 60 * 1000); // finished rooms are kept this long (rematch, chat)
const ROOM_SWEEP_MS = envNumber("ROOM_SWEEP_MS", 10 * 60 * 1000); // how often rooms are checked for the two above
// Size limits of custom games (the board's squares are named with the letters a-z)
const MAX_BOARD_COLS = Math.min(26, envNumber("MAX_BOARD_COLS", 26));
const MAX_BOARD_ROWS = envNumber("MAX_BOARD_ROWS", 32);
const MAX_PLACED_PIECES = envNumber("MAX_PLACED_PIECES", 1024);
const MAX_CUSTOM_PIECES = envNumber("MAX_CUSTOM_PIECES", 64);
const MAX_PIECE_RULES = envNumber("MAX_PIECE_RULES", 1000); // move rules of one piece
const MAX_LOGIC_BLOCKS = envNumber("MAX_LOGIC_BLOCKS", 200); // logic blocks of one piece or square
const MAX_LOGIC_DEPTH = envNumber("MAX_LOGIC_DEPTH", 50); // longest chain of blocks that run after one another
const MAX_SQUARE_LOGICS = envNumber("MAX_SQUARE_LOGICS", 1024);
const MAX_PROJECT_NODES = envNumber("MAX_PROJECT_NODES", 200000); // values (objects, arrays, strings...) in a whole game setup
const MAX_PROJECT_DEPTH = envNumber("MAX_PROJECT_DEPTH", 32); // how deep objects and arrays may be nested
const RECLAIM_AFTER_MS = 60 * 1000; // a seat of a disconnected player can be taken after this long

// --- Player identity -----------------------------------------------------------------------
// A player id is only proof of who somebody is together with a token the server signed for it.
let tokenSecret = process.env.PLAYER_TOKEN_SECRET || null;
async function initTokenSecret() {
  if (tokenSecret) return;
  // Without a configured secret, share a random one through Redis so that tokens survive restarts
  const fresh = crypto.randomBytes(32).toString("hex");
  if (redisEnabled && redisClient) {
    try {
      await redisClient.set("playerTokenSecret", fresh, { NX: true });
      tokenSecret = await redisClient.get("playerTokenSecret");
    } catch (err) {
      console.error("Could not read the token secret from Redis:", err);
    }
  }
  if (!tokenSecret) {
    tokenSecret = fresh;
    console.warn(
      "⚠️  PLAYER_TOKEN_SECRET is not set - player tokens are only valid until this server restarts. Set it in the environment.",
    );
  }
}
await initTokenSecret();

const signPlayerId = (playerId) =>
  crypto.createHmac("sha256", tokenSecret).update(`player:${playerId}`).digest("base64url");
function verifyPlayerToken(playerId, token) {
  if (typeof token !== "string" || token.length < 20 || token.length > 100) return false;
  const expected = Buffer.from(signPlayerId(playerId));
  const given = Buffer.from(token);
  return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}
const PLAYER_ID_PATTERN = /^[\w.@:-]{1,100}$/;
const claimedPlayerIds = new Set(); // ids this process has handed a token to
// A label of a player that other players in the same room can see instead of the id
const senderLabel = (roomId, playerId) =>
  crypto.createHmac("sha256", tokenSecret).update(`sender:${roomId}:${playerId}`).digest("hex").substring(0, 12);

// --- Small payload helpers (the server must survive any payload) ---------------------------
const isPlainObject = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const asObject = (v) => (isPlainObject(v) ? v : {});
/** A trimmed string of at most `max` characters, or null for anything else. */
const asString = (v, max = 200) => (typeof v === "string" && v.length <= max ? v.trim() : null);
const SQUARE_PATTERN = /^[a-z]{1,2}\d{1,2}$|^-?\d{1,3},-?\d{1,3}$/i;
const asSquare = (v) => {
  const s = asString(v, 12);
  return s && SQUARE_PATTERN.test(s) ? s : null;
};
const ROOM_ID_PATTERN = /^[A-Z0-9_.@:-]{1,140}$/;
const asRoomId = (v) => {
  const s = asString(v, 140);
  const upper = s ? s.toUpperCase() : null;
  return upper && ROOM_ID_PATTERN.test(upper) ? upper : null;
};
/** True when `value` has more than `maxNodes` values in it or is nested deeper than `maxDepth`. */
function tooBig(value, maxNodes, maxDepth) {
  let nodes = 0;
  const stack = [[value, 1]];
  while (stack.length > 0) {
    const [current, depth] = stack.pop();
    if (++nodes > maxNodes || depth > maxDepth) return true;
    if (current && typeof current === "object") {
      for (const child of Array.isArray(current) ? current : Object.values(current)) stack.push([child, depth + 1]);
    }
  }
  return false;
}

/** The length of the longest chain of blocks that run one after another in a piece's logic. */
function logicDepth(blocks) {
  const byId = new Map();
  for (const block of blocks) if (isPlainObject(block) && typeof block.instanceId === "string") byId.set(block.instanceId, block);
  const memo = new Map();
  const walk = (block, path) => {
    if (memo.has(block)) return memo.get(block);
    if (path.has(block)) return 0; // a loop: the engine stops it when it runs
    path.add(block);
    let longest = 0;
    for (const key of ["childId", "thenChildId", "elseChildId"]) {
      const child = typeof block[key] === "string" ? byId.get(block[key]) : null;
      if (child) longest = Math.max(longest, walk(child, path));
    }
    path.delete(block);
    memo.set(block, longest + 1);
    return longest + 1;
  };
  let deepest = 0;
  for (const block of byId.values()) deepest = Math.max(deepest, walk(block, new Set()));
  return deepest;
}

/** Checks a list of logic blocks. Returns the reason it is not acceptable, or null. */
function checkLogic(blocks, what) {
  if (blocks === undefined || blocks === null) return null;
  if (!Array.isArray(blocks)) return `${what}: logic must be a list`;
  if (blocks.length > MAX_LOGIC_BLOCKS) return `${what}: more than ${MAX_LOGIC_BLOCKS} logic blocks`;
  if (blocks.some((block) => !isPlainObject(block))) return `${what}: invalid logic block`;
  if (logicDepth(blocks) > MAX_LOGIC_DEPTH) return `${what}: logic blocks are nested deeper than ${MAX_LOGIC_DEPTH}`;
  return null;
}

/**
 * Checks the project of a custom game that a client sends, before the engine is built from it.
 * Returns why it is not acceptable, or null.
 */
function checkCustomData(data) {
  if (!isPlainObject(data)) return "the game setup is not an object";
  const size = (n, max, name) =>
    n === undefined || (Number.isInteger(n) && n >= 1 && n <= max) ? null : `${name} must be a whole number from 1 to ${max}`;
  const sizeError = size(data.cols, MAX_BOARD_COLS, "columns") || size(data.rows, MAX_BOARD_ROWS, "rows");
  if (sizeError) return sizeError;
  if (tooBig(data, MAX_PROJECT_NODES, MAX_PROJECT_DEPTH)) return "the game setup is too large or too deeply nested";
  if (data.gridType !== undefined && data.gridType !== "square" && data.gridType !== "hex") return "unknown grid type";

  const squares = (data.cols || 8) * (data.rows || 8);
  const placed = data.placedPieces;
  if (placed !== undefined && placed !== null) {
    if (!isPlainObject(placed)) return "placed pieces must be an object";
    const entries = Object.entries(placed);
    if (entries.length > Math.min(MAX_PLACED_PIECES, squares)) return "too many pieces on the board";
    for (const [square, piece] of entries) {
      if (!/^[a-z]\d{1,2}$|^-?\d{1,3},-?\d{1,3}$/i.test(square)) return "invalid square of a piece";
      if (!isPlainObject(piece) || typeof piece.type !== "string" || typeof piece.color !== "string") return "invalid piece";
    }
  }
  for (const key of ["activeSquares"]) {
    const list = data[key];
    if (list === undefined || list === null) continue;
    if (!Array.isArray(list) || list.length > squares || list.some((sq) => typeof sq !== "string" || sq.length > 12)) {
      return "invalid active squares";
    }
  }
  const squareLogic = data.squareLogic;
  if (squareLogic !== undefined && squareLogic !== null) {
    if (!isPlainObject(squareLogic)) return "square logic must be an object";
    const entries = Object.entries(squareLogic);
    if (entries.length > Math.min(MAX_SQUARE_LOGICS, squares)) return "too many squares with logic";
    for (const [square, def] of entries) {
      if (!isPlainObject(def)) return "invalid square logic";
      const blocks = def.logic ?? def.blocks;
      const problem = checkLogic(blocks, `square ${square}`);
      if (problem) return problem;
    }
  }
  const pieces = data.customPieces;
  if (pieces !== undefined && pieces !== null) {
    if (!Array.isArray(pieces)) return "custom pieces must be a list";
    if (pieces.length > MAX_CUSTOM_PIECES) return `more than ${MAX_CUSTOM_PIECES} custom pieces`;
    for (const piece of pieces) {
      if (!isPlainObject(piece)) return "invalid custom piece";
      const name = String(piece.name || piece.type || "piece").substring(0, 40);
      for (const key of ["rules", "moves"]) {
        if (piece[key] === undefined || piece[key] === null) continue;
        if (!Array.isArray(piece[key]) || piece[key].length > MAX_PIECE_RULES) return `${name}: too many moves`;
      }
      const problem = checkLogic(piece.logic, name);
      if (problem) return problem;
    }
  }
  return null;
}
const ack = (callback, value) => {
  if (typeof callback !== "function") return;
  try {
    callback(value);
  } catch (err) {
    console.error("[Ack] Callback failed:", err);
  }
};

// Last resort: one bad request must not take the process (and everybody's games) down
process.on("unhandledRejection", (err) => console.error("[Unhandled rejection]", err));
process.on("uncaughtException", (err) => console.error("[Uncaught exception]", err));

const app = express();
app.set("trust proxy", process.env.TRUST_PROXY ? Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY : 1);
app.use(cors(corsOptions));
const server = http.createServer(app);
const io = new Server(server, {
  cors: corsOptions,
  maxHttpBufferSize: MAX_BUFFER_BYTES,
});
// "Ask user" questions of a custom game that still wait for their player
function openAsks(game) {
  return game.asks ? [...game.asks.values()] : [];
}

// Ends a custom game on a "win" (a piece's win block or a lost king), checkmate, stalemate or a
// draw by the rules of chess (in that order)
function endCustomGameIfOver(game, roomId) {
  const engine = game.gameEngine;
  const status = engine.getGameStatus();
  const winner = engine.getWinner();
  let reason = status;
  if (winner) {
    game.status = "ended";
    game.result = winner === "white" ? "w" : "b";
    reason = status === "king-lost" ? "king-lost" : "custom rule";
  } else if (status === "checkmate") {
    game.status = "ended";
    const loser = engine.getTurn();
    game.result = loser === "white" ? "b" : "w";
  } else if (status === "stalemate") {
    game.status = "ended";
    game.result = "0";
  } else if (status === "draw" || status === "king-lost") {
    game.status = "ended";
    game.result = "0";
    reason = engine.getDrawReason() || "draw";
  }
  if (game.status === "ended") {
    io.to(roomId).emit("game_ended", {
      reason,
      result: game.result,
      status: "ended",
    });
  }
}

// The board state a client rebuilds its own engine from
function boardSnapshot(board) {
  return {
    squares: board.getSquares(),
    turn: board.getTurn(),
    history: board.getHistory(),
    width: board.width,
    height: board.height,
    gridType: board.gridType,
  };
}

class Game {
  constructor(creatorPlayerId, customData = null) {
    this.roomId = uuidv4().substring(0, 8).trim().toUpperCase();
    this.players = { white: creatorPlayerId };
    this.status = "waiting";
    this.board_fen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
    this.history = [];
    this.chatMessages = [];
    this.pendingMove = null;
    this.rematchRequests = [];
    this.lastActivity = Date.now(); // Track last activity for cleanup
    this.customData = customData;
    this.isCustom = !!customData;
    this.turn = "w"; // Track turn for custom games
    this.drawOffer = null; // Color ("w"/"b") of the player whose draw offer is open
    this.result = null;
    this.chess = null; // The chess.js game of standard rooms, kept so its move history counts
    this.engine = null; // BoardClass instance for custom games
    this.gameEngine = null; // Game engine wrapper for custom games
    this.boardState = null; // Serialized board state for custom games

    if (this.isCustom && this.customData) {
      this.initializeEngine();
    }
  }

  initializeEngine() {
    try {
      const data = this.customData;
      const placedPieces = data.placedPieces || {};
      const customPieces = data.customPieces || [];
      const boardHeight = data.rows || 8;

      // Convert coordinate-format positions to algebraic notation (e.g. "4,1" → "e7")
      const toAlgebraic = (coord) => {
        if (typeof coord !== 'string' || !coord.includes(',')) return coord;
        const [x, y] = coord.split(',').map(Number);
        const file = String.fromCharCode(97 + x);
        const rank = boardHeight - y;
        return `${file}${rank}`;
      };

      // Build lookup for custom piece definitions (match by id, type, or name)
      const customDefMap = new Map();
      for (const cp of customPieces) {
        if (cp.id) customDefMap.set(cp.id, cp);
        if (cp.type) customDefMap.set(cp.type, cp);
        if (cp.name && cp.name !== cp.type) customDefMap.set(cp.name, cp);
      }

      // Deserialize placedPieces into proper Piece instances with normalized positions
      const initialSquares = {};
      for (const [sq, pData] of Object.entries(placedPieces)) {
        const normalizedSq = toAlgebraic(sq);
        const pieceId = `${normalizedSq}_${pData.color}_${pData.type}`;
        // The board editor stores custom pieces as "<id>_white" / "<id>_black"
        const baseType = typeof pData.type === "string" ? pData.type.replace(/_(white|black)$/, "") : pData.type;
        const customDef = customDefMap.get(pData.type) || customDefMap.get(pData.id) || customDefMap.get(baseType);

        const rules = customDef ? (customDef.rules || customDef.moves || []) : [];
        const logic = customDef ? (customDef.logic || []) : [];
        const name = customDef ? (customDef.name || pData.type) : pData.type;

        const piece = Piece.create(pieceId, pData.type, pData.color, normalizedSq, rules, logic, name);
        if (piece) {
          initialSquares[normalizedSq] = piece;
        }
      }

      // Normalize active squares from coordinate to algebraic notation
      const rawActiveSquares = data.activeSquares || [];
      const normalizedActiveSquares = rawActiveSquares.map(sq => toAlgebraic(sq));

      // Normalize square logic keys from coordinate to algebraic notation
      const rawSquareLogic = data.squareLogic || {};
      const normalizedSquareLogic = {};
      for (const [sqId, def] of Object.entries(rawSquareLogic)) {
        normalizedSquareLogic[toAlgebraic(sqId)] = def;
      }

      const board = new BoardClass(
        Object.keys(initialSquares).length > 0 ? initialSquares : undefined,
        normalizedActiveSquares.length > 0 ? normalizedActiveSquares : undefined,
        data.cols || 8,
        boardHeight,
        data.gridType || "square",
        Object.keys(normalizedSquareLogic).length > 0 ? normalizedSquareLogic : {}
      );
      board.pieceDefinitions = customPieces;

      // Keep every question the logic asks until the piece's owner answers it
      this.asks = new Map();
      board.addEffectListener(({ type, position, params }) => {
        if (type === "ask-user") this.asks.set(params.id, { ...params, position });
      });

      this.engine = board;
      this.gameEngine = new EngineGame(board);
      console.log(`[Engine] Initialized custom board for room ${this.roomId} with ${Object.keys(initialSquares).length} pieces`);
    } catch (err) {
      console.error(
        `[Engine] Failed to initialize for room ${this.roomId}:`,
        err,
      );
    }
  }

  /** The chess.js game of a standard room, with the moves played so far (repetition, 50 moves). */
  getChess() {
    if (!this.chess) {
      const chess = new Chess();
      try {
        for (const san of this.history) chess.move(san);
        if (chess.fen() !== this.board_fen) throw new Error("history does not lead to the saved position");
        this.chess = chess;
      } catch (err) {
        console.warn(`[Chess] Room ${this.roomId}: replaying the history failed (${err.message}), using the saved position`);
        this.chess = new Chess(this.board_fen);
      }
    }
    return this.chess;
  }

  /** Goes back to the position after move `index` (-1 = start) and drops the later moves. */
  rewindTo(index) {
    const chess = new Chess();
    for (let i = 0; i <= index; i++) chess.move(this.history[i]);
    this.history = this.history.slice(0, index + 1);
    this.chess = chess;
    this.board_fen = chess.fen();
  }

  isBotGame() {
    return this.players.black === "STOCKFISH" || String(this.roomId).startsWith("COMPUTER-");
  }

  /** Puts a state saved by serializeEngineState onto this game's (fresh) engine. */
  restoreEngine(state) {
    if (!this.engine || !state) return;
    try {
      const asks = restoreEngineState(this.engine, state);
      this.asks = new Map(asks.map((ask) => [ask.id, ask]));
    } catch (err) {
      console.error(`[Engine] Failed to restore the state of room ${this.roomId}:`, err);
    }
  }

  addPlayer(playerId) {
    if (!this.players.black) {
      this.players.black = playerId;
    }
  }
  getColorForPlayer(playerId) {
    if (this.players.white === playerId) return "w";
    if (this.players.black === playerId) return "b";
    return null;
  }
  updateActivity() {
    this.lastActivity = Date.now();
  }
}
const games = new Map();
const playerToRoom = new Map();

// Redis helpers
async function saveGame(game) {
  if (!game || !game.roomId || !redisEnabled || !redisClient) return;
  try {
    const gameData = JSON.stringify({
      roomId: game.roomId,
      players: game.players,
      status: game.status,
      result: game.result,
      board_fen: game.board_fen,
      history: game.history,
      chatMessages: game.chatMessages,
      pendingMove: game.pendingMove,
      rematchRequests: game.rematchRequests || [],
      customData: game.customData,
      isCustom: game.isCustom,
      turn: game.turn,
      drawOffer: game.drawOffer,
      engineState:
        game.isCustom && game.engine ? serializeEngineState(game.engine, openAsks(game)) : null,
    });
    await redisClient.set(`game:${game.roomId}`, gameData, {
      EX: 3600 * 24, // Expire after 24 hours
    });
  } catch (err) {
    console.error("Error saving game to Redis:", err);
  }
}

async function getGame(roomId) {
  if (games.has(roomId)) return games.get(roomId);
  if (!redisEnabled || !redisClient) return null;
  try {
    const data = await redisClient.get(`game:${roomId}`);
    if (data) {
      // Another request may have restored it while this one waited for Redis
      if (games.has(roomId)) return games.get(roomId);
      const parsed = JSON.parse(data);
      const { engineState, ...saved } = parsed;
      const game = new Game(saved.players.white, saved.customData);
      Object.assign(game, saved);

      // Ensure engine is initialized if it's a custom game
      if (game.isCustom && game.customData && !game.gameEngine) {
        game.initializeEngine();
      }
      if (engineState) game.restoreEngine(engineState);

      games.set(roomId, game);
      // Re-map players
      // (a player who has moved on to a newer room keeps pointing at that one)
      for (const id of [game.players.white, game.players.black]) {
        if (id && !playerToRoom.has(id)) playerToRoom.set(id, roomId);
      }
      return game;
    }
  } catch (err) {
    console.error("Error getting game from Redis:", err);
  }
  return null;
}

const socketToPlayer = new Map();
const playerToSocket = new Map();
const disconnectedAt = new Map(); // playerId -> when its socket went away

// Quick match queue: in Redis when there is one, in memory otherwise. A player is in it once.
const memoryQueue = [];
const useRedisQueue = () => redisEnabled && !!redisClient;
// Changes of the queue happen one after the other (two searches of one player at once)
let queueChain = Promise.resolve();
const inQueueOrder = (fn) => {
  const run = queueChain.then(fn, fn);
  queueChain = run.catch(() => {});
  return run;
};

const addToSearchQueue = (playerId) => inQueueOrder(() => addToSearchQueueNow(playerId));
const removeFromQueue = (playerId) => inQueueOrder(() => removeFromQueueNow(playerId));
const matchmake = () => inQueueOrder(matchmakeNow);

async function addToSearchQueueNow(playerId) {
  try {
    if (useRedisQueue()) {
      await redisClient.lRem("searchQueue", 0, playerId);
      await redisClient.rPush("searchQueue", playerId);
    } else {
      const at = memoryQueue.indexOf(playerId);
      if (at >= 0) memoryQueue.splice(at, 1);
      memoryQueue.push(playerId);
    }
  } catch (err) {
    console.error("Error adding to search queue:", err);
  }
}

async function removeFromQueueNow(playerId) {
  try {
    if (useRedisQueue()) {
      // Note: LREM removes occurrences. 0 means all.
      await redisClient.lRem("searchQueue", 0, playerId);
    } else {
      for (let at = memoryQueue.indexOf(playerId); at >= 0; at = memoryQueue.indexOf(playerId)) {
        memoryQueue.splice(at, 1);
      }
    }
    const sid = playerToSocket.get(playerId);
    if (sid) io.to(sid).emit("search_cancelled");
  } catch (err) {
    console.error("Error removing from search queue:", err);
  }
}

const queueLength = async () => (useRedisQueue() ? redisClient.lLen("searchQueue") : memoryQueue.length);
const queuePop = async () => (useRedisQueue() ? redisClient.lPop("searchQueue") : memoryQueue.shift());
const queuePushFront = async (playerId) =>
  useRedisQueue() ? redisClient.lPush("searchQueue", playerId) : void memoryQueue.unshift(playerId);

// Leaves every socket.io room of the socket but its own (and `keep`)
function leaveOtherRooms(socket, keep = null) {
  for (const room of [...socket.rooms]) {
    if (room !== socket.id && room !== keep) socket.leave(room);
  }
}

async function matchmakeNow() {
  try {
    while ((await queueLength()) >= 2) {
      const p1 = await queuePop();
      const p2 = await queuePop();

      if (!p1 || !p2) {
        if (p2) await queuePushFront(p2);
        if (p1) await queuePushFront(p1);
        return;
      }
      if (p1 === p2) {
        // never match a player with themself
        await queuePushFront(p1);
        continue;
      }

      const s1Id = playerToSocket.get(p1);
      const s2Id = playerToSocket.get(p2);
      const socket1 = s1Id ? io.sockets.sockets.get(s1Id) : null;
      const socket2 = s2Id ? io.sockets.sockets.get(s2Id) : null;

      // A player who went away is dropped, the other keeps waiting
      if (!socket1 || !socket2) {
        if (socket2) await queuePushFront(p2);
        if (socket1) await queuePushFront(p1);
        continue;
      }

      // No room for another game: both are told, nobody keeps searching for a game that cannot start
      if (games.size >= MAX_ROOMS) {
        for (const socket of [socket1, socket2]) {
          socket.emit("error", { message: "The server is full right now, please try again later", code: "server_full" });
          socket.emit("search_cancelled");
        }
        continue;
      }

      const game = new Game(p1);
      game.addPlayer(p2);
      game.status = "playing";
      const p1IsWhite = Math.random() > 0.5;
      if (!p1IsWhite) {
        game.players.white = p2;
        game.players.black = p1;
      }
      games.set(game.roomId, game);
      await saveGame(game);
      await savePlayerRoom(p1, game.roomId);
      await savePlayerRoom(p2, game.roomId);

      for (const socket of [socket1, socket2]) {
        leaveOtherRooms(socket);
        socket.join(game.roomId);
      }

      io.to(s1Id).emit("match_found", {
        roomId: game.roomId,
        color: p1IsWhite ? "white" : "black",
        fen: game.board_fen,
        status: "playing",
      });
      io.to(s2Id).emit("match_found", {
        roomId: game.roomId,
        color: p1IsWhite ? "black" : "white",
        fen: game.board_fen,
        status: "playing",
      });
    }
  } catch (err) {
    console.error("Error in matchmaking:", err);
  }
}

// Draws and ends of standard games, from the moves kept in the room's chess.js game
const checkGameStatus = (game) => {
  try {
    if (!game) return false;
    const chess = game.getChess();
    if (chess.isCheckmate()) {
      const winner = chess.turn() === "w" ? "Black" : "White";
      game.status = "ended";
      game.result = chess.turn() === "w" ? "b" : "w";
      return {
        gameInfo: `Checkmate! ${winner} wins!`,
        result: game.result,
      };
    }
    if (chess.isStalemate()) {
      game.status = "ended";
      game.result = "0";
      return { gameInfo: "Draw by Stalemate", result: "0" };
    }
    if (chess.isThreefoldRepetition()) {
      game.status = "ended";
      game.result = "0";
      return { gameInfo: "Draw by Repetition", result: "0" };
    }
    if (chess.isInsufficientMaterial()) {
      game.status = "ended";
      game.result = "0";
      return { gameInfo: "Draw by Insufficient Material", result: "0" };
    }
    if (chess.isDraw()) {
      game.status = "ended";
      game.result = "0";
      return { gameInfo: "Draw", result: "0" };
    }
    if (chess.isCheck()) {
      return { gameInfo: "Check!", result: "playing" };
    }
    return false;
  } catch (e) {
    console.error("checkGameStatus error:", e);
    return false;
  }
};

// Redis mapping helper
async function savePlayerRoom(playerId, roomId) {
  playerToRoom.set(playerId, roomId);
  if (!redisEnabled || !redisClient) return;
  try {
    await redisClient.set(`playerRoom:${playerId}`, roomId, {
      EX: 3600 * 24,
    });
  } catch (err) {
    console.error("Error saving playerRoom to Redis:", err);
  }
}

async function getPlayerRoom(playerId) {
  if (playerToRoom.has(playerId)) return playerToRoom.get(playerId);
  if (!redisEnabled || !redisClient) return null;
  try {
    const roomId = await redisClient.get(`playerRoom:${playerId}`);
    if (roomId) {
      playerToRoom.set(playerId, roomId);
      return roomId;
    }
  } catch (err) {
    console.error("Error getting playerRoom from Redis:", err);
  }
  return null;
}

async function removePlayerRoom(playerId) {
  playerToRoom.delete(playerId);
  if (!redisEnabled || !redisClient) return;
  try {
    await redisClient.del(`playerRoom:${playerId}`);
  } catch (err) {
    console.error("Error removing playerRoom from Redis:", err);
  }
}

async function deleteGame(roomId) {
  games.delete(roomId);
  if (!redisEnabled || !redisClient) return;
  try {
    await redisClient.del(`game:${roomId}`);
  } catch (err) {
    console.error("Error deleting game from Redis:", err);
  }
}

// --- Socket plumbing -----------------------------------------------------------------------

/** A counter that allows `max` calls per `windowMs`. */
function makeLimiter(max, windowMs) {
  let windowStart = Date.now();
  let count = 0;
  return () => {
    const now = Date.now();
    if (now - windowStart > windowMs) {
      windowStart = now;
      count = 0;
    }
    return ++count <= max;
  };
}

/**
 * Wraps a socket event handler: whatever the client sends (nothing, a number, a huge object,
 * a callback that is not a function) the handler gets a plain object and a callback it can
 * always call, and neither a thrown error nor a rejected promise leaves the handler.
 */
function safeHandler(name, fn, limiter) {
  return (...args) => {
    try {
      if (limiter && !limiter()) return;
      const callback = typeof args[args.length - 1] === "function" ? args[args.length - 1] : null;
      const data = typeof args[0] === "function" ? {} : asObject(args[0]);
      const done = (err) => console.error(`[${name}] Handler failed:`, err);
      const result = fn(data, (value) => ack(callback, value));
      if (result && typeof result.then === "function") result.catch(done);
    } catch (err) {
      console.error(`[${name}] Handler failed:`, err);
    }
  };
}

const colorName = (color) => (color === "w" ? "white" : color === "b" ? "black" : "");

/** The chat of a room as one viewer sees it: other people's ids are replaced by a room label. */
function chatForClient(game, viewerId) {
  return (game.chatMessages || []).map((m) => {
    const fromSelf = !!viewerId && m.playerId === viewerId;
    const sender = m.spectator ? "spectator" : senderLabel(game.roomId, m.playerId);
    // `playerId` stays in the message for clients that tell their own messages by it
    return { message: m.message, sender, fromSelf, playerId: fromSelf ? viewerId : sender };
  });
}

function emitChat(roomId, entry) {
  const members = io.sockets.adapter.rooms.get(roomId);
  if (!members) return;
  const sender = entry.spectator ? "spectator" : senderLabel(roomId, entry.playerId);
  for (const sid of members) {
    const target = io.sockets.sockets.get(sid);
    if (!target) continue;
    const viewerId = socketToPlayer.get(sid);
    const fromSelf = !!viewerId && viewerId === entry.playerId;
    target.emit("chat_message", {
      message: entry.message,
      sender,
      fromSelf,
      playerId: fromSelf ? viewerId : sender,
    });
  }
}

/** What a player who (re)joins a room needs to show it */
function rejoinPayload(game, color, viewerId) {
  return {
    roomId: game.roomId,
    color: colorName(color),
    fen: game.board_fen,
    status: game.status,
    result: game.result || null,
    history: game.history,
    chatMessages: chatForClient(game, viewerId),
    customData: game.customData,
    isCustom: game.isCustom,
    turn: game.turn,
    boardState: game.isCustom && game.engine ? boardSnapshot(game.engine) : null,
    asks: openAsks(game),
  };
}

const customStatePayload = (game) => ({
  customData: game.customData,
  isCustom: game.isCustom,
  boardState: game.isCustom && game.engine ? boardSnapshot(game.engine) : null,
  asks: openAsks(game),
});

/**
 * A player leaves their room: a running game against a human is lost, a game nobody else is in
 * (or against the computer) is deleted. `onlyRoom` ignores stale leaves for another room.
 */
async function leaveRoomFor(socket, playerId, onlyRoom = null) {
  const roomId = await getPlayerRoom(playerId);
  if (!roomId) return;
  if (onlyRoom && onlyRoom !== roomId) return;

  const game = await getGame(roomId);
  if (game) {
    const hasOpponent = !!(game.players.white && game.players.black);
    if (game.isBotGame() || !hasOpponent) {
      await deleteGame(roomId);
    } else if (game.status === "playing") {
      // Leaving a running game against a human counts as resigning.
      const myColor = game.getColorForPlayer(playerId);
      game.status = "ended";
      game.result = myColor === "w" ? "b" : "w";
      game.drawOffer = null;
      await saveGame(game);
      io.to(roomId).emit("game_ended", {
        reason: "Resigned",
        result: game.result,
        status: "ended",
        by: colorName(myColor),
      });
    }
  }

  socket.leave(roomId);
  await removePlayerRoom(playerId);
  console.log(`[Leave] Player left room ${roomId}`);
}

async function playerRoomExists(playerId) {
  if (playerToRoom.has(playerId)) return true;
  if (!useRedisQueue()) return false;
  try {
    return (await redisClient.exists(`playerRoom:${playerId}`)) > 0;
  } catch (err) {
    return false;
  }
}

/** Standard rooms: plays one move on the room's chess.js game. Returns the move or null. */
function playStandardMove(game, from, to, promotion) {
  const chess = game.getChess();
  try {
    return chess.move({ from, to, promotion });
  } catch (err) {
    return null;
  }
}

/** Tells a room about a move that was just added to game.history */
function broadcastMove(roomId, game, move) {
  io.to(roomId).emit("move", {
    ...move,
    fen: game.board_fen,
    gameStatus: game.status,
    turn: game.turn,
    // the history entry this move was played from (-1 = the start) and the number of moves now
    historyIndex: game.history.length - 2,
    moveNumber: game.history.length,
  });
}

/** The address a socket connected from (the last hop of X-Forwarded-For when the server sits behind proxies we trust). */
function clientAddress(socket) {
  const hops = Number(process.env.TRUST_PROXY ?? 1);
  const forwarded = String(socket.handshake.headers["x-forwarded-for"] || "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  if (hops >= 1 && forwarded.length > 0) return forwarded[Math.max(0, forwarded.length - hops)];
  return socket.handshake.address || "unknown";
}

// How many rooms each address made lately (creating rooms is what costs the server memory)
const roomCreations = new Map(); // address -> times
const roomCreationAllowed = (address) => {
  const now = Date.now();
  const recent = (roomCreations.get(address) || []).filter((t) => t > now - ROOM_CREATE_WINDOW_MS);
  if (recent.length >= ROOM_CREATE_PER_IP) {
    roomCreations.set(address, recent);
    return false;
  }
  recent.push(now);
  roomCreations.set(address, recent);
  return true;
};
setInterval(() => {
  const cutoff = Date.now() - ROOM_CREATE_WINDOW_MS;
  for (const [address, times] of roomCreations) {
    if (!times.some((t) => t > cutoff)) roomCreations.delete(address);
  }
}, Math.max(ROOM_CREATE_WINDOW_MS, 1000)).unref();

io.on("connection", (socket) => {
  console.log("connected:", socket.id);

  const limiter = makeLimiter(120, 10 * 1000);
  const chatLimiter = makeLimiter(5, 10 * 1000);
  const on = (event, fn) => socket.on(event, safeHandler(event, fn, limiter));

  // A client sends "move" and then "request_computer_move" back to back. Handle the
  // two one after the other, otherwise the bot request checks the turn before the
  // move was applied, bails out silently and the client waits forever.
  let moveQueue = Promise.resolve();
  const inOrder = (handler) => (...args) => {
    moveQueue = moveQueue
      .then(() => handler(...args))
      .catch((err) => console.error("[Queue] Handler failed:", err));
    return moveQueue;
  };

  // register_player runs one after the other with everything else that needs to know who this is
  let identity = Promise.resolve();
  const whoami = async () => {
    await identity;
    return socketToPlayer.get(socket.id) || null;
  };
  const context = async () => {
    const playerId = await whoami();
    const roomId = playerId ? await getPlayerRoom(playerId) : null;
    const game = roomId ? await getGame(roomId) : null;
    return { playerId, roomId, game };
  };

  // --- Server-Side Stockfish (POOLED - MEMORY EFFICIENT) ---
  on("request_computer_move", inOrder(async (data) => {
    const requestedRoom = asRoomId(data.roomId);
    const difficulty = Math.max(100, Math.min(3500, Number(data.difficulty) || 1200));
    const playerId = await whoami();

    // SECURITY: Get state from server, NOT from client FEN
    const game = requestedRoom ? await getGame(requestedRoom) : null;
    const roomId = requestedRoom;

    if (!game) {
      socket.emit("computer_move_result", { bestMove: null, reason: "room_not_found" });
      return;
    }
    // Only the owner of a computer game can have the computer move in it
    if (!playerId || !game.isBotGame() || game.players.white !== playerId) {
      socket.emit("computer_move_result", { bestMove: null, reason: "not_your_game" });
      return;
    }

    game.updateActivity();

    if (game.status !== "playing") {
      socket.emit("computer_move_result", { bestMove: null, reason: "game_not_in_progress" });
      return;
    }

    // Verify it's actually the computer's turn
    const chess = game.getChess();
    if (chess.turn() === "w") {
      // Client and server disagree about whose turn it is: send the real position and answer.
      socket.emit("receive_fen", { board_fen: game.board_fen });
      socket.emit("computer_move_result", { bestMove: null, reason: "not_computers_turn" });
      return;
    }

    console.log(`[Stockfish] Starting engine thinking for Room: ${roomId} (Diff: ${difficulty})`);

    try {
      const fenAtRequest = game.board_fen;
      const bestMove = await stockfishPool.getBestMove(fenAtRequest, difficulty);

      // The game may have been left, rewound or ended while the engine was thinking
      if (bestMove && games.get(roomId) === game && game.status === "playing" && game.board_fen === fenAtRequest) {
        const moveResult = playStandardMove(
          game,
          bestMove.substring(0, 2),
          bestMove.substring(2, 4),
          bestMove.length > 4 ? bestMove.substring(4, 5) : "q",
        );

        if (moveResult) {
          game.board_fen = game.getChess().fen();
          game.turn = game.getChess().turn();
          game.history.push(moveResult.san);
          game.drawOffer = null;

          const status = checkGameStatus(game);
          await saveGame(game);

          // Broadcast the move to everyone in the room
          broadcastMove(roomId, game, {
            from: moveResult.from,
            to: moveResult.to,
            promotion: moveResult.promotion,
            san: moveResult.san,
          });

          if (game.status === "ended" && status) {
            io.to(roomId).emit("game_ended", {
              reason: status.gameInfo,
              result: status.result,
              status: "ended",
            });
          }
        }

        socket.emit("computer_move_result", { bestMove });
      } else {
        socket.emit("computer_move_result", { bestMove: null });
      }
    } catch (error) {
      console.error("[Stockfish] Error processing move:", error);
      socket.emit("computer_move_result", { bestMove: null, reason: "engine_error" });
    }
  }));

  on("find_match", async () => {
    const playerId = await whoami();
    if (!playerId) return;
    await addToSearchQueue(playerId);
    socket.emit("quick_search_started");
    matchmake();
  });

  on("cancel_search", async () => {
    const playerId = await whoami();
    if (playerId) await removeFromQueue(playerId);
  });

  on("register_player", (data, callback) => {
    identity = identity
      .then(() => registerPlayer(data, callback))
      .catch((err) => console.error("[Register] Failed:", err));
  });

  async function registerPlayer(data, callback) {
    let playerId = asString(data.playerId, 100);
    const alreadyThisSocket = !!playerId && socketToPlayer.get(socket.id) === playerId;
    if (!playerId || !PLAYER_ID_PATTERN.test(playerId)) {
      // No usable id: the server makes one up
      playerId = `p_${uuidv4()}`;
    } else if (!alreadyThisSocket && !verifyPlayerToken(playerId, data.token)) {
      // Without proof only an id nobody has used yet can be taken (clients from before tokens)
      const known =
        claimedPlayerIds.has(playerId) || playerToSocket.has(playerId) || (await playerRoomExists(playerId));
      if (known) {
        socket.emit("register_rejected", { reason: "invalid_token" });
        ack(callback, { ok: false, reason: "invalid_token" });
        return;
      }
    }
    if (claimedPlayerIds.size > 500000) claimedPlayerIds.clear();
    claimedPlayerIds.add(playerId);

    const oldPlayerId = socketToPlayer.get(socket.id);
    if (oldPlayerId && oldPlayerId !== playerId) {
      console.log(`🔄 Identity transfer on socket ${socket.id}`);
      const roomId = await getPlayerRoom(oldPlayerId);
      if (roomId) {
        const game = await getGame(roomId);
        if (game) {
          if (game.players.white === oldPlayerId) game.players.white = playerId;
          if (game.players.black === oldPlayerId) game.players.black = playerId;
          await saveGame(game);
          await savePlayerRoom(playerId, roomId);
          playerToRoom.delete(oldPlayerId);
          if (redisEnabled && redisClient) {
            await redisClient.del(`playerRoom:${oldPlayerId}`);
          }
        }
      }
    }
    const currentActiveSocket = playerToSocket.get(playerId);
    if (currentActiveSocket && currentActiveSocket !== socket.id) {
      socketToPlayer.delete(currentActiveSocket);
    }
    socketToPlayer.set(socket.id, playerId);
    playerToSocket.set(playerId, socket.id);
    disconnectedAt.delete(playerId);

    const registered = { playerId, token: signPlayerId(playerId) };
    socket.emit("player_registered", registered);
    ack(callback, { ok: true, ...registered });
    console.log(`[Register] Socket ${socket.id} registered. Active games: ${games.size}`);

    const roomId = await getPlayerRoom(playerId);
    if (roomId) {
      const game = await getGame(roomId);
      // Finished rooms too: rematch requests and chat still go through the room
      if (game) {
        socket.join(roomId);
        const color = game.getColorForPlayer(playerId);
        socket.emit("rejoin_game", rejoinPayload(game, color, playerId));
      }
    }
  }

  on("offer_draw", async () => {
    const { playerId, roomId, game } = await context();
    if (!game || game.status !== "playing" || game.isBotGame()) return;
    const color = game.getColorForPlayer(playerId);
    if (!color) return;
    game.drawOffer = color;
    await saveGame(game);
    socket.to(roomId).emit("draw_offered", { from: colorName(color) });
  });
  on("accept_draw", async () => {
    const { playerId, roomId, game } = await context();
    if (!game || game.status !== "playing") return;
    const color = game.getColorForPlayer(playerId);
    // Only the other player can accept, and only an offer that was made
    if (!color || !game.drawOffer || game.drawOffer === color) return;
    game.status = "ended";
    game.result = "0";
    game.drawOffer = null;
    await saveGame(game);
    io.to(roomId).emit("game_ended", {
      reason: "Draw Accepted",
      result: "0",
      status: "ended",
    });
  });
  on("decline_draw", async () => {
    const { playerId, roomId, game } = await context();
    if (!game || game.status !== "playing") return;
    const color = game.getColorForPlayer(playerId);
    if (!color || !game.drawOffer || game.drawOffer === color) return;
    game.drawOffer = null;
    await saveGame(game);
    socket.to(roomId).emit("draw_declined");
  });

  on("request_fen", async () => {
    const { game } = await context();
    if (game) socket.emit("receive_fen", { board_fen: game.board_fen });
  });
  on("request_history", async () => {
    const { game } = await context();
    if (game) socket.emit("receive_history", { history: game.history });
  });
  on("request_game_status", async (data, callback) => {
    const { game } = await context();
    callback(game ? game.status : null);
  });

  on("create_room", async (data) => {
    const playerId = await whoami();
    if (!playerId) {
      socket.emit("error", { message: "Player not registered" });
      return;
    }

    // A room code asked for by the client (makes shareable codes work)
    let code = null;
    if (data.roomId !== undefined && data.roomId !== null) {
      const raw = asString(data.roomId, 64);
      const upper = raw ? raw.toUpperCase() : null;
      if (!upper || !/^[A-Z0-9_-]+$/.test(upper) || upper.startsWith("COMPUTER-")) {
        socket.emit("error", { message: "Invalid room code" });
        return;
      }
      const provided = upper.substring(0, 12);
      if (provided.length >= 4) code = provided;
    }

    let customData = null;
    if (data.customData !== undefined && data.customData !== null) {
      const problem = checkCustomData(data.customData);
      if (problem) {
        socket.emit("error", { message: `Invalid game setup: ${problem}`, code: "invalid_setup" });
        return;
      }
      customData = data.customData;
    }

    await removeFromQueue(playerId);

    if (code) {
      const existing = await getGame(code);
      if (existing) {
        const existingColor = existing.getColorForPlayer(playerId);
        // The client re-emits create_room on reconnect: a player already in the room gets its state
        if (existingColor && existing.status !== "ended") {
          socket.join(code);
          socket.emit("room_created", {
            roomId: existing.roomId,
            color: colorName(existingColor),
            isCustom: existing.isCustom,
            customData: existing.customData || null,
            boardState: existing.isCustom && existing.engine ? boardSnapshot(existing.engine) : null,
          });
          return;
        }
        // A player of a finished room gets its state (the room stays finished)
        if (existingColor) {
          socket.join(code);
          socket.emit("rejoin_game", rejoinPayload(existing, existingColor, playerId));
          return;
        }
        // Nobody can take over, replace or reopen an existing room
        socket.emit("error", { message: "Room already exists", code: "room_exists" });
        return;
      }
    }

    if (!roomCreationAllowed(clientAddress(socket))) {
      socket.emit("error", { message: "Too many rooms created, please try again later", code: "rate_limited" });
      return;
    }

    // A new room means leaving the one the player was in
    await leaveRoomFor(socket, playerId);
    leaveOtherRooms(socket);
    // (after leaving: a room of their own that nobody else is in is gone by now and makes space)
    if (games.size >= MAX_ROOMS) {
      socket.emit("error", { message: "The server is full right now, please try again later", code: "server_full" });
      return;
    }

    const game = new Game(playerId);
    if (code) game.roomId = code;
    // (the room may have been taken while the player left the old one)
    if (games.has(game.roomId)) {
      socket.emit("error", { message: "Room already exists", code: "room_exists" });
      return;
    }

    if (customData) {
      game.customData = customData;
      game.isCustom = true;
      game.initializeEngine();
      if (!game.gameEngine) {
        socket.emit("error", { message: "Invalid game setup" });
        return;
      }
    }
    games.set(game.roomId, game);

    await saveGame(game);
    await savePlayerRoom(playerId, game.roomId);
    socket.join(game.roomId);

    console.log("✅ Room created:", game.roomId, "isCustom:", game.isCustom);
    socket.emit("room_created", {
      roomId: game.roomId,
      color: "white",
      isCustom: game.isCustom,
      customData: game.customData || null,
      boardState: game.isCustom && game.engine ? boardSnapshot(game.engine) : null,
    });
  });

  on("join_room", async (data) => {
    const playerId = await whoami();
    const roomId = asRoomId(data.roomId);
    if (!playerId || !roomId) {
      socket.emit("error", {
        message: "Player not registered or no room ID provided",
      });
      return;
    }

    // Handle computer games - Create a persistent server-side game object
    if (data.isComputer === true || roomId.startsWith("COMPUTER-")) {
      // Everybody has their own computer room, nobody can join another player's
      const compRoomId = `COMPUTER-${playerId}`.toUpperCase();
      if (roomId.startsWith("COMPUTER-") && roomId !== compRoomId) {
        socket.emit("error", { message: "Not your computer game" });
        return;
      }

      let game = await getGame(compRoomId);
      if (game && game.players.white !== playerId) {
        socket.emit("error", { message: "Not your computer game" });
        return;
      }

      // If no game exists OR if it was already ended OR if forced new
      // This ensures "Play Again" or fresh starts work correctly for Stockfish.
      if (!game || game.status === "ended" || data.forceNew === true) {
        console.log(`[Computer Game] Initializing fresh state for Room: ${compRoomId}`);
        game = new Game(playerId);
        game.roomId = compRoomId;
        game.players.black = "STOCKFISH";
        game.status = "playing";
        games.set(compRoomId, game);
      }

      await saveGame(game);
      await savePlayerRoom(playerId, compRoomId);
      leaveOtherRooms(socket, compRoomId);
      socket.join(compRoomId);
      socket.emit("joined_room", { roomId: compRoomId, color: "white" });

      // If rejoining, send current state
      if (game.history.length > 0) {
        socket.emit("rejoin_game", rejoinPayload(game, "w", playerId));
      }
      return;
    }

    const game = await getGame(roomId);
    if (!game) {
      socket.emit("room_not_found", { roomId });
      return;
    }

    const watch = () => {
      if ((io.sockets.adapter.rooms.get(roomId)?.size || 0) >= MAX_ROOM_MEMBERS) {
        socket.emit("error", { message: "This room is full", code: "room_full" });
        return;
      }
      socket.data.spectating = roomId;
      leaveOtherRooms(socket, roomId);
      socket.join(roomId);
      socket.emit("rejoin_game", rejoinPayload(game, "", playerId));
    };

    const existingColor = game.getColorForPlayer(playerId);
    if (existingColor) {
      await savePlayerRoom(playerId, roomId);
      socket.data.spectating = null;
      leaveOtherRooms(socket, roomId);
      socket.join(roomId);
      socket.emit("rejoin_game", rejoinPayload(game, existingColor, playerId));
      return;
    }

    // A finished game is never reopened: whoever comes now can only watch
    if (game.status === "ended") {
      watch();
      return;
    }

    if (game.players.white && game.players.black) {
      // The seat of a player who has been gone for a while can be taken over
      const away = (id) => {
        if (playerToSocket.has(id)) return false;
        const since = disconnectedAt.get(id);
        return since ? Date.now() - since > RECLAIM_AFTER_MS : Date.now() - game.lastActivity > 5 * RECLAIM_AFTER_MS;
      };
      const takeColor = away(game.players.white) ? "w" : away(game.players.black) ? "b" : null;
      if (takeColor && !game.isBotGame()) {
        if (takeColor === "w") game.players.white = playerId;
        else game.players.black = playerId;
        game.updateActivity();
        await saveGame(game);
        await savePlayerRoom(playerId, roomId);
        socket.data.spectating = null;
        leaveOtherRooms(socket, roomId);
        socket.join(roomId);
        socket.emit("joined_room", {
          roomId,
          color: colorName(takeColor),
          ...customStatePayload(game),
        });
        game.status = "playing";
        await saveGame(game);
        io.to(roomId).emit("start_game", {
          roomId,
          fen: game.board_fen,
          status: "playing",
          ...customStatePayload(game),
        });
        return;
      }

      watch();
      return;
    }

    game.addPlayer(playerId);
    await saveGame(game);
    await savePlayerRoom(playerId, roomId);
    socket.data.spectating = null;
    leaveOtherRooms(socket, roomId);
    socket.join(roomId);
    await removeFromQueue(playerId);
    socket.emit("joined_room", {
      roomId,
      color: "black",
      ...customStatePayload(game),
    });
    if (game.players.white && game.players.black) {
      game.status = "playing";
      await saveGame(game);
      io.to(roomId).emit("start_game", {
        roomId,
        fen: game.board_fen,
        status: "playing",
        ...customStatePayload(game),
      });
    }
  });

  // Single-shot room probe (used by BoardRouter to decide standard vs custom rendering).
  // It only needs the room code, so it works before the player has registered.
  on("probe_room", async (data, callback) => {
    const roomId = asRoomId(data.roomId);
    const game = roomId ? await getGame(roomId) : null;
    if (!game) {
      callback(null);
      return;
    }
    const playerId = await whoami();
    const color = playerId ? game.getColorForPlayer(playerId) : null;
    callback({
      isCustom: !!game.isCustom,
      customData: game.customData || null,
      fen: game.board_fen,
      color: colorName(color),
      boardState: game.isCustom && game.engine ? boardSnapshot(game.engine) : null,
    });
  });

  on("move", inOrder(async (data) => {
    const { playerId, roomId, game } = await context();
    if (!game || game.status !== "playing") return;
    const color = game.getColorForPlayer(playerId);
    if (!color) return;

    const from = asSquare(data.from);
    const to = asSquare(data.to);
    if (!from || !to) {
      socket.emit("error", { message: "Invalid move" });
      return;
    }
    const promotion = asString(data.promotion, 16) || undefined;

    try {
      // --- CUSTOM GAME LOGIC ---
      if (game.isCustom) {
        if (!game.gameEngine) {
          console.error(`[Custom Move] No engine for room ${roomId} — reinitializing`);
          game.initializeEngine();
        }
        if (!game.gameEngine) {
          socket.emit("error", { message: "Server not ready" });
          return;
        }

        const expectedTurn = game.gameEngine.getBoard().getTurn() === "white" ? "w" : "b";
        if (color !== expectedTurn) {
          socket.emit("error", { message: "Not your turn" });
          return;
        }

        // The engine decides: also whether a promotion is allowed and to what
        const success = game.gameEngine.makeMove(from, to, promotion);
        if (!success) {
          socket.emit("error", { message: "Invalid move" });
          return;
        }

        // The server writes the move down itself, whatever the client sent
        const san = `${from} -> ${to}`;
        game.history.push(san);
        game.turn = game.gameEngine.getBoard().getTurn() === "white" ? "w" : "b";
        game.drawOffer = null;

        // Check for a custom win, checkmate, stalemate or draw on custom games
        endCustomGameIfOver(game, roomId);
        game.updateActivity();

        // Sent before anything is awaited, so an "ask user" answer handled meanwhile
        // cannot reach the clients ahead of this move
        broadcastMove(roomId, game, {
          from,
          to,
          promotion,
          san,
          boardState: boardSnapshot(game.engine),
        });
        await saveGame(game);
        return;
      }
      // -------------------------

      // Going back in the history and playing from there is only for games against the computer
      if (
        game.isBotGame() &&
        Number.isInteger(data.historyIndex) &&
        data.historyIndex >= -1 &&
        data.historyIndex < game.history.length - 1
      ) {
        game.rewindTo(data.historyIndex);
      }

      const chess = game.getChess();
      if (chess.turn() !== color) {
        socket.emit("error", { message: "Not your turn" });
        socket.emit("receive_fen", { board_fen: game.board_fen });
        return;
      }
      let standardPromotion = promotion ? promotion.toLowerCase() : undefined;
      if (standardPromotion && !/^[qrbn]$/.test(standardPromotion)) {
        socket.emit("error", { message: "Invalid move" });
        return;
      }
      const promotes = chess
        .moves({ square: from, verbose: true })
        .some((m) => m.to === to && m.promotion);
      if (promotes && !standardPromotion) {
        socket.emit("promotion_needed", { from, to });
        game.pendingMove = { from, to };
        game.updateActivity();
        await saveGame(game);
        return;
      }
      if (!promotes) standardPromotion = undefined;

      const moveResult = playStandardMove(game, from, to, standardPromotion);
      if (moveResult) {
        game.board_fen = chess.fen();
        game.turn = chess.turn();
        game.history.push(moveResult.san);
        game.pendingMove = null; // Clear any pending promotion
        game.drawOffer = null;
        game.updateActivity();
        const status = checkGameStatus(game);
        await saveGame(game);
        broadcastMove(roomId, game, {
          from: moveResult.from,
          to: moveResult.to,
          promotion: moveResult.promotion,
          san: moveResult.san,
        });
        if (game.status === "ended" && status) {
          io.to(roomId).emit("game_ended", {
            reason: status.gameInfo,
            result: status.result,
            status: "ended",
          });
        }
      } else {
        socket.emit("error", { message: "Invalid move" });
        socket.emit("receive_fen", { board_fen: game.board_fen }); // Resync client
      }
    } catch (err) {
      console.error(`[Move Error] Room ${roomId}:`, err);
      socket.emit("error", { message: "Move validation error" });
      socket.emit("receive_fen", { board_fen: game.board_fen });
    }
  }));

  // The answer to a piece's "ask user" question: only the piece's owner may give it. The server
  // runs the rest of the blocks and tells both players to do the same on their own boards.
  on("answer_ask", inOrder(async (data) => {
    const { playerId, roomId, game } = await context();
    if (!game || !game.gameEngine || game.status !== "playing") return;

    const color = { w: "white", b: "black" }[game.getColorForPlayer(playerId)];
    const askId = asString(data.askId, 200);
    const answer = asString(data.answer, 200);
    const ask = askId ? game.asks.get(askId) : null;
    if (!ask || ask.color !== color || answer === null || !ask.options.includes(answer)) {
      socket.emit("error", { message: "That question is not yours to answer" });
      return;
    }

    game.asks.delete(ask.id);
    if (!LogicRunner.answerUser(game.engine, ask.id, answer)) return;
    endCustomGameIfOver(game, roomId);
    game.updateActivity();
    io.to(roomId).emit("ask_answered", {
      askId: ask.id,
      answer,
      gameStatus: game.status,
      boardState: boardSnapshot(game.engine),
    });
    await saveGame(game);
  }));

  on("resign", async () => {
    const { playerId, roomId, game } = await context();
    if (game && game.status === "playing") {
      const myColor = game.getColorForPlayer(playerId);
      if (!myColor) return;
      game.status = "ended";
      game.result = myColor === "w" ? "b" : "w";
      game.drawOffer = null;
      await saveGame(game);
      io.to(roomId).emit("game_ended", {
        reason: "Resigned",
        result: game.result,
        status: "ended",
      });
    }
  });
  on("leave_room", async (data) => {
    const playerId = await whoami();
    if (!playerId) return;
    // Ignore stale leaves (e.g. a rematch moved the player to a new room already).
    const requested = data.roomId === undefined ? null : asRoomId(data.roomId);
    if (data.roomId !== undefined && !requested) return;

    const spectating = socket.data.spectating;
    if (spectating && (!requested || requested === spectating) && !(await getPlayerRoom(playerId))) {
      socket.leave(spectating);
      socket.data.spectating = null;
      return;
    }
    await leaveRoomFor(socket, playerId, requested);
  });
  on("chat_message", async (data) => {
    // One message: text of 1 to 500 characters, a few per ten seconds
    const message = typeof data.message === "string" ? data.message.trim() : "";
    if (message.length < 1 || message.length > CHAT_MAX_LENGTH) return;
    if (!chatLimiter()) {
      socket.emit("error", { message: "You are sending messages too fast" });
      return;
    }

    const { playerId, roomId, game } = await context();
    let room = roomId;
    let target = game;
    let spectator = false;
    if (!target && playerId && socket.data.spectating) {
      // Spectators talk in the room they watch
      room = socket.data.spectating;
      target = await getGame(room);
      spectator = true;
    }
    if (!target || !room) return;

    const entry = { message, playerId, spectator };
    target.chatMessages.push(entry);
    if (target.chatMessages.length > CHAT_HISTORY_LIMIT) target.chatMessages.shift();
    await saveGame(target);
    emitChat(room, entry);
  });

  on("request_rematch", async () => {
    const { playerId, roomId, game } = await context();
    if (!game || game.status !== "ended" || game.isBotGame()) return;
    const color = game.getColorForPlayer(playerId);
    if (!color) return;

    if (!game.rematchRequests) game.rematchRequests = [];
    if (game.rematchRequests.includes(playerId)) return;
    game.rematchRequests.push(playerId);
    await saveGame(game);

    // Notify other player
    socket.to(roomId).emit("rematch_requested", { from: colorName(color) });

    // Check if both agreed
    if (
      game.rematchRequests.includes(game.players.white) &&
      game.rematchRequests.includes(game.players.black)
    ) {
      // Create new game - Swap colors, play the same variant
      const newGame = new Game(game.players.black, game.isCustom ? game.customData : null);
      newGame.addPlayer(game.players.white);
      newGame.status = "playing";

      games.set(newGame.roomId, newGame);
      await saveGame(newGame);

      // Map players to new room
      await savePlayerRoom(newGame.players.white, newGame.roomId);
      await savePlayerRoom(newGame.players.black, newGame.roomId);

      io.to(roomId).emit("rematch_accepted", { newRoomId: newGame.roomId });
    }
  });

  on("find_next_game", async () => {
    const playerId = await whoami();
    if (!playerId) return;

    // Clean up old room if exists
    const oldRoomId = await getPlayerRoom(playerId);
    if (oldRoomId) {
      const oldGame = await getGame(oldRoomId);
      if (oldGame && oldGame.status === "ended") {
        await deleteGame(oldRoomId);
        console.log(`[Cleanup] Deleted ended game: ${oldRoomId}`);
      }
    }

    await addToSearchQueue(playerId);
    socket.emit("quick_search_started");
    matchmake();
  });

  socket.on("disconnect", () => {
    const playerId = socketToPlayer.get(socket.id);
    console.log("disconnected:", socket.id);
    socketToPlayer.delete(socket.id);
    // (the player may already be on a newer socket)
    if (playerId && playerToSocket.get(playerId) === socket.id) {
      playerToSocket.delete(playerId);
      disconnectedAt.set(playerId, Date.now());
      // (in whichever queue is used: a player who is gone must never be matched)
      removeFromQueue(playerId);
    }
  });
});

// Periodic cleanup of rooms nobody plays in: finished ones soon (they only stay for a rematch
// and chat), the others after an hour of no activity
async function sweepRooms() {
  const now = Date.now();
  let cleanedCount = 0;

  for (const [roomId, game] of [...games.entries()]) {
    // How long a room has been finished is not saved: it counts from when this sweep first sees it so
    if (game.status === "ended" && !game.endedSeenAt) game.endedSeenAt = now;
    const idleFor = now - game.lastActivity;
    const expired =
      idleFor > ROOM_IDLE_MS || (game.status === "ended" && now - Math.max(game.endedSeenAt, game.lastActivity) > ENDED_ROOM_IDLE_MS);
    if (!expired) continue;

    console.log(`[Cleanup] Deleting inactive room ${roomId} (last activity: ${new Date(game.lastActivity).toISOString()})`);
    games.delete(roomId);

    // A player's link is only removed when it still points at this room: the player may
    // have moved on to a newer one
    for (const id of [game.players.white, game.players.black]) {
      if (!id) continue;
      if (playerToRoom.get(id) === roomId) playerToRoom.delete(id);
      disconnectedAt.delete(id);
    }

    // Clean up Redis if enabled
    if (redisEnabled && redisClient) {
      try {
        await redisClient.del(`game:${roomId}`);
        for (const id of [game.players.white, game.players.black]) {
          if (id && (await redisClient.get(`playerRoom:${id}`)) === roomId) {
            await redisClient.del(`playerRoom:${id}`);
          }
        }
      } catch (err) {
        console.error(`[Cleanup] Error cleaning up Redis for room ${roomId}:`, err);
      }
    }

    cleanedCount++;
  }

  if (cleanedCount > 0) {
    console.log(`[Cleanup] Removed ${cleanedCount} inactive room(s). Active rooms: ${games.size}`);
  }
}
setInterval(() => sweepRooms().catch((err) => console.error("[Cleanup] Failed:", err)), ROOM_SWEEP_MS);

// Periodic position sync to the clients of running standard games (every 5 seconds).
// Custom games have their own board state, finished games need no more positions.
setInterval(() => {
  for (const [roomId, game] of games.entries()) {
    if (game.status === "playing" && !game.isCustom && io.sockets.adapter.rooms.has(roomId)) {
      io.to(roomId).emit("receive_fen", { board_fen: game.board_fen });
    }
  }
}, 5000);

// --- HTTP API --------------------------------------------------------------------------------

/** Express middleware: `max` requests per `windowMs` per client address. */
function httpLimiter(max, windowMs) {
  const hits = new Map();
  setInterval(() => {
    const cutoff = Date.now() - windowMs;
    for (const [ip, times] of hits) {
      if (!times.some((t) => t > cutoff)) hits.delete(ip);
    }
  }, windowMs).unref();
  return (req, res, next) => {
    const now = Date.now();
    const times = (hits.get(req.ip) || []).filter((t) => t > now - windowMs);
    if (times.length >= max) return res.status(429).json({ error: "Too many requests" });
    times.push(now);
    hits.set(req.ip, times);
    next();
  };
}

app.use(express.json({ limit: "20kb" }));

app.post("/api/feedback", httpLimiter(5, 10 * 60 * 1000), async (req, res) => {
  try {
    const feedback = asObject(req.body);
    const message = asString(feedback.message, 5000);
    if (!message) {
      return res.status(400).json({
        error: "Message is required",
      });
    }
    if (!process.env.DISCORD_FEEDBACK_WEBHOOK) {
      return res.status(503).json({ error: "Feedback is not available" });
    }

    const text = (value, max, fallback) => asString(value, 2000)?.substring(0, max) || fallback;
    const discordResponse = await fetch(process.env.DISCORD_FEEDBACK_WEBHOOK, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        embeds: [
          {
            title: "📩 New Chessperiment Feedback",
            color: 5814783,
            fields: [
              {
                name: "Type",
                value: text(feedback.type, 100, "Unknown"),
                inline: true,
              },
              {
                name: "Message",
                value: message.substring(0, 1024),
              },
              {
                name: "Page",
                value: text(feedback.page, 200, "Unknown"),
                inline: true,
              },
            ],
            timestamp: new Date().toISOString(),
          },
        ],
      }),
    });

    if (!discordResponse.ok) {
      throw new Error(`Discord webhook failed: ${discordResponse.status}`);
    }

    res.json({
      success: true,
    });

  } catch (error) {
    console.error("Feedback error:", error);

    res.status(500).json({
      error: "Failed to send feedback",
    });
  }
});

// DeepSeek chat proxy endpoint. It spends the owner's API budget, so it is off unless
// ENABLE_CHAT_API=1, and then only for players who present a token the server issued.
app.post("/api/chat", httpLimiter(10, 60 * 1000), async (req, res) => {
  if (!["1", "true"].includes(String(process.env.ENABLE_CHAT_API))) {
    return res.status(404).json({ error: "Not found" });
  }
  const playerId = asString(req.get("x-player-id"), 100);
  if (!playerId || !verifyPlayerToken(playerId, req.get("x-player-token"))) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  const message = asString(asObject(req.body).message, 2000);
  if (!message) {
    return res.status(400).json({ error: "message is required" });
  }
  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) {
    return res.status(503).json({ error: "Chat is not available" });
  }
  try {
    const response = await fetch("https://api.deepseek.com/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: "deepseek-chat",
        messages: [{ role: "user", content: message }],
      }),
    });
    const data = await response.json();
    if (!response.ok) {
      console.error("Chat provider error:", response.status, data);
      return res.status(502).json({ error: "Chat request failed" });
    }
    const reply = data.choices?.[0]?.message?.content ?? "";
    res.json({ reply });
  } catch (err) {
    console.error("Chat error:", err);
    res.status(500).json({ error: "Chat request failed" });
  }
});

// Whatever goes wrong in a route: no details, no stack trace
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = err && err.status >= 400 && err.status < 500 ? err.status : 500;
  res.status(status).json({ error: status === 500 ? "Internal error" : "Bad request" });
});

const PORT = process.env.PORT || 3002;
server.listen(PORT, "0.0.0.0", () => {
  console.log("Server running on port", PORT);
  const interfaces = os.networkInterfaces();
  for (const devName in interfaces) {
    const iface = interfaces[devName];
    if (iface) {
      for (const alias of iface) {
        if (
          alias.family === "IPv4" &&
          alias.address !== "127.0.0.1" &&
          !alias.internal
        ) {
          console.log(`📡 Local Network IP: http://${alias.address}:${PORT}`);
        }
      }
    }
  }
});
