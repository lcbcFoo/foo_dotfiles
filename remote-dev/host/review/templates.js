/* devreview page, the six card templates. Each is function(ctx, card) -> instance:
     { el, syncs[], boxes[], hints, update(), onKey(ev,key)->bool, zoomSpec()->spec|null, destroy(), tlabel(target) }
   ctx (see review.js) gives state access (csOf), changed(), pins, zoom, drawer, pin mode. All text is set with
   textContent; only markdown goes through DOM.md (DOMPurify). */
(function (DR) {
  'use strict';
  const { el, icon, md } = DR.dom;
  const { Sync, videoBar } = DR.media;
  const L = window.DRLogic;

  /* ---------- shared bits ---------- */

  function base(ctx, card) {
    const inst = {
      el: null, syncs: [], boxes: [], cleanups: [], hints: [], keys: {},
      update() {}, onKey() { return false; }, zoomSpec() { return null; }, tlabel: (t) => t,
      destroy() {
        for (const b of inst.boxes) b.destroy();
        for (const s of inst.syncs) s.destroy();
        for (const f of inst.cleanups) f();
        inst.boxes = []; inst.syncs = []; inst.cleanups = [];
      },
    };
    inst.cs = () => ctx.csOf(card);
    return inst;
  }
  function mk(ctx, inst, m, o) {
    const b = DR.media.box(m, Object.assign({ ctx }, o));
    inst.boxes.push(b);
    return b;
  }
  /* live embeds swallow clicks, so inside a selectable tile a shield catches them */
  const shielded = (m) => !!(m && m.kind === 'live');
  const letter = (i) => String.fromCharCode(65 + i);
  const tip = (text, dir) => el('span', { class: `i${dir ? ` ${dir}` : ''}`, 'data-note': text, tabindex: '0', role: 'img', 'aria-label': text, text: 'i' });
  const star = () => el('span', { class: 'star', title: 'recommended', text: '★' });
  const kbd = (t) => el('kbd', { text: String(t) });
  const check = () => el('span', { class: 'chk' }, icon('check'));
  const mediaAr = (m) => {
    if (!m) return 0;
    if (m.w > 0 && m.h > 0) return m.w / m.h;
    return m.kind === 'live' ? 1.6 : 1.7778;
  };

  /* compact list of pins: used under a card (and in the stage side column) */
  function pinChips(ctx, card, tlabel, onGo) {
    const cs = ctx.csOf(card);
    const wrap = el('div', { class: 'pinlist' });
    cs.pins.forEach((p, i) => {
      wrap.append(el('span', { class: 'pchip', title: p.n || '' },
        el('b', { class: 'pin static', text: String(i + 1) }),
        el('span', { class: 'pw', text: tlabel(p.t) }),
        p.s != null ? el('i', { text: L.fmtTime(p.s) }) : null,
        el('button', { type: 'button', class: 'pt', text: p.n || '(no note)', title: 'Go to this pin', onclick: () => onGo && onGo(p) }),
        el('button', { type: 'button', class: 'px', 'aria-label': `Delete pin ${i + 1}`, title: 'Delete pin', text: '×', onclick: () => ctx.deletePin(i) })));
    });
    return wrap;
  }

  /* ---------- pick ---------- */

  function pickT(ctx, card) {
    const inst = base(ctx, card);
    const opts = card.options;
    const n = opts.length;
    const group = new Sync();
    inst.syncs.push(group);
    let focus = Math.max(0, opts.findIndex((o) => o.id === inst.cs().pick));
    const root = el('div', { class: `t-pick n${n}` });
    root.style.setProperty('--cols', String(n <= 4 ? n : 3));
    const choose = (id, toggle) => { const cs = inst.cs(); cs.pick = toggle && cs.pick === id ? '' : id; ctx.changed(); };
    const tiles = opts.map((o, i) => {
      const b = o.media ? mk(ctx, inst, o.media, { target: o.id, group, alt: o.label, shield: shielded(o.media) }) : null;
      const zoomB = b ? el('button', { class: 'zbtn', type: 'button', title: 'Zoom (Z)', 'aria-label': `Zoom ${o.label}`, onclick: (ev) => { ev.stopPropagation(); focus = i; ctx.zoom(); } }, icon('expand')) : null;
      const tile = el('div', { class: 'tile', role: 'radio', tabindex: '0', 'aria-checked': 'false', 'aria-label': o.label,
        onclick: () => { focus = i; choose(o.id, true); },
        onkeydown: (ev) => { if (ev.key === ' ' || ev.key === 'Enter') { ev.preventDefault(); choose(o.id, true); } },
        onmouseenter: () => { focus = i; } },
      b ? b.el : el('div', { class: 'tile-text' }, el('b', { text: o.tradeoff || o.label })),
      zoomB,
      el('div', { class: 'tile-lab' },
        el('span', { class: 'ck' }, icon('check')),
        el('span', { class: 'l', text: o.label }),
        card.recommend === o.id ? star() : null,
        o.tradeoff && b ? tip(o.tradeoff, 'up') : null,
        i < 9 ? kbd(i + 1) : null));
      return tile;
    });
    root.append(...tiles);
    inst.el = root;
    inst.hints = [['1-9', 'pick'], ['Z', 'zoom'], ['P', 'pin'], ['Space', 'play']];
    inst.update = () => {
      const cur = inst.cs().pick;
      tiles.forEach((t, i) => { const on = opts[i].id === cur; t.classList.toggle('on', on); t.setAttribute('aria-checked', String(on)); });
    };
    inst.onKey = (ev, k) => {
      if (/^[1-9]$/.test(k) && Number(k) <= n) { focus = Number(k) - 1; choose(opts[focus].id, false); return true; }
      return false;
    };
    inst.zoomSpec = () => ({
      cols: opts.map((o, i) => ({ id: o.id, label: o.label, star: card.recommend === o.id, num: i + 1, media: [o.media || null] })),
      rows: [{ id: '', label: '' }], col: focus, row: 0,
      targetOf: (c) => opts[c].id,
      selected: () => opts.findIndex((o) => o.id === inst.cs().pick),
      pick: (c) => { choose(opts[c].id, false); },
      onMove: (c) => { focus = c; },
    });
    inst.tlabel = (t) => { const o = opts.find((x) => x.id === t); return o ? o.label : t; };
    inst.update();
    return inst;
  }

  /* ---------- compare: views are rows, variants are columns, a dimmed baseline column ---------- */

  function compareT(ctx, card) {
    const inst = base(ctx, card);
    const mobile = DR.dom.mobile();
    const views = card.views, nv = views.length;
    const group = new Sync();
    inst.syncs.push(group);
    const cols = [];
    if (card.baseline) cols.push({ base: true, id: '', label: card.baseline.label || 'now', cells: card.baseline.cells || [] });
    card.variants.forEach((v, i) => cols.push({ id: v.id, label: v.label, cells: v.cells || [], num: i + 1, letter: letter(i) }));
    const vcols = cols.filter((c) => !c.base);
    let focus = { c: Math.max(0, cols.findIndex((c) => c.id === inst.cs().pick)), r: 0 };
    if (focus.c < 0) focus.c = cols.findIndex((c) => !c.base);
    const choose = (id, toggle) => { const cs = inst.cs(); cs.pick = toggle && cs.pick === id ? '' : id; ctx.changed(); };

    const cellEls = [];     // [{col, el}]
    function cell(ci, ri) {
      const c = cols[ci], m = c.cells[ri] || null;
      const b = mk(ctx, inst, m, { target: c.base ? null : `${c.id}/${views[ri].id}`, group, alt: `${c.label} ${views[ri].label}`,
        shield: shielded(m) });
      const node = el('div', { class: `cell${c.base ? ' dim' : ''}` }, b.el);
      node.dataset.ci = String(ci);
      b.mbox.append(check());
      b.mbox.classList.toggle('portrait', mediaAr(m) < 0.8);
      node.addEventListener('mouseenter', () => { focus = { c: ci, r: ri }; });
      node.addEventListener('click', () => { focus = { c: ci, r: ri }; if (!c.base) choose(c.id, true); });
      const zb = el('button', { class: 'zbtn', type: 'button', title: 'Zoom (Z)', 'aria-label': 'Zoom', onclick: (ev) => { ev.stopPropagation(); focus = { c: ci, r: ri }; ctx.zoom(); } }, icon('expand'));
      node.append(zb);
      cellEls.push({ c, node });
      return node;
    }
    function head(c) {
      if (c.base) return el('div', { class: 'chead now' }, el('b', { text: c.label }), el('span', { class: 'tag', text: 'now' }));
      return el('div', { class: 'chead', 'data-ci': c.id },
        el('span', { class: 'ltr', text: c.letter }), el('span', { class: 'cl', text: c.label }),
        card.recommend === c.id ? star() : null);
    }
    const pickBtn = (c) => (c.base
      ? el('div', { class: 'nowp', text: '—' })
      : el('button', { class: 'pickb', type: 'button', 'data-id': c.id, onclick: () => choose(c.id, true) },
        el('span', { class: 'l' }, icon('check'), el('span', { text: c.label })), kbd(c.num)));

    const root = el('div', { class: `t-compare${mobile ? ' mob' : ''}` });
    let grid = null;
    if (!mobile) {
      grid = el('div', { class: 'cmp-grid' });
      grid.style.setProperty('--k', String(cols.length));
      grid.append(el('div'), ...cols.map(head));
      views.forEach((v, ri) => {
        grid.append(el('div', { class: 'side', text: v.label }), ...cols.map((c, ci) => cell(ci, ri)));
      });
      grid.append(el('div'), ...cols.map(pickBtn));
      root.append(grid);
      const rowAr = (ri) => { for (const c of cols) { const a = mediaAr(c.cells[ri]); if (a) return a; } return 1.6; };
      const layout = () => {
        const W = grid.clientWidth, H = grid.clientHeight;
        if (!W || !H) return;
        const K = cols.length, gap = 14;
        const cw = (W - 22 - gap * K) / K;
        const avail = H - 34 - 46 - gap * (nv + 1);
        const nat = views.map((v, ri) => cw / rowAr(ri));
        let hs = nat.slice();
        if (nat.reduce((a, b) => a + b, 0) > avail) {          // water-fill: tall rows give way first
          let lo = 40, hi = Math.max(...nat);
          for (let i = 0; i < 30; i++) {
            const mid = (lo + hi) / 2;
            if (nat.reduce((a, b) => a + Math.min(b, mid), 0) > avail) hi = mid; else lo = mid;
          }
          hs = nat.map((x) => Math.min(x, lo));
        }
        grid.style.setProperty('--rows', hs.map((h) => `${Math.max(40, Math.floor(h))}px`).join(' '));
      };
      const ro = new ResizeObserver(layout);
      ro.observe(grid);
      inst.cleanups.push(() => ro.disconnect());
    } else {
      const top = el('div', { class: 'mob-pick' }, ...vcols.map(pickBtn));
      root.append(top);
      views.forEach((v, ri) => {
        const g = el('div', { class: 'mob-grid' });
        cols.forEach((c, ci) => g.append(el('div', { class: 'mob-c' }, el('div', { class: `mob-h${c.base ? ' now' : ''}`, text: c.base ? `${c.label} (now)` : `${c.letter} · ${c.label}` }), cell(ci, ri))));
        root.append(el('h3', { class: 'mob-view', text: v.label }), g);
      });
    }
    inst.el = root;
    inst.hints = [['1-9', 'pick'], ['Z', 'zoom hovered'], ['P', 'pin'], ['Space', 'play']];
    inst.update = () => {
      const cur = inst.cs().pick;
      for (const x of cellEls) x.node.classList.toggle('sel', !x.c.base && x.c.id === cur);
      root.querySelectorAll('.chead[data-ci]').forEach((h) => h.classList.toggle('sel', h.dataset.ci === cur));
      root.querySelectorAll('.pickb').forEach((b) => b.classList.toggle('on', b.dataset.id === cur));
    };
    inst.onKey = (ev, k) => {
      if (/^[1-9]$/.test(k) && Number(k) <= vcols.length) { choose(vcols[Number(k) - 1].id, false); return true; }
      return false;
    };
    inst.zoomSpec = () => ({
      cols: cols.map((c) => ({ id: c.id, label: c.label, dim: !!c.base, num: c.num, star: card.recommend === c.id, media: views.map((v, ri) => c.cells[ri] || null) })),
      rows: views.map((v) => ({ id: v.id, label: v.label })), col: Math.max(0, focus.c), row: focus.r,
      targetOf: (c, r) => (cols[c].base ? null : `${cols[c].id}/${views[r].id}`),
      selected: () => cols.findIndex((c) => c.id === inst.cs().pick && !c.base),
      pick: (c) => { if (!cols[c].base) choose(cols[c].id, false); },
      onMove: (c, r) => { focus = { c, r }; },
    });
    inst.tlabel = (t) => {
      const [v, w] = t.split('/');
      const c = card.variants.find((x) => x.id === v), vw = views.find((x) => x.id === w);
      return `${c ? c.label : v}${vw && views.length > 1 ? ` · ${vw.label}` : ''}`;
    };
    inst.update();
    return inst;
  }

  /* ---------- stage: one big player for variant x scenario ---------- */

  function stageT(ctx, card) {
    const inst = base(ctx, card);
    const mobile = DR.dom.mobile();
    const vars = card.variants, scs = card.scenarios;
    const multi = vars.length > 1;
    const cs0 = inst.cs();
    let vi = Math.max(0, vars.findIndex((v) => v.id === (cs0.pick || card.recommend)));
    let si = 0;
    let group = null, main = null, vbar = null;
    let thumbBoxes = [];

    const player = el('div', { class: 'stg-player' });
    const scrub = el('div', { class: 'stg-scrub' });
    const thumbs = el('div', { class: 'stg-th' });
    const pinsBox = el('div', { class: 'stg-pins' });
    const seg = el('div', { class: 'seg', role: 'tablist' });
    const chips = el('div', { class: 'chips' });
    const side = el('div', { class: 'stg-side' });

    const targetOf = (v, s) => `${vars[v].id}/${scs[s].id}`;
    const choose = (id) => { inst.cs().pick = id; ctx.changed(); };
    const mark = (sid, val, toggle) => { const cs = inst.cs(); cs.sc[sid] = toggle && cs.sc[sid] === val ? undefined : val; if (!cs.sc[sid]) delete cs.sc[sid]; ctx.changed(); };

    function teardown() {
      if (vbar) { vbar.destroy(); vbar = null; }
      for (const b of inst.boxes) b.destroy();
      inst.boxes = [];
      if (group) { group.destroy(); inst.syncs = []; group = null; }
    }
    function show(keep) {
      const carry = keep === undefined && group && main && main.video ? { t: group.time, playing: group.want } : keep;
      teardown();
      group = new Sync();
      inst.syncs = [group];
      const m = vars[vi].cells[si] || null;
      main = mk(ctx, inst, m, { target: targetOf(vi, si), group, master: true, resume: carry && m && m.kind === 'video' ? carry : null, alt: vars[vi].label });
      main.mbox.classList.toggle('portrait', mediaAr(m) < 0.8);
      player.replaceChildren(main.el);
      const tools = el('div', { class: 'tr' });
      if (main.reload) tools.append(el('button', { class: 'ib', type: 'button', title: 'Reload', 'aria-label': 'Reload', onclick: () => main.reload() }, icon('reload')));
      tools.append(el('button', { class: 'ib', type: 'button', title: 'Zoom (Z)', 'aria-label': 'Zoom', onclick: () => ctx.zoom() }, icon('expand')));
      player.append(tools);
      scrub.replaceChildren();
      scrub.classList.toggle('none', !main.video);
      if (main.video) {
        vbar = videoBar(group, {
          pins: () => ctx.pinsFor(targetOf(vi, si)).filter((p) => p.pin.s != null).map((p) => ({ n: p.n, t: p.pin.s, note: p.pin.n })),
        });
        scrub.append(vbar.el);
      }
      thumbs.replaceChildren();
      thumbs.style.setProperty('--n', String(vars.length));
      vars.forEach((v, j) => {
        const tm = v.cells[si] || null;
        const lb = el('span', { class: 'lb' }, letter(j), card.recommend === v.id ? el('span', { class: 'star', text: '★' }) : null);
        let body, host;
        if (tm && tm.kind === 'live') { body = host = el('div', { class: 'th-live', text: 'LIVE' }); }
        else { const b = mk(ctx, inst, tm, { target: targetOf(j, si), group, tiny: true, alt: v.label }); body = b.el; host = b.mbox; }
        host.append(lb, check());
        if (host.classList.contains('th-live')) { const fl = DR.media.flags(tm); if (fl) host.append(fl); }
        thumbs.append(el('button', { type: 'button', class: `th${j === vi ? ' cur' : ''}`, 'data-j': String(j), onclick: () => { vi = j; show(); paint(); } }, body));
      });
      thumbs.classList.toggle('one', vars.length < 2);
      renderPinsList();
      paint();
    }
    function goto(p) {                       // jump to a pin's variant / scenario / moment
      const [vid, sid] = p.t.split('/');
      const a = vars.findIndex((v) => v.id === vid), b = scs.findIndex((s) => s.id === sid);
      if (a >= 0) vi = a;
      if (b >= 0) si = b;
      show(p.s != null ? { t: p.s, playing: false } : undefined);
    }
    function renderPinsList() {
      pinsBox.replaceChildren(pinChips(ctx, card, inst.tlabel, goto));
      pinsBox.classList.toggle('none', !inst.cs().pins.length);
    }
    inst.onPins = () => { if (vbar) vbar.update(); renderPinsList(); };

    /* tabs, chips, buttons */
    const tabs = vars.map((v, j) => el('button', { type: 'button', role: 'tab', class: 'tab', onclick: () => { vi = j; show(); } },
      el('span', { class: 'ck' }, icon('check')), `${letter(j)} · ${v.label}`, card.recommend === v.id ? star() : null));
    if (multi) seg.append(...tabs);
    const chipEls = scs.map((s, k) => el('button', { type: 'button', class: 'chip', onclick: () => { si = k; show(); } }, el('u'), s.label));
    chips.append(...chipEls);
    const pickBtns = vars.map((v, j) => el('button', { type: 'button', title: v.label, onclick: () => { choose(v.id); } }, letter(j)));
    const okB = el('button', { type: 'button', class: 'ok', onclick: () => mark(scs[si].id, 'ok', true) }, icon('check'), 'ok');
    const badB = el('button', { type: 'button', class: 'bad', onclick: () => mark(scs[si].id, 'wrong', true) }, icon('x'), 'wrong');
    side.append(thumbs, pinsBox,
      el('div', { class: 'stg-grp' },
        multi ? el('div', { class: 'gl', text: 'Pick' }) : null, multi ? el('div', { class: 'btns pickbtns' }, pickBtns) : null,
        el('div', { class: 'gl', text: scs.length > 1 ? 'Scenario' : 'Verdict' }), el('div', { class: 'btns' }, okB, badB)));

    function paint() {
      const cs = inst.cs();
      tabs.forEach((t, j) => { t.classList.toggle('on', j === vi); t.classList.toggle('picked', vars[j].id === cs.pick); t.setAttribute('aria-selected', String(j === vi)); });
      chipEls.forEach((c, k) => {
        c.classList.toggle('on', k === si);
        const u = c.querySelector('u'); u.className = cs.sc[scs[k].id] === 'ok' ? 'g' : cs.sc[scs[k].id] === 'wrong' ? 'b' : 'n';
      });
      pickBtns.forEach((b, j) => b.classList.toggle('on', vars[j].id === cs.pick));
      const cur = cs.sc[scs[si].id];
      okB.classList.toggle('on', cur === 'ok'); badB.classList.toggle('on', cur === 'wrong');
      thumbs.querySelectorAll('.th').forEach((t) => {
        const j = Number(t.dataset.j);
        t.classList.toggle('cur', j === vi); t.classList.toggle('sel', vars[j].id === cs.pick);
      });
    }

    const left = el('div', { class: 'stg-left' }, player, el('div', { class: 'stg-row' }, seg, chips), scrub);
    const root = el('div', { class: `t-stage${mobile ? ' mob' : ''}` }, left, side);
    inst.el = root;
    inst.hints = [multi ? ['1-9', 'variant'] : null, scs.length > 1 ? ['↑ ↓', 'scenario'] : null, ['Y', 'ok'], ['W', 'wrong'], ['Space', 'play'], [', .', 'frame'], ['P', 'pin'], ['Z', 'zoom']].filter(Boolean);
    inst.update = () => paint();
    inst.onKey = (ev, k) => {
      if (/^[1-9]$/.test(k) && multi && Number(k) <= vars.length) { vi = Number(k) - 1; choose(vars[vi].id); show(); return true; }
      if (k === 'arrowup' || k === 'arrowdown') {
        if (scs.length < 2) return true;
        si = (si + (k === 'arrowdown' ? 1 : scs.length - 1)) % scs.length; show(); return true;
      }
      if (k === 'y' || k === 'w' || k === 'x') {
        mark(scs[si].id, k === 'y' ? 'ok' : 'wrong', false);
        if (si < scs.length - 1) { si++; show(); }
        return true;
      }
      return false;
    };
    inst.zoomSpec = () => ({
      cols: vars.map((v, j) => ({ id: v.id, label: v.label, star: card.recommend === v.id, num: j + 1, media: scs.map((s, k) => v.cells[k] || null) })),
      rows: scs.map((s) => ({ id: s.id, label: s.label })), col: vi, row: si,
      targetOf: (c, r) => targetOf(c, r),
      selected: () => vars.findIndex((v) => v.id === inst.cs().pick),
      pick: multi ? (c) => choose(vars[c].id) : null,
      onMove: (c, r) => { vi = c; si = r; },
      onClose: () => show({ t: 0, playing: true }),
    });
    inst.tlabel = (t) => {
      const [v, w] = t.split('/');
      const j = vars.findIndex((x) => x.id === v), s = scs.find((x) => x.id === w);
      return `${j >= 0 ? letter(j) : v}${s && scs.length > 1 ? ` · ${s.label}` : ''}`;
    };
    show({ t: 0, playing: true });
    return inst;
  }

  /* ---------- triage: a paged grid of screens, ok / wrong each ---------- */

  function triageT(ctx, card) {
    const inst = base(ctx, card);
    const mobile = DR.dom.mobile();
    const items = card.items, n = items.length;
    let PAGE = 8;                      // screens per page: as many as keep each one large enough to judge
    let f = 0, page = 0, cols = 1;
    const CHROME = 24 + 38 + 8 + 16 + 8 + 12;
    const avgAr = () => { const a = items.map((it) => mediaAr(it.media) || 1); return a.reduce((x, y) => x + y, 0) / a.length; };
    function bestGrid(np, W, H, a) {
      let best = null;
      for (let r = 1; r <= np; r++) {
        const c = Math.ceil(np / r), gap = 12;
        const cellW = (W - gap * (c - 1)) / c, cellH = (H - gap * (r - 1)) / r;
        const tw = Math.min(cellW - 16, (cellH - CHROME + 12) * a);
        if (tw > 0 && (!best || tw > best.tw)) best = { r, c, tw, cellW, cellH };
      }
      return best;
    }
    function pageSize(W, H) {
      if (mobile) return n;
      const a = avgAr(), need = a < 0.8 ? 215 : 260;
      for (let p = Math.min(8, n); p > 1; p--) { const b = bestGrid(p, W, H, a); if (b && b.tw >= need) return p; }
      return 1;
    }
    const open = new Set();
    const itemSt = (id) => inst.cs().it[id] || { v: '', n: '' };
    const setSt = (id, patch) => {
      const cs = inst.cs();
      const cur = Object.assign({ v: '', n: '' }, cs.it[id], patch);
      if (!cur.v && !cur.n) delete cs.it[id]; else cs.it[id] = cur;
      ctx.changed();
    };
    inst.keys.n = true;

    const progText = el('span', { class: 'ptxt' });
    const segs = el('div', { class: 'segs' });
    items.forEach((it, i) => segs.append(el('i', { title: it.label, onclick: () => { focusItem(i); } })));
    const pager = el('span', { class: 'pg' });
    const prog = el('div', { class: 'tri-prog' }, progText, segs, pager);
    const grid = el('div', { class: 'tri-grid' });
    const root = el('div', { class: `t-triage${mobile ? ' mob' : ''}` }, prog, grid);
    inst.el = root;

    let cards = [];                       // current page's card nodes
    let pageItems = [];
    function render() {
      for (const b of inst.boxes) b.destroy();
      inst.boxes = [];
      for (const s of inst.syncs) s.destroy();
      const group = new Sync();
      inst.syncs = [group];
      const from = mobile ? 0 : page * PAGE;
      pageItems = items.slice(from, mobile ? n : from + PAGE);   // PAGE is set by layout()
      cards = pageItems.map((it, k) => {
        const idx = from + k;
        const b = mk(ctx, inst, it.media, { target: it.id, group, alt: it.label, shield: shielded(it.media) });
        b.mbox.classList.toggle('portrait', mediaAr(it.media) < 0.8);
        const thumb = el('div', { class: 'tc-thumb', onclick: () => { focusItem(idx); ctx.zoom(); } }, b.el);
        const stEl = el('span', { class: 'st' });
        const ok = el('button', { type: 'button', class: 'ok', title: 'ok (Y)', 'aria-label': `${it.label} ok`, onclick: () => { f = idx; const s = itemSt(it.id); setSt(it.id, { v: s.v === 'ok' ? '' : 'ok' }); } }, icon('check'));
        const bad = el('button', { type: 'button', class: 'bad', title: 'wrong (N)', 'aria-label': `${it.label} wrong`, onclick: () => { f = idx; const s = itemSt(it.id); setSt(it.id, { v: s.v === 'wrong' ? '' : 'wrong' }); } }, icon('x'));
        const pinB = el('button', { type: 'button', class: 'pb', title: 'Drop a pin (then click the screen)', onclick: () => { focusItem(idx); ctx.setPinMode(true); } }, icon('pin'), el('b', { class: 'cnt' }));
        const noteB = el('button', { type: 'button', class: 'nb', title: 'Note (E)', 'aria-label': 'Note', onclick: () => { focusItem(idx); openNote(idx); } }, icon('edit'));
        const noteIn = el('input', { class: 'tc-note', type: 'text', maxlength: '200', placeholder: 'note, Enter to keep', autocomplete: 'off', 'aria-label': `Note for ${it.label}` });
        noteIn.value = itemSt(it.id).n;
        noteIn.addEventListener('input', () => setStQuiet(it.id, noteIn.value));
        noteIn.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); noteIn.blur(); } });
        noteIn.addEventListener('blur', () => { if (!noteIn.value) open.delete(it.id); paint(); });
        const node = el('article', { class: 'tc', 'data-i': String(idx), onmousedown: () => { f = idx; paint(); } },
          el('div', { class: 'tc-top' }, k < 9 ? kbd(k + 1) : null, el('h3', { text: it.label }), stEl),
          thumb, noteIn, el('div', { class: 'tc-ctl' }, ok, bad, pinB, noteB));
        node._r = { it, idx, stEl, noteIn, pinB, noteB };
        return node;
      });
      grid.replaceChildren(...cards);
      layout();
      paint();
    }
    function setStQuiet(id, text) {           // typing in the note: save without re-rendering the input
      const cs = inst.cs();
      const cur = Object.assign({ v: '', n: '' }, cs.it[id], { n: text });
      if (!cur.v && !cur.n) delete cs.it[id]; else cs.it[id] = cur;
      ctx.save(); ctx.refresh();
    }
    function openNote(idx) {
      open.add(items[idx].id);
      paint();
      const node = cards.find((c) => c._r.idx === idx);
      if (node) node._r.noteIn.focus();
    }
    function layout() {
      if (mobile) return;
      const W = grid.clientWidth - 40, H = grid.clientHeight - 14;
      if (W <= 0 || H <= 0) return;
      const p = pageSize(W, H);
      if (p !== PAGE) { PAGE = p; page = Math.floor(f / PAGE); render(); return; }
      if (!pageItems.length) return;
      const best = bestGrid(pageItems.length, W, H, avgAr());
      if (!best) return;
      cols = best.c;
      const cardW = Math.min(best.cellW, Math.max(best.tw + 16, 156));
      const cardH = Math.min(best.cellH, best.tw / avgAr() + CHROME - 12);
      grid.style.gridTemplateColumns = `repeat(${best.c}, ${Math.floor(cardW)}px)`;
      grid.style.gridTemplateRows = `repeat(${best.r}, ${Math.floor(cardH)}px)`;
    }
    function focusItem(i) {
      f = Math.max(0, Math.min(n - 1, i));
      const p = Math.floor(f / PAGE);
      if (!mobile && p !== page) { page = p; render(); } else paint();
    }
    function paint() {
      const cs = inst.cs();
      const done = items.filter((it) => cs.it[it.id] && cs.it[it.id].v).length;
      progText.replaceChildren(el('b', { text: `${done}/${n}` }), ' reviewed');
      segs.style.setProperty('--n', String(n));
      [...segs.children].forEach((s, i) => {
        const v = (cs.it[items[i].id] || {}).v;
        s.className = `${v === 'ok' ? 'ok' : v === 'wrong' ? 'bad' : 'todo'}${i === f ? ' focus' : ''}`;
      });
      const pages = mobile ? 1 : Math.ceil(n / PAGE);
      pager.textContent = !mobile && pages > 1 ? `page ${page + 1}/${pages}` : '';
      for (const c of cards) {
        const { it, idx, stEl, noteIn, pinB, noteB } = c._r;
        const st = cs.it[it.id] || { v: '', n: '' };
        c.className = `tc ${st.v === 'ok' ? 'ok' : st.v === 'wrong' ? 'bad' : 'todo'}${idx === f ? ' focus' : ''}${open.has(it.id) ? ' noting' : ''}`;
        stEl.textContent = st.v === 'ok' ? 'ok' : st.v === 'wrong' ? 'wrong' : 'todo';
        c.querySelector('.ok').classList.toggle('on', st.v === 'ok');
        c.querySelector('.bad').classList.toggle('on', st.v === 'wrong');
        const pc = cs.pins.filter((p) => p.t === it.id).length;
        const cnt = pinB.querySelector('.cnt'); cnt.textContent = pc ? String(pc) : ''; cnt.hidden = !pc;
        noteB.classList.toggle('has', !!st.n);
        if (document.activeElement !== noteIn) noteIn.value = st.n;
      }
    }
    inst.update = () => paint();
    inst.hints = [['← → ↑ ↓', 'move'], ['Y', 'ok'], ['N', 'wrong'], ['E', 'note'], ['P', 'pin'], ['Z', 'zoom']];
    inst.onKey = (ev, k) => {
      if (k === 'arrowleft') { if (f > 0) { focusItem(f - 1); return true; } return false; }
      if (k === 'arrowright') { if (f < n - 1) { focusItem(f + 1); return true; } return false; }
      if (k === 'arrowup') { if (f - cols >= 0) focusItem(f - cols); return true; }
      if (k === 'arrowdown') { if (f + cols < n) focusItem(f + cols); return true; }
      if (k === 'y' || k === 'n' || k === 'w' || k === 'x') {
        setSt(items[f].id, { v: k === 'y' ? 'ok' : 'wrong' });
        if (!ctx.zoomOpen() && f < n - 1) focusItem(f + 1);
        return true;
      }
      if (k === 'e') { openNote(f); return true; }
      if (/^[1-9]$/.test(k)) { const i = (mobile ? 0 : page * PAGE) + Number(k) - 1; if (i < n) focusItem(i); return true; }
      return false;
    };
    inst.zoomSpec = () => ({
      cols: items.map((it, i) => ({ id: it.id, label: it.label, num: i < 9 ? i + 1 : 0, media: [it.media || null] })),
      rows: [{ id: '', label: '' }], col: f, row: 0, pick: null,
      targetOf: (c) => items[c].id, selected: () => -1,
      status: (c) => { const v = (itemSt(items[c].id)).v; return v ? { text: v, cls: v === 'ok' ? 'ok' : 'bad' } : { text: 'todo', cls: '' }; },
      onMove: (c) => { f = c; },
      onKey: (ev, k) => (k === 'y' || k === 'n' || k === 'w' || k === 'x') && inst.onKey(ev, k),
      onClose: () => focusItem(f),
    });
    inst.tlabel = (t) => { const it = items.find((x) => x.id === t); return it ? it.label : t; };
    const ro = new ResizeObserver(() => layout());
    ro.observe(grid);
    inst.cleanups.push(() => ro.disconnect());
    render();
    return inst;
  }

  /* ---------- approve ---------- */

  function approveT(ctx, card) {
    const inst = base(ctx, card);
    const open = new Set();
    const rows = card.points.map((p, i) => {
      const input = el('input', { class: 'pnote', type: 'text', maxlength: '300', placeholder: 'what to change', autocomplete: 'off', 'aria-label': `Note for point ${i + 1}` });
      input.addEventListener('input', () => { const cs = inst.cs(); if (input.value) cs.pt[p.id] = input.value; else delete cs.pt[p.id]; ctx.save(); ctx.refresh(); paint(); });
      input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); input.blur(); } });
      input.addEventListener('blur', () => { if (!input.value) open.delete(p.id); paint(); });
      const eb = el('button', { type: 'button', class: 'eb', title: 'Add a note to this point', 'aria-label': `Note for point ${i + 1}`,
        onclick: () => { if (open.has(p.id) && !input.value) open.delete(p.id); else open.add(p.id); paint(); if (open.has(p.id)) input.focus(); } }, icon('edit'));
      return { p, input, eb, li: el('li', { class: 'pnt' }, el('span', { class: 'pn', text: String(i + 1) }), el('span', { class: 'ptx', text: p.text }), eb, input) };
    });
    const ol = el('ol', { class: 'points' }, rows.map((r) => r.li));
    const ctxRow = el('div', { class: 'ctxrow' });
    let files = null;
    if (card.diff && card.diff.text != null) {
      files = L.parseDiff(card.diff.text);
      const add = files.reduce((a, f) => a + f.add, 0), del = files.reduce((a, f) => a + f.del, 0);
      ctxRow.append(el('button', { type: 'button', class: 'cbtn', onclick: openDiff },
        icon('file'), el('span', { text: `${files.length} file${files.length === 1 ? '' : 's'}` }), el('b', { class: 'add', text: `+${add}` }), el('b', { class: 'del', text: `−${del}` }), kbd('D')));
    }
    if (card.doc && card.doc.text != null) {
      ctxRow.append(el('button', { type: 'button', class: 'cbtn', onclick: openDoc }, icon('file'), el('span', { text: card.doc.name || 'document' }), kbd('O')));
    }
    function openDiff() {
      const d = card.diff;
      const wrap = el('div', { class: 'diff' });
      const add = files.reduce((a, f) => a + f.add, 0), del = files.reduce((a, f) => a + f.del, 0);
      wrap.append(el('div', { class: 'diff-head' }, el('span', { text: `${files.length} file${files.length === 1 ? '' : 's'}` }),
        el('b', { class: 'add', text: `+${add}` }), el('b', { class: 'del', text: `−${del}` })));
      files.forEach((f, i) => {
        const pre = el('pre', { class: 'diff-body', tabindex: '0' });
        for (const l of f.lines) pre.append(el('span', { class: `ln ln-${l.k}`, text: l.t }));
        wrap.append(el('details', { class: 'file', open: i < 3 },
          el('summary', null, el('span', { class: 'fname', text: f.name }),
            el('span', { class: 'fstat' }, el('b', { class: 'add', text: `+${f.add}` }), ' ', el('b', { class: 'del', text: `−${f.del}` }))), pre));
      });
      if (d.truncated) wrap.append(el('p', { class: 'muted', text: 'Diff truncated: the rest is not shown here.' }));
      ctx.openDrawer(`git diff${d.args ? ` ${d.args}` : ''}`, wrap);
    }
    function openDoc() { ctx.openDrawer(card.doc.name || 'document', md(card.doc.text)); }

    const apB = el('button', { type: 'button', class: 'big ap', onclick: () => decide('approve') }, icon('check'), el('span', { text: 'Approve' }), kbd(1));
    const rvB = el('button', { type: 'button', class: 'big rv', onclick: () => decide('revise') }, icon('edit'), el('span', { text: 'Revise' }), kbd(2));
    const decide = (v, toggle) => { const cs = inst.cs(); cs.ap = toggle !== false && cs.ap === v ? '' : v; ctx.changed(); };
    const panel = el('div', { class: 'apv' }, ol, ctxRow.childNodes.length ? ctxRow : null, el('div', { class: 'decide' }, apB, rvB));
    inst.el = el('div', { class: 't-approve' }, panel);
    function paint() {
      const cs = inst.cs();
      rows.forEach((r) => {
        const has = !!cs.pt[r.p.id];
        r.li.classList.toggle('open', open.has(r.p.id) || has);
        r.eb.classList.toggle('has', has);
        if (document.activeElement !== r.input) r.input.value = cs.pt[r.p.id] || '';
      });
      apB.classList.toggle('on', cs.ap === 'approve'); rvB.classList.toggle('on', cs.ap === 'revise');
    }
    inst.update = paint;
    inst.hints = [['1', 'approve'], ['2', 'revise'], card.diff ? ['D', 'diff'] : null, card.doc ? ['O', 'doc'] : null].filter(Boolean);
    inst.onKey = (ev, k) => {
      if (k === '1') { decide('approve', false); return true; }
      if (k === '2') { decide('revise', false); return true; }
      if (k === 'd' && files) { openDiff(); return true; }
      if (k === 'o' && card.doc) { openDoc(); return true; }
      return false;
    };
    paint();
    return inst;
  }

  /* ---------- ask: compact rows ---------- */

  function askT(ctx, card) {
    const inst = base(ctx, card);
    const qs = card.questions;
    let fr = 0;
    const choose = (q, id, toggle) => {
      const cs = inst.cs();
      if (toggle && cs.aq[q.id] === id) delete cs.aq[q.id]; else cs.aq[q.id] = id;
      ctx.changed();
    };
    const rows = qs.map((q, qi) => {
      const chips = q.choices.map((c, ci) => el('button', { type: 'button', class: 'achip', 'data-id': c.id, onclick: () => { fr = qi; choose(q, c.id, true); } },
        el('span', { class: 'ck' }, icon('check')), el('span', { text: c.label }), q.recommend === c.id ? star() : null, ci < 9 ? kbd(ci + 1) : null));
      const row = el('div', { class: 'arow', role: 'radiogroup', 'aria-label': q.q, onmousedown: () => { fr = qi; paint(); } },
        el('span', { class: 'aq', text: q.q }), el('div', { class: 'achips' }, chips));
      return { q, row, chips };
    });
    inst.el = el('div', { class: 't-ask' }, el('div', { class: 'arows' }, rows.map((r) => r.row)));
    function paint() {
      const cs = inst.cs();
      rows.forEach((r, i) => {
        r.row.classList.toggle('focus', i === fr);
        r.row.classList.toggle('done', !!cs.aq[r.q.id]);
        r.chips.forEach((c) => c.classList.toggle('on', c.dataset.id === cs.aq[r.q.id]));
      });
    }
    inst.update = paint;
    inst.hints = [['↑ ↓', 'question'], ['1-9', 'choose']];
    inst.onKey = (ev, k) => {
      if (k === 'arrowup') { fr = Math.max(0, fr - 1); paint(); return true; }
      if (k === 'arrowdown') { fr = Math.min(qs.length - 1, fr + 1); paint(); return true; }
      if (/^[1-9]$/.test(k)) {
        const q = qs[fr], c = q.choices[Number(k) - 1];
        if (c) { choose(q, c.id, false); const nx = qs.findIndex((x, i) => i > fr && !inst.cs().aq[x.id]); if (nx >= 0) fr = nx; paint(); }
        return true;
      }
      return false;
    };
    paint();
    return inst;
  }

  function unknownT(ctx, card) {
    const inst = base(ctx, card);
    inst.el = el('div', { class: 't-unknown', text: `Unsupported card template: ${card.template}` });
    return inst;
  }

  DR.tpl = { pick: pickT, compare: compareT, stage: stageT, triage: triageT, approve: approveT, ask: askT, unknown: unknownT, pinChips };
})(window.DR = window.DR || {});
