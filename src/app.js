import {
  deriveKey, decrypt, encrypt, encodeShare, decodeShare, validateLayout, distance,
  calibrate, makeFurniture, furnitureDrawing, escapeXML,
} from './core.js';

const $ = (id) => document.getElementById(id);
const svg = $('plan');
const STORAGE_KEY = 'our-space-layout-v1';
const FIT = { x: 10, y: 110, width: 980, height: 1280 };
let state, original, key, selection = null, mode = 'select', tape = null, pointer = null;
let view = { ...FIT }, past = [], future = [], saveTimer, toastTimer, saveRevision = 0;
let pendingAdd = false;
let pendingImport = null;

function toast(message, error = false) {
  clearTimeout(toastTimer);
  $('toast').textContent = message;
  $('toast').classList.toggle('error', error);
  $('toast').hidden = false;
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, error ? 9000 : 4500);
}

function showDialog(id) {
  $(id).showModal();
}

function point(event) {
  const matrix = svg.getScreenCTM();
  if (!matrix) throw new Error('The plan is not visible.');
  return new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
}

function save() {
  const revision = ++saveRevision;
  clearTimeout(saveTimer);
  $('save-status').textContent = 'Saving…';
  saveTimer = setTimeout(async () => {
    try {
      const envelope = await encrypt(state, key);
      if (revision !== saveRevision) return;
      localStorage.setItem(STORAGE_KEY, JSON.stringify(envelope));
      $('save-status').textContent = 'Saved on this device';
    } catch (error) {
      console.error('Could not save layout:', error);
      $('save-status').textContent = 'Not saved';
      toast('This device could not save your edits. Use Share layout to keep a link.', true);
    }
  }, 250);
}

function commit(next) {
  const checked = validateLayout(next);
  past.push(structuredClone(state));
  if (past.length > 60) past.shift();
  future = [];
  state = checked;
  render();
  save();
}

function itemSelected() {
  return state.items.find((item) => item.id === selection);
}

function setMode(next) {
  mode = next;
  for (const name of ['select', 'pan', 'tape']) {
    $(`${name}-tool`).classList.toggle('active', name === mode);
    $(`${name}-tool`).setAttribute('aria-pressed', String(name === mode));
  }
  svg.classList.toggle('mode-pan', mode === 'pan');
  svg.classList.toggle('mode-tape', mode === 'tape');
  $('mode-hint').textContent = mode === 'tape' ? 'Drag the tape, or tap its two ends.' :
    mode === 'pan' ? 'Drag the canvas to look around.' : 'Drag furniture to find its place.';
}

function renderFurniture() {
  $('furniture-layer').innerHTML = state.items.map((item) => {
    const selected = selection === item.id;
    return `<g class="furniture-item kind-${item.kind}${selected ? ' selected' : ''}" data-id="${escapeXML(item.id)}" tabindex="0" role="button" aria-label="${escapeXML(item.name)}${item.kind === 'dining' ? ', table and chairs group' : ''}" aria-pressed="${selected}" transform="translate(${item.x} ${item.y}) rotate(${item.angle} ${item.width / 2} ${item.depth / 2})">${furnitureDrawing(item)}${selected ? `<rect class="selection-outline" x="-5" y="-5" width="${item.width + 10}" height="${item.depth + 10}" rx="4"/><circle class="selection-dot" cx="-5" cy="-5" r="3.5"/><circle class="selection-dot" cx="${item.width + 5}" cy="${item.depth + 5}" r="3.5"/>` : ''}</g>`;
  }).join('');
}

function measurementText() {
  if (!tape) return '—';
  return state.unitsPerMetre === null ? 'Unscaled' : `${(distance(tape.a, tape.b) / state.unitsPerMetre).toFixed(2)} m`;
}

function renderTape() {
  $('measure-output').textContent = measurementText();
  $('measure-note').textContent = tape
    ? state.unitsPerMetre === null ? 'Use this line as a known reference to calibrate.' : 'Approximate straight-line distance at your chosen scale.'
    : state.unitsPerMetre === null ? 'Set a known reference length to see metres.' : 'Ready to measure at your calibrated scale.';
  $('clear-measure').hidden = !tape;
  $('measure-layer').innerHTML = tape ? `<path class="tape-under" d="M${tape.a.x} ${tape.a.y}L${tape.b.x} ${tape.b.y}"/><path class="tape-line" d="M${tape.a.x} ${tape.a.y}L${tape.b.x} ${tape.b.y}"/><circle class="tape-end" cx="${tape.a.x}" cy="${tape.a.y}" r="5"/><circle class="tape-end" cx="${tape.b.x}" cy="${tape.b.y}" r="5"/><text class="tape-label" x="${(tape.a.x + tape.b.x) / 2}" y="${(tape.a.y + tape.b.y) / 2 - 15}">${measurementText()}</text>` : '';
}

function renderInspector() {
  const item = itemSelected();
  $('selection-panel').hidden = !item;
  $('welcome-panel').hidden = !!item;
  if (item) {
    $('selected-title').textContent = item.name;
    $('group-note').textContent = item.kind === 'dining' ? 'Table + six chairs · moves and rotates as one group' : 'Movable furniture';
    $('edit-name').value = item.name;
    $('edit-angle').value = item.angle;
    for (const dimension of ['width', 'depth']) {
      $(`edit-${dimension}`).disabled = state.unitsPerMetre === null;
      $(`edit-${dimension}`).value = state.unitsPerMetre === null ? '' : (item[dimension] / state.unitsPerMetre).toFixed(2);
    }
    $('edit-scale-note').textContent = state.unitsPerMetre === null ? 'Set the plan scale to enter dimensions in metres.' :
      item.metres ? 'Dimensions you entered. Room geometry is still approximate.' : 'Original furniture dimensions are inferred from the sketch, not measured.';
  }
  $('item-count').textContent = state.items.length;
  const list = $('furniture-list');
  list.replaceChildren(...state.items.map((entry) => {
    const button = document.createElement('button');
    button.className = `furniture-list-row${entry.id === selection ? ' active' : ''}`;
    button.dataset.selectId = entry.id;
    const name = document.createElement('span');
    name.textContent = entry.name;
    const description = document.createElement('span');
    description.textContent = entry.kind === 'dining' ? 'GROUP' : 'MOVABLE';
    button.append(name, description);
    return button;
  }));
}

function render() {
  if (!state.items.some((item) => item.id === selection)) selection = null;
  renderFurniture();
  renderInspector();
  renderTape();
  $('undo-button').disabled = past.length === 0;
  $('redo-button').disabled = future.length === 0;
  $('scale-button').textContent = state.unitsPerMetre === null ? 'Unscaled sketch · Set scale' : 'Scale set · Recalibrate';
  $('scale-button').classList.toggle('calibrated', state.unitsPerMetre !== null);
}

function select(id, focusCanvas = false) {
  selection = id;
  $('edit-error').textContent = '';
  render();
  if (focusCanvas) svg.focus({ preventScroll: true });
}

function updateSelected(updater) {
  const item = itemSelected();
  if (!item) return;
  commit({ ...state, items: state.items.map((entry) => entry.id === item.id ? updater(entry) : entry) });
}

function updateView() {
  svg.setAttribute('viewBox', `${view.x} ${view.y} ${view.width} ${view.height}`);
}

function zoom(factor, centre = { x: view.x + view.width / 2, y: view.y + view.height / 2 }) {
  const width = Math.min(3500, Math.max(180, view.width * factor));
  const ratio = width / view.width;
  view = { x: centre.x - (centre.x - view.x) * ratio, y: centre.y - (centre.y - view.y) * ratio, width, height: view.height * ratio };
  updateView();
}

async function load() {
  const response = await fetch(new URL('plan.json', document.baseURI), { cache: 'no-store' });
  if (!response.ok) throw new Error('The encrypted plan could not be loaded. Please try again.');
  return response.json();
}

function importLayout(layout, confirm) {
  history.replaceState(null, '', location.pathname + location.search);
  if (confirm) {
    pendingImport = layout;
    for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
    showDialog('import-dialog');
    return;
  }
  selection = null;
  tape = null;
  commit(structuredClone(layout));
  toast('Shared arrangement opened. Your edits will be saved separately on this device.');
}

$('unlock-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('unlock-button').disabled = true;
  $('unlock-button').textContent = 'Unlocking…';
  $('unlock-error').textContent = '';
  try {
    const envelope = await load();
    const candidateKey = await deriveKey($('password').value, envelope.salt, envelope.iterations);
    let payload;
    try { payload = await decrypt(envelope, candidateKey); }
    catch { throw new Error('That password did not unlock the plan. Check it and try again.'); }
    const defaultState = validateLayout(payload.layout);
    let initial = defaultState;
    let restoreError = '';
    let hasSavedLayout = false;
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        initial = validateLayout(await decrypt(JSON.parse(saved), candidateKey));
        hasSavedLayout = true;
      }
    } catch (error) {
      console.error('Could not restore saved layout:', error);
      restoreError = 'Your saved layout could not be restored. The original plan is shown; use a share link if you have one.';
    }
    const hash = location.hash;
    let shared = null;
    if (hash) {
      if (!hash.startsWith('#layout=')) throw new Error('This shared link is not recognised. Remove the part after # to open your saved plan.');
      try { shared = validateLayout(await decrypt(decodeShare(hash.slice(8)), candidateKey)); }
      catch { throw new Error('This shared layout is damaged or uses a different password. Remove the part after # to open your saved plan.'); }
    }
    key = candidateKey;
    original = defaultState;
    state = structuredClone(initial);
    $('background').innerHTML = payload.background;
    $('password').value = '';
    $('lock-screen').hidden = true;
    $('app').hidden = false;
    render();
    svg.focus({ preventScroll: true });
    if (shared) importLayout(shared, hasSavedLayout);
    if (restoreError) toast(restoreError, true);
  } catch (error) {
    console.error('Unlock failed:', error);
    $('unlock-error').textContent = error.message || 'The planner could not be opened.';
  } finally {
    $('unlock-button').disabled = false;
    $('unlock-button').textContent = 'Unlock the planner ↗';
  }
});

$('show-password').addEventListener('click', () => {
  const show = $('password').type === 'password';
  $('password').type = show ? 'text' : 'password';
  $('show-password').textContent = show ? 'Hide' : 'Show';
  $('show-password').setAttribute('aria-label', show ? 'Hide password' : 'Show password');
});

$('lock-button').addEventListener('click', async () => {
  clearTimeout(saveTimer);
  ++saveRevision;
  let saveError = false;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(await encrypt(state, key)));
  } catch (error) {
    console.error('Could not save before locking:', error);
    saveError = true;
  }
  for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
  for (const id of ['background', 'furniture-layer', 'measure-layer', 'furniture-list']) $(id).replaceChildren();
  state = undefined; original = undefined; key = undefined;
  selection = null; tape = null; pointer = null; pendingImport = null; pendingAdd = false;
  past = []; future = []; view = { ...FIT };
  updateView();
  setMode('select');
  $('app').hidden = true;
  $('lock-screen').hidden = false;
  $('password').value = '';
  $('password').type = 'password';
  $('show-password').textContent = 'Show';
  $('show-password').setAttribute('aria-label', 'Show password');
  $('unlock-error').textContent = saveError ? 'Planner locked. The latest edits could not be saved on this device.' : '';
  clearTimeout(toastTimer);
  $('toast').hidden = true;
  $('password').focus();
});

window.addEventListener('hashchange', async () => {
  if (!state || !location.hash) return;
  try {
    if (!location.hash.startsWith('#layout=')) throw new Error('This layout link is not recognised.');
    const shared = validateLayout(await decrypt(decodeShare(location.hash.slice(8)), key));
    importLayout(shared, true);
  } catch (error) {
    console.error('Could not import shared layout:', error);
    toast('This shared layout could not be opened. Your current arrangement has not changed.', true);
  }
});
$('confirm-import').addEventListener('click', () => {
  if (!pendingImport) return;
  const layout = pendingImport;
  pendingImport = null;
  $('import-dialog').close();
  importLayout(layout, false);
});
$('cancel-import').addEventListener('click', () => {
  pendingImport = null;
  $('import-dialog').close();
});
$('import-dialog').addEventListener('cancel', () => { pendingImport = null; });

for (const name of ['select', 'pan', 'tape']) $(`${name}-tool`).addEventListener('click', () => setMode(name));
$('furniture-list').addEventListener('click', (event) => {
  const button = event.target.closest('[data-select-id]');
  if (button) { setMode('select'); select(button.dataset.selectId); }
});

svg.addEventListener('pointerdown', (event) => {
  if (!state || pointer || event.button !== 0) return;
  const p = point(event);
  svg.focus({ preventScroll: true });
  if (mode === 'tape') {
    if (tape?.awaiting) {
      tape = { a: tape.a, b: { x: p.x, y: p.y }, awaiting: false };
      renderTape();
      return;
    }
    tape = { a: { x: p.x, y: p.y }, b: { x: p.x, y: p.y }, awaiting: false };
    pointer = { id: event.pointerId, type: 'tape', start: p };
    renderTape();
  } else if (mode === 'pan') {
    pointer = { id: event.pointerId, type: 'pan', clientX: event.clientX, clientY: event.clientY, view: { ...view } };
  } else {
    const target = event.target.closest('[data-id]');
    if (!target) { select(null); return; }
    select(target.dataset.id);
    const item = itemSelected();
    pointer = { id: event.pointerId, type: 'furniture', start: p, item: { ...item }, before: structuredClone(state) };
  }
  svg.setPointerCapture(event.pointerId);
});

svg.addEventListener('pointermove', (event) => {
  if (!state) return;
  if (!pointer) {
    if (mode === 'tape' && tape?.awaiting) { const p = point(event); tape.b = { x: p.x, y: p.y }; renderTape(); }
    return;
  }
  if (event.pointerId !== pointer.id) return;
  if (pointer.type === 'pan') {
    const matrix = svg.getScreenCTM();
    view = { ...pointer.view, x: pointer.view.x - (event.clientX - pointer.clientX) / matrix.a, y: pointer.view.y - (event.clientY - pointer.clientY) / matrix.d };
    updateView();
  } else if (pointer.type === 'tape') {
    const p = point(event); tape.b = { x: p.x, y: p.y }; renderTape();
  } else {
    const p = point(event);
    const item = itemSelected();
    item.x = Math.min(10_000, Math.max(-5_000, pointer.item.x + p.x - pointer.start.x));
    item.y = Math.min(10_000, Math.max(-5_000, pointer.item.y + p.y - pointer.start.y));
    renderFurniture();
  }
});

function endPointer(event, cancelled = false) {
  if (!pointer || event.pointerId !== pointer.id) return;
  const current = pointer;
  pointer = null;
  if (svg.hasPointerCapture(event.pointerId)) svg.releasePointerCapture(event.pointerId);
  if (current.type === 'furniture') {
    if (cancelled) state = current.before;
    else {
      const item = itemSelected();
      if (item.x !== current.item.x || item.y !== current.item.y) {
        past.push(current.before);
        if (past.length > 60) past.shift();
        future = [];
        save();
      }
    }
    render();
  } else if (current.type === 'tape') {
    if (cancelled) tape = null;
    else tape.awaiting = distance(tape.a, tape.b) < 6;
    renderTape();
  }
}
svg.addEventListener('pointerup', (event) => endPointer(event));
svg.addEventListener('pointercancel', (event) => endPointer(event, true));
svg.addEventListener('wheel', (event) => {
  if (!event.ctrlKey && !event.metaKey) return;
  event.preventDefault();
  zoom(Math.exp(event.deltaY * .003), point(event));
}, { passive: false });

function undo(redo = false) {
  const source = redo ? future : past, destination = redo ? past : future;
  if (!source.length) return;
  destination.push(structuredClone(state));
  state = source.pop();
  render();
  save();
}
$('undo-button').addEventListener('click', () => undo());
$('redo-button').addEventListener('click', () => undo(true));
$('zoom-in').addEventListener('click', () => zoom(.8));
$('zoom-out').addEventListener('click', () => zoom(1.25));
$('fit-button').addEventListener('click', () => { view = { ...FIT }; updateView(); });
svg.addEventListener('keydown', (event) => {
  const focused = event.target.closest('[data-id]');
  if (focused && (event.key === 'Enter' || event.key === ' ')) {
    event.preventDefault(); setMode('select'); select(focused.dataset.id, true); return;
  }
  const movements = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  if (selection && movements[event.key]) {
    event.preventDefault();
    const step = event.shiftKey ? 10 : 1, [x, y] = movements[event.key];
    updateSelected((item) => ({ ...item, x: Math.min(10_000, Math.max(-5_000, item.x + x * step)), y: Math.min(10_000, Math.max(-5_000, item.y + y * step)) }));
  } else if (selection && ['Delete', 'Backspace'].includes(event.key)) {
    event.preventDefault(); $('delete-button').click();
  }
});
document.addEventListener('keydown', (event) => {
  if (!state || event.target.closest('input,textarea,select,dialog') || pointer) return;
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
    event.preventDefault(); undo(event.shiftKey);
  } else if (event.key === 'Escape') { tape = null; select(null); setMode('select'); }
});

$('edit-form').addEventListener('submit', (event) => {
  event.preventDefault();
  try {
    updateSelected((item) => {
      const next = { ...item, name: $('edit-name').value, angle: Number($('edit-angle').value) };
      if (state.unitsPerMetre !== null) {
        const width = Number($('edit-width').value), depth = Number($('edit-depth').value);
        next.metres = { width, depth };
        next.width = width * state.unitsPerMetre;
        next.depth = depth * state.unitsPerMetre;
      }
      return next;
    });
    $('edit-error').textContent = '';
  } catch (error) { $('edit-error').textContent = error.message; }
});
for (const [id, delta] of [['rotate-left', -90], ['rotate-right', 90]]) {
  $(id).addEventListener('click', () => updateSelected((item) => ({ ...item, angle: ((item.angle + delta) % 360 + 360) % 360 })));
}
$('delete-button').addEventListener('click', () => {
  if (!selection) return;
  commit({ ...state, items: state.items.filter((item) => item.id !== selection) });
});
$('duplicate-button').addEventListener('click', () => {
  const item = itemSelected();
  if (!item) return;
  try {
    const copy = { ...structuredClone(item), id: crypto.randomUUID(), x: Math.min(10_000, item.x + 20), y: Math.min(10_000, item.y + 20), name: `${item.name.slice(0, 53)} copy` };
    commit({ ...state, items: [...state.items, copy] });
    select(copy.id);
  } catch (error) { toast(error.message, true); }
});

function openScale() {
  const ready = tape && !tape.awaiting && distance(tape.a, tape.b) >= 5;
  $('reference-note').textContent = ready ? 'Your tape line is ready. Enter its real length, not an estimate from the video.' : 'First draw a line on the plan along a length you can verify.';
  $('reference-length').disabled = !ready;
  $('apply-scale').hidden = !ready;
  $('draw-reference').hidden = ready;
  $('scale-error').textContent = '';
  showDialog('scale-dialog');
}
$('scale-button').addEventListener('click', openScale);
$('calibrate-button').addEventListener('click', openScale);
$('draw-reference').addEventListener('click', () => {
  $('scale-dialog').close();
  setMode('tape');
  toast('Draw along a known wall length, then choose Set plan scale.');
  $('stage').scrollIntoView({ behavior: 'smooth', block: 'center' });
});
$('scale-form').addEventListener('submit', (event) => {
  event.preventDefault();
  try {
    if (!tape || tape.awaiting) throw new Error('Finish drawing your reference line first.');
    commit(calibrate(state, tape.a, tape.b, Number($('reference-length').value)));
    $('scale-dialog').close();
    setMode('select');
    if (pendingAdd) { pendingAdd = false; openAdd(); }
    else toast('Scale set. Tape measurements remain approximate because the room shapes are a sketch.');
  } catch (error) { $('scale-error').textContent = error.message; }
});
$('clear-measure').addEventListener('click', () => { tape = null; renderTape(); });

function openAdd() {
  if (state.unitsPerMetre === null) { pendingAdd = true; openScale(); return; }
  $('add-error').textContent = '';
  showDialog('add-dialog');
}
$('add-button').addEventListener('click', openAdd);
$('add-form').addEventListener('submit', (event) => {
  event.preventDefault();
  try {
    const next = makeFurniture(state, {
      name: $('add-name').value, kind: $('add-kind').value,
      width: Number($('add-width').value), depth: Number($('add-depth').value),
    }, { x: view.x + view.width / 2, y: view.y + view.height / 2 });
    commit(next);
    selection = next.items.at(-1).id;
    setMode('select'); render();
    $('add-dialog').close();
    $('add-form').reset();
    toast('Furniture added. Drag it into place.');
  } catch (error) { $('add-error').textContent = error.message; }
});

$('share-button').addEventListener('click', async () => {
  $('share-button').disabled = true;
  try {
    const encrypted = await encrypt(state, key);
    const url = new URL(location.href);
    url.hash = `layout=${encodeShare(encrypted)}`;
    $('share-url').value = url.href;
    $('share-status').textContent = 'The password is not included in this link. Send it separately.';
    showDialog('share-dialog');
  } catch (error) {
    console.error('Could not share layout:', error); toast('Could not create a share link. Please try again.', true);
  } finally { $('share-button').disabled = false; }
});
$('copy-share').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText($('share-url').value);
    $('share-status').textContent = 'Layout link copied. Send the planner password separately.';
  } catch (error) {
    console.error('Clipboard unavailable:', error);
    $('share-url').select();
    $('share-status').textContent = 'Clipboard access was blocked. The link is selected; copy it manually.';
  }
});
$('reset-button').addEventListener('click', () => showDialog('reset-dialog'));
$('confirm-reset').addEventListener('click', () => {
  commit(structuredClone(original));
  tape = null;
  renderTape();
  $('reset-dialog').close();
  toast('Original layout restored. Undo is available.');
});
for (const button of document.querySelectorAll('.close-dialog')) button.addEventListener('click', () => button.closest('dialog').close());
