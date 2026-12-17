export const MAX_ITEMS = 150;
export const ITERATIONS = 310_000;

export function bytesToBase64(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function base64ToBytes(text) {
  if (typeof text !== 'string' || text.length > 700_000) throw new Error('Invalid encrypted data.');
  return Uint8Array.from(atob(text), (character) => character.charCodeAt(0));
}

export async function deriveKey(password, salt, iterations = ITERATIONS) {
  if (!Number.isInteger(iterations) || iterations < 100_000 || iterations > 1_000_000) {
    throw new Error('Unsupported password settings.');
  }
  const saltBytes = base64ToBytes(salt);
  if (saltBytes.length !== 16) throw new Error('Invalid password salt.');
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: saltBytes, iterations, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function encrypt(value, key) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(value)));
  return { version: 1, iv: bytesToBase64(iv), data: bytesToBase64(new Uint8Array(data)) };
}

export async function decrypt(envelope, key) {
  if (!envelope || envelope.version !== 1) throw new Error('Unsupported encrypted file.');
  const iv = base64ToBytes(envelope.iv);
  if (iv.length !== 12) throw new Error('Invalid encrypted file.');
  const data = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, base64ToBytes(envelope.data));
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data));
}

export function encodeShare(envelope) {
  return bytesToBase64(new TextEncoder().encode(JSON.stringify(envelope))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function decodeShare(text) {
  if (!text || text.length > 650_000) throw new Error('This layout link is invalid or too large.');
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(base64ToBytes(text.replaceAll('-', '+').replaceAll('_', '/'))));
}

function bounded(value, min, max, label) {
  if (!Number.isFinite(value) || value < min || value > max) throw new Error(`Invalid ${label}.`);
  return value;
}

export function validateLayout(input) {
  if (!input || input.version !== 1 || !Array.isArray(input.items) || input.items.length > MAX_ITEMS) {
    throw new Error('This layout is not supported.');
  }
  const unitsPerMetre = input.unitsPerMetre === null ? null : bounded(input.unitsPerMetre, 0.1, 10_000, 'scale');
  const ids = new Set();
  const items = input.items.map((item) => {
    if (!item || typeof item.id !== 'string' || !item.id || item.id.length > 100 || ids.has(item.id)) {
      throw new Error('Furniture identifiers must be unique.');
    }
    ids.add(item.id);
    if (typeof item.name !== 'string' || !item.name.trim() || item.name.length > 60) throw new Error('Furniture needs a name of 1-60 characters.');
    if (!['custom', 'bed', 'sofa', 'wardrobe', 'table', 'dining', 'rug'].includes(item.kind)) throw new Error('Unknown furniture type.');
    const result = {
      id: item.id, name: item.name.trim(), kind: item.kind,
      x: bounded(item.x, -5_000, 10_000, 'position'), y: bounded(item.y, -5_000, 10_000, 'position'),
      width: bounded(item.width, 1, 5_000, 'width'), depth: bounded(item.depth, 1, 5_000, 'depth'),
      angle: bounded(item.angle, -360, 360, 'rotation'),
    };
    if (item.metres !== undefined) {
      if (unitsPerMetre === null) throw new Error('Measured furniture requires a calibrated plan.');
      result.metres = {
        width: bounded(item.metres.width, 0.01, 30, 'furniture width'),
        depth: bounded(item.metres.depth, 0.01, 30, 'furniture depth'),
      };
      if (Math.abs(result.width - result.metres.width * unitsPerMetre) > 0.01 ||
          Math.abs(result.depth - result.metres.depth * unitsPerMetre) > 0.01) {
        throw new Error('Furniture dimensions do not match the plan scale.');
      }
    }
    return result;
  });
  return { version: 1, unitsPerMetre, items };
}

export function distance(a, b) {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export function calibrate(layout, a, b, metres) {
  bounded(metres, 0.05, 100, 'reference length');
  const length = distance(a, b);
  if (length < 5) throw new Error('Draw a longer reference line.');
  const unitsPerMetre = bounded(length / metres, 0.1, 10_000, 'scale');
  return validateLayout({
    ...layout,
    unitsPerMetre,
    items: layout.items.map((item) => item.metres ? {
      ...item, width: item.metres.width * unitsPerMetre, depth: item.metres.depth * unitsPerMetre,
    } : item),
  });
}

export function makeFurniture(layout, { name, kind, width, depth }, centre) {
  if (layout.unitsPerMetre === null) throw new Error('Set the plan scale before adding furniture in metres.');
  const item = {
    id: crypto.randomUUID(), name, kind, angle: 0,
    width: width * layout.unitsPerMetre, depth: depth * layout.unitsPerMetre,
    x: centre.x - width * layout.unitsPerMetre / 2,
    y: centre.y - depth * layout.unitsPerMetre / 2,
    metres: { width, depth },
  };
  const next = validateLayout({ ...layout, items: [...layout.items, item] });
  return next;
}

export function escapeXML(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[character]);
}

export function furnitureDrawing(item) {
  const { width: w, depth: h, kind } = item;
  const base = `class="furniture-shape"`;
  let drawing;
  if (kind === 'dining') {
    drawing = `<rect ${base} x="${w * .13}" y="${h * .1}" width="${w * .74}" height="${h * .8}" rx="5"/>`;
    for (const y of [.2, .62]) {
      drawing += `<rect ${base} x="0" y="${h * y}" width="${w * .12}" height="${h * .18}" rx="3"/><rect ${base} x="${w * .88}" y="${h * y}" width="${w * .12}" height="${h * .18}" rx="3"/>`;
    }
    drawing += `<rect ${base} x="${w * .38}" y="0" width="${w * .24}" height="${h * .09}" rx="3"/><rect ${base} x="${w * .38}" y="${h * .91}" width="${w * .24}" height="${h * .09}" rx="3"/>`;
  } else if (kind === 'bed') {
    drawing = `<rect ${base} width="${w}" height="${h}" rx="5"/><path class="furniture-detail" d="M0 ${h * .25}H${w}"/><rect class="furniture-detail" x="${w * .1}" y="${h * .06}" width="${w * .34}" height="${h * .12}" rx="3"/><rect class="furniture-detail" x="${w * .56}" y="${h * .06}" width="${w * .34}" height="${h * .12}" rx="3"/>`;
  } else if (kind === 'sofa') {
    drawing = `<rect ${base} width="${w}" height="${h}" rx="8"/><rect class="furniture-detail" x="${w * .16}" y="${h * .1}" width="${w * .68}" height="${h * .8}" rx="5"/><path class="furniture-detail" d="M${w * .16} ${h / 2}H${w * .84}"/>`;
  } else {
    drawing = `<rect ${base} width="${w}" height="${h}" rx="${kind === 'rug' ? 8 : 3}"/>`;
    if (kind === 'wardrobe') drawing += `<path class="furniture-detail" d="${w > h ? `M${w / 2} 0V${h}` : `M0 ${h / 2}H${w}`}"/>`;
  }
  const rotateLabel = h > w * 1.8 ? `transform="rotate(-90 ${w / 2} ${h / 2})"` : '';
  const labelSize = Math.max(8, Math.min(13, (Math.max(w, h) - 8) / Math.max(5, item.name.length * .55)));
  return `${drawing}<text class="furniture-name" x="${w / 2}" y="${h / 2}" font-size="${labelSize}" ${rotateLabel}>${escapeXML(item.name)}</text>`;
}
