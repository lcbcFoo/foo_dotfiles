/* devreview page: renders ./review.json (see remote-dev/review-spec.md) and builds the reply text.
   Plain DOM, no framework. Every review.json string goes in as text; only markdown is turned into
   HTML, and only after DOMPurify. Nothing is sent anywhere: the operator copies the reply and
   pastes it into the agent's terminal. Answers are kept as a draft in localStorage. */
(function () {
  'use strict';

  /* ---------------- pure logic (also loaded by node for tests) ---------------- */

  /* Notes are single-line: newlines become " / ". */
  function oneLine(s) {
    return String(s == null ? '' : s).replace(/\s*[\r\n]+\s*/g, ' / ').trim();
  }

  /* An answer is {c: choiceId|'', n: note}. */
  function answerOf(state, qid) {
    const a = (state.a && state.a[qid]) || {};
    return { c: typeof a.c === 'string' ? a.c : '', n: oneLine(a.n) };
  }

  function isAnswered(state, qid) {
    const a = answerOf(state, qid);
    return !!(a.c || a.n);
  }

  /* The exact text "Copy reply" puts on the clipboard (spec: Reply). */
  function buildReply(review, state) {
    const lines = [`review ${review.id}: ${oneLine(review.title)}`];
    for (const q of review.questions || []) {
      const a = answerOf(state, q.id);
      if (!a.c && !a.n) lines.push(`- ${q.id}: (unanswered)`);
      else lines.push(`- ${q.id}: ${a.c}${a.n ? `${a.c ? ' ' : ''}— ${a.n}` : ''}`);
    }
    const note = oneLine(state.note);
    if (note) lines.push(`note: ${note}`);
    return lines.join('\n');
  }

  /* Drop draft answers that do not belong to this review (a stale or hand-edited draft). */
  function cleanState(review, raw) {
    const out = { a: {}, note: '' };
    if (!raw || typeof raw !== 'object') return out;
    if (typeof raw.note === 'string') out.note = raw.note;
    for (const q of review.questions || []) {
      const a = raw.a && raw.a[q.id];
      if (!a || typeof a !== 'object') continue;
      const valid = (q.choices || []).some((c) => c.id === a.c);
      out.a[q.id] = { c: valid ? a.c : '', n: typeof a.n === 'string' ? a.n : '' };
    }
    return out;
  }

  /* Split a unified diff into files: [{name, lines:[{k, t}], add, del}]. k is one of
     meta, hunk, add, del, ctx. Lines before the first "@@" of a file are headers even when
     they start with +++ / ---. */
  function parseDiff(text) {
    const files = [];
    let cur = null;
    let inHunk = false;
    const start = (name) => { cur = { name, lines: [], add: 0, del: 0 }; files.push(cur); inHunk = false; };
    for (const t of String(text).split('\n')) {
      if (t.startsWith('diff --git ')) {
        const m = /^diff --git a\/(.*) b\/(.*)$/.exec(t);
        start(m ? m[2] : t.slice(11));
        cur.lines.push({ k: 'meta', t });
        continue;
      }
      if (!cur) start('diff');
      if (t.startsWith('@@')) { inHunk = true; cur.lines.push({ k: 'hunk', t }); continue; }
      if (!inHunk) {
        cur.lines.push({ k: 'meta', t });
        if (cur.name === 'diff' && t.startsWith('+++ ')) cur.name = t.slice(4).replace(/^b\//, '');
        continue;
      }
      const c = t[0];
      if (c === '+') { cur.add++; cur.lines.push({ k: 'add', t }); }
      else if (c === '-') { cur.del++; cur.lines.push({ k: 'del', t }); }
      else cur.lines.push({ k: c === '\\' ? 'meta' : 'ctx', t });
    }
    for (const f of files) while (f.lines.length && f.lines[f.lines.length - 1].t === '') f.lines.pop();
    return files;
  }

  const api = { oneLine, buildReply, isAnswered, cleanState, parseDiff };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof document === 'undefined') return;

  /* ---------------- DOM helpers ---------------- */

  function el(tag, props, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === 'text') n.textContent = v;
      else if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) n.append(kid);
    return n;
  }

  const SAFE_SRC = /^[A-Za-z0-9._-]+$/;   // images live beside review.json: img-<n>.<ext>, never a path or URL

  function store() {
    try { return window.localStorage; } catch (e) { return null; }
  }
  function loadDraft(key) {
    try { const s = store(); return s ? JSON.parse(s.getItem(key) || 'null') : null; } catch (e) { return null; }
  }
  function saveDraft(key, state) {
    try { const s = store(); if (s) s.setItem(key, JSON.stringify(state)); } catch (e) { /* draft is a convenience */ }
  }
  function dropDraft(key) {
    try { const s = store(); if (s) s.removeItem(key); } catch (e) { /* ignore */ }
  }

  /* ---------------- markdown, sanitized ---------------- */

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
      box.innerHTML = window.DOMPurify.sanitize(raw, { FORBID_TAGS: ['style', 'form', 'input', 'button'], FORBID_ATTR: ['style'] });
    } catch (e) {
      box.textContent = String(text);   // never fall back to unsanitized HTML
      box.style.whiteSpace = 'pre-wrap';
    }
    return box;
  }

  /* ---------------- lightbox ---------------- */

  let lightbox = null;
  function openImage(src, caption) {
    if (!lightbox) {
      const img = el('img', { alt: '' });
      const cap = el('p', { class: 'lb-cap' });
      lightbox = el('div', { class: 'lightbox', role: 'dialog', 'aria-modal': 'true', hidden: true, onclick: closeImage },
        el('button', { class: 'lb-close', type: 'button', 'aria-label': 'Close', text: '×', onclick: closeImage }),
        el('div', { class: 'lb-scroll' }, img), cap);
      lightbox._img = img; lightbox._cap = cap;
      document.body.append(lightbox);
    }
    lightbox._img.src = src;
    lightbox._img.alt = caption || '';
    lightbox._cap.textContent = caption || '';
    lightbox.hidden = false;
    document.body.classList.add('noscroll');
    lightbox.querySelector('.lb-close').focus();
  }
  function closeImage() {
    if (!lightbox || lightbox.hidden) return;
    lightbox.hidden = true;
    lightbox._img.removeAttribute('src');
    document.body.classList.remove('noscroll');
  }

  function picture(src, alt, cls) {
    if (!SAFE_SRC.test(src || '')) return el('p', { class: 'img-missing', text: `image unavailable (${src})` });
    const img = el('img', { src, alt: alt || '', loading: 'lazy', class: cls || '' });
    img.addEventListener('error', () => img.replaceWith(el('p', { class: 'img-missing', text: `image failed to load: ${src}` })));
    const b = el('button', { class: 'zoom', type: 'button', title: 'View full size', 'aria-label': `View full size${alt ? `: ${alt}` : ''}` }, img);
    b.addEventListener('click', (ev) => { ev.stopPropagation(); openImage(src, alt); });
    return b;
  }

  /* ---------------- context blocks ---------------- */

  function renderDiff(block) {
    const files = parseDiff(block.text || '');
    const wrap = el('section', { class: 'ctx diff' });
    const adds = files.reduce((n, f) => n + f.add, 0);
    const dels = files.reduce((n, f) => n + f.del, 0);
    wrap.append(el('div', { class: 'diff-head' },
      el('span', { class: 'diff-title', text: `git diff${block.args ? ` ${block.args}` : ''}` }),
      el('span', { class: 'diff-stat', text: `${files.length} file${files.length === 1 ? '' : 's'}` }),
      el('span', { class: 'add', text: `+${adds}` }), el('span', { class: 'del', text: `−${dels}` })));
    if (!files.length) wrap.append(el('p', { class: 'muted', text: 'No changes.' }));
    // The first three files open; the rest stay collapsed so long diffs stay scannable.
    for (const [i, f] of files.entries()) {
      const pre = el('pre', { class: 'diff-body', tabindex: '0' });
      for (const l of f.lines) pre.append(el('span', { class: `ln ln-${l.k}`, text: l.t }));
      wrap.append(el('details', { class: 'file', open: i < 3 },
        el('summary', null, el('span', { class: 'fname', text: f.name }),
          el('span', { class: 'fstat' }, el('span', { class: 'add', text: `+${f.add}` }), ' ', el('span', { class: 'del', text: `−${f.del}` }))),
        pre));
    }
    if (block.truncated) wrap.append(el('p', { class: 'truncated', text: 'Diff truncated: the rest is not shown here.' }));
    return wrap;
  }

  function renderBlock(b) {
    if (b.type === 'md') return el('section', { class: 'ctx' }, md(b.text));
    if (b.type === 'image') {
      return el('figure', { class: 'ctx image' }, picture(b.src, b.caption, 'ctx-img'),
        b.caption ? el('figcaption', { text: b.caption }) : null);
    }
    if (b.type === 'diff') return renderDiff(b);
    return el('section', { class: 'ctx' }, el('p', { class: 'muted', text: `(unknown block type: ${b.type})` }));
  }

  /* ---------------- the page ---------------- */

  function fmtDate(iso) {
    const d = new Date(iso);
    if (isNaN(d)) return String(iso || '');
    return d.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  }

  function build(review) {
    const key = `devreview:${review.id}`;
    const state = cleanState(review, loadDraft(key));
    const qs = review.questions || [];
    const refreshers = [];

    document.title = `${review.title} · review`;

    /* --- header --- */
    const header = el('header', { class: 'head' },
      el('p', { class: 'eyebrow' }, el('span', { text: `review ${review.id}` }),
        review.created ? el('span', { text: fmtDate(review.created) }) : null,
        review.cwd ? el('span', { class: 'cwd', text: review.cwd }) : null),
      el('h1', { text: review.title }),
      el('p', { class: 'ask', text: review.ask || '' }));

    /* --- context --- */
    const ctx = (review.context || []).map(renderBlock);

    /* --- questions --- */
    const save = () => saveDraft(key, state);
    function setChoice(qid, cid) {
      const a = state.a[qid] || (state.a[qid] = { c: '', n: '' });
      a.c = a.c === cid ? '' : cid;
      save(); refresh();
    }

    const qNodes = qs.map((q, qi) => {
      const cards = (q.choices || []).map((c, ci) => {
        const btn = el('button', { class: 'choice', type: 'button', role: 'radio', 'aria-checked': 'false', 'data-id': c.id,
          onclick: () => setChoice(q.id, c.id) },
          el('span', { class: 'mark', 'aria-hidden': 'true' }),
          el('span', { class: 'cbody' },
            el('span', { class: 'clabel' }, el('span', { text: c.label }),
              q.recommend === c.id ? el('span', { class: 'badge rec', text: 'recommended' }) : null),
            c.note ? el('span', { class: 'cnote', text: c.note }) : null),
          ci < 9 ? el('kbd', { 'aria-hidden': 'true', text: String(ci + 1) }) : null);
        // A button cannot hold another button, so the zoomable image sits beside it in the card.
        const card = el('div', { class: 'card' }, btn, c.image ? picture(c.image, c.label, 'choice-img') : null);
        return card;
      });
      const note = el('input', { class: 'qnote', type: 'text', autocomplete: 'off', spellcheck: 'true',
        placeholder: q.choices && q.choices.length ? 'Note (optional)' : 'Your answer', 'aria-label': `Note for: ${q.title}` });
      note.addEventListener('input', () => {
        const a = state.a[q.id] || (state.a[q.id] = { c: '', n: '' });
        a.n = note.value; save(); refresh();
      });
      const badge = el('span', { class: 'badge unans', text: 'unanswered' });
      const node = el('section', { class: 'q', id: `q-${q.id}`, tabindex: '-1' },
        el('div', { class: 'qhead' }, el('span', { class: 'qnum', text: String(qi + 1) }),
          el('h2', { text: q.title }), badge),
        q.detail ? md(q.detail, 'qdetail') : null,
        cards.length ? el('div', { class: `choices${(q.choices || []).some((c) => c.image) ? ' has-img' : ''}`, role: 'radiogroup', 'aria-label': q.title }, cards) : null,
        el('div', { class: 'qfoot' }, note, el('code', { class: 'qid', text: q.id })));
      const a0 = state.a[q.id];
      if (a0) note.value = a0.n;
      refreshers.push(() => {
        const a = answerOf(state, q.id);
        node.classList.toggle('unanswered', !a.c && !a.n);
        node.querySelectorAll('.choice').forEach((b) => {
          const on = b.dataset.id === a.c;
          b.setAttribute('aria-checked', on ? 'true' : 'false');
          b.closest('.card').classList.toggle('on', on);
        });
      });
      node._pick = (n) => { const c = (q.choices || [])[n]; if (c) setChoice(q.id, c.id); };
      node._reset = () => { note.value = ''; };
      return node;
    });

    /* --- overall note --- */
    const overall = el('input', { class: 'qnote', type: 'text', autocomplete: 'off', spellcheck: 'true', id: 'overall',
      placeholder: 'Anything else for the agent (optional)', 'aria-label': 'Overall note' });
    overall.value = state.note;
    overall.addEventListener('input', () => { state.note = overall.value; save(); refresh(); });
    const overallBox = el('section', { class: 'q overall' },
      el('div', { class: 'qhead' }, el('h2', { text: 'Overall note' })), el('div', { class: 'qfoot' }, overall));

    /* --- reply panel --- */
    const replyText = el('pre', { class: 'reply-text', id: 'reply-text' });
    const count = el('span', { class: 'rcount' });
    const status = el('span', { class: 'status', role: 'status', 'aria-live': 'polite' });
    const panel = el('aside', { class: 'reply', 'aria-label': 'Reply' });
    const toggle = el('button', { class: 'rtoggle', type: 'button', 'aria-expanded': 'false', 'aria-label': 'Show reply text',
      onclick: () => { const o = panel.classList.toggle('open'); toggle.setAttribute('aria-expanded', String(o)); } }, '▴');
    const copyBtn = el('button', { class: 'btn primary', type: 'button', text: 'Copy reply' });
    const clearBtn = el('button', { class: 'btn', type: 'button', text: 'Clear' });
    let statusTimer = 0;
    const say = (msg) => { status.textContent = msg; clearTimeout(statusTimer); statusTimer = setTimeout(() => { status.textContent = ''; }, 3500); };

    copyBtn.addEventListener('click', async () => {
      const text = buildReply(review, state);
      try { await navigator.clipboard.writeText(text); say('Copied. Paste it into the agent terminal.'); return; } catch (e) { /* fall through */ }
      panel.classList.add('open');
      const range = document.createRange();
      range.selectNodeContents(replyText);
      const sel = window.getSelection();
      sel.removeAllRanges(); sel.addRange(range);
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { /* ignore */ }
      say(ok ? 'Copied. Paste it into the agent terminal.' : 'Text selected: press Ctrl+C.');
    });
    clearBtn.addEventListener('click', () => {
      const any = Object.keys(state.a).length || state.note;
      if (any && !window.confirm('Clear all answers for this review?')) return;
      state.a = {}; state.note = ''; overall.value = '';
      qNodes.forEach((n) => n._reset());
      dropDraft(key); refresh(); say('Cleared.');
    });
    panel.append(
      el('div', { class: 'rhead' }, el('strong', { text: 'Reply' }), count, toggle),
      replyText,
      el('div', { class: 'ractions' }, copyBtn, clearBtn, status));
    panel.querySelector('.rhead').addEventListener('click', (ev) => { if (ev.target === ev.currentTarget || ev.target.tagName === 'STRONG' || ev.target === count) toggle.click(); });

    function refresh() {
      refreshers.forEach((f) => f());
      const left = qs.filter((q) => !isAnswered(state, q.id)).length;
      count.textContent = left ? `${left} of ${qs.length} unanswered` : `all ${qs.length} answered`;
      count.classList.toggle('warn', left > 0);
      replyText.textContent = buildReply(review, state);
    }

    /* --- number keys pick a choice in the focused question --- */
    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') return closeImage();
      if (ev.ctrlKey || ev.metaKey || ev.altKey || !/^[1-9]$/.test(ev.key)) return;
      const t = document.activeElement;
      if (!t || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable) return;
      const q = t.closest && t.closest('.q');
      if (q && q._pick) { ev.preventDefault(); q._pick(Number(ev.key) - 1); }
    });

    const main = el('main', { class: 'main' }, header, ctx,
      qs.length ? el('h2', { class: 'section-title', text: 'Questions' }) : null, qNodes, overallBox);
    const app = document.getElementById('app');
    app.replaceChildren(el('div', { class: 'wrap' }, main, panel));
    refresh();
  }

  function fatal(msg) {
    document.getElementById('app').replaceChildren(el('p', { class: 'fatal', text: msg }));
  }

  function check(r) {
    return r && typeof r === 'object' && r.version === 1 && typeof r.id === 'string' && typeof r.title === 'string'
      && Array.isArray(r.questions) && r.questions.every((q) => q && typeof q.id === 'string' && typeof q.title === 'string');
  }

  fetch('./review.json', { cache: 'no-store' })
    .then((r) => { if (!r.ok) throw new Error(`review.json: HTTP ${r.status}`); return r.json(); })
    .then((r) => { if (!check(r)) throw new Error('review.json is not a version 1 review'); build(r); })
    .catch((e) => fatal(`Could not load this review. ${e.message}`));
})();
