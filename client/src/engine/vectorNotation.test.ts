// Run with:  npx tsx src/engine/vectorNotation.test.ts   (from the client folder)
import {
  BLOCKED,
  expandMoves,
  getLegalMoves,
  isNotationMove,
  symExpand,
  type Board,
  type Coord,
  type Move,
} from "./vectorNotation";

type Placed = Coord & { color: string };

function makeBoard(width: number, height: number, pieces: Placed[] = []): Board {
  const board: Board = Array.from({ length: height }, () => Array(width).fill(null));
  for (const p of pieces) board[p.y][p.x] = p.color;
  return board;
}

const keyOf = (s: Coord) => `${s.x},${s.y}`;
const sorted = (squares: Coord[]) => squares.map(keyOf).sort().join(" | ");

let failed = 0;
function test(label: string, actual: string, expected: string) {
  if (actual === expected) {
    console.log(`PASS ${label}`);
  } else {
    failed++;
    console.log(`FAIL ${label}\n     expected: ${expected}\n     actual:   ${actual}`);
  }
}
function squaresTest(label: string, actual: Coord[], expected: Coord[]) {
  test(label, sorted(actual), sorted(expected));
}

const ROOK: Move[] = [
  { kind: "run", x: 1, y: 0, count: "n" },
  { kind: "run", x: -1, y: 0, count: "n" },
  { kind: "run", x: 0, y: 1, count: "n" },
  { kind: "run", x: 0, y: -1, count: "n" },
];
const KNIGHT: Move[] = [{ kind: "jump", modifier: "sym", x: 2, y: 1 }];

// --- running ---------------------------------------------------------------
squaresTest(
  "rook on an empty 3x3 board, from the centre",
  getLegalMoves(makeBoard(3, 3), { x: 1, y: 1 }, "white", ROOK),
  [{ x: 0, y: 1 }, { x: 2, y: 1 }, { x: 1, y: 0 }, { x: 1, y: 2 }],
);
test(
  "rook on an empty 8x8 board has 14 moves",
  String(getLegalMoves(makeBoard(8, 8), { x: 3, y: 3 }, "white", ROOK).length),
  "14",
);
squaresTest(
  "rook stops in front of a friendly piece",
  getLegalMoves(makeBoard(5, 1, [{ x: 3, y: 0, color: "white" }]), { x: 0, y: 0 }, "white", ROOK),
  [{ x: 1, y: 0 }, { x: 2, y: 0 }],
);
squaresTest(
  "rook captures an enemy and stops",
  getLegalMoves(makeBoard(5, 1, [{ x: 3, y: 0, color: "black" }]), { x: 0, y: 0 }, "white", ROOK),
  [{ x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 0 }],
);
squaresTest(
  "run(1,0)2 goes two squares",
  getLegalMoves(makeBoard(8, 1), { x: 0, y: 0 }, "white", [{ kind: "run", x: 1, y: 0, count: 2 }]),
  [{ x: 1, y: 0 }, { x: 2, y: 0 }],
);
squaresTest(
  "a missing count means one step",
  getLegalMoves(makeBoard(8, 1), { x: 0, y: 0 }, "white", [{ kind: "run", x: 1, y: 0 }]),
  [{ x: 1, y: 0 }],
);
squaresTest(
  "a diagonal run is not blocked by pieces on the orthogonal neighbours",
  getLegalMoves(
    makeBoard(4, 4, [{ x: 1, y: 0, color: "white" }, { x: 0, y: 1, color: "white" }]),
    { x: 0, y: 0 },
    "white",
    [{ kind: "run", x: 1, y: 1, count: "n" }],
  ),
  [{ x: 1, y: 1 }, { x: 2, y: 2 }, { x: 3, y: 3 }],
);

// --- jumping and sym ---------------------------------------------------------
test("sym of (2,1) gives 8 variants", String(symExpand(2, 1).length), "8");
test("sym of (1,1) gives 4 variants", String(symExpand(1, 1).length), "4");
test("sym of (0,1) gives 4 variants", String(symExpand(0, 1).length), "4");
squaresTest(
  "knight in the corner has 2 moves",
  getLegalMoves(makeBoard(8, 8), { x: 0, y: 0 }, "white", expandMoves(KNIGHT)),
  [{ x: 2, y: 1 }, { x: 1, y: 2 }],
);
squaresTest(
  "knight jumps over pieces but not onto a friendly one",
  getLegalMoves(
    makeBoard(8, 8, [
      { x: 1, y: 0, color: "white" },
      { x: 0, y: 1, color: "white" },
      { x: 1, y: 1, color: "black" },
      { x: 2, y: 1, color: "white" },
    ]),
    { x: 0, y: 0 },
    "white",
    expandMoves(KNIGHT),
  ),
  [{ x: 1, y: 2 }],
);
squaresTest(
  "a jump ignores its count and lands only once",
  getLegalMoves(makeBoard(8, 1), { x: 0, y: 0 }, "white", [{ kind: "jump", x: 2, y: 0, count: 3 }]),
  [{ x: 2, y: 0 }],
);
squaresTest(
  "two moves reaching the same square list it once",
  getLegalMoves(makeBoard(3, 1), { x: 0, y: 0 }, "white", [
    { kind: "jump", x: 1, y: 0, count: 1 },
    { kind: "run", x: 1, y: 0, count: 1 },
  ]),
  [{ x: 1, y: 0 }],
);

// --- colors, holes, safety ---------------------------------------------------
squaresTest(
  "black moves mirrored along y",
  getLegalMoves(makeBoard(3, 3), { x: 1, y: 2 }, "black", [{ kind: "run", x: 0, y: 1, count: "n" }]),
  [{ x: 1, y: 1 }, { x: 1, y: 0 }],
);
squaresTest(
  "a hole in the board stops a run",
  (() => {
    const board = makeBoard(5, 1);
    board[0][2] = BLOCKED;
    return getLegalMoves(board, { x: 0, y: 0 }, "white", ROOK);
  })(),
  [{ x: 1, y: 0 }],
);
squaresTest(
  "a jump cannot land in a hole",
  (() => {
    const board = makeBoard(3, 1);
    board[0][2] = BLOCKED;
    return getLegalMoves(board, { x: 0, y: 0 }, "white", [{ kind: "jump", x: 2, y: 0 }]);
  })(),
  [],
);
squaresTest(
  "a step of (0,0) is ignored and does not hang",
  getLegalMoves(makeBoard(3, 3), { x: 1, y: 1 }, "white", [{ kind: "run", x: 0, y: 0, count: "n" }]),
  [],
);

// --- input handling ----------------------------------------------------------
test(
  "old condition-based rules are not notation moves",
  String(isNotationMove({ id: "r1", conditions: [], result: "allow", type: "jump" })),
  "false",
);
test(
  "expandMoves skips old rules and keeps new ones",
  String(
    expandMoves([
      { id: "r1", conditions: [], result: "allow", type: "jump" },
      { kind: "run", x: 1, y: 0, count: "n" },
    ]).length,
  ),
  "1",
);
{
  const saved = Object.freeze([
    Object.freeze({ kind: "run", x: 1, y: 1, count: "n" }),
    Object.freeze({ kind: "jump", modifier: "sym", x: 2, y: 1 }),
  ]);
  const before = JSON.stringify(saved);
  getLegalMoves(makeBoard(8, 8), { x: 3, y: 3 }, "white", expandMoves(saved as unknown as Move[]));
  test("the saved moves are never modified", JSON.stringify(saved), before);
}


// --- bounce -----------------------------------------------------------------
const BISHOP_BOUNCE: Move[] = [{ kind: "run", modifier: "sym", x: 1, y: 1, count: "n", bounce: true }];
test(
  "bounce: path of a diagonal that hits the right wall",
  getLegalMoves(makeBoard(4, 4), { x: 1, y: 0 }, "white", [{ kind: "run", x: 1, y: 1, count: 4, bounce: true }])
    .map(keyOf).join(" "),
  "2,1 3,2 2,3 1,2",
);
test(
  "bounce: a corner reflects both directions",
  getLegalMoves(makeBoard(4, 4), { x: 2, y: 2 }, "white", [{ kind: "run", x: 1, y: 1, count: 3, bounce: true }])
    .map(keyOf).join(" "),
  // (3,3), back over the start square (2,2) without listing it, then (1,1)
  "3,3 1,1",
);
squaresTest(
  "without bounce the same diagonal stops at the wall",
  getLegalMoves(makeBoard(4, 4), { x: 1, y: 0 }, "white", [{ kind: "run", x: 1, y: 1, count: "n" }]),
  [{ x: 2, y: 1 }, { x: 3, y: 2 }],
);
test(
  "bounce: a rebound stops in front of a friendly piece",
  getLegalMoves(makeBoard(4, 4, [{ x: 2, y: 3, color: "white" }]), { x: 1, y: 0 }, "white", [{ kind: "run", x: 1, y: 1, count: "n", bounce: true }])
    .map(keyOf).join(" "),
  "2,1 3,2",
);
test(
  "bounce: a rebound can capture",
  getLegalMoves(makeBoard(4, 4, [{ x: 2, y: 3, color: "black" }]), { x: 1, y: 0 }, "white", [{ kind: "run", x: 1, y: 1, count: "n", bounce: true }])
    .map(keyOf).join(" "),
  "2,1 3,2 2,3",
);
test(
  "bounce with an unlimited count ends instead of looping forever",
  String(getLegalMoves(makeBoard(8, 8), { x: 3, y: 3 }, "white", BISHOP_BOUNCE).length > 0),
  "true",
);
test(
  "a bouncing walk never lists its own start square",
  String(getLegalMoves(makeBoard(8, 8), { x: 0, y: 0 }, "white", BISHOP_BOUNCE).some(c => c.x === 0 && c.y === 0)),
  "false",
);
test(
  "a bouncing horizontal run turns around at the wall",
  getLegalMoves(makeBoard(4, 1), { x: 2, y: 0 }, "white", [{ kind: "run", x: 1, y: 0, count: 3, bounce: true }]).map(keyOf).join(" "),
  // (3,0), back over the start square (2,0) without listing it, then (1,0)
  "3,0 1,0",
);

// --- wrap -------------------------------------------------------------------
{
  const knight: Move[] = expandMoves([{ kind: "jump", modifier: "sym", x: 2, y: 1, wrap: true }]);
  squaresTest(
    "a wrapping knight on a1 reaches b3, h3, c2 and g2",
    getLegalMoves(makeBoard(8, 8), { x: 0, y: 0 }, "white", knight),
    [{ x: 1, y: 2 }, { x: 7, y: 2 }, { x: 2, y: 1 }, { x: 6, y: 1 }],
  );
  squaresTest(
    "a wrapping knight still cannot leave through the top or bottom",
    getLegalMoves(makeBoard(8, 8), { x: 0, y: 7 }, "white", knight),
    [{ x: 1, y: 5 }, { x: 7, y: 5 }, { x: 2, y: 6 }, { x: 6, y: 6 }],
  );
  test(
    "a wrap move keeps its flag through sym",
    String(knight.every(m => m.wrap === true)),
    "true",
  );
}
test(
  "a wrapping run goes around the board and stops at the first piece",
  getLegalMoves(makeBoard(5, 1, [{ x: 3, y: 0, color: "black" }]), { x: 1, y: 0 }, "white", [{ kind: "run", x: -1, y: 0, count: "n", wrap: true }])
    .map(keyOf).join(" "),
  "0,0 4,0 3,0",
);

// --- count from a variable ------------------------------------------------------
{
  const reach: Move[] = [{ kind: "run", x: 1, y: 0, count: { base: 1, variable: "reach" } }];
  const walk = (vars?: Record<string, unknown>) =>
    getLegalMoves(makeBoard(8, 1), { x: 0, y: 0 }, "white", reach, vars).map(keyOf).join(" ");
  test("a variable count is the base when the variable was never set", walk(), "1,0");
  test("a variable count adds the variable to the base", walk({ reach: 2 }), "1,0 2,0 3,0");
  test("a variable count ignores a text value", walk({ reach: "abc" }), "1,0");
  test("a negative variable cannot take the count below 0", walk({ reach: -5 }), "");
  test(
    "a count without a base is just the variable",
    getLegalMoves(makeBoard(8, 1), { x: 0, y: 0 }, "white", [{ kind: "run", x: 1, y: 0, count: { base: 0, variable: "r" } }], { r: 2 }).map(keyOf).join(" "),
    "1,0 2,0",
  );
}

// --- x and y from a variable ----------------------------------------------------
{
  const at = (moves: Move[], vars?: Record<string, unknown>, from: Coord = { x: 3, y: 3 }) =>
    sorted(getLegalMoves(makeBoard(8, 8), from, "white", moves, vars));
  const jump = (x: Move["x"], y: Move["y"], extra: Partial<Move> = {}): Move => ({ kind: "jump", x, y, ...extra });
  test("a variable x uses its value", at([jump({ base: 0, variable: "r" }, 1)], { r: 2 }), "5,4");
  test("a variable x that was never set counts as 0", at([jump({ base: 2, variable: "r" }, 1)]), "5,4");
  test("a negated variable goes the other way", at([jump({ base: 0, variable: "r", sign: -1 }, 0)], { r: 2 }), "1,3");
  test("base minus variable", at([jump({ base: 3, variable: "r", sign: -1 }, 0)], { r: 1 }), "5,3");
  test("a variable y goes in the facing direction of the piece", at([jump(0, { base: 0, variable: "r" })], { r: 2 }), "3,5");
  test(
    "sym works with a variable coordinate",
    at([jump({ base: 0, variable: "r" }, 1, { modifier: "sym" })], { r: 2 }),
    "1,2 | 1,4 | 2,1 | 2,5 | 4,1 | 4,5 | 5,2 | 5,4",
  );
  test("a coordinate that comes to 0,0 gives no move", at([jump({ base: 0, variable: "r" }, 0)], { r: 0 }), "");
  test("a text value counts as 0", at([jump({ base: 1, variable: "r" }, 0)], { r: "abc" }), "4,3");
  test("a run can use variables for direction and count", at([{ kind: "run", x: { base: 0, variable: "dx" }, y: 0, count: 2 }], { dx: 1 }), "4,3 | 5,3");
  test("expandMoves keeps a variable move and its sym for later", JSON.stringify(expandMoves([jump({ base: 0, variable: "r" }, 1, { modifier: "sym" })]).map((m) => m.modifier)), '["sym"]');
  test("isNotationMove accepts a variable coordinate", String(isNotationMove(jump({ base: 0, variable: "r" }, 1))), "true");
  test("isNotationMove rejects a half-made variable", String(isNotationMove({ kind: "jump", x: { variable: "r" }, y: 1 })), "false");
}

console.log(failed === 0 ? "\nALL PASS" : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
