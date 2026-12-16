// Run with:  npx tsx src/engine/transform.test.ts   (from the client folder)
import { BoardClass } from "./board";
import { Game } from "./game";
import { Piece } from "./piece";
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

const STEP = [{ kind: "jump", x: 0, y: 1 }, { kind: "jump", x: 1, y: 1 }];

const transformOn = (trigger: string, target = "Queen") => [
  { instanceId: "t", type: "trigger", id: trigger, socketValues: {}, childId: "e" },
  { instanceId: "e", type: "effect", id: "transformation", socketValues: { target } },
];

function setup(logic: any[]) {
  const board = new BoardClass({}, undefined, 8, 8);
  board.setPiece("d2", Piece.create("d2_white_dragon", "dragon", "white", "d2", STEP, logic));
  return new Game(board);
}

const at = (game: Game, square: Square) => {
  const piece = game.getBoard().getPiece(square);
  return piece ? `${piece.color} ${piece.type}` : null;
};

{
  const game = setup(transformOn("on-move"));
  game.getLegalMoves("white");
  test("computing legal moves leaves the board untouched", at(game, "d2"), "white dragon");
  test("on-move: move is accepted", game.makeMove("d2", "d3"), true);
  test("on-move: the piece arrives transformed", at(game, "d3"), "white queen");
  test("on-move: the origin is empty", at(game, "d2"), null);
}

{
  const game = setup(transformOn("on-captured", "Knight"));
  game.getBoard().setPiece("e3", Piece.create("e3_black_pawn", "pawn", "black", "e3"));
  test("on-captured: capture is accepted", game.makeMove("d2", "e3"), true);
  test("on-captured: the attacker arrives transformed", at(game, "e3"), "white knight");
  test("on-captured: the origin is empty", at(game, "d2"), null);
}

{
  const game = setup(transformOn("on-captured"));
  game.makeMove("d2", "d3");
  test("on-captured: a quiet move does not transform", at(game, "d3"), "white dragon");
}

{
  // Hex piece ids contain a comma, which must not be mistaken for a square.
  const board = new BoardClass({}, undefined, 8, 8, "hex");
  board.setPiece("2,2", Piece.create("2,2_white_dragon", "dragon", "white", "2,2", [], transformOn("on-move")));
  board.movePiece("2,2", "2,3");
  test("hex board: the piece arrives transformed", board.getPiece("2,3")?.type ?? null, "queen");
}

if (failed > 0) {
  console.log(`\n${failed} test(s) failed`);
  process.exit(1);
}
console.log("\nAll tests passed");
