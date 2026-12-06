/* devreview page, DOM helpers. Every string from review.json goes in through textContent / setAttribute;
   the only HTML ever injected is markdown after DOMPurify (md below). */
(function (DR) {
  'use strict';

  function el(tag, props, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === 'text') n.textContent = v;
      else if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) n.append(kid);
    return n;
  }

  /* Small inline icons, built with createElementNS (no innerHTML). stroke icons unless listed in FILLED. */
  const ICONS = {
    check: ['M3.5 8.5l3 3 6-7'],
    x: ['M4 4l8 8M12 4l-8 8'],
    pin: ['M8 14.5s4.5-4 4.5-7.5a4.5 4.5 0 0 0-9 0c0 3.5 4.5 7.5 4.5 7.5z', 'M6.4 7a1.6 1.6 0 1 0 3.2 0a1.6 1.6 0 1 0-3.2 0'],
    copy: ['M5.5 5.5h8v8h-8z', 'M10.5 3.2V3A1.5 1.5 0 0 0 9 1.5H3A1.5 1.5 0 0 0 1.5 3v6A1.5 1.5 0 0 0 3 10.5h.2'],
    expand: ['M10.5 2.5h3v3M5.5 13.5h-3v-3M13.5 2.5l-4 4M2.5 13.5l4-4'],
    edit: ['M3 13l.7-3L11 2.7a1.4 1.4 0 0 1 2 0l.3.3a1.4 1.4 0 0 1 0 2L6 12.3z', 'M9.5 4.2l2.3 2.3'],
    reload: ['M13 8a5 5 0 1 1-1.6-3.7', 'M13.2 2v3.2h-3.2'],
    file: ['M4 1.8h5.2L12.5 5v9.2H4z', 'M9 1.8V5h3.5'],
    loop: ['M3 7V6a2 2 0 0 1 2-2h7l-1.8-1.8M13 9v1a2 2 0 0 1-2 2H4l1.8 1.8'],
    prev: ['M10 3L5 8l5 5'],
    next: ['M6 3l5 5-5 5'],
    play: ['M4 2.5l9 5.5-9 5.5z'],
    pause: ['M3.5 2.5h3v11h-3zM9.5 2.5h3v11h-3z'],
    stepb: ['M10 3v10M13 3L6.5 8 13 13z'],
    stepf: ['M6 3v10M3 3l6.5 5L3 13z'],
  };
  const FILLED = new Set(['play', 'pause', 'stepb', 'stepf']);
  const NS = 'http://www.w3.org/2000/svg';
  function icon(name, size) {
    const s = document.createElementNS(NS, 'svg');
    s.setAttribute('viewBox', '0 0 16 16');
    s.setAttribute('class', `ico ico-${name}`);
    s.setAttribute('aria-hidden', 'true');
    if (size) { s.setAttribute('width', size); s.setAttribute('height', size); }
    const filled = FILLED.has(name);
    s.setAttribute('fill', filled ? 'currentColor' : 'none');
    if (!filled) {
      s.setAttribute('stroke', 'currentColor');
      s.setAttribute('stroke-width', name === 'check' || name === 'x' ? '2.4' : '1.7');
      s.setAttribute('stroke-linecap', 'round');
      s.setAttribute('stroke-linejoin', 'round');
    }
    for (const d of ICONS[name] || []) {
      const p = document.createElementNS(NS, 'path');
      p.setAttribute('d', d);
      s.append(p);
    }
    return s;
  }

  /* Draft storage: every access is wrapped, private windows and blocked storage must not break the page. */
  function store() { try { return window.localStorage; } catch (e) { return null; } }
  function loadDraft(key) {
    try { const s = store(); return s ? JSON.parse(s.getItem(key) || 'null') : null; } catch (e) { return null; }
  }
  function saveDraft(key, state) {
    try { const s = store(); if (s) s.setItem(key, JSON.stringify(state)); } catch (e) { /* the draft is a convenience */ }
  }
  function dropDraft(key) {
    try { const s = store(); if (s) s.removeItem(key); } catch (e) { /* ignore */ }
  }

  /* markdown, always through DOMPurify */
  if (window.DOMPurify) {
    window.DOMPurify.addHook('afterSanitizeAttributes', (node) => {
      if (node.tagName === 'A' && node.getAttribute('href')) {
        node.setAttribute('target', '_blank');
        node.setAttribute('rel', 'noopener noreferrer');
      }
    });
  }
  function md(text, cls) {
    const box = el('div', { class: `md ${cls || ''}`.trim() });
    try {
      const raw = window.marked.parse(String(text), { gfm: true, async: false });
      box.innerHTML = window.DOMPurify.sanitize(raw, { FORBID_TAGS: ['style', 'form', 'input', 'button', 'img'], FORBID_ATTR: ['style'] });
    } catch (e) {
      box.textContent = String(text);   // never fall back to unsanitized HTML
      box.style.whiteSpace = 'pre-wrap';
    }
    return box;
  }

  const isTyping = (t) => !!t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable);
  const mobile = () => window.matchMedia('(max-width: 700px)').matches;

  DR.dom = { el, icon, loadDraft, saveDraft, dropDraft, md, isTyping, mobile };
})(window.DR = window.DR || {});
