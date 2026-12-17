import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateLayout, calibrate, makeFurniture, distance, deriveKey,
  encrypt, decrypt, encodeShare, decodeShare, bytesToBase64, furnitureDrawing,
} from '../src/core.js';

const item = { id: 'one', name: 'Sofa', kind: 'sofa', x: 10, y: 20, width: 100, depth: 60, angle: 0 };
const layout = () => ({ version: 1, unitsPerMetre: null, items: [{ ...item }] });

test('requires a real reference before adding dimensioned furniture', () => {
  assert.throws(() => makeFurniture(layout(), { name: 'Bed', kind: 'bed', width: 1.5, depth: 2 }, { x: 0, y: 0 }), /Set the plan scale/);
  const scaled = calibrate(layout(), { x: 0, y: 0 }, { x: 300, y: 0 }, 3);
  const added = makeFurniture(scaled, { name: 'Bed', kind: 'bed', width: 1.5, depth: 2 }, { x: 200, y: 300 });
  assert.equal(added.unitsPerMetre, 100);
  assert.deepEqual(added.items[1].metres, { width: 1.5, depth: 2 });
  assert.deepEqual([added.items[1].width, added.items[1].depth, added.items[1].x, added.items[1].y], [150, 200, 125, 200]);
});

test('recalibration preserves explicitly entered furniture dimensions and original sketch footprints', () => {
  const scaled = calibrate(layout(), { x: 0, y: 0 }, { x: 100, y: 0 }, 1);
  const added = makeFurniture(scaled, { name: 'Table', kind: 'dining', width: 2, depth: 1 }, { x: 200, y: 200 });
  const result = calibrate(added, { x: 0, y: 0 }, { x: 200, y: 0 }, 1);
  assert.equal(result.items[0].width, 100);
  assert.equal(result.items[1].width, 400);
  assert.equal(result.items[1].depth, 200);
  assert.equal(distance({ x: 0, y: 0 }, { x: 300, y: 400 }) / result.unitsPerMetre, 2.5);
});

test('rejects invalid scales, item dimensions and malformed imported states', () => {
  for (const reference of [0, -1, NaN, Infinity, 101]) {
    assert.throws(() => calibrate(layout(), { x: 0, y: 0 }, { x: 100, y: 0 }, reference));
  }
  assert.throws(() => calibrate(layout(), { x: 0, y: 0 }, { x: 1, y: 0 }, 1), /longer/);
  for (const change of [{ width: -1 }, { x: NaN }, { kind: 'script' }, { name: '' }, { angle: 720 }]) {
    assert.throws(() => validateLayout({ ...layout(), items: [{ ...item, ...change }] }));
  }
  assert.throws(() => validateLayout({ ...layout(), items: [item, item] }), /unique/);
  assert.throws(() => validateLayout({ ...layout(), items: [{ ...item, metres: { width: 1, depth: 1 } }] }));
  assert.throws(() => validateLayout({ ...layout(), unitsPerMetre: 100, items: [{ ...item, metres: { width: 2, depth: 1 } }] }), /match/);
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
