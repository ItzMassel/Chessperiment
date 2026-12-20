// Run with: npx tsx --test src/lib/standardPiecePresets.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BoardClass } from '../engine/board';
import { Piece, CustomPiece } from '../engine/piece';
import { getPresetRules, MAX_BOARD_SIZE } from './standardPiecePresets';
import { toSquare } from '../engine/utils';

function reachable(preset: string, size: number) {
    const board = new BoardClass({}, undefined, size, size);
    const piece = Piece.create('p', preset.toLowerCase() + 'x', 'white', toSquare([0, 0]), getPresetRules(preset)) as CustomPiece;
    board.setPiece(toSquare([0, 0]), piece);
    let count = 0;
    for (let x = 0; x < size; x++) for (let y = 0; y < size; y++) {
        if ((x || y) && piece.isValidMove(toSquare([0, 0]), toSquare([x, y]), board)) count++;
    }
    return count;
}

test('bishop and queen presets reach the end of the long diagonal on big boards', () => {
    // from a corner a bishop sees one full diagonal
    assert.equal(reachable('Bishop', 8), 7);
    assert.equal(reachable('Bishop', 12), 11);
    assert.equal(reachable('Bishop', MAX_BOARD_SIZE), MAX_BOARD_SIZE - 1);
    assert.equal(reachable('Rook', 12), 22);
    assert.equal(reachable('Queen', 12), 33);
});

// N4: a pawn built from the preset plays like a standard pawn
function presetPawn(color: 'white' | 'black', square: string, others: Array<[string, 'white' | 'black']> = []) {
    const board = new BoardClass({}, undefined, 8, 8);
    const pawn = Piece.create('pawn-1', 'presetpawn', color, square as any, getPresetRules('Pawn')) as CustomPiece;
    board.setPiece(square as any, pawn);
    others.forEach(([sq, c], i) => board.setPiece(sq as any, Piece.create(`o${i}`, 'rook', c, sq as any)));
    const targets = Object.keys(board.getSquares()).filter(s => s !== square && pawn.isValidMove(square as any, s as any, board)).sort();
    return { board, pawn, targets };
}

test('preset pawn moves forward only onto empty squares', () => {
    assert.deepEqual(presetPawn('white', 'e2').targets, ['e3', 'e4']);
    assert.deepEqual(presetPawn('white', 'e2', [['e3', 'black']]).targets, []);
    assert.deepEqual(presetPawn('white', 'e2', [['e4', 'black']]).targets, ['e3']);
    assert.deepEqual(presetPawn('black', 'e7').targets, ['e5', 'e6']);
});

test('preset pawn captures diagonally only onto an enemy', () => {
    assert.deepEqual(presetPawn('white', 'e2', [['d3', 'black'], ['f3', 'white']]).targets, ['d3', 'e3', 'e4']);
    assert.deepEqual(presetPawn('white', 'e4').targets, ['e5', 'e6']);
    assert.deepEqual(presetPawn('black', 'e5', [['d4', 'white']]).targets, ['d4', 'e3', 'e4']);
});

test('preset pawn double steps only while unmoved', () => {
    const { board, pawn } = presetPawn('white', 'e4');
    assert.equal(pawn.isValidMove('e4', 'e6', board), true, 'unmoved pawn on any row may double step');
    pawn.hasMoved = true;
    assert.equal(pawn.isValidMove('e4', 'e6', board), false);
    assert.equal(pawn.isValidMove('e4', 'e5', board), true);
});

test('preset pawn does not step over a disabled square', () => {
    const board = new BoardClass({}, ['e2', 'e4'] as any, 8, 8);
    const pawn = Piece.create('p', 'presetpawn', 'white', 'e2', getPresetRules('Pawn')) as CustomPiece;
    board.setPiece('e2', pawn);
    assert.equal(pawn.isValidMove('e2', 'e4', board), false);
});
