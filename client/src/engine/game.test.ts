// Run with: npx tsx --test src/engine/game.test.ts
import assert from 'node:assert/strict';
import { BoardClass } from './board';
import { Piece } from './piece';
import { Game } from './game';
import { isInsufficientMaterial, positionKey } from './draw';
import type { Square } from './types';

let passed = 0;
function check(name: string, fn: () => void) {
    fn();
    passed++;
    console.log(`ok - ${name}`);
}

const STEP = [{ kind: 'jump', x: 0, y: 1 }, { kind: 'jump', x: 1, y: 1 }];
const on = (trigger: string, effect: string, values = {}) => [
    { instanceId: 'b', type: 'trigger', id: trigger, socketValues: {}, childId: 'b_0' },
    { instanceId: 'b_0', type: 'effect', id: effect, socketValues: values },
];

function gameWith(pieces: Array<[Square, 'white' | 'black', string]>, logicFor: Record<string, any[]> = {}) {
    const squares: Record<string, Piece | null> = {};
    for (const [square, color, type] of pieces) {
        const logic = logicFor[square];
        squares[square] = logic
            ? Piece.create(`${square}_${color}_${type}`, type, color, square, STEP, logic)
            : Piece.create(`${square}_${color}_${type}`, type, color, square);
    }
    return new Game(new BoardClass(squares, undefined, 8, 8));
}

// --- B12: a side without a king has lost ----------------------------------------------
check('a king that is blown up ends the game and the other side wins', () => {
    const game = gameWith(
        [['e1', 'white', 'king'], ['d2', 'white', 'dragon'], ['e4', 'black', 'king'], ['a7', 'black', 'pawn']],
        { d2: on('on-move', 'explode', { radius: 1 }) },
    );
    assert.equal(game.getGameStatus(), 'normal');
    const wins: string[] = [];
    game.getBoard().addEffectListener(e => { if (e.type === 'win') wins.push(e.position); });
    assert.equal(game.makeMove('d2', 'd3'), true);
    assert.equal(game.getBoard().getPiece('e4'), null, 'the king is gone');
    assert.equal(game.getWinner(), 'white');
    assert.equal(game.getBoard().winner, 'white');
    assert.equal(game.getGameStatus(), 'king-lost');
    assert.equal(game.isGameOver(), true);
    assert.deepEqual(wins, ['white_win']);
    game.getGameStatus();
    assert.deepEqual(wins, ['white_win'], 'announced once');
});

check('a side that never had a king is not lost', () => {
    const game = gameWith([['a1', 'white', 'rook'], ['h8', 'black', 'rook']]);
    game.makeMove('a1', 'a2');
    assert.equal(game.getWinner(), null);
    assert.equal(game.getGameStatus(), 'normal');
});

check('a king that is captured by a forced move loses the game', () => {
    const game = gameWith([['e1', 'white', 'king'], ['a1', 'white', 'rook'], ['a8', 'black', 'king'], ['h8', 'black', 'rook']]);
    game.getBoard().setTurn('black');
    game.forceMove('h8', 'h1');
    game.getBoard().setTurn('white');
    game.forceMove('a1', 'a8');
    assert.equal(game.getWinner(), 'white');
    assert.equal(game.getGameStatus(), 'king-lost');
});

// --- C6: drawn games ----------------------------------------------------------------------
check('insufficient material: bare kings, one minor piece, same-colored bishops', () => {
    const kings: Array<[Square, 'white' | 'black', string]> = [['e1', 'white', 'king'], ['e8', 'black', 'king']];
    const board = (extra: Array<[Square, 'white' | 'black', string]>) => gameWith([...kings, ...extra]).getBoard();
    assert.equal(isInsufficientMaterial(board([])), true);
    assert.equal(isInsufficientMaterial(board([['c3', 'white', 'knight']])), true);
    assert.equal(isInsufficientMaterial(board([['c3', 'black', 'bishop']])), true);
    assert.equal(isInsufficientMaterial(board([['c1', 'white', 'bishop'], ['f8', 'black', 'bishop']])), true, 'c1 and f8 are both dark squares');
    assert.equal(isInsufficientMaterial(board([['c1', 'white', 'bishop'], ['c8', 'black', 'bishop']])), false, 'opposite colors can mate');
    assert.equal(isInsufficientMaterial(board([['c3', 'white', 'knight'], ['c6', 'black', 'knight']])), false);
    assert.equal(isInsufficientMaterial(board([['a2', 'white', 'pawn']])), false);
    assert.equal(isInsufficientMaterial(board([['a2', 'white', 'rook']])), false);
    assert.equal(isInsufficientMaterial(new Game().getBoard()), false);
});

check('the game is a draw once only the kings are left', () => {
    const game = gameWith([['e1', 'white', 'king'], ['e8', 'black', 'king'], ['d2', 'white', 'knight'], ['d7', 'black', 'knight']]);
    assert.equal(game.getGameStatus(), 'normal');
    assert.equal(game.makeMove('d2', 'e4'), true);
    assert.equal(game.makeMove('d7', 'e5'), true);
    assert.equal(game.getGameStatus(), 'normal');
    // knight takes knight, king takes knight: bare kings
    const g = gameWith([['e1', 'white', 'king'], ['e8', 'black', 'king'], ['c3', 'white', 'knight'], ['d5', 'black', 'knight']]);
    assert.equal(g.makeMove('c3', 'd5'), true);
    assert.equal(g.getGameStatus(), 'draw');
    assert.equal(g.getDrawReason(), 'insufficient-material');
    assert.equal(g.isGameOver(), true);
    assert.equal(g.isDraw(), true);
});

check('threefold repetition draws, an earlier position does not', () => {
    const game = gameWith([['e1', 'white', 'king'], ['a1', 'white', 'rook'], ['e8', 'black', 'king'], ['a8', 'black', 'rook']]);
    const shuffle = ['a1-b1', 'a8-b8', 'b1-a1', 'b8-a8'];
    const play = (moves: string[]) => moves.forEach(m => assert.equal(game.makeMove(m.split('-')[0], m.split('-')[1]), true, m));
    assert.equal(game.getBoard().getPositionRepetitions(), 1);
    // the rooks have moved after the first round, so the start position (castling rights) is not counted
    play(shuffle);
    assert.equal(game.getBoard().getPositionRepetitions(), 1);
    play(shuffle);
    assert.equal(game.getBoard().getPositionRepetitions(), 2);
    assert.equal(game.getGameStatus(), 'normal');
    play(shuffle);
    assert.equal(game.getBoard().getPositionRepetitions(), 3);
    assert.equal(game.getGameStatus(), 'draw');
    assert.equal(game.getDrawReason(), 'threefold-repetition');
});

check('undo takes a position back out of the repetition count', () => {
    const game = gameWith([['e1', 'white', 'king'], ['a1', 'white', 'rook'], ['e8', 'black', 'king'], ['a8', 'black', 'rook']]);
    for (const m of ['a1-b1', 'a8-b8', 'b1-a1', 'b8-a8', 'a1-b1', 'a8-b8', 'b1-a1', 'b8-a8']) game.makeMove(m.split('-')[0], m.split('-')[1]);
    assert.equal(game.getBoard().getPositionRepetitions(), 2);
    for (let i = 0; i < 4; i++) game.getBoard().undo();
    assert.equal(game.getBoard().getPositionRepetitions(), 1);
});

check('castling rights are part of the position', () => {
    const a = gameWith([['e1', 'white', 'king'], ['h1', 'white', 'rook'], ['e8', 'black', 'king']]);
    const b = gameWith([['e1', 'white', 'king'], ['h1', 'white', 'rook'], ['e8', 'black', 'king']]);
    b.getBoard().getPiece('h1')!.hasMoved = true;
    assert.notEqual(positionKey(a.getBoard()), positionKey(b.getBoard()));
});

check('the half-move clock counts and resets', () => {
    const game = gameWith([['e1', 'white', 'king'], ['a1', 'white', 'rook'], ['e8', 'black', 'king'], ['h7', 'black', 'pawn']]);
    assert.equal(game.getBoard().getHalfmoveClock(), 0);
    game.makeMove('a1', 'a2');
    assert.equal(game.getBoard().getHalfmoveClock(), 1);
    game.makeMove('e8', 'd8');
    assert.equal(game.getBoard().getHalfmoveClock(), 2);
    game.makeMove('a2', 'a3');
    game.makeMove('h7', 'h6');
    assert.equal(game.getBoard().getHalfmoveClock(), 0, 'a pawn moved');
    game.makeMove('a3', 'a6');
    game.makeMove('d8', 'e8');
    game.makeMove('a6', 'h6');
    assert.equal(game.getBoard().getHalfmoveClock(), 0, 'a pawn was captured');
    game.getBoard().undo();
    assert.equal(game.getBoard().getHalfmoveClock(), 2);
});

check('100 half-moves draw by the 50-move rule', () => {
    const game = gameWith([['e1', 'white', 'king'], ['a1', 'white', 'rook'], ['e8', 'black', 'king'], ['a8', 'black', 'rook']]);
    (game.getBoard() as any).halfmoveClock = 99;
    assert.equal(game.getGameStatus(), 'normal');
    game.makeMove('a1', 'b1');
    assert.equal(game.getBoard().getHalfmoveClock(), 100);
    assert.equal(game.getGameStatus(), 'draw');
    assert.equal(game.getDrawReason(), 'fifty-move');
});

check('checkmate and stalemate still come before a draw', () => {
    const mate = gameWith([['a8', 'black', 'king'], ['b6', 'white', 'king'], ['a7', 'white', 'queen']]);
    mate.getBoard().setTurn('black');
    assert.equal(mate.getGameStatus(), 'checkmate');
    const stale = gameWith([['a8', 'black', 'king'], ['b6', 'white', 'king'], ['c7', 'white', 'queen']]);
    stale.getBoard().setTurn('black');
    assert.equal(stale.getGameStatus(), 'stalemate');
});

check('a normal game opens as before', () => {
    const game = new Game();
    assert.equal(game.getGameStatus(), 'normal');
    assert.equal(game.getLegalMoves().length, 20);
    for (const [from, to] of [['f2', 'f3'], ['e7', 'e5'], ['g2', 'g4'], ['d8', 'h4']]) assert.equal(game.makeMove(from, to), true);
    assert.equal(game.getGameStatus(), 'checkmate');
});

console.log(`\n${passed} passed`);
