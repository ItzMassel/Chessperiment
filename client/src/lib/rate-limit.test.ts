import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rateLimit, resetRateLimits, isValidEmail, validatePassword } from './rate-limit';

test('rateLimit blocks after max and resets after window', () => {
    resetRateLimits();
    assert.equal(rateLimit('a', 2, 1000, 0), true);
    assert.equal(rateLimit('a', 2, 1000, 1), true);
    assert.equal(rateLimit('a', 2, 1000, 2), false);
    assert.equal(rateLimit('b', 2, 1000, 2), true);
    assert.equal(rateLimit('a', 2, 1000, 1001), true);
});

test('isValidEmail', () => {
    assert.equal(isValidEmail('a@b.co'), true);
    assert.equal(isValidEmail('nope'), false);
    assert.equal(isValidEmail('a b@c.de'), false);
    assert.equal(isValidEmail('a@b'), false);
    assert.equal(isValidEmail('a'.repeat(250) + '@b.co'), false);
});

test('validatePassword', () => {
    assert.equal(validatePassword('123456'), null);
    assert.notEqual(validatePassword('12345'), null);
    assert.notEqual(validatePassword('x'.repeat(73)), null);
    assert.equal(validatePassword('x'.repeat(72)), null);
});
