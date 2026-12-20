// Run with:  npx tsx --test "src/app/[locale]/game/gameLogic.test.ts"   (from the client folder)
import { test } from "node:test";
import assert from "node:assert/strict";
import { Chess } from "chess.js";
import { truncateHistory, findRewindIndex, computeCaptures, isLegalPromotion, outcomeForSide, roomCodeFromInput, START_FEN } from "./gameLogic";

function play(sans: string[]) {
  const c = new Chess();
  const fens: string[] = [];
  for (const s of sans) { c.move(s); fens.push(c.fen()); }
  return { fens, c };
}

test("truncateHistory", () => {
  assert.deepEqual(truncateHistory([1, 2, 3, 4], 2), [1, 2]);
  assert.deepEqual(truncateHistory([1, 2], 5), [1, 2]);
  assert.deepEqual(truncateHistory([1, 2], 0), []);
  assert.deepEqual(truncateHistory([1, 2], -1), []);
});

test("findRewindIndex: normal move appends at the end", () => {
  const { fens, c } = play(["e4", "e5", "Nf3"]);
  const m = c.move("Nc6");
  assert.equal(findRewindIndex(fens, { from: m.from, to: m.to }, c.fen()), 2);
});

test("findRewindIndex: move after navigating back is attributed to the old position", () => {
  const { fens } = play(["e4", "e5", "Nf3", "Nc6"]);
  // player went back to after 1.e4 e5 (index 1) and plays Bc4
  const alt = new Chess(fens[1]);
  const m = alt.move("Bc4");
  assert.equal(findRewindIndex(fens, { from: m.from, to: m.to }, alt.fen()), 1);
  // rewinding to the start position
  const first = new Chess();
  const d4 = first.move("d4");
  assert.equal(findRewindIndex(fens, { from: d4.from, to: d4.to }, first.fen()), -1);
});

test("findRewindIndex: explicit index wins, falls back to end", () => {
  const { fens } = play(["e4", "e5"]);
  assert.equal(findRewindIndex(fens, { from: "a2", to: "a3" }, undefined, 0), 0);
  assert.equal(findRewindIndex(fens, { from: "a2", to: "a3" }, undefined), 1);
  assert.equal(findRewindIndex(fens, { from: "h7", to: "h1" }, "8/8/8/8/8/8/8/K6k w - - 0 1"), 1);
});

test("computeCaptures: counts real captures with the capturing side", () => {
  const r = computeCaptures(["e4", "d5", "exd5", "Qxd5", "Nc3", "Qxd2+"]);
  assert.deepEqual(r, { byWhite: ["Pawn"], byBlack: ["Pawn", "Pawn"] });
});

test("computeCaptures: promotion is not a capture, en passant is", () => {
  const fen = "8/P6k/8/8/8/8/8/K7 w - - 0 1";
  const c = new Chess(fen);
  c.move("a8=Q");
  assert.deepEqual(computeCaptures(["a8=Q"], fen), { byWhite: [], byBlack: [] });
  const ep = computeCaptures(["e4", "a6", "e5", "d5", "exd6"]);
  assert.deepEqual(ep, { byWhite: ["Pawn"], byBlack: [] });
});

test("computeCaptures: promoted piece captured is reported as that piece", () => {
  const fen = "1n4rk/P7/8/8/8/8/8/K7 w - - 0 1";
  const r = computeCaptures(["axb8=Q", "Rxb8"], fen);
  assert.deepEqual(r, { byWhite: ["Knight"], byBlack: ["Queen"] });
});

test("computeCaptures: unplayable history stops without throwing", () => {
  assert.deepEqual(computeCaptures(["e4", "a1 -> a2", "Nf3"]), { byWhite: [], byBlack: [] });
});

test("isLegalPromotion", () => {
  const fen = "8/P6k/8/8/8/8/8/K7 w - - 0 1";
  assert.equal(isLegalPromotion(fen, "a7", "a8"), true);
  assert.equal(isLegalPromotion(fen, "a7", "b8"), false); // empty diagonal, no capture
  assert.equal(isLegalPromotion(fen, "a7", "h8"), false);
  assert.equal(isLegalPromotion(fen, "h7", "h8"), false); // not the mover's piece
  assert.equal(isLegalPromotion("garbage", "a7", "a8"), false);
  assert.equal(isLegalPromotion(START_FEN, "e2", "e4"), false); // not a promotion
});

test("outcomeForSide tells win, loss and draw per side", () => {
  assert.equal(outcomeForSide("w", "white"), "win");
  assert.equal(outcomeForSide("w", "black"), "loss");
  assert.equal(outcomeForSide("b", "black"), "win");
  assert.equal(outcomeForSide("0", "white"), "draw");
});

test("outcomeForSide gives spectators and unknown results nothing", () => {
  assert.equal(outcomeForSide("w", null), null);
  assert.equal(outcomeForSide("w", ""), null);
  assert.equal(outcomeForSide(null, "white"), null);
});

test("roomCodeFromInput takes a bare code or a share link", () => {
  assert.equal(roomCodeFromInput(" AB12CD34 "), "AB12CD34");
  assert.equal(roomCodeFromInput("https://chessperiment.app/en/game/AB12CD34?mode=join"), "AB12CD34");
  assert.equal(roomCodeFromInput("AB 12/../x"), "AB12x");
});
