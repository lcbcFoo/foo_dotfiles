/* devreview page, shell: loads ./review.json (spec v2), draws the top bar / one-card-per-screen slide /
   footer, routes keys, keeps the draft, and builds the reply. Nothing is sent anywhere: the operator copies
   the reply and pastes it into the agent's terminal. */
(function (DR) {
  'use strict';
  const { el, icon, md, loadDraft, saveDraft, dropDraft, isTyping } = DR.dom;
  const L = window.DRLogic;

  const app = document.getElementById('app');
  function fatal(msg) { app.replaceChildren(el('p', { class: 'fatal', text: msg })); }

  function build(review) {
    const key = `devreview:${review.id}`;
    const state = L.cleanState(review, loadDraft(key));
    const cards = review.cards;
    const total = cards.length;
    document.title = `${review.title} · review`;

    let cur = -1, inst = null;
    const boxes = new Set();
    const pinListeners = new Set();
    const card = () => cards[cur];

    /* ---------- shell ---------- */
    const brand = el('div', { class: 'brand' }, el('i'), el('span', { class: 'bt', text: review.title }));
    /* where the evidence came from: repo · branch · commit (dirty in a warning colour), behind a small i */
    const srcBtn = el('button', { class: 'i srcb', type: 'button', 'aria-label': 'Source of this review', 'aria-expanded': 'false', title: 'Source', text: 'i', hidden: true });
    const srcPop = el('div', { class: 'srcpop', hidden: true, role: 'dialog', 'aria-label': 'Source' });
    const src = review.source && typeof review.source === 'object' ? review.source : null;
    if (src) {
      const part = (v) => (typeof v === 'string' && v ? v.slice(0, 120) : '');
      const bits = [part(src.repo), part(src.branch), part(src.commit).slice(0, 12)].filter(Boolean);
      if (bits.length || src.dirty) {
        const line = el('div', { class: 'sp-l' });
        bits.forEach((b, n) => line.append(...(n ? [el('span', { class: 'sp-s', text: ' · ' })] : []), el('span', { text: b })));
        if (src.dirty) line.append(...(bits.length ? [el('span', { class: 'sp-s', text: ' · ' })] : []), el('span', { class: 'sp-dirty', text: 'dirty' }));
        srcPop.append(el('div', { class: 'sp-h', text: 'Source' }), line);
        srcBtn.hidden = false;
        if (src.dirty) { srcBtn.classList.add('dirty'); srcBtn.title = 'Source (uncommitted changes)'; }
        brand.append(srcBtn);
      }
    }
    function closeSrc() { srcPop.hidden = true; srcBtn.setAttribute('aria-expanded', 'false'); }
    function toggleSrc() {
      if (!srcPop.hidden) { closeSrc(); return; }
      srcPop.hidden = false; srcBtn.setAttribute('aria-expanded', 'true');
      const r = srcBtn.getBoundingClientRect();
      srcPop.style.top = `${r.bottom + 8}px`;
      srcPop.style.left = `${Math.max(8, Math.min(window.innerWidth - srcPop.offsetWidth - 8, r.left - 12))}px`;
    }
    srcBtn.addEventListener('click', (ev) => { ev.stopPropagation(); toggleSrc(); });
    document.addEventListener('click', (ev) => { if (!srcPop.hidden && !srcPop.contains(ev.target)) closeSrc(); });
    const qText = el('span', { class: 'qt' });
    const moreBtn = el('button', { class: 'i more', type: 'button', title: 'More (I)', 'aria-label': 'More about this question', text: 'i', hidden: true });
    const ask = el('div', { class: 'ask' }, qText, moreBtn);
    const stepper = el('nav', { class: 'stepper', 'aria-label': 'Cards' });
    const dots = cards.map((c, i) => {
      const d = el('button', { type: 'button', class: 'dot', 'aria-label': `Card ${i + 1}: ${c.q}`, title: `${i + 1}. ${c.q}`, onclick: () => go(i) });
      stepper.append(d);
      return d;
    });
    const pinToggle = el('button', { class: 'hb pinmode', type: 'button', title: 'Pin mode (P)', 'aria-pressed': 'false', 'aria-label': 'Pin mode' }, icon('pin'));
    const helpBtn = el('button', { class: 'hb', type: 'button', title: 'Keys (?)', 'aria-label': 'Keys', text: '?' });
    const countEl = el('span', { class: 'n' });
    const copyBtn = el('button', { class: 'cp', type: 'button' }, icon('copy'), 'Copy reply');
    const pill = el('div', { class: 'pill' }, countEl, copyBtn);
    const bar = el('header', { class: 'bar' }, brand, ask, stepper, el('span', { class: 'sp' }), pinToggle, helpBtn, pill);

    const slide = el('main', { class: 'slide', id: 'slide' });
    const pinbar = el('div', { class: 'pinbar', hidden: true });
    const noteIn = el('input', { class: 'cnote', type: 'text', autocomplete: 'off', spellcheck: 'true', placeholder: 'Note for this card (N)', 'aria-label': 'Note for this card' });
    const hints = el('div', { class: 'hints' });
    const foot = el('footer', { class: 'foot' }, noteIn, hints);
    const toast = el('div', { class: 'toast', hidden: true, role: 'status' });

    /* ---------- copy panel ---------- */
    const replyPre = el('pre', { class: 'reply-text', id: 'reply-text' });
    const overall = el('input', { class: 'cnote', type: 'text', autocomplete: 'off', spellcheck: 'true', placeholder: 'Overall note for the agent (optional)', 'aria-label': 'Overall note' });
    overall.value = state.note;
    const copyStatus = el('span', { class: 'status', role: 'status', 'aria-live': 'polite' });
    const copyAgain = el('button', { class: 'btn primary', type: 'button', text: 'Copy again' });
    const copyClose = el('button', { class: 'btn', type: 'button', text: 'Close' });
    const copyPop = el('aside', { class: 'copypop', hidden: true, 'aria-label': 'Reply' },
      el('div', { class: 'cp-h' }, el('strong', { text: 'Reply' }), copyStatus),
      overall, replyPre, el('div', { class: 'cp-a' }, copyAgain, copyClose));

    /* ---------- help ---------- */
    const clearBtn = el('button', { class: 'btn danger', type: 'button', text: 'Clear all answers' });
    const kb = (rows) => el('dl', { class: 'keys' }, rows.map(([k, d]) => [el('dt', null, k.split(' ').map((x) => el('kbd', { text: x }))), el('dd', { text: d })]));
    const helpBox = el('div', { class: 'help', hidden: true, role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Keys', onclick: (ev) => { if (ev.target === helpBox) closeHelp(); } },
      el('div', { class: 'help-in' },
        el('h2', { text: 'Keys' }),
        el('div', { class: 'help-cols' },
          el('section', null, el('h3', { text: 'Anywhere' }), kb([
            ['← →', 'previous / next card'], ['PgUp PgDn', 'previous / next card'], ['Home End', 'first / last card'],
            ['1-9', 'pick in this card'], ['P', 'pin mode, then click the media'], ['Z', 'zoom (also Enter)'],
            ['Space', 'play / pause videos'], [', .', 'step a frame back / forward'], ['F', 'fullscreen'],
            ['N', 'note for this card'], ['I', 'more about this question'], ['?', 'this help'], ['Esc', 'close / leave pin mode'],
          ])),
          el('section', null, el('h3', { text: 'Triage' }), kb([
            ['← → ↑ ↓', 'move focus (the edges go to the next card)'], ['Y', 'ok'], ['N W', 'wrong'], ['E', 'note on this screen'], ['1-9', 'focus a screen'],
          ]), el('h3', { text: 'Stage' }), kb([['↑ ↓', 'scenario'], ['1-9', 'pick variant'], ['Y W', 'ok / wrong']]),
          el('h3', { text: 'Ask' }), kb([['↑ ↓', 'question'], ['1-9', 'choose']]),
          el('h3', { text: 'Approve' }), kb([['1 2', 'approve / revise'], ['D O', 'open diff / doc']])),
          el('section', null, el('h3', { text: 'Zoom view' }), kb([
            ['← →', 'flip variant / option (same place, same scale)'], ['↑ ↓', 'switch view / scenario'], ['1-9', 'pick'],
            ['P', 'pin mode'], ['Space', 'play / pause'], ['Z Esc', 'close'],
          ]))),
        el('div', { class: 'help-foot' },
          el('span', { class: 'muted', text: `review ${review.id}${review.cwd ? ` · ${review.cwd}` : ''}` }),
          clearBtn, el('button', { class: 'btn', type: 'button', text: 'Close', onclick: () => closeHelp() }))));

    /* ---------- drawer (diff, doc, more) ---------- */
    const drawerTitle = el('strong', { class: 'dr-t' });
    const drawerBody = el('div', { class: 'dr-b' });
    const drawer = el('aside', { class: 'drawer', hidden: true, role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Details' },
      el('div', { class: 'dr-h' }, drawerTitle, el('button', { class: 'z-btn', type: 'button', 'aria-label': 'Close', text: '✕', onclick: () => closeDrawer() })), drawerBody);
    const scrim = el('div', { class: 'scrim', hidden: true, onclick: () => closeDrawer() });

    app.replaceChildren(el('div', { class: 'app' }, bar, slide, pinbar, foot), srcPop, copyPop, helpBox, scrim, drawer, toast);

    /* ---------- state helpers ---------- */
    const save = () => saveDraft(key, state);
    let toastT = 0;
    function say(msg, ms) {
      toast.textContent = msg; toast.hidden = !msg;
      clearTimeout(toastT);
      if (msg && ms) toastT = setTimeout(() => { toast.hidden = true; }, ms);
    }

    function refresh() {
      const done = cards.filter((c) => L.isAnswered(c, state.cards[c.id])).length;
      countEl.replaceChildren(el('b', { text: `${done}/${total}` }), el('span', { class: 'an', text: ' answered' }));
      dots.forEach((d, i) => {
        const a = L.isAnswered(cards[i], state.cards[cards[i].id]);
        d.classList.toggle('done', a); d.classList.toggle('todo', !a); d.classList.toggle('cur', i === cur);
        if (i === cur) d.setAttribute('aria-current', 'step'); else d.removeAttribute('aria-current');
      });
      if (!copyPop.hidden) replyPre.textContent = L.buildReply(review, state);
    }

    /* ---------- pins ---------- */
    function renderPinbar() {
      pinbar.replaceChildren();
      const c = card();
      const has = c && c.template !== 'stage' && ctx.csOf(c).pins.length;
      pinbar.hidden = !has;
      if (has) pinbar.append(DR.tpl.pinChips(ctx, c, inst.tlabel, null));
    }
    function pinsChanged() {
      for (const b of boxes) b.renderPins();
      for (const f of pinListeners) f();
      if (inst && inst.onPins) inst.onPins();
      renderPinbar();
      if (inst) inst.update();
      save(); refresh();
    }
    function setPinMode(on) {
      document.body.classList.toggle('pinmode', !!on);
      pinToggle.classList.toggle('on', !!on);
      pinToggle.setAttribute('aria-pressed', String(!!on));
      say(on ? 'Pin mode: click the media to drop a pin  ·  Esc to cancel' : '');
    }
    const pinMode = () => document.body.classList.contains('pinmode');

    const ctx = {
      review, state,
      csOf: (c) => L.cardState(state, c.id),
      save, refresh,
      changed() { save(); refresh(); if (inst) inst.update(); },
      pinsFor: (t) => ctx.csOf(card()).pins.map((pin, i) => ({ n: i + 1, pin, i })).filter((x) => x.pin.t === t),
      registerBox: (b) => boxes.add(b),
      unregisterBox: (b) => boxes.delete(b),
      onPins: (f) => { pinListeners.add(f); return () => pinListeners.delete(f); },
      deletePin(i) { ctx.csOf(card()).pins.splice(i, 1); pinsChanged(); },
      placePin(b, x, y) {
        const s = b.video ? Math.round(b.group.time * 100) / 100 : null;
        if (b.video) b.group.pause();
        setPinMode(false);
        const target = b.target;
        DR.media.askNote(b, x, y, (note) => {
          if (note === null) return;
          ctx.csOf(card()).pins.push({ t: target, x, y, s, n: note.slice(0, 200) });
          pinsChanged();
        });
      },
      setPinMode,
      zoomOpen: () => DR.zoom.isOpen(),
      zoom() {
        if (!inst) return;
        const spec = inst.zoomSpec();
        if (!spec) return;
        const before = inst.syncs.slice();
        const was = before.map((s) => s.want);
        before.forEach((s) => s.pause());
        const oc = spec.onClose;
        spec.onClose = (c, r) => {
          if (oc) oc(c, r);
          inst.syncs.forEach((s) => { const i = before.indexOf(s); if (i >= 0 && was[i]) s.play(); });
          inst.update();
        };
        DR.zoom.open(ctx, spec);
      },
      openDrawer(title, node) {
        drawerTitle.textContent = title;
        drawerBody.replaceChildren(node);
        drawer.hidden = false; scrim.hidden = false;
        drawerBody.scrollTop = 0;
        drawer.querySelector('button').focus({ preventScroll: true });
      },
    };
    function closeDrawer() { drawer.hidden = true; scrim.hidden = true; drawerBody.replaceChildren(); }

    /* ---------- cards ---------- */
    function go(i, quiet) {
      i = Math.max(0, Math.min(total - 1, i));
      DR.zoom.close(); closeDrawer(); setPinMode(false);
      if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
      if (inst) { inst.destroy(); inst = null; }
      boxes.clear();
      cur = i;
      const c = card();
      inst = (DR.tpl[c.template] || DR.tpl.unknown)(ctx, c);
      slide.dataset.template = c.template;
      slide.replaceChildren(inst.el);
      qText.textContent = c.q;
      qText.title = c.q;
      moreBtn.hidden = !c.more;
      noteIn.value = ctx.csOf(c).note;
      const hs = [].concat(inst.hints || []);
      hs.push(inst.keys.n ? ['PgUp PgDn', 'card'] : ['← →', 'card']);
      hs.push(['?', 'keys']);
      hints.replaceChildren(...hs.flatMap(([k, d], n) => (n ? [el('s', { text: '·' })] : []).concat([el('kbd', { text: k }), ` ${d}`])));
      renderPinbar();
      inst.update();
      refresh();
      if (!quiet) { try { history.replaceState(null, '', `#${c.id}`); } catch (e) { /* ignore */ } }
    }
    const step = (d) => { if (cur + d >= 0 && cur + d < total) go(cur + d); };

    noteIn.addEventListener('input', () => { ctx.csOf(card()).note = noteIn.value; save(); refresh(); });
    moreBtn.addEventListener('click', () => openMore());
    function openMore() { const c = card(); if (c.more) ctx.openDrawer(c.q, md(c.more)); }

    overall.addEventListener('input', () => { state.note = overall.value; save(); refresh(); });
    function openCopy() { copyPop.hidden = false; refresh(); }
    async function copy() {
      const text = L.buildReply(review, state);
      openCopy();
      replyPre.textContent = text;
      const done = (m) => { copyStatus.textContent = m; };
      try { await navigator.clipboard.writeText(text); done('Copied. Paste it into the agent terminal.'); return; } catch (e) { /* fall through */ }
      const range = document.createRange();
      range.selectNodeContents(replyPre);
      const sel = window.getSelection();
      sel.removeAllRanges(); sel.addRange(range);
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { /* ignore */ }
      done(ok ? 'Copied. Paste it into the agent terminal.' : 'Text selected: press Ctrl+C.');
    }
    copyBtn.addEventListener('click', copy);
    copyAgain.addEventListener('click', copy);
    copyClose.addEventListener('click', () => { copyPop.hidden = true; });

    function openHelp() { helpBox.hidden = false; helpBox.querySelector('.btn:not(.danger)').focus({ preventScroll: true }); }
    function closeHelp() { helpBox.hidden = true; }
    helpBtn.addEventListener('click', openHelp);
    pinToggle.addEventListener('click', () => { if (!boxes.size && !pinMode()) say('Nothing to pin on this card', 1800); else setPinMode(!pinMode()); });
    clearBtn.addEventListener('click', () => {
      if (!window.confirm('Clear all answers and notes for this review?')) return;
      state.cards = {}; state.note = ''; overall.value = '';
      dropDraft(key); closeHelp();
      go(cur, true);
      say('Cleared.', 2500);
    });

    function toggleFs() {
      try {
        if (document.fullscreenElement) document.exitFullscreen();
        else document.documentElement.requestFullscreen();
      } catch (e) { /* not allowed here */ }
    }

    /* ---------- keys ---------- */
    document.addEventListener('keydown', (ev) => {
      if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
      const t = ev.target, k = ev.key;
      if (k === 'Escape' && !srcPop.hidden) { ev.preventDefault(); closeSrc(); return; }
      if (isTyping(t)) { if (k === 'Escape') { ev.preventDefault(); t.blur(); } return; }
      if (DR.zoom.isOpen()) { if (DR.zoom.onKey(ev)) ev.preventDefault(); return; }
      if (!helpBox.hidden) { if (k === 'Escape' || k === '?') { ev.preventDefault(); closeHelp(); } return; }
      if (!drawer.hidden) { if (k === 'Escape') { ev.preventDefault(); closeDrawer(); } return; }
      // a button focused with the keyboard keeps Enter and Space for itself
      if ((k === 'Enter' || k === ' ') && t && t !== document.body && t.matches && t.matches(':focus-visible')) return;
      const lk = k.toLowerCase();
      const handled = () => { ev.preventDefault(); };
      if (k === '?') { handled(); openHelp(); return; }
      if (k === 'Escape') {
        if (pinMode()) { handled(); setPinMode(false); } else if (!copyPop.hidden) { handled(); copyPop.hidden = true; }
        return;
      }
      if (k === 'ArrowLeft' || k === 'ArrowRight' || k === 'ArrowUp' || k === 'ArrowDown') {
        if (inst.onKey(ev, lk)) { handled(); return; }
        if (k === 'ArrowLeft') { handled(); step(-1); } else if (k === 'ArrowRight') { handled(); step(1); }
        return;
      }
      if (k === 'PageUp') { handled(); step(-1); return; }
      if (k === 'PageDown') { handled(); step(1); return; }
      if (k === 'Home') { handled(); go(0); return; }
      if (k === 'End') { handled(); go(total - 1); return; }
      if (lk === 'p') { handled(); if (!boxes.size) say('Nothing to pin on this card', 1800); else setPinMode(!pinMode()); return; }
      if (lk === 'z' || k === 'Enter') { handled(); ctx.zoom(); return; }
      if (k === ' ') { handled(); const s = inst.syncs; if (s.length) { const want = !s[0].want; s.forEach((x) => (want ? x.play() : x.pause())); } return; }
      if (k === ',' || k === '.') { if (inst.syncs[0]) inst.syncs[0].step(k === '.' ? 1 : -1); return; }
      if (lk === 'f') { handled(); toggleFs(); return; }
      if (lk === 'i') { if (card().more) { handled(); openMore(); } return; }
      if (lk === 'n' && !inst.keys.n) { handled(); noteIn.focus(); return; }
      if (inst.onKey(ev, lk)) handled();
    });

    const mq = window.matchMedia('(max-width: 700px)');
    mq.addEventListener('change', () => go(cur, true));

    /* ---------- start ---------- */
    function fromHash() {
      const h = decodeURIComponent(location.hash.replace(/^#/, ''));
      let i = cards.findIndex((c) => c.id === h);
      if (i < 0) { const m = /^c?(\d+)$/.exec(h); if (m) i = Number(m[1]) - 1; }
      return i >= 0 && i < total ? i : 0;
    }
    window.addEventListener('hashchange', () => { const i = fromHash(); if (i !== cur) go(i, true); });
    go(fromHash(), true);
  }

  fetch('./review.json', { cache: 'no-store' })
    .then((r) => { if (!r.ok) throw new Error(`review.json: HTTP ${r.status}`); return r.json(); })
    .then((raw) => {
      const n = L.normalize(raw);
      if (!n.ok) throw new Error(n.error);
      if (!n.review.cards.length) throw new Error('this review has no cards');
      build(n.review);
    })
    .catch((e) => fatal(`Could not load this review. ${e.message}`));
})(window.DR = window.DR || {});
