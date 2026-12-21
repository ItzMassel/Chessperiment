/*
# Vector move engine

A piece's moves are plain objects, exactly as they are saved in its moves[]:

  { kind: "run" | "jump", x: Amount, y: Amount, count?: Count, modifier?: "sym" }

  run     walks (x, y) per step, up to `count` steps ("n" = unlimited, missing = 1),
          and stops in front of the first piece in the way (enemies can be captured)
  jump    lands exactly on (x, y) and ignores whatever is in between
  sym     expands the move into all its mirrored / swapped variants (knight = jump(sym(2,1)))

  Amount  x, y and count are a number, or { base, variable, sign? }: `base` plus (or, with
          sign -1, minus) the value of one of the piece's variables. The variables are the ones
          made in the advanced piece editor and changed by its logic, so a move can change while
          the game is played (a rook that reaches one square further after every move).
  count   an Amount, or "n" for unlimited.

Black moves mirrored along y, so "forward" is always towards the enemy.
Nothing here modifies the moves it is given.

Usage:
  const squares = getLegalMoves(board, { x: 3, y: 3 }, "white", expandMoves(piece.rules));
*/
export type Coord = { x: number; y: number };
/** null = empty, a color name = a piece of that color, BLOCKED = not a playable square. */
export type Cell = string | null;
export type Board = Cell[][];
/** `base` plus (sign 1, the default) or minus (sign -1) the value of a piece variable. */
export type VarAmount = { base: number; variable: string; sign?: -1 };
/** A fixed number, or a number that comes from a piece variable. */
export type Amount = number | VarAmount;
/** How far a run goes: an Amount, or unlimited. */
export type Count = Amount | "n";
export type Move = {
  kind: string;
  x: Amount;
  y: Amount;
  count?: Count;
  modifier?: "sym";
  /** Chained moves ("a+b+c"): each one starts where the one before ended, and each is optional. */
  then?: Move[];
};
/** The piece's variables (the ones its logic changes), read by variable counts. */
export type Variables = Record<string, unknown>;

export const BLOCKED = "#blocked";

const isVarAmount = (a: unknown): a is VarAmount =>
  !!a && typeof a === "object" && typeof (a as VarAmount).variable === "string" && typeof (a as VarAmount).base === "number";
const isAmount = (a: unknown): a is Amount => typeof a === "number" || isVarAmount(a);

/** True for moves in this notation. Old condition-based rules have no `kind`. */
export function isNotationMove(m: unknown): m is Move {
  const move = m as Move | null;
  return !!move && typeof move.kind === "string" && isAmount(move.x) && isAmount(move.y);
}

/** The number an Amount stands for right now (a variable that was never set counts as 0). */
export function resolveAmount(amount: Amount, variables?: Variables): number {
  if (typeof amount === "number") return amount;
  const value = Number(variables?.[amount.variable] ?? 0);
  const safe = Number.isFinite(value) ? value : 0;
  return amount.base + (amount.sign === -1 ? -safe : safe);
}

/** All distinct mirrored / swapped variants of (x, y): 8 for a knight, 4 for (1,1) or (0,1). */
export function symExpand(x: number, y: number): [number, number][] {
  const variants = new Map<string, [number, number]>();
  for (const [a, b] of [[x, y], [y, x]]) {
    for (const signX of [1, -1]) {
      for (const signY of [1, -1]) {
        // "+ 0" turns -0 into 0
        const variant: [number, number] = [a * signX + 0, b * signY + 0];
        variants.set(variant.join(","), variant);
      }
    }
  }
  return [...variants.values()];
}

/**
 * Keeps only notation moves and resolves `sym`. Returns new objects, the input is untouched.
 * A move whose x or y comes from a variable keeps its `sym` until getLegalMoves knows the value.
 */
export function expandMoves(moves: unknown[]): Move[] {
  const expanded: Move[] = [];
  for (const move of moves) {
    if (!isNotationMove(move)) continue;
    if (move.modifier === "sym" && typeof move.x === "number" && typeof move.y === "number") {
      const { modifier, ...rest } = move;
      for (const [x, y] of symExpand(move.x, move.y)) {
        expanded.push({ ...rest, x, y });
      }
    } else {
      expanded.push({ ...move });
    }
  }
  return expanded;
}

/** How many steps a move may take right now. */
export function resolveCount(count: Count | undefined, variables?: Variables): number {
  if (count === "n") return Infinity;
  if (typeof count === "number") return count;
  if (isVarAmount(count)) return Math.max(0, Math.floor(resolveAmount(count, variables)));
  return 1;
}

/** The move with its x and y worked out for the current variables, `sym` resolved when it was waiting for them. */
function concreteMoves(move: Move, variables?: Variables): Move[] {
  if (typeof move.x === "number" && typeof move.y === "number") {
    if (move.modifier !== "sym") return [move];
    const { modifier, ...rest } = move;
    return symExpand(move.x, move.y).map(([sx, sy]) => ({ ...rest, x: sx, y: sy }));
  }
  const x = Math.trunc(resolveAmount(move.x, variables)) + 0;
  const y = Math.trunc(resolveAmount(move.y, variables)) + 0;
  if (move.modifier === "sym") {
    const { modifier, ...rest } = move;
    return symExpand(x, y).map(([sx, sy]) => ({ ...rest, x: sx, y: sy }));
  }
  return [{ ...move, x, y }];
}

/** The squares one single move (no chain) can reach from `from`. */
function reach(board: Board, from: Coord, color: string, move: Move, variables?: Variables): Coord[] {
  const out: Coord[] = [];
  const stepX = move.x as number;
  const stepY = (move.y as number) * (color === "black" ? -1 : 1);
  // A step of (0,0) never leaves the square; skip it so "n" cannot loop forever.
  if (stepX === 0 && stepY === 0) return out;

  const limit = move.kind === "jump" ? 1 : resolveCount(move.count, variables);

  let x = from.x;
  let y = from.y;
  for (let step = 1; step <= limit; step++) {
    x += stepX;
    y += stepY;

    const row = board[y];
    if (!row || x < 0 || x >= row.length) break; // off the board
    const cell = row[x];
    if (cell === BLOCKED) break; // hole in the board
    if (cell === color) break; // own piece

    out.push({ x, y });
    if (cell !== null) break; // enemy piece: capture, then stop
  }
  return out;
}

/**
 * Every square the moves can end on. A move can be a chain (`then`): the next part starts where the
 * previous one ended, and every part is optional, so stopping after any part is allowed too.
 * A capture ends the chain. The piece's own start square counts as empty while it travels.
 */
export function getLegalMoves(
  board: Board,
  from: Coord,
  color: string,
  moves: Move[],
  variables?: Variables,
): Coord[] {
  const found = new Map<string, Coord>();
  const travelBoard: Board = board.map((row) => [...row]);
  if (travelBoard[from.y]?.[from.x] !== undefined) travelBoard[from.y][from.x] = null;

  for (const head of moves) {
    const parts = [head, ...(head.then ?? [])];
    let starts: Coord[] = [from];
    for (let i = 0; i < parts.length && starts.length > 0; i++) {
      const next = new Map<string, Coord>();
      for (const part of concreteMoves(parts[i], variables)) {
        for (const start of starts) {
          for (const square of reach(travelBoard, start, color, part, variables)) {
            if (square.x === from.x && square.y === from.y) {
              // back on the start square: not a move by itself, but the chain may go on from here
              if (i < parts.length - 1) next.set(`${square.x},${square.y}`, square);
              continue;
            }
            found.set(`${square.x},${square.y}`, square);
            // capturing ends the chain
            if (original(board, square) === null) next.set(`${square.x},${square.y}`, square);
          }
        }
      }
      starts = [...next.values()];
    }
  }

  return [...found.values()];
}

const original = (board: Board, c: Coord): Cell => board[c.y]?.[c.x] ?? null;
