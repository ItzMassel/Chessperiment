import { test } from 'node:test';
import assert from 'node:assert/strict';
import { removePlacedCopies, patchPieceInList, fitWithin } from './pieceHelpers';

const piece = (id: string, name: string) => ({ id, name } as any);

test('deleting a piece removes its copies in both colors and keeps the rest', () => {
    const placed = {
        a1: { type: 'p1_white', color: 'white' },
        b1: { type: 'p1_black', color: 'black' },
        c1: { type: 'p2_white', color: 'white' },
        d1: { type: 'Rook', color: 'white' },
        e1: { type: 'p1', color: 'white' },
    };
    const res = removePlacedCopies(placed, piece('p1', 'Dragon'), [piece('p2', 'Other')]);
    assert.deepEqual(Object.keys(res), ['c1', 'd1']);
});

test('copies placed by name are removed unless the name is standard or still used', () => {
    const placed = { a1: { type: 'Dragon', color: 'white' }, b1: { type: 'Pawn', color: 'white' } };
    assert.deepEqual(Object.keys(removePlacedCopies(placed, piece('p1', 'Dragon'), [])), ['b1']);
    assert.deepEqual(Object.keys(removePlacedCopies(placed, piece('p1', 'Dragon'), [piece('p9', 'Dragon')])), ['a1', 'b1']);
    assert.deepEqual(Object.keys(removePlacedCopies(placed, piece('p1', 'pawn'), [])), ['a1', 'b1']);
});

test('missing board data is fine', () => {
    assert.deepEqual(removePlacedCopies(undefined, piece('p1', 'x')), {});
});

test('patchPieceInList changes only the piece with that id', () => {
    const list = [piece('a', 'A'), piece('b', 'B')];
    const { pieces, patched } = patchPieceInList(list, 'b', () => ({ name: 'B2' }));
    assert.equal(patched?.name, 'B2');
    assert.equal(pieces[0], list[0]);
    assert.equal(pieces[1].name, 'B2');
    assert.equal(patchPieceInList(list, 'zzz', () => ({})).patched, null);
});

test('fitWithin shrinks big images, keeps small ones, keeps the ratio', () => {
    assert.deepEqual(fitWithin(1024, 512, 256), { width: 256, height: 128 });
    assert.deepEqual(fitWithin(100, 50, 256), { width: 100, height: 50 });
    assert.deepEqual(fitWithin(4000, 1, 256), { width: 256, height: 1 });
    assert.deepEqual(fitWithin(0, 0, 256), { width: 1, height: 1 });
});
