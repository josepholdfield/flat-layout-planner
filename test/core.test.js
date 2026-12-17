import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateLayout, withFixedScale, makeFurniture, distance, deriveKey,
  encrypt, decrypt, encodeShare, decodeShare, bytesToBase64, furnitureDrawing,
} from '../src/core.js';

const item = { id: 'one', name: 'Sofa', kind: 'sofa', x: 10, y: 20, width: 100, depth: 60, angle: 0 };
const layout = () => ({ version: 1, unitsPerMetre: null, items: [{ ...item }] });

test('adds dimensioned furniture immediately at the fixed entrance reference, including 1 cm items', () => {
  const added = makeFurniture(layout(), { name: 'Bed', kind: 'bed', width: 1.5, depth: 2 }, { x: 200, y: 300 });
  assert.equal(distance({ x: 100, y: 435 }, { x: 100, y: 505 }) / added.unitsPerMetre, 0.762);
  assert.deepEqual(added.items[1].metres, { width: 1.5, depth: 2 });
  assert.ok(Math.abs(added.items[1].width / added.unitsPerMetre - 1.5) < 1e-12);
  assert.equal(added.items[1].depth / added.unitsPerMetre, 2);
  assert.equal(added.items[1].x + added.items[1].width / 2, 200);
  const tiny = makeFurniture(added, { name: 'Small object', kind: 'custom', width: 0.01, depth: 0.01 }, { x: 0, y: 0 });
  assert.equal(tiny.items[2].width / tiny.unitsPerMetre, 0.01);
});

test('opening an old scale preserves entered furniture sizes, sketch footprints and placement', () => {
  const old = {
    ...layout(), unitsPerMetre: 100,
    items: [item, { ...item, id: 'measured', x: 200, y: 300, angle: 90, width: 200, depth: 100, metres: { width: 2, depth: 1 } }],
  };
  const result = withFixedScale(old);
  assert.equal(result.items[0].width, 100);
  assert.equal(result.items[1].width / result.unitsPerMetre, 2);
  assert.equal(result.items[1].depth / result.unitsPerMetre, 1);
  assert.deepEqual([result.items[1].x, result.items[1].y, result.items[1].angle], [200, 300, 90]);
  assert.equal(70 / result.unitsPerMetre, 0.762);
  assert.deepEqual(withFixedScale(result), result);
});

test('rejects invalid scales, item dimensions and malformed imported states', () => {
  for (const scale of [0, -1, NaN, Infinity, 10_001]) {
    assert.throws(() => withFixedScale({ ...layout(), unitsPerMetre: scale }));
  }
  for (const change of [{ width: -1 }, { x: NaN }, { kind: 'script' }, { name: '' }, { angle: 720 }]) {
    assert.throws(() => validateLayout({ ...layout(), items: [{ ...item, ...change }] }));
  }
  assert.throws(() => validateLayout({ ...layout(), items: [item, item] }), /unique/);
  assert.throws(() => validateLayout({ ...layout(), items: [{ ...item, metres: { width: 1, depth: 1 } }] }));
  assert.throws(() => withFixedScale({ ...layout(), unitsPerMetre: 100, items: [{ ...item, metres: { width: 2, depth: 1 } }] }), /match/);
});

test('encrypts the layout and share links, rejecting wrong passwords and tampering', async () => {
  const salt = bytesToBase64(crypto.getRandomValues(new Uint8Array(16)));
  const key = await deriveKey('test-only-passphrase', salt);
  const wrongKey = await deriveKey('wrong-passphrase', salt);
  const envelope = await encrypt(layout(), key);
  assert.ok(!JSON.stringify(envelope).includes('Sofa'));
  const shared = encodeShare(envelope);
  assert.match(shared, /^[a-zA-Z0-9_-]+$/);
  assert.deepEqual(await decrypt(decodeShare(shared), key), layout());
  await assert.rejects(decrypt(envelope, wrongKey));
  const tampered = { ...envelope, data: (envelope.data[0] === 'A' ? 'B' : 'A') + envelope.data.slice(1) };
  await assert.rejects(decrypt(tampered, key));
});

test('escapes user-supplied furniture labels and keeps table and chairs in a single drawing', () => {
  const drawing = furnitureDrawing({ ...item, name: '<img onerror="bad">', kind: 'dining' });
  assert.ok(!drawing.includes('<img'));
  assert.ok(drawing.includes('&lt;img'));
  assert.equal((drawing.match(/<rect /g) || []).length, 7);
});
