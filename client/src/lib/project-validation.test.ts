import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateProjectInput, validateBoardFields, isValidImageRef, cleanDisplayName } from './project-validation';

test('accepts a normal project', () => {
    assert.equal(validateProjectInput({
        name: 'My game', rows: 8, cols: 8, gridType: 'square', activeSquares: ['a1'],
        placedPieces: { a1: { type: 'rook', color: 'white' } },
        customPieces: [{ name: 'Wizard', pixelsWhite: [['#fff']], pixelsBlack: [['#000']], imageWhite: 'data:image/png;base64,AAAA' }],
    }), null);
});
test('accepts partial projects', () => {
    assert.equal(validateProjectInput({ name: 'x' }), null);
});
test('rejects bad name and board size', () => {
    assert.ok(validateProjectInput({ name: 'x'.repeat(101) }));
    assert.ok(validateProjectInput({ name: 5 }));
    assert.ok(validateProjectInput({ rows: 0 }));
    assert.ok(validateProjectInput({ cols: 33 }));
    assert.ok(validateProjectInput({ rows: 8.5 }));
    assert.ok(validateProjectInput({ gridType: 'tri' }));
});
test('rejects huge pixel grids and bad images', () => {
    const big = Array.from({ length: 65 }, () => ['#fff']);
    assert.ok(validateProjectInput({ customPieces: [{ name: 'a', pixelsWhite: big }] }));
    assert.ok(validateProjectInput({ customPieces: [{ name: 'a', imageWhite: 'javascript:alert(1)' }] }));
    assert.ok(validateProjectInput({ customPieces: Array.from({ length: 101 }, () => ({ name: 'a' })) }));
});
test('board fields', () => {
    assert.equal(validateBoardFields({ rows: 32, cols: 1, activeSquares: [], placedPieces: {} }), null);
    assert.ok(validateBoardFields({ placedPieces: { a1: { type: 3, color: 'white' } } }));
    assert.ok(validateBoardFields({ placedPieces: [] }));
});
test('image refs', () => {
    assert.ok(isValidImageRef(''));
    assert.ok(isValidImageRef('/uploads/a/b.png'));
    assert.ok(!isValidImageRef('/uploads/../x'));
    assert.ok(isValidImageRef('https://x.y/z.png'));
    assert.ok(!isValidImageRef('data:text/html;base64,AAAA'));
});
test('display name', () => {
    assert.equal(cleanDisplayName('  Bob '), 'Bob');
    assert.equal(cleanDisplayName(''), null);
    assert.equal(cleanDisplayName('x'.repeat(51)), null);
    assert.equal(cleanDisplayName(5), null);
});
