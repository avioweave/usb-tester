// ui.js - tiny DOM helpers shared by the demo tabs (no framework).

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Hex bytes as HTML with changed byte indexes wrapped in <mark>. */
export function hexHtml(bytes, changed = []) {
  const set = new Set(changed);
  return [...bytes].map((b, i) => {
    const t = b.toString(16).padStart(2, '0');
    return set.has(i) ? `<mark>${t}</mark>` : t;
  }).join(' ') || '<span class="muted">(no bytes)</span>';
}

/** Each byte as 8 bits (most significant on the left) with changed bit numbers wrapped in <mark>. */
export function bitsHtml(bytes, changedBits = []) {
  const set = new Set(changedBits);
  return [...bytes].map((b, i) => {
    let s = '';
    for (let bit = 7; bit >= 0; bit--) {
      const v = (b >> bit) & 1;
      s += set.has(i * 8 + bit) ? `<mark>${v}</mark>` : v;
    }
    return `<span class="byte"><small>byte ${i}</small><span>${s}</span></span>`;
  }).join('') || '<span class="muted">(no bytes)</span>';
}

/** Add a list item at the top of an <ol>, keeping at most `max` items. */
export function prepend(list, html, max = 200, cls = '') {
  const li = document.createElement('li');
  li.innerHTML = html;
  if (cls) li.className = cls;
  list.prepend(li);
  while (list.children.length > max) list.lastElementChild.remove();
  return li;
}

/** Fill a <select> with [value, label] pairs, keeping the current value if it still exists. */
export function fillSelect(select, options, keep = true) {
  const before = select.value;
  select.innerHTML = options.map(([v, label]) => `<option value="${esc(v)}">${esc(label)}</option>`).join('');
  if (keep && options.some(([v]) => String(v) === before)) select.value = before;
}

export const time = (d = new Date()) => d.toTimeString().slice(0, 8) + '.' + String(d.getMilliseconds()).padStart(3, '0');

/** Run an async click handler, showing errors in the log instead of the console. */
export function guard(log, source, fn) {
  return async (...args) => {
    try { await fn(...args); } catch (e) {
      if (e?.name === 'NotFoundError' && /No device selected|cancel/i.test(e.message)) log.add(source, 'Nothing picked (the chooser was closed).');
      else log.add(source, `${e?.name || 'Error'}: ${e?.message || e}`, 'error');
    }
  };
}
