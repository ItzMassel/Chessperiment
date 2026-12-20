// Run with:  npx tsx --test src/engine/logic/logic.test.ts   (from the client folder)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BoardClass } from '../board';
import { Game } from '../game';
import { Piece } from '../piece';
import type { Square } from '../types';

const STEP = [{ kind: 'jump', x: 0, y: 1 }, { kind: 'jump', x: 1, y: 1 }];

const trigger = (id: string, childId: string, socketValues: any = {}) =>
  ({ instanceId: 't_' + id, type: 'trigger', id, socketValues, childId });
const effect = (instanceId: string, id: string, socketValues: any = {}, extra: any = {}) =>
  ({ instanceId, type: 'effect', id, socketValues, ...extra });

const put = (board: BoardClass, square: Square, color: 'white' | 'black', logic: any[], rules: any[] = STEP, type = 'dragon') => {
  const piece = Piece.create(`${square}_${color}_${type}`, type, color, square, rules, logic, type);
  board.setPiece(square, piece);
  return piece as any;
};

const at = (board: BoardClass, square: Square) => {
  const p = board.getPiece(square);
  return p ? `${p.color} ${p.type}` : null;
};

const transformOn = (trig: string, socketValues: any = {}, target = 'Queen') => [
  trigger(trig, 'e', socketValues),
  effect('e', 'transformation', { target }),
];

// B6: an error in one piece's logic must not disable the logic of later runs, or of other boards
test('B6: an error in one piece does not stop later logic', () => {
  const board = new BoardClass({}, undefined, 8, 8);
  const bad: any = put(board, 'a2', 'white', [{
    instanceId: 't', type: 'trigger', id: 'on-move', childId: 'x',
    get socketValues(): any { throw new Error('boom'); },
  }]);
  const good = put(board, 'd2', 'white', transformOn('on-move'));
  const origError = console.error;
  console.error = () => {};
  try { bad.executeLogic('on-move', { from: 'a2', to: 'a3' }, board); } catch { /* may throw or be logged */ }
  finally { console.error = origError; }
  good.executeLogic('on-move', { from: 'd2', to: 'd3' }, board);
  assert.equal(at(board, 'd2'), 'white queen');
});

test('B6: a null block in the logic does not break later logic', () => {
  const board = new BoardClass({}, undefined, 8, 8);
  const bad: any = put(board, 'a2', 'white', [null] as any);
  const good = put(board, 'd2', 'white', transformOn('on-move'));
  try { bad.executeLogic('on-move', {}, board); } catch { /* ignore */ }
  good.executeLogic('on-move', {}, board);
  assert.equal(at(board, 'd2'), 'white queen');
});

test('B6: another board running logic is not blocked by one that is busy', () => {
  const boardA = new BoardClass({}, undefined, 8, 8);
  const boardB = new BoardClass({}, undefined, 8, 8);
  const pieceB = put(boardB, 'd2', 'white', transformOn('on-move'));
  // Board A's logic runs a piece of board B in the middle of its own run (as a simulated board would)
  const onA: any = put(boardA, 'd2', 'white', [trigger('on-move', 'a'), effect('a', 'tell-user', { message: 'x' })]);
  boardA.addEffectListener(({ type }) => {
    if (type === 'tell-user') pieceB.executeLogic('on-move', {}, boardB);
  });
  onA.executeLogic('on-move', {}, boardA);
  assert.equal(at(boardB, 'd2'), 'white queen');
});

// B7: blocks that loop back must not overflow the stack
test('B7: a block that loops back to an earlier block does not overflow the stack', () => {
  const board = new BoardClass({}, undefined, 8, 8);
  const piece = put(board, 'd2', 'white', [
    trigger('on-move', 'a'),
    effect('a', 'modify-var', { varName: 'n', op: '+=', value: 1 }, { childId: 'b' }),
    effect('b', 'modify-var', { varName: 'm', op: '+=', value: 1 }, { childId: 'a' }),
  ]);
  piece.executeLogic('on-move', {}, board);
  assert.equal(piece.variables.n, 1);
  assert.equal(piece.variables.m, 1);
});

// B8: square variables are saved as a list of {name, value}
test('B8: square logic reads declared variables from the saved list', () => {
  const board = new BoardClass({}, undefined, 8, 8);
  board.squareLogic['d3' as Square] = {
    logic: [
      { instanceId: 't', type: 'trigger', id: 'on-step', socketValues: {}, childId: 'm' },
      { instanceId: 'm', type: 'effect', id: 'modify-var', socketValues: { varName: 'n', op: '+=', value: 1 }, childId: 'i' },
      { instanceId: 'i', type: 'effect', id: 'if', socketValues: { left: 'n', op: '==', right: '6' }, thenChildId: 'k' },
      { instanceId: 'k', type: 'effect', id: 'kill', socketValues: {} },
    ],
    variables: [{ id: 'v1', name: 'n', value: 5 }] as any,
  } as any;
  put(board, 'd2', 'white', [], STEP);
  const game = new Game(board);
  assert.equal(game.makeMove('d2', 'd3'), true);
  assert.equal(at(board, 'd3'), null, 'declared start value 5 + 1 == 6 kills the piece');
  assert.equal((board.squareLogic['d3' as Square].variables as any).n, 6);
});

// B9: a1 is a dark square
test('B9: White Square / Black Square match the real colours', () => {
  const white = (sq: Square) => {
    const b = new BoardClass({}, undefined, 8, 8);
    const p = put(b, sq, 'white', transformOn('on-environment', { condition: 'White Square' }));
    p.updateTurnState(b);
    return at(b, sq) === 'white queen';
  };
  const black = (sq: Square) => {
    const b = new BoardClass({}, undefined, 8, 8);
    const p = put(b, sq, 'white', transformOn('on-environment', { condition: 'Black Square' }));
    p.updateTurnState(b);
    return at(b, sq) === 'white queen';
  };
  assert.equal(white('a1' as Square), false, 'a1 is dark');
  assert.equal(black('a1' as Square), true);
  assert.equal(white('b1' as Square), true, 'b1 is light');
  assert.equal(black('b1' as Square), false);
  assert.equal(white('h1' as Square), true, 'h1 is light');
});

// B10: Is Attacked
test('B10: Is Attacked fires when an enemy attacks the piece', () => {
  const logic = transformOn('on-environment', { condition: 'Is Attacked' });
  const safe = new BoardClass({}, undefined, 8, 8);
  const p1 = put(safe, 'd4', 'white', logic);
  put(safe, 'a8', 'black', [], [], 'rook');
  p1.updateTurnState(safe);
  assert.equal(at(safe, 'd4'), 'white dragon');

  const attacked = new BoardClass({}, undefined, 8, 8);
  const p2 = put(attacked, 'd4', 'white', logic);
  put(attacked, 'd8', 'black', [], [], 'rook');
  p2.updateTurnState(attacked);
  assert.equal(at(attacked, 'd4'), 'white queen');
});

// B10: cooldown
const cooldownOnMove = (duration: number, unit: string) => [
  trigger('on-move', 'c'),
  effect('c', 'cooldown', { duration, unit }),
];

// white: dragon d2 (cooldown logic) + free rook a2 to burn turns; black: pawns e7,h7 + free pieces
function cooldownGame(duration: number, unit: string) {
  const board = new BoardClass({}, undefined, 8, 8);
  put(board, 'd2', 'white', cooldownOnMove(duration, unit), [{ kind: 'run', x: 0, y: 1, count: 'n' }]);
  put(board, 'a1', 'white', [], [], 'rook');
  put(board, 'h8', 'black', [], [], 'rook');
  put(board, 'e1', 'white', [], [], 'king');
  put(board, 'e8', 'black', [], [], 'king');
  const game = new Game(board);
  const canMoveDragon = () => {
    const sq = (['d2', 'd3', 'd4', 'd5'] as Square[]).find(s => board.getPiece(s)?.type === 'dragon')!;
    return board.getPiece(sq)!.isValidMove(sq, (sq[0] + (Number(sq[1]) + 1)) as Square, board);
  };
  return { board, game, canMoveDragon };
}

test('B10: cooldown of 1 full move blocks the piece for its next turn only', () => {
  const { game, canMoveDragon } = cooldownGame(1, 'full-moves');
  assert.equal(canMoveDragon(), true);
  assert.equal(game.makeMove('d2', 'd3'), true);       // white: dragon, cooldown set
  assert.equal(game.makeMove('h8', 'h7'), true);       // black
  assert.equal(canMoveDragon(), false, 'blocked on white\'s next turn');
  assert.equal(game.makeMove('a1', 'a2'), true);       // white moves something else
  assert.equal(game.makeMove('h7', 'h6'), true);       // black
  assert.equal(canMoveDragon(), true, 'free again one turn later');
});

test('B10: cooldown of 2 full moves blocks two turns', () => {
  const { game, canMoveDragon } = cooldownGame(2, 'full-moves');
  game.makeMove('d2', 'd3'); game.makeMove('h8', 'h7');
  assert.equal(canMoveDragon(), false);
  game.makeMove('a1', 'a2'); game.makeMove('h7', 'h6');
  assert.equal(canMoveDragon(), false);
  game.makeMove('a2', 'a3'); game.makeMove('h6', 'h5');
  assert.equal(canMoveDragon(), true);
});

test('B10: cooldown counts half-moves (plies), so 1 half-move ends before the next own turn', () => {
  const one = cooldownGame(1, 'half-moves');
  one.game.makeMove('d2', 'd3'); one.game.makeMove('h8', 'h7');
  assert.equal(one.canMoveDragon(), true);

  const two = cooldownGame(2, 'half-moves');
  two.game.makeMove('d2', 'd3'); two.game.makeMove('h8', 'h7');
  assert.equal(two.canMoveDragon(), false);
  two.game.makeMove('a1', 'a2'); two.game.makeMove('h7', 'h6');
  assert.equal(two.canMoveDragon(), true);
});

// B11: transform into a custom piece keeps its definition
test('B11: transforming into a custom piece gives it its moves', () => {
  const board = new BoardClass({}, undefined, 8, 8);
  board.pieceDefinitions = [{ id: 'def1', name: 'Hopper', rules: STEP, logic: [] } as any];
  put(board, 'd2', 'white', transformOn('on-move', {}, 'Hopper'));
  const game = new Game(board);
  assert.equal(game.makeMove('d2', 'd3'), true);
  const moved = board.getPiece('d3' as Square)!;
  assert.equal(moved.type.toLowerCase(), 'hopper');
  assert.equal(moved.isValidMove('d3' as Square, 'd4' as Square, board), true);
});

// N2: an "on var" trigger whose block changes the variable it listens to must not run for ever
test('N2: an on-var block that changes its own variable runs once per change', () => {
  const board = new BoardClass({}, undefined, 8, 8);
  const piece = put(board, 'd2', 'white', [
    trigger('on-move', 'a'),
    effect('a', 'modify-var', { varName: 'n', op: '+=', value: 1 }),
    trigger('on-var', 'b', { varName: 'n', op: '>=', value: 1 }),
    effect('b', 'modify-var', { varName: 'n', op: '+=', value: 1 }),
  ]);
  piece.executeLogic('on-move', {}, board);
  // +1 by the move, +1 by the on-var block that reacted to it; its own change does not fire it again
  assert.equal(piece.variables.n, 2);
});
