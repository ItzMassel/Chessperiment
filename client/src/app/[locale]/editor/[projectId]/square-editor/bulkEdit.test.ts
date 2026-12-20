import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findDifferingSquares } from './bulkEdit';

const logic = (xml: string, vars: unknown[] = []) => ({ blocklyXml: xml, variables: vars, logic: [] });

test('no warning for one square or identical logic', () => {
    assert.deepEqual(findDifferingSquares({ a1: logic('<x/>') }, ['a1']), []);
    assert.deepEqual(findDifferingSquares({ a1: logic('<x/>'), b1: logic('<x/>') }, ['a1', 'b1']), []);
});

test('squares without logic count as equal to each other', () => {
    assert.deepEqual(findDifferingSquares({ a1: logic('') }, ['a1', 'b1', 'c1']), []);
});

test('squares with other logic or variables are reported', () => {
    const sl = { a1: logic('<x/>'), b1: logic('<y/>'), c1: logic('<x/>', [{ id: 'v' }]) };
    assert.deepEqual(findDifferingSquares(sl, ['a1', 'b1', 'c1', 'd1']), ['b1', 'c1', 'd1']);
});
