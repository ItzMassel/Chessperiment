import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resizeSquareBoard, trimToActiveSquares, removePiecesOnSquares } from './boardResize';

const full = (cols: number, rows: number) => {
    const s = new Set<string>();
    for (let x = 0; x < cols; x++) for (let y = 0; y < rows; y++) s.add(`${x},${y}`);
    return s;
};

test('shrinking trims pieces, logic and squares together', () => {
    const res = resizeSquareBoard(
        { activeSquares: full(4, 4), placedPieces: { '0,0': 'a', '3,3': 'b' }, squareLogic: { '3,3': { squareId: '3,3' }, '1,1': { squareId: '1,1' } } },
        4, 4, 2, 2
    );
    assert.deepEqual(res.activeSquares, full(2, 2));
    assert.deepEqual(res.placedPieces, { '0,0': 'a' });
    assert.deepEqual(Object.keys(res.squareLogic), ['1,1']);
});

test('growing from the left shifts pieces and logic and activates the new column', () => {
    const active = full(2, 2);
    active.delete('1,1');
    const res = resizeSquareBoard(
        { activeSquares: active, placedPieces: { '0,0': 'a' }, squareLogic: { '0,1': { squareId: '0,1' } } },
        2, 2, 3, 2, 1, 0
    );
    assert.deepEqual(res.placedPieces, { '1,0': 'a' });
    assert.deepEqual(res.squareLogic, { '1,1': { squareId: '1,1' } });
    assert.ok(res.activeSquares.has('0,0') && res.activeSquares.has('0,1')); // new column
    assert.ok(!res.activeSquares.has('2,1')); // the old hole at (1,1) moved to (2,1)
    assert.equal(res.activeSquares.size, 5);
});

test('shrinking from the top moves everything up and drops what falls off', () => {
    const res = resizeSquareBoard(
        { activeSquares: full(2, 3), placedPieces: { '0,0': 'a', '1,2': 'b' }, squareLogic: { '0,0': { squareId: '0,0' } } },
        2, 3, 2, 2, 0, -1
    );
    assert.deepEqual(res.placedPieces, { '1,1': 'b' });
    assert.deepEqual(res.squareLogic, {});
    assert.deepEqual(res.activeSquares, full(2, 2));
});

test('growing keeps existing disabled squares and fills the new ones', () => {
    const active = full(2, 2);
    active.delete('0,0');
    const res = resizeSquareBoard({ activeSquares: active, placedPieces: {}, squareLogic: {} }, 2, 2, 3, 3);
    assert.ok(!res.activeSquares.has('0,0'));
    assert.equal(res.activeSquares.size, 8);
});

test('trimToActiveSquares and removePiecesOnSquares', () => {
    const r = trimToActiveSquares({ '0,0': 1, '1,1': 2 }, { '1,1': 'x', '2,2': 'y' }, new Set(['1,1']));
    assert.deepEqual(r.placedPieces, { '1,1': 2 });
    assert.deepEqual(r.squareLogic, { '1,1': 'x' });
    assert.deepEqual(removePiecesOnSquares({ '0,0': 1, '1,1': 2 }, ['0,0']), { '1,1': 2 });
});
