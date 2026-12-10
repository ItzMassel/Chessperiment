// Run with:  npx tsx src/engine/slide.test.ts   (from the client folder)
import { BoardClass } from "./board";
import { ValidatorClass } from "./rules";
import { Piece, CustomPiece } from "./piece";
import { toSquare } from "./utils";
import type { Square } from "./types";

let failed = 0;
function test(label: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) {
    console.log(`PASS ${label}`);
  } else {
    failed++;
    console.log(`FAIL ${label}\n     expected: ${e}\n     actual:   ${a}`);
  }
}

const sq = (x: number, y: number) => toSquare([x, y], true) as Square;
const where = (board: BoardClass, id: string) =>
  Object.entries(board.getSquares()).find(([, p]) => p?.id === id)?.[0] ?? null;

const ROOK_RULES = [
  { kind: "run", x: 1, y: 0, count: "n" },
  { kind: "run", x: -1, y: 0, count: "n" },
  { kind: "run", x: 0, y: 1, count: "n" },
  { kind: "run", x: 0, y: -1, count: "n" },
];
const KING_RULES = [{ kind: "run", modifier: "sym", x: 1, y: 1 }, { kind: "run", modifier: "sym", x: 0, y: 1 }];

/** onMove -> [ if ... ] -> move */
const trigger = (childId: string) => ({ id: "on-move", type: "trigger", instanceId: "t", socketValues: {}, childId, checkFrequency: "every-move" });
const moveBlock = (direction = "Move direction", distance = 1, edge = "Fall off the board", childId: string | null = null) => ({
  id: "move", type: "effect", instanceId: "m", socketValues: { direction, distance, edge }, childId,
});
const SLIPPY = [trigger("m"), moveBlock()];

function put(board: BoardClass, id: string, square: Square, color: "white" | "black", type: string, rules: any[] = [], logic: any[] = []) {
  const piece = Piece.create(id, type, color, square, rules, logic, type);
  board.setPiece(square, piece);
  return piece as CustomPiece;
}
const newBoard = () => new BoardClass({}, undefined, 8, 8);

// --- the effects of a trigger really run (they were queued and then forgotten) ------------------
{
  const board = newBoard();
  put(board, "p", sq(0, 0), "white", "ghost", ROOK_RULES, [trigger("k"), { id: "kill", type: "effect", instanceId: "k", socketValues: { target: "Selected Piece" }, childId: null }]);
  test("a kill block removes the piece", board.movePiece(sq(0, 0), sq(0, 1)), true);
  test("...it is gone from both squares", [board.getPiece(sq(0, 0)), board.getPiece(sq(0, 1))], [null, null]);
}
{
  const board = newBoard();
  put(board, "p", sq(0, 0), "white", "ghost", ROOK_RULES, [trigger("x"), { id: "transformation", type: "effect", instanceId: "x", socketValues: { target: "Queen" }, childId: null }]);
  board.movePiece(sq(0, 0), sq(0, 2));
  test("a transformation block turns the piece into a queen", board.getPiece(sq(0, 2))?.type, "queen");
}
{
  const board = newBoard();
  put(board, "p", sq(3, 3), "white", "bomb", ROOK_RULES, [trigger("x"), { id: "explode", type: "effect", instanceId: "x", socketValues: { radius: 1 }, childId: null }]);
  put(board, "e", sq(4, 4), "black", "pawn");
  put(board, "far", sq(7, 7), "black", "pawn");
  board.movePiece(sq(3, 3), sq(3, 4));
  test("an explode block clears the squares around it", [board.getPiece(sq(4, 4)), board.getPiece(sq(7, 7))?.id], [null, "far"]);
}
{
  // a piece that kills whoever captures it
  const board = newBoard();
  put(board, "trap", sq(0, 3), "black", "trap", [], [
    { id: "on-is-captured", type: "trigger", instanceId: "t", socketValues: { by: "Any" }, childId: "k", checkFrequency: "every-move" },
    { id: "kill", type: "effect", instanceId: "k", socketValues: { target: "Attacker" }, childId: null },
  ]);
  put(board, "rook", sq(0, 0), "white", "rook");
  test("capturing the trap is allowed", board.movePiece(sq(0, 0), sq(0, 3)), true);
  test("the attacker was killed, the trap stands", [where(board, "rook"), where(board, "trap")], [null, sq(0, 3)]);
}

// --- the move effect ---------------------------------------------------------------------------
{
  const board = newBoard();
  put(board, "s", sq(0, 0), "white", "slider", ROOK_RULES, SLIPPY);
  board.movePiece(sq(0, 0), sq(0, 2));
  test("slippy: a piece that moved 2 up ends one further", where(board, "s"), sq(0, 3));
  test("slippy: the move is recorded as ending there", board.getHistory().at(-1)?.to, sq(0, 3));
}
{
  const board = newBoard();
  put(board, "s", sq(0, 0), "white", "slider", ROOK_RULES, SLIPPY);
  put(board, "block", sq(0, 3), "black", "pawn");
  board.movePiece(sq(0, 0), sq(0, 2));
  test("slippy: it does not slide into an occupied square", where(board, "s"), sq(0, 2));
}
{
  const board = newBoard();
  put(board, "s", sq(0, 0), "white", "slider", ROOK_RULES, SLIPPY);
  put(board, "victim", sq(0, 2), "black", "pawn");
  board.movePiece(sq(0, 0), sq(0, 2));
  test("slippy: a capture still happens, then the piece slides on", [where(board, "victim"), where(board, "s")], [null, sq(0, 3)]);
}
{
  const board = newBoard();
  put(board, "s", sq(0, 0), "white", "slider", ROOK_RULES, SLIPPY);
  board.movePiece(sq(0, 0), sq(3, 0));
  test("slippy: sideways moves slide sideways", where(board, "s"), sq(4, 0));
}
{
  const board = newBoard();
  put(board, "s", sq(0, 0), "white", "slider", ROOK_RULES, SLIPPY);
  board.movePiece(sq(0, 0), sq(0, 7));
  test("slippy: sliding off the edge removes the piece", where(board, "s"), null);
}
{
  const board = newBoard();
  put(board, "s", sq(0, 0), "white", "slider", ROOK_RULES, [trigger("m"), moveBlock("Move direction", 1, "Stop at the edge")]);
  board.movePiece(sq(0, 0), sq(0, 7));
  test("a slide that stops at the edge keeps the piece on the last square", where(board, "s"), sq(0, 7));
}
{
  const board = newBoard();
  put(board, "s", sq(0, 0), "white", "slider", ROOK_RULES, [trigger("m"), moveBlock("Move direction", 3)]);
  board.movePiece(sq(0, 0), sq(2, 0));
  test("a longer slide goes the whole distance", where(board, "s"), sq(5, 0));
}
{
  const board = newBoard();
  put(board, "s", sq(0, 2), "white", "slider", ROOK_RULES, [trigger("m"), moveBlock("Reverse direction", 1)]);
  board.movePiece(sq(0, 2), sq(0, 4));
  test("reverse direction pushes the piece back", where(board, "s"), sq(0, 3));
}
{
  const board = newBoard();
  const black = put(board, "b", sq(0, 5), "black", "slider", ROOK_RULES, [trigger("m"), moveBlock("Forward", 1)]);
  board.movePiece(sq(0, 5), sq(3, 5));
  test("forward is towards the enemy for black too", where(board, "b"), sq(3, 4));
  void black;
}
{
  // sliding in the middle of a chain: the blocks after the move still run
  const board = newBoard();
  const logic = [trigger("m"), moveBlock("Move direction", 1, "Stop at the edge", "v"), {
    id: "modify-var", type: "effect", instanceId: "v", socketValues: { varName: { type: "variable", name: "moves", variableOnly: true }, op: "+=", value: 1 }, childId: null,
  }];
  const piece = put(board, "s", sq(0, 0), "white", "slider", ROOK_RULES, logic);
  board.movePiece(sq(0, 0), sq(0, 2));
  test("blocks after a move block still run", [where(board, "s"), piece.variables["moves"]], [sq(0, 3), 1]);
}

// --- conditions: "ahead" -------------------------------------------------------------------------
{
  // only slide when the square ahead is empty
  const ifBlock = {
    id: "if", type: "effect", instanceId: "c",
    socketValues: { left: { type: "variable", name: "ahead", variableOnly: false }, op: "==", right: "empty" },
    thenChildId: "m", childId: null,
  };
  const logic = [trigger("c"), ifBlock, moveBlock("Move direction", 1, "Stop at the edge")];
  const board = newBoard();
  put(board, "s", sq(0, 0), "white", "slider", ROOK_RULES, logic);
  board.movePiece(sq(0, 0), sq(0, 2));
  test("if ahead == empty: slides when it is", where(board, "s"), sq(0, 3));

  const board2 = newBoard();
  put(board2, "s", sq(0, 0), "white", "slider", ROOK_RULES, logic);
  put(board2, "enemy", sq(0, 3), "black", "pawn");
  board2.movePiece(sq(0, 0), sq(0, 2));
  test("if ahead == empty: does not slide into an enemy", where(board2, "s"), sq(0, 2));

  const edgeIf = { ...ifBlock, socketValues: { ...ifBlock.socketValues, right: "edge" }, thenChildId: undefined, elseChildId: "m" };
  const board3 = newBoard();
  put(board3, "s", sq(0, 0), "white", "slider", ROOK_RULES, [trigger("c"), edgeIf, moveBlock("Move direction", 1, "Fall off the board")]);
  board3.movePiece(sq(0, 0), sq(0, 7));
  test("if ahead == edge ... else: stays on the last rank instead of falling", where(board3, "s"), sq(0, 7));
}

// --- the king may not slide into check, or off the board ------------------------------------------
{
  // A rook in the open e-file: the king may not end up there, and what counts is where it ends after sliding
  const board = newBoard();
  put(board, "k", sq(4, 0), "white", "king", KING_RULES, SLIPPY);
  put(board, "r", sq(4, 7), "black", "rook", ROOK_RULES);
  const game = new ValidatorClass(board);
  test("e1-e2 slides on to e3, still in the rook's file: illegal", game.isLegal(sq(4, 0), sq(4, 1)), false);
  test("e1-d2 slides on to c3, out of the file: legal", game.isLegal(sq(4, 0), sq(3, 1)), true);
}
{
  // The step itself is safe (e2), the square it slides to is not (e3)
  const board = newBoard();
  put(board, "k", sq(4, 0), "white", "king", KING_RULES, SLIPPY);
  put(board, "r", sq(0, 2), "black", "rook", ROOK_RULES); // guards the whole 3rd rank, not the 2nd
  const game = new ValidatorClass(board);
  test("a step to a safe square that slides into check is illegal", game.isLegal(sq(4, 0), sq(4, 1)), false);
  test("a step that stays out of check after the slide is legal", game.isLegal(sq(4, 0), sq(3, 0)), true);
}
{
  // The same king without the slide logic is a plain custom king: e2 is fine there
  const board = newBoard();
  put(board, "k", sq(4, 0), "white", "king", KING_RULES);
  put(board, "r", sq(0, 2), "black", "rook", ROOK_RULES);
  test("without a slide the same step is legal", new ValidatorClass(board).isLegal(sq(4, 0), sq(4, 1)), true);
}
{
  const board = newBoard();
  put(board, "k", sq(4, 6), "white", "king", KING_RULES, SLIPPY);
  test("a king that would slide off the board may not make the move", new ValidatorClass(board).isLegal(sq(4, 6), sq(4, 7)), false);
}
{
  // Other pieces may slide off; only the king is protected
  const board = newBoard();
  put(board, "k", sq(0, 0), "white", "king", KING_RULES);
  put(board, "s", sq(4, 6), "white", "slider", ROOK_RULES, SLIPPY);
  test("a normal piece may slide off the board", new ValidatorClass(board).isLegal(sq(4, 6), sq(4, 7)), true);
}

// --- castling slides, too ---------------------------------------------------------------------------
{
  const board = newBoard();
  put(board, "k", sq(4, 0), "white", "king", KING_RULES, SLIPPY);
  put(board, "rk", sq(7, 0), "white", "rook");
  const game = new ValidatorClass(board);
  test("castling is legal for a sliding king when the end square is safe", game.isLegal(sq(4, 0), sq(6, 0)), true);
  test("castling slides the king one further", [board.movePiece(sq(4, 0), sq(6, 0)), where(board, "k"), where(board, "rk")], [true, sq(7, 0), sq(5, 0)]);
}
{
  const board = newBoard();
  put(board, "k", sq(4, 0), "white", "king", KING_RULES, SLIPPY);
  put(board, "rk", sq(7, 0), "white", "rook");
  put(board, "enemy", sq(7, 7), "black", "rook", ROOK_RULES); // watches the h-file only
  const game = new ValidatorClass(board);
  // castling slides the king to h1; the rook on h8 is blocked by nothing, and h1 was the rook's old square
  test("castling is refused when the slide would put the king in check", game.isLegal(sq(4, 0), sq(6, 0)), false);
}

console.log(failed === 0 ? "\nALL PASS" : `\n${failed} FAILED`);
