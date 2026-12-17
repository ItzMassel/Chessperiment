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
