/* devreview page, zoom view: the media fullscreen. Left/right flips between the sibling variants (or
   options, or items) at the same place and scale, so differences jump out; up/down switches view or
   scenario. Pins show and can be added here.

   spec = { cols:[{id,label,star,dim,media:[media per row]}], rows:[{id,label}], col, row, (cols: num = the number key)
            targetOf(col,row), selected():col|-1, pick(col)|null, onMove(col,row), onKey(ev,key), onClose() } */
(function (DR) {
  'use strict';
  const { el, icon } = DR.dom;
  const L = window.DRLogic;

  let cur = null;

  function open(ctx, spec) {
    if (cur) close();
    let col = Math.max(0, spec.col || 0), row = Math.max(0, spec.row || 0);
    let box = null, vbar = null;
    const nCols = spec.cols.length, nRows = spec.rows.length;

    const title = el('div', { class: 'z-title' });
    const count = el('span', { class: 'z-count' });
    const pickBtn = el('button', { class: 'z-btn pick', type: 'button' });
    const pinBtn = el('button', { class: 'z-btn pinb', type: 'button', title: 'Pin mode (P)' }, icon('pin'), el('span', { text: 'Pin' }));
    const fsBtn = el('button', { class: 'z-btn', type: 'button', title: 'Fullscreen (F)', 'aria-label': 'Fullscreen' }, icon('expand'));
    const closeBtn = el('button', { class: 'z-btn', type: 'button', title: 'Close (Esc)', 'aria-label': 'Close', text: '✕' });
    const bar = el('div', { class: 'z-bar' }, title, el('span', { class: 'z-sp' }), count, spec.pick ? pickBtn : null, pinBtn, fsBtn, closeBtn);
    const stage = el('div', { class: 'z-stage' });
    const rowsEl = el('div', { class: 'z-rows' });
    const pinsEl = el('div', { class: 'z-pins' });
    const barSlot = el('div', { class: 'z-vslot' });
    const hint = el('div', { class: 'z-hint' }, nCols > 1 ? '← → flip' : '', nRows > 1 ? ' · ↑ ↓ view' : '',
      spec.pick ? ' · 1-9 pick' : ' · 1-9 jump', ' · P pin · Space play · , . frame · F fullscreen · Z / Esc close');
    /* the cell's URL: a fixed row (reserved when any cell has one) so flipping never shifts the stage */
    const hasUrl = spec.cols.some((c) => c.media.some((m) => m && typeof m.url === 'string' && m.url));
    const urlEl = hasUrl ? el('div', { class: 'z-url' }) : null;
    const foot = el('div', { class: 'z-foot' }, rowsEl, pinsEl, barSlot, urlEl, hint);
    const prevB = nCols > 1 ? el('button', { class: 'z-nav l', type: 'button', 'aria-label': 'Previous', title: '←' }, icon('prev')) : null;
    const nextB = nCols > 1 ? el('button', { class: 'z-nav r', type: 'button', 'aria-label': 'Next', title: '→' }, icon('next')) : null;
    const root = el('div', { class: 'zoom', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Zoom' }, bar, stage, prevB, nextB, foot);
    document.body.append(root);
    document.body.classList.add('zooming');

    function pinList() {
      pinsEl.replaceChildren();
      const target = spec.targetOf(col, row);
      for (const { n, pin, i } of ctx.pinsFor(target)) {
        pinsEl.append(el('span', { class: 'pchip' },
          el('b', { class: 'pin static', text: String(n) }),
          pin.s != null ? el('i', { text: L.fmtTime(pin.s) }) : null,
          el('span', { class: 'pt', text: pin.n || '(no note)' }),
          el('button', { type: 'button', class: 'px', 'aria-label': `Delete pin ${n}`, title: 'Delete pin', text: '×', onclick: () => ctx.deletePin(i) })));
      }
    }
    function render(resume) {
      let carry = resume || null;
      if (box && box.group && !carry) carry = { t: box.group.time, playing: box.group.want };
      if (box) box.destroy();
      if (vbar) vbar.destroy();
      barSlot.replaceChildren(); vbar = null;
      const c = spec.cols[col];
      const m = c.media[row] || null;
      const target = spec.targetOf(col, row);
      box = DR.media.box(m, { ctx, target, alt: c.label, resume: carry && m && m.kind === 'video' ? carry : null, zoomed: true });
      stage.replaceChildren(box.el);
      if (box.group) {
        vbar = DR.media.videoBar(box.group, {
          pins: () => ctx.pinsFor(target).filter((p) => p.pin.s != null).map((p) => ({ n: p.n, t: p.pin.s, note: p.pin.n })),
        });
        barSlot.append(vbar.el);
      }
      const stat = spec.status ? spec.status(col) : null;
      title.replaceChildren(...[
        el('b', { text: c.label }),
        c.star ? el('span', { class: 'star', title: 'recommended', text: '★' }) : null,
        nRows > 1 ? el('span', { class: 'z-row', text: `· ${spec.rows[row].label}` }) : null,
        c.dim ? el('span', { class: 'z-dim', text: 'baseline' }) : null,
        stat ? el('span', { class: `z-st ${stat.cls}`, text: stat.text }) : null].filter(Boolean));
      count.textContent = nCols > 1 ? `${col + 1} / ${nCols}` : '';
      rowsEl.replaceChildren();
      if (nRows > 1) {
        spec.rows.forEach((r, i) => rowsEl.append(el('button', { type: 'button', class: `z-chip${i === row ? ' on' : ''}`, text: r.label,
          onclick: () => move(col, i) })));
      }
      if (spec.pick) {
        const sel = spec.selected() === col && !c.dim;
        pickBtn.classList.toggle('on', sel);
        pickBtn.replaceChildren(...[sel ? icon('check') : null, el('span', { text: sel ? 'Picked' : (c.dim ? 'baseline' : `Pick ${c.num}`) })].filter(Boolean));
        pickBtn.disabled = !!c.dim;
      }
      if (urlEl) {
        const u = m && typeof m.url === 'string' ? m.url.slice(0, 2000) : '';
        const cut = Math.max(0, u.length - 14);       // head shrinks with an ellipsis, tail stays: truncated in the middle
        urlEl.replaceChildren(...(u ? [el('span', { class: 'zu-h', text: u.slice(0, cut) }), el('span', { class: 'zu-t', text: u.slice(cut) })] : []));
        urlEl.title = u;
      }
      pinList();
    }
    function move(c, r) {
      col = (c + nCols) % nCols; row = (r + nRows) % nRows;
      if (spec.onMove) spec.onMove(col, row);
      render();
    }
    const offPins = ctx.onPins(() => { if (box) box.renderPins(); if (vbar) vbar.update(); pinList(); });

    prevB && prevB.addEventListener('click', () => move(col - 1, row));
    nextB && nextB.addEventListener('click', () => move(col + 1, row));
    pickBtn.addEventListener('click', () => { if (spec.pick) { spec.pick(col); render(); } });
    pinBtn.addEventListener('click', () => ctx.setPinMode(!document.body.classList.contains('pinmode')));
    fsBtn.addEventListener('click', toggleFs);
    closeBtn.addEventListener('click', close);
    function toggleFs() {
      try {
        if (document.fullscreenElement) document.exitFullscreen();
        else root.requestFullscreen();
      } catch (e) { /* not allowed here */ }
    }

    function onKey(ev) {
      const k = ev.key;
      if (k === 'Escape' || k === 'z' || k === 'Z' || k === 'Enter') { ev.preventDefault(); close(); return true; }
      if (k === 'ArrowLeft' || k === 'PageUp') { ev.preventDefault(); move(col - 1, row); return true; }
      if (k === 'ArrowRight' || k === 'PageDown') { ev.preventDefault(); move(col + 1, row); return true; }
      if (k === 'ArrowUp') { ev.preventDefault(); if (nRows > 1) move(col, row - 1); return true; }
      if (k === 'ArrowDown') { ev.preventDefault(); if (nRows > 1) move(col, row + 1); return true; }
      if (/^[1-9]$/.test(k)) {
        const i = spec.cols.findIndex((c) => c.num === Number(k));
        if (i >= 0) { if (spec.pick) spec.pick(i); move(i, row); }
        return true;
      }
      if (k === 'p' || k === 'P') { ctx.setPinMode(!document.body.classList.contains('pinmode')); return true; }
      if (k === ' ') { ev.preventDefault(); if (box && box.group) box.group.toggle(); return true; }
      if (k === ',' || k === '.') { if (box && box.group) box.group.step(k === '.' ? 1 : -1); return true; }
      if (k === 'f' || k === 'F') { toggleFs(); return true; }
      if (spec.onKey && spec.onKey(ev, k.toLowerCase())) { render(); return true; }
      return true;     // the zoom view swallows the rest
    }

    function close() {
      if (!cur) return;
      const c = cur; cur = null;
      offPins();
      if (box) box.destroy();
      if (vbar) vbar.destroy();
      if (document.fullscreenElement === root) { try { document.exitFullscreen(); } catch (e) { /* ignore */ } }
      root.remove();
      document.body.classList.remove('zooming');
      if (c.spec.onClose) c.spec.onClose(col, row);
    }

    cur = { spec, onKey, close, root, rerender: () => render() };
    if (spec.onMove) spec.onMove(col, row);
    render();
    closeBtn.focus({ preventScroll: true });
  }

  function close() { if (cur) cur.close(); }
  DR.zoom = {
    open, close,
    isOpen: () => !!cur,
    onKey: (ev) => (cur ? cur.onKey(ev) : false),
  };
})(window.DR = window.DR || {});
