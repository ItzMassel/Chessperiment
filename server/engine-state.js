// Saves and restores everything a running custom game needs beyond its project data (the pieces
// as they are now, whose turn it is, the moves played, square logic variables, draw counters),
// so that a restart of the server (with Redis) continues the game where it was.
import { Piece } from "./build/engine.js";

const json = (value) => JSON.parse(JSON.stringify(value));

// Per-piece caches of CustomPiece that are rebuilt on demand
const PIECE_CACHE_KEYS = ["splitSource", "splitLength", "splitVector", "splitLegacy"];

/** The state of a custom game's board as plain JSON. `asks` are the open "ask user" questions. */
export function serializeEngineState(board, asks = []) {
  const squares = {};
  const shared = {};
  const squareStates = {};
  for (const [square, piece] of Object.entries(board.getSquares())) {
    squares[square] = piece ? json(piece) : null;
    const sharing = board.getSharedPieces(square);
    if (sharing.length > 0) shared[square] = sharing.map(json);
  }
  for (const [square, state] of Object.entries(board.squareStates || {})) {
    squareStates[square] = {
      tags: [...state.tags],
      disabled: state.disabled,
      customProps: json(state.customProps || {}),
    };
  }
  return {
    squares,
    shared,
    inactive: Object.keys(squares).filter((square) => !board.isActive(square)),
    squareStates,
    squareLogic: json(board.squareLogic || {}),
    turn: board.getTurn(),
    history: json(board.getHistory()),
    winner: board.winner || null,
    lostKing: board.lostKing || null,
    kingColors: [...(board.kingColors || [])],
    positionHistory: [...(board.positionHistory || [])],
    halfmoveClock: board.halfmoveClock || 0,
    asks: json(asks),
  };
}

function pieceFrom(saved, square) {
  const piece = Piece.create(saved.id, saved.type, saved.color, square, saved.rules, saved.logic, saved.name);
  const data = { ...saved };
  for (const key of PIECE_CACHE_KEYS) delete data[key];
  return Object.assign(piece, data, { position: square });
}

/** Puts a saved state onto a freshly built board of the same project. Returns the open asks. */
export function restoreEngineState(board, state) {
  for (const [square, saved] of Object.entries(state.squares || {})) {
    board.clearSquare(square);
    if (saved) board.setPiece(square, pieceFrom(saved, square));
  }
  for (const [square, list] of Object.entries(state.shared || {})) {
    for (const saved of list) board.stateManager.addSharedPiece(square, pieceFrom(saved, square));
  }
  for (const square of state.inactive || []) board.setActive(square, false);
  for (const [square, saved] of Object.entries(state.squareStates || {})) {
    board.setSquareState(square, {
      tags: new Set(saved.tags),
      disabled: saved.disabled,
      customProps: saved.customProps,
    });
  }
  if (state.squareLogic) board.squareLogic = state.squareLogic;
  board.setTurn(state.turn === "black" ? "black" : "white");
  const history = board.getHistory();
  history.splice(0, history.length, ...(state.history || []));
  board.winner = state.winner || undefined;
  board.lostKing = state.lostKing || undefined;
  board.kingColors = new Set(state.kingColors || []);
  board.positionHistory = [...(state.positionHistory || [])];
  board.halfmoveClock = state.halfmoveClock || 0;
  return state.asks || [];
}
