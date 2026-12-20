import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectImageExtension } from './image-type';

const pad = (b: number[]) => Uint8Array.from([...b, ...new Array(16).fill(0)]);

test('detects image types by magic bytes', () => {
    assert.equal(detectImageExtension(pad([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), 'png');
    assert.equal(detectImageExtension(pad([0xff, 0xd8, 0xff, 0xe0])), 'jpg');
    assert.equal(detectImageExtension(pad([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])), 'gif');
    assert.equal(detectImageExtension(Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0])), 'webp');
});

test('rejects other content', () => {
    assert.equal(detectImageExtension(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>')), null);
    assert.equal(detectImageExtension(new TextEncoder().encode('<html><script>alert(1)</script>')), null);
    assert.equal(detectImageExtension(new Uint8Array(0)), null);
    assert.equal(detectImageExtension(Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45, 0])), null);
});
