// Run with:  npx tsx src/engine/win.test.ts   (from the client folder)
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
/** A trigger followed by one effect. */
function on(trigger: string, effect: string, values = {}, socketValues = {}) {
  const id = `b${ids++}`;
  return [
    { instanceId: id, type: "trigger", id: trigger, socketValues, childId: `${id}_0` },
    { instanceId: `${id}_0`, type: "effect", id: effect, socketValues: values },
  ];
}

/** White dragon on d2 plus optional other pieces; records every announced win. */
function setup(logic: any[], others: Array<[Square, "white" | "black", any[]?]> = []) {
  const board = new BoardClass({}, undefined, 8, 8);
  board.setPiece("d2", Piece.create("d2_white_dragon", "dragon", "white", "d2", STEP, logic));
  for (const [square, color, otherLogic] of others) {
    const type = otherLogic ? "flag" : "pawn";
    board.setPiece(square, Piece.create(`${square}_${color}_${type}`, type, color, square, [], otherLogic ?? []));
  }
  const wins: string[] = [];
  board.addEffectListener(e => { if (e.type === "win") wins.push(e.position); });
  return { game: new Game(board), wins };
}

{
  const { game, wins } = setup(on("on-move", "win"));
  game.getLegalMoves("white");
  test("computing legal moves announces nothing", wins, []);
  game.makeMove("d2", "d3");
  test("win on move: announced once", wins, ["white_win"]);
}
{
  const { game, wins } = setup(on("on-captured", "win"), [["e3", "black"]]);
  game.makeMove("d2", "e3");
  test("win on capturing: announced once", wins, ["white_win"]);
}
{
  const { game, wins } = setup([], [["e3", "black", on("on-is-captured", "win")]]);
  game.makeMove("d2", "e3");
  test("win when captured: the captured piece's side wins", wins, ["black_win"]);
}
{
  const counter = [
    ...on("on-move", "modify-var", { varName: "count", op: "+=", value: 1 }),
    ...on("on-var", "win", {}, { varName: "count", op: "==", value: 1 }),
  ];
  const { game, wins } = setup(counter);
  game.makeMove("d2", "d3");
  test("win from a variable changed by a move", wins.slice(0, 1), ["white_win"]);
}
{
  const { game, wins } = setup([], [["h7", "black", on("on-turn-start", "win")]]);
  game.makeMove("d2", "d3");
  test("win at turn start", wins, ["black_win"]);
}
{
  const { game, wins } = setup([], [["e4", "black", on("on-threat", "win")]]);
  game.makeMove("d2", "d3");
  test("win when threatened", wins, ["black_win"]);
}

if (failed > 0) {
  console.log(`\n${failed} test(s) failed`);
  process.exit(1);
}
console.log("\nAll tests passed");
