// Run with: npx tsx --test src/engine/legalMoves.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BoardClass } from './board';
import { Piece } from './piece';
import { Game } from './game';
import { toSquare } from './utils';
import type { Square } from './types';

const QUEEN = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]].map(([x, y]) => ({ kind: 'run', x, y, count: 'n' }));
// A trigger that never does anything: pieces with logic make the legality check play every move on a copy of the board
const IDLE_LOGIC = [{ instanceId: 't', type: 'trigger', id: 'on-cooldown-end', socketValues: {} }];

/** A size x size board with a custom queen-like piece on every file of both back rows (and pawns in front). */
function bigGame(size: number, pawns = false) {
    const pieces: Record<string, Piece> = {};
    for (let x = 0; x < size; x++) {
        for (const [y, color] of [[0, 'white'], [size - 1, 'black']] as const) {
            const square = toSquare([x, y]);
            pieces[square] = x === Math.floor(size / 2)
                ? Piece.create(`k${x}${y}`, 'king', color, square)
                : Piece.create(`q${x}${y}`, 'amazon', color, square, QUEEN, [], 'amazon');
        }
        if (pawns) {
            pieces[toSquare([x, 1])] = Piece.create(`pw${x}`, 'pawn', 'white', toSquare([x, 1]));
            pieces[toSquare([x, size - 2])] = Piece.create(`pb${x}`, 'pawn', 'black', toSquare([x, size - 2]));
        }
    }
    return new Game(new BoardClass(pieces as any, undefined, size, size));
}

async function timed<T>(fn: () => T): Promise<[number, T]> {
    const start = performance.now();
    const result = fn();
    return [performance.now() - start, result];
}

// N1: the game server asks for the status after every move, so it must stay fast on big boards
test('N1: the status of a 16x16 board with queen-like pieces on both back rows takes under a second', async () => {
    const game = bigGame(16);
    const [ms, status] = await timed(() => game.getGameStatus());
    assert.equal(status, 'normal');
    assert.ok(ms < 1000, `took ${ms.toFixed(0)} ms`);
    const [msAll, moves] = await timed(() => game.getLegalMoves());
    assert.ok(moves.length > 100);
    assert.ok(msAll < 1000, `all legal moves took ${msAll.toFixed(0)} ms`);
});

test('N1: a move and the status afterwards on a 20x20 board take under three seconds', async () => {
    const game = bigGame(20, true);
    const [ms, result] = await timed(() => {
        const move = game.getLegalMoves()[0];
        const played = game.makeMove(move.from, move.to);
        return { played, status: game.getGameStatus() };
    });
    assert.equal(result.played, true);
    assert.equal(result.status, 'normal');
    assert.ok(ms < 3000, `took ${ms.toFixed(0)} ms`);
});

test('N1: hasAnyLegalMove agrees with getLegalMoves', () => {
    const game = bigGame(10, true);
    assert.equal(game.hasAnyLegalMove(), game.getLegalMoves().length > 0);
    // a mate: a lone king in the corner against two rooks
    const mate = new Game(new BoardClass({
        a8: Piece.create('k', 'king', 'black', 'a8'),
        h7: Piece.create('r1', 'rook', 'white', 'h7'),
        h8: Piece.create('r2', 'rook', 'white', 'h8'),
        e1: Piece.create('wk', 'king', 'white', 'e1'),
    }, undefined, 8, 8));
    mate.getBoard().setTurn('black');
    assert.equal(mate.hasAnyLegalMove(), false);
    assert.equal(mate.getGameStatus(), 'checkmate');
});

// The fast legality check plays moves on the board itself and takes them back; it must give the
// moves of the slow one, which plays them on a copy (that is what pieces with logic get).
let seed = 12345;
const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const pick = <T,>(list: T[]) => list[Math.floor(random() * list.length)];

function randomPosition(withLogic: boolean, layout: number[]) {
    // `layout` is the random numbers the position is made from, so both variants get the same one
    let i = 0;
    const next = () => layout[i++ % layout.length];
    const size = 8;
    const pieces: Record<string, Piece> = {};
    const place = (x: number, y: number, kind: string, color: 'white' | 'black') => {
        const square = toSquare([x, y]);
        if (pieces[square]) return;
        const id = `${kind}-${square}`;
        if (kind === 'amazon') pieces[square] = Piece.create(id, 'amazon', color, square, QUEEN, [], 'amazon');
        else if (kind === 'sentinel') pieces[square] = Piece.create(id, 'rook', color, square, [], withLogic ? IDLE_LOGIC : []);
        else pieces[square] = Piece.create(id, kind, color, square);
    };
    place(Math.floor(next() * size), Math.floor(next() * 2), 'king', 'white');
    place(Math.floor(next() * size), size - 1 - Math.floor(next() * 2), 'king', 'black');
    place(7, 0, 'sentinel', 'white');
    const kinds = ['pawn', 'rook', 'knight', 'bishop', 'queen', 'amazon'];
    for (let n = 0; n < 12; n++) {
        place(Math.floor(next() * size), Math.floor(next() * size), kinds[Math.floor(next() * kinds.length)], next() < 0.5 ? 'white' : 'black');
    }
    const board = new BoardClass(pieces as any, undefined, size, size);
    if (next() < 0.5) board.setTurn('black');
    return new Game(board);
}

test('N1: legal moves are the same whether moves are played in place or on a copy', () => {
    let positions = 0;
    let moves = 0;
    for (let n = 0; n < 60; n++) {
        const layout = Array.from({ length: 40 }, random);
        const fast = randomPosition(false, layout);
        const slow = randomPosition(true, layout);
        const expected = JSON.stringify(slow.getLegalMoves());
        assert.equal(JSON.stringify(fast.getLegalMoves()), expected, `position ${n}`);
        assert.equal(fast.hasAnyLegalMove(), slow.hasAnyLegalMove());
        assert.equal(fast.getGameStatus(), slow.getGameStatus());
        moves += JSON.parse(expected).length;
        positions++;
    }
    assert.ok(moves > 200, `only ${moves} moves in ${positions} positions`);
});

test('N1: asking for legal moves leaves the board as it was', () => {
    const game = bigGame(8, true);
    const board = game.getBoard();
    const snapshot = () => JSON.stringify(Object.entries(board.getSquares()).map(([s, p]) => [s, p && [p.id, p.position, p.hasMoved]]));
    const before = snapshot();
    game.getLegalMoves();
    game.hasAnyLegalMove();
    game.getGameStatus();
    assert.equal(snapshot(), before);
});
