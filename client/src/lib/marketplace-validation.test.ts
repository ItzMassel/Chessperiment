import { test } from 'node:test';
import assert from 'node:assert/strict';
import { escapeHtml, isValidRating, normalizeHandle, cleanText, isValidPhotoUrl, buildSearchKeywords } from './marketplace-validation';
import { shouldCountView, _resetViewThrottleForTests } from './view-throttle';
import { snapshotDocument, snapshotPieceSet } from './marketplace-snapshot';

test('escapeHtml escapes markup', () => {
    assert.equal(escapeHtml(`<img src=x onerror="a('b')">&`), '&lt;img src=x onerror=&quot;a(&#39;b&#39;)&quot;&gt;&amp;');
    assert.equal(escapeHtml(undefined), '');
});

test('isValidRating accepts only integers 1..5', () => {
    for (const ok of [1, 2, 3, 4, 5]) assert.equal(isValidRating(ok), true);
    for (const bad of [0, 6, 4.5, NaN, Infinity, -1, '3', null, undefined]) assert.equal(isValidRating(bad), false);
});

test('normalizeHandle lowercases and strips @', () => {
    assert.equal(normalizeHandle('Bob'), '@bob');
    assert.equal(normalizeHandle('@Bob'), '@bob');
    assert.equal(normalizeHandle('@@bob'), null);
    assert.equal(normalizeHandle('ab'), null);
    assert.equal(normalizeHandle('a'.repeat(21)), null);
    assert.equal(normalizeHandle('bo b'), null);
    assert.equal(normalizeHandle(5), null);
});

test('cleanText bounds', () => {
    assert.equal(cleanText('  hi ', 5, 1), 'hi');
    assert.equal(cleanText('   ', 5, 1), null);
    assert.equal(cleanText('abcdef', 5), null);
    assert.equal(cleanText(1, 5), null);
});

test('isValidPhotoUrl', () => {
    assert.equal(isValidPhotoUrl(''), true);
    assert.equal(isValidPhotoUrl('https://x.com/a.png'), true);
    assert.equal(isValidPhotoUrl('javascript:alert(1)'), false);
    assert.equal(isValidPhotoUrl('data:image/png;base64,AAA'), false);
    assert.equal(isValidPhotoUrl('https://x.com/' + 'a'.repeat(3000)), false);
    assert.equal(isValidPhotoUrl('not a url'), false);
    assert.equal(isValidPhotoUrl('/uploads/avatars/u1/a.png'), true);
    assert.equal(isValidPhotoUrl('//evil.com/a.png'), false);
    assert.equal(isValidPhotoUrl('/uploads/../etc'), false);
});

test('buildSearchKeywords dedupes and caps', () => {
    assert.deepEqual(buildSearchKeywords(['Foo foo  BAR', 'bar baz']), ['foo', 'bar', 'baz']);
    const many = buildSearchKeywords([Array.from({ length: 500 }, (_, i) => `w${i}`).join(' ')]);
    assert.equal(many.length, 64);
});

test('shouldCountView throttles per viewer+item', () => {
    _resetViewThrottleForTests();
    assert.equal(shouldCountView('u1', 'a', 0), true);
    assert.equal(shouldCountView('u1', 'a', 1000), false);
    assert.equal(shouldCountView('u2', 'a', 1000), true);
    assert.equal(shouldCountView('u1', 'b', 1000), true);
    assert.equal(shouldCountView('u1', 'a', 31 * 60 * 1000), true);
});

test('snapshots drop the owner id', () => {
    const doc = snapshotDocument({ id: 'p', userId: 'secret', name: 'n', history: [1], squareLogic: { '0,0': { userId: 'secret', logic: [] } }, customPieces: [{ id: 'c', userId: 'secret' }] });
    assert.equal(JSON.stringify(doc).includes('secret'), false);
    assert.equal(doc.history, undefined);
    const ps = snapshotPieceSet({ id: 's', userId: 'secret' }, [{ id: 'x', userId: 'secret' }]);
    assert.equal(JSON.stringify(ps).includes('secret'), false);
});
