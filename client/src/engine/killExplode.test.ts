// Run with:  npx tsx src/engine/killExplode.test.ts   (from the client folder)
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

let ids = 0;
/** A trigger followed by a chain of effects. */
function on(trigger: string, effects: Array<[string, Record<string, unknown>]>, socketValues = {}) {
  const prefix = `b${ids++}`;
  return [
    { instanceId: prefix, type: "trigger", id: trigger, socketValues, childId: `${prefix}_0` },
    ...effects.map(([id, values], i) => ({
      instanceId: `${prefix}_${i}`,
      type: "effect",
      id,
      socketValues: values,
      childId: i + 1 < effects.length ? `${prefix}_${i + 1}` : undefined,
    })),
  ];
}

const KILL_SELF: [string, Record<string, unknown>] = ["kill", { target: "Selected Piece" }];
const KILL_ATTACKER: [string, Record<string, unknown>] = ["kill", { target: "Attacker" }];
const EXPLODE: [string, Record<string, unknown>] = ["explode", { radius: 1 }];

/** White dragon on d2 (moves one step up or up-right), plus black/white bystanders. */
function setup(logic: any[], others: Array<[Square, "white" | "black", any[]?]> = []) {
  const board = new BoardClass({}, undefined, 8, 8);
  board.setPiece("d2", Piece.create("d2_white_dragon", "dragon", "white", "d2", STEP, logic));
  for (const [square, color, otherLogic] of others) {
    const type = otherLogic ? "bomb" : "pawn";
    board.setPiece(square, Piece.create(`${square}_${color}_${type}`, type, color, square, [], otherLogic ?? []));
  }
  return new Game(board);
}

const occupied = (game: Game) =>
  Object.entries(game.getBoard().getSquares())
    .filter(([, piece]) => piece)
    .map(([square, piece]) => `${square} ${piece!.color[0]}${piece!.type}`)
    .sort();

// --- kill ---------------------------------------------------------------------
{
  const game = setup(on("on-move", [KILL_SELF]));
  const effects: string[] = [];
  game.getBoard().addEffectListener(e => effects.push(`${e.type} ${e.position}`));
  game.getLegalMoves("white");
  test("computing legal moves leaves the board untouched", occupied(game), ["d2 wdragon"]);
  test("kill on move: move is accepted", game.makeMove("d2", "d3"), true);
  test("kill on move: the piece is gone", occupied(game), []);
  test("kill on move: the turn passes", game.getTurn(), "black");
  test("kill on move: the kill animation is requested", effects, ["kill d2"]);
}
{
  const game = setup([], [["e3", "black", on("on-is-captured", [KILL_ATTACKER])]]);
  test("victim kills attacker: move is accepted", game.makeMove("d2", "e3"), true);
  test("victim kills attacker: only the victim is left", occupied(game), ["e3 bbomb"]);
}
{
  const game = setup([], [["e3", "black", on("on-is-captured", [KILL_SELF])]]);
  test("victim kills itself: capture still goes ahead", game.makeMove("d2", "e3"), true);
  test("victim kills itself: attacker takes the square", occupied(game), ["e3 wdragon"]);
}
{
  const game = setup(on("on-captured", [KILL_SELF]), [["e3", "black"]]);
  game.makeMove("d2", "e3");
  test("attacker kills itself on capture: it dies, the victim stays", occupied(game), ["e3 bpawn"]);
}

// --- explode ------------------------------------------------------------------
{
  // c4 touches the landing square d3; c1 only touches the start square d2.
  const game = setup(on("on-move", [EXPLODE]), [["c4", "black"], ["c1", "white"]]);
  game.getLegalMoves("white");
  test("explode: computing legal moves leaves the board untouched", occupied(game), ["c1 wpawn", "c4 bpawn", "d2 wdragon"]);
  test("explode on move: move is accepted", game.makeMove("d2", "d3"), true);
  test("explode on move: goes off where the piece lands", occupied(game), ["c1 wpawn"]);
}
{
  const game = setup(on("on-captured", [EXPLODE]), [["e3", "black"], ["f4", "black"], ["c1", "white"]]);
  game.makeMove("d2", "e3");
  test("explode on capturing: centred on the capture square", occupied(game), ["c1 wpawn"]);
}
{
  const game = setup([], [["e3", "black", on("on-is-captured", [EXPLODE])], ["f4", "black"], ["c1", "white"]]);
  test("explode when captured: move is accepted", game.makeMove("d2", "e3"), true);
  test("explode when captured: takes the attacker with it", occupied(game), ["c1 wpawn"]);
}
{
  const counter = [
    ...on("on-move", [["modify-var", { varName: "count", op: "+=", value: 1 }]]),
    ...on("on-var", [EXPLODE], { varName: "count", op: "==", value: 1 }),
  ];
  const game = setup(counter, [["c4", "black"], ["c1", "white"]]);
  game.makeMove("d2", "d3");
  test("explode from a variable trigger: same, the piece does not come back", occupied(game), ["c1 wpawn"]);
}
{
  // Not set off by a move: the bomb explodes where it stands, at the start of black's turn.
  const game = setup([], [["h7", "black", on("on-turn-start", [EXPLODE])], ["g6", "white"], ["a7", "black"]]);
  game.makeMove("d2", "d3");
  test("explode at turn start: centred on the piece", occupied(game), ["a7 bpawn", "d3 wdragon"]);
}
{
  const game = setup([], [["h8", "black", on("on-is-captured", [EXPLODE])]]);
  game.getBoard().setPiece("g7", Piece.create("g7_white_dragon", "dragon", "white", "g7", STEP, []));
  game.makeMove("g7", "h8");
  test("explode in a corner: no squares are invented off the board", Object.keys(game.getBoard().getSquares()).length, 64);
}

// --- check every square -------------------------------------------------------
{
  const trail = on("on-move", [KILL_SELF]);
  (trail[0] as any).checkFrequency = "every-square";
  const board = new BoardClass({}, undefined, 8, 8);
  board.setPiece("d2", Piece.create("d2_white_dragon", "dragon", "white", "d2", [{ kind: "run", x: 0, y: 1, count: "n" }], trail));
  const game = new Game(board);
  test("kill on a passed square: move is accepted", game.makeMove("d2", "d5"), true);
  test("kill on a passed square: the piece never arrives", occupied(game), []);
}

if (failed > 0) {
  console.log(`\n${failed} test(s) failed`);
  process.exit(1);
}
console.log("\nAll tests passed");
