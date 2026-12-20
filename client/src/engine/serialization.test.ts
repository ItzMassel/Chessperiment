// Run with: npx tsx --test src/engine/serialization.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BoardClass } from './board';
import { Piece } from './piece';
import { Game } from './game';
import { GameSerializer } from './serialization';
import type { Square } from './types';

const STEP = [{ kind: 'jump', x: 0, y: 1 }];

function roundTrip(board: BoardClass) {
    const json = GameSerializer.toJSON(GameSerializer.serialize(board, { name: 'saved' }));
    return GameSerializer.deserialize(GameSerializer.fromJSON(json));
}

// N6: a saved game keeps piece names, the winner and the logic of squares
test('N6: piece names survive saving and loading', () => {
    const board = new BoardClass({
        e1: Piece.create('k', 'king', 'white', 'e1'),
        e8: Piece.create('bk', 'king', 'black', 'e8'),
        d2: Piece.create('d', 'fire_dragon', 'white', 'd2', STEP, [], 'Fire Dragon'),
    }, undefined, 8, 8);
    const loaded = roundTrip(board);
    assert.equal(loaded.getPiece('d2')!.name, 'Fire Dragon');
    assert.equal(loaded.getPiece('d2')!.type, 'fire_dragon');
    assert.equal(loaded.getPiece('e1')!.name, 'king');
});

test('N6: the winner and a lost king survive saving and loading', () => {
    const board = new BoardClass({
        e1: Piece.create('k', 'king', 'white', 'e1'),
        e8: Piece.create('bk', 'king', 'black', 'e8'),
    }, undefined, 8, 8);
    const game = new Game(board);
    board.setPiece('e8', null);
    assert.equal(game.getWinner(), 'white');
    const loaded = roundTrip(board);
    assert.equal(loaded.winner, 'white');
    assert.equal(loaded.lostKing, 'black');
    assert.equal(new Game(loaded).getGameStatus(), 'king-lost');
    assert.equal(roundTrip(new BoardClass()).winner, undefined);
});

test('N6: square logic and switched-off squares survive saving and loading', () => {
    const active: Square[] = [];
    for (const f of 'abcdefgh') for (let r = 1; r <= 8; r++) if (`${f}${r}` !== 'c3') active.push(`${f}${r}` as Square);
    const board = new BoardClass({}, active, 8, 8);
    board.squareLogic = {
        e2: { squareId: 'e2', variables: { n: 2 }, logic: [{ instanceId: 't', type: 'trigger', id: 'on-step', socketValues: {}, childId: 'k' }] },
    };
    const loaded = roundTrip(board);
    assert.deepEqual(loaded.squareLogic, board.squareLogic);
    assert.notEqual(loaded.squareLogic, board.squareLogic);
    assert.equal(loaded.isActive('c3'), false);
    assert.equal(loaded.isActive('c4'), true);
});

test('N6: a normal position still round-trips', () => {
    const board = new BoardClass();
    board.movePiece('e2', 'e4');
    const loaded = roundTrip(board);
    assert.equal(loaded.getTurn(), 'black');
    assert.equal(loaded.getPiece('e4')!.type, 'pawn');
    assert.equal(loaded.getPiece('e4')!.hasMoved, true);
});
