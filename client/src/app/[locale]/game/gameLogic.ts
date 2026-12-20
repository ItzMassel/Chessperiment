import { Chess } from "chess.js";

export const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

/** Keeps the first `keepCount` entries (the line up to and including the move that was navigated to). */
export function truncateHistory<T>(list: T[], keepCount: number): T[] {
  if (keepCount < 0) return [];
  return keepCount >= list.length ? list : list.slice(0, keepCount);
}

/**
 * Index of the history entry a move was played from (-1 = the start position).
 * Used when a move arrives after the player navigated back in history: the entries after the
 * returned index belong to the abandoned line and must be cut off before the move is appended.
 *
 * `explicitIndex` wins when known. Otherwise the latest stored position is searched from which
 * playing the move reaches `resultingFen`. Falls back to the end of the history.
 */
export function findRewindIndex(
  fens: string[],
  move: { from: string; to: string; promotion?: string },
  resultingFen: string | undefined,
  explicitIndex?: number | null,
): number {
  const last = fens.length - 1;
  if (typeof explicitIndex === "number" && explicitIndex >= -1 && explicitIndex <= last) return explicitIndex;
  if (!resultingFen) return last;
  const place = (f: string) => f.split(" ").slice(0, 2).join(" ");
  for (let i = last; i >= -1; i--) {
    const before = i === -1 ? START_FEN : fens[i];
    try {
      const c = new Chess(before);
      c.move({ from: move.from, to: move.to, promotion: move.promotion });
      if (place(c.fen()) === place(resultingFen)) return i;
    } catch {
      // not playable from this position
    }
  }
  return last;
}

const TYPE_NAMES: Record<string, string> = { p: "Pawn", n: "Knight", b: "Bishop", r: "Rook", q: "Queen", k: "King" };

/**
 * Pieces that were really captured, found by replaying the game. A promoted pawn is never a
 * capture, so unlike a piece count comparison this cannot report a promotion as a lost pawn.
 * Stops at the first move that cannot be replayed (e.g. custom game history).
 */
export function computeCaptures(
  sanHistory: string[],
  startFen: string = START_FEN,
): { byWhite: string[]; byBlack: string[] } {
  const byWhite: string[] = [];
  const byBlack: string[] = [];
  let chess: Chess;
  try { chess = new Chess(startFen); } catch { return { byWhite, byBlack }; }
  for (const san of sanHistory) {
    try {
      const m = chess.move(san);
      if (m.captured) (m.color === "w" ? byWhite : byBlack).push(TYPE_NAMES[m.captured] || "Pawn");
    } catch {
      break;
    }
  }
  return { byWhite, byBlack };
}

/** Whether `from` -> `to` is a legal pawn promotion move for the side to move in `fen`. */
export function isLegalPromotion(fen: string, from: string, to: string): boolean {
  try {
    return new Chess(fen)
      .moves({ square: from as any, verbose: true })
      .some(m => m.to === to && !!m.promotion);
  } catch {
    return false;
  }
}

/**
 * How a finished game looks to one side. `result` is the server's: "w", "b" or "0" (draw).
 * A spectator (no colour) gets null: no win or loss banner.
 */
export function outcomeForSide(result: string | null | undefined, side: string | null | undefined): "win" | "loss" | "draw" | null {
  if (result === "0") return "draw";
  if (result !== "w" && result !== "b") return null;
  if (side !== "white" && side !== "black") return null;
  return (result === "w") === (side === "white") ? "win" : "loss";
}

/** The room code in what somebody typed or pasted (a bare code or a share link). */
export function roomCodeFromInput(input: string): string {
  return input.trim().replace(/^.*\/game\//i, "").replace(/[?#].*$/, "").replace(/[^A-Za-z0-9_-]/g, "");
}
