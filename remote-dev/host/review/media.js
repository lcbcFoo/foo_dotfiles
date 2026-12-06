/* devreview page, media: image / video / live boxes, synced video groups, the video bar, pins.

   A box is `.mfit > .mbox`: .mfit fills whatever space it is given (a container) and .mbox is the media
   itself, fitted inside it by aspect ratio (so it behaves like object-fit: contain, and pin coordinates,
   which are percent of the media box, stay exact). */
(function (DR) {
  'use strict';
  const { el, icon } = DR.dom;
  const L = window.DRLogic;

  const SAFE_SRC = /^[A-Za-z0-9._-]+$/;                              // a file beside review.json, never a path or URL
  const LIVE_URL = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/;

  /* videos are read into a blob so seeking works even though devfiles does not serve byte ranges */
  const blobs = new Map();
  function videoURL(src) {
    if (!blobs.has(src)) {
      const p = fetch(src).then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.blob(); })
        .then((b) => URL.createObjectURL(b));
      blobs.set(src, p);
      p.catch(() => blobs.delete(src));
    }
    return blobs.get(src);
  }

  /* a recorded webm may report an infinite duration until it has been played through once */
  function whenDuration(v, fn) {
    if (isFinite(v.duration)) { fn(); return; }
    const onTU = () => { v.removeEventListener('timeupdate', onTU); v.currentTime = 0; fn(); };
    v.addEventListener('timeupdate', onTU);
    v.currentTime = 1e101;
  }

  /* Videos that must play in lockstep (compare, stage, zoom). The master is the clock. */
  class Sync {
    constructor() {
      this.vs = []; this.master = null; this.want = true; this.rate = 1; this.loop = true;
      this.startAt = null; this.dead = false; this.raf = 0;
      const tick = () => {
        if (this.dead) return;
        const m = this.master;
        if (m && m.readyState >= 2) {
          for (const v of this.vs) {
            if (v !== m && v.readyState >= 2 && Math.abs(v.currentTime - m.currentTime) > 0.15) v.currentTime = m.currentTime;
          }
        }
        this.raf = requestAnimationFrame(tick);
      };
      this.raf = requestAnimationFrame(tick);
    }

    add(v, master) {
      this.vs.push(v);
      if (master || !this.master) this.master = v;
      v.playbackRate = this.rate;
      v.loop = this.loop;
      v.addEventListener('loadedmetadata', () => {
        whenDuration(v, () => { if (this.startAt != null) v.currentTime = Math.min(this.startAt, v.duration || this.startAt); });
      });
      v.addEventListener('canplay', () => { if (this.want && v.paused) v.play().catch(() => {}); });
    }

    get time() { return this.master ? this.master.currentTime : 0; }
    get duration() { return this.master && isFinite(this.master.duration) ? this.master.duration : 0; }
    play() { this.want = true; for (const v of this.vs) v.play().catch(() => {}); }
    pause() { this.want = false; for (const v of this.vs) v.pause(); }
    toggle() { if (this.want) this.pause(); else this.play(); }
    seek(t) {
      const d = this.duration;
      for (const v of this.vs) { try { v.currentTime = Math.max(0, d ? Math.min(t, d) : t); } catch (e) { /* not ready */ } }
    }
    step(dir) { this.pause(); this.seek(this.time + dir / 30); }
    setRate(r) { this.rate = r; for (const v of this.vs) v.playbackRate = r; }
    setLoop(b) { this.loop = b; for (const v of this.vs) v.loop = b; }
    destroy() {
      this.dead = true;
      cancelAnimationFrame(this.raf);
      for (const v of this.vs) { try { v.pause(); v.removeAttribute('src'); v.load(); } catch (e) { /* gone */ } }
      this.vs = [];
    }
  }

  function makeVideo(src) {
    const v = el('video', { playsinline: true, preload: 'auto', 'aria-label': 'video' });
    v.muted = true; v.loop = true;
    videoURL(src).then((u) => { v.src = u; }, () => { v.src = src; });
    return v;
  }

  /* ---------- pins ---------- */

  /* Ask for the pin's short note next to where it was dropped. done(note | null for cancel). */
  function askNote(b, x, y, done) {
    const r = b.mbox.getBoundingClientRect();
    const px = r.left + (r.width * x) / 100;
    const py = r.top + (r.height * y) / 100;
    const dot = el('span', { class: 'pin ghost', text: '·' });
    dot.style.left = `${x}%`; dot.style.top = `${y}%`;
    b.pinsEl.append(dot);
    const input = el('input', { class: 'pinask-in', type: 'text', maxlength: '120', autocomplete: 'off',
      placeholder: 'short note, Enter to save', 'aria-label': 'Pin note' });
    const pop = el('div', { class: 'pinask' }, input, el('span', { class: 'pinask-h', text: 'Enter save · Esc cancel' }));
    document.body.append(pop);
    const w = 280;
    pop.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, px - 24))}px`;
    pop.style.top = `${py + 62 > window.innerHeight ? Math.max(8, py - 62) : py + 16}px`;
    let finished = false;
    const finish = (ok) => {
      if (finished) return;
      finished = true;
      pop.remove(); dot.remove();
      done(ok ? input.value.trim() : null);
    };
    input.addEventListener('keydown', (ev) => {
      ev.stopPropagation();
      if (ev.key === 'Enter') { ev.preventDefault(); finish(true); }
      else if (ev.key === 'Escape') { ev.preventDefault(); finish(false); }
    });
    input.addEventListener('blur', () => setTimeout(() => finish(!!input.value.trim()), 0));
    input.focus();
  }

  /* ---------- evidence flags: ⚠ page errors, "experiment" (css preview) ----------
     Small pills at the bottom-left of the media. The tooltip is one shared element placed with
     getBoundingClientRect, so it is never clipped by a tile and works with focus (tap) as well as hover. */

  let ftip = null;
  function showTip(anchor, text) {
    if (!ftip) { ftip = el('div', { class: 'ftip', role: 'tooltip', hidden: true }); document.body.append(ftip); }
    ftip.textContent = text;
    ftip.hidden = false;
    const r = anchor.getBoundingClientRect();
    const w = ftip.offsetWidth, h = ftip.offsetHeight;
    ftip.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, r.left))}px`;
    ftip.style.top = `${r.top - h - 6 >= 8 ? r.top - h - 6 : r.bottom + 6}px`;
  }
  const hideTip = () => { if (ftip) ftip.hidden = true; };

  function flag(cls, text, tip, label) {
    const f = el('span', { class: `mflag ${cls}`, tabindex: '0', role: 'img', 'aria-label': label || tip, text });
    f.addEventListener('mouseenter', () => showTip(f, tip));
    f.addEventListener('focus', () => showTip(f, tip));
    f.addEventListener('mouseleave', hideTip);
    f.addEventListener('blur', hideTip);
    f.addEventListener('click', (ev) => ev.stopPropagation());   // a tap on a badge must not pick the tile
    return f;
  }

  /* m.errors = {count, first:[..]}, m.experiment = true  ->  element, or null when there is nothing to flag */
  function flags(m) {
    if (!m || typeof m !== 'object') return null;
    const e = m.errors && typeof m.errors === 'object' ? m.errors : null;
    const count = e ? Math.floor(Number(e.count)) : 0;
    const first = e && Array.isArray(e.first) ? e.first.slice(0, 3).map((s) => String(s).slice(0, 200)) : [];
    const wrap = el('div', { class: 'mflags' });
    if (count > 0 || first.length) {
      const n = count > 0 ? count : first.length;
      const head = `${n} page error${n === 1 ? '' : 's'}`;
      wrap.append(flag('err', `⚠ ${n}`, [head, ...first.map((s) => `· ${s}`), n > first.length ? `… ${n - first.length} more` : ''].filter(Boolean).join('\n'), head));
    }
    if (m.experiment === true) {
      wrap.append(flag('exp', 'experiment', 'Experiment: a CSS preview injected into the page, not the real implementation'));
    }
    return wrap.firstChild ? wrap : null;
  }

  /* ---------- the box ---------- */

  /* m: {kind, src, w, h} or null.  o: {ctx, target, group, shield, onClick, tiny, resume, alt, badge}
     returns {el, mbox, video, group, renderPins, destroy}. */
  function box(m, o) {
    o = o || {};
    const fit = el('div', { class: 'mfit' });
    const mbox = el('div', { class: 'mbox' });
    const inner = el('div', { class: 'mmedia' });
    const pinsEl = el('div', { class: 'mpins' });
    const catcher = el('div', { class: `mcatch${o.shield ? ' shield' : ''}` });
    mbox.append(inner, pinsEl, catcher);
    fit.append(mbox);
    const b = { el: fit, mbox, inner, pinsEl, media: m, kind: m ? m.kind : null, target: o.target || null, video: null, group: null, iframe: null, ro: null };
    const setAr = (w, h) => { if (w > 0 && h > 0) mbox.style.setProperty('--ar', String(w / h)); };
    setAr(m && m.w, m && m.h);
    if (!mbox.style.getPropertyValue('--ar')) mbox.style.setProperty('--ar', m && m.kind === 'live' ? '1.6' : '1.7778');

    const fl = flags(m);
    if (fl) mbox.append(fl);

    const missing = (why) => { mbox.classList.add('missing'); inner.replaceChildren(el('p', { class: 'mmiss', text: why })); };

    if (!m || !m.kind) {
      missing('no media');
    } else if (m.kind === 'image') {
      if (!SAFE_SRC.test(m.src || '')) missing(`image unavailable (${m.src})`);
      else {
        const img = el('img', { src: m.src, alt: o.alt || '', draggable: 'false' });
        img.addEventListener('error', () => missing(`image failed to load: ${m.src}`));
        img.addEventListener('load', () => { if (!(m.w > 0)) setAr(img.naturalWidth, img.naturalHeight); });
        inner.append(img);
      }
    } else if (m.kind === 'video') {
      if (!SAFE_SRC.test(m.src || '')) missing(`video unavailable (${m.src})`);
      else {
        const g = o.group || new Sync();
        b.group = g; b.ownGroup = !o.group;
        if (o.resume) { g.want = o.resume.playing; g.startAt = o.resume.t; }
        const v = makeVideo(m.src);
        b.video = v;
        g.add(v, o.master);
        v.addEventListener('loadedmetadata', () => { if (!(m.w > 0)) setAr(v.videoWidth, v.videoHeight); });
        v.addEventListener('error', () => missing(`video failed to load: ${m.src}`));
        for (const ev of ['timeupdate', 'seeked']) v.addEventListener(ev, () => b.renderPins());
        inner.append(v);
        mbox.append(el('span', { class: 'mkind', text: 'VIDEO' }));
      }
    } else if (m.kind === 'live') {
      if (!LIVE_URL.test(m.src || '')) missing(`live URL not allowed (${m.src})`);
      else {
        const w = m.w > 0 ? m.w : 1280, h = m.h > 0 ? m.h : 800;
        const f = el('iframe', { title: o.alt || 'live', src: m.src, sandbox: 'allow-scripts allow-same-origin',
          referrerpolicy: 'no-referrer', width: String(w), height: String(h) });
        f.style.width = `${w}px`; f.style.height = `${h}px`;
        b.iframe = f;
        const rescale = () => { const cw = mbox.clientWidth; if (cw) f.style.transform = `scale(${cw / w})`; };
        b.ro = new ResizeObserver(rescale);
        b.ro.observe(mbox);
        inner.append(f);
        mbox.append(el('span', { class: 'mkind live', text: 'LIVE' }));
        b.reload = () => { f.src = m.src; };
      }
    } else {
      missing(`unknown media kind (${m.kind})`);
    }

    catcher.addEventListener('click', (ev) => {
      if (document.body.classList.contains('pinmode') && o.ctx && b.target) {
        ev.stopPropagation();
        const r = mbox.getBoundingClientRect();
        const x = Math.max(0, Math.min(100, Math.round((100 * (ev.clientX - r.left)) / r.width)));
        const y = Math.max(0, Math.min(100, Math.round((100 * (ev.clientY - r.top)) / r.height)));
        o.ctx.placePin(b, x, y);
      } else if (o.onClick) o.onClick(ev);
    });

    b.renderPins = () => {
      pinsEl.replaceChildren();
      if (!o.ctx || !b.target) return;
      const now = b.video ? b.video.currentTime : 0;
      for (const { n, pin } of o.ctx.pinsFor(b.target)) {
        if (b.video && pin.s != null && Math.abs(now - pin.s) > 1) continue;   // video pins show near their moment
        const d = el('span', { class: `pin${o.tiny ? ' tiny' : ''}`, text: String(n), title: pin.n || '' });
        d.style.left = `${pin.x}%`; d.style.top = `${pin.y}%`;
        pinsEl.append(d);
      }
    };
    b.setTarget = (t) => { b.target = t; b.renderPins(); };
    b.destroy = () => {
      if (fl) hideTip();
      if (b.ro) b.ro.disconnect();
      if (b.group && b.ownGroup) b.group.destroy();
      if (o.ctx) o.ctx.unregisterBox(b);
    };
    if (o.ctx) o.ctx.registerBox(b);
    b.renderPins();
    return b;
  }

  /* ---------- the video bar: play, scrubber with pin markers, frame step, loop, speed ---------- */

  const SPEEDS = [1, 0.5, 0.25];
  const tfmt = (t) => `${L.fmtTime(t)}.${Math.floor(Math.max(0, t) * 10) % 10}`;

  function videoBar(group, o) {
    o = o || {};
    const pp = el('button', { class: 'vb-pp', type: 'button', title: 'Play / pause (Space)', 'aria-label': 'Play or pause' });
    const tNow = el('span', { class: 'vb-t', text: '0:00.0' });
    const tDur = el('span', { class: 'vb-t r', text: '0:00' });
    const marks = el('div', { class: 'vb-marks' });
    const fill = el('div', { class: 'vb-fill' });
    const knob = el('div', { class: 'vb-knob' });
    const track = el('div', { class: 'vb-track', role: 'slider', 'aria-label': 'Seek', tabindex: '-1' },
      el('div', { class: 'vb-rail' }), fill, marks, knob);
    const stepB = el('button', { class: 'vb-btn', type: 'button', title: 'Previous frame (,)', 'aria-label': 'Previous frame' }, icon('stepb'));
    const stepF = el('button', { class: 'vb-btn', type: 'button', title: 'Next frame (.)', 'aria-label': 'Next frame' }, icon('stepf'));
    const loopB = el('button', { class: 'vb-btn on', type: 'button', title: 'Loop', 'aria-label': 'Loop', 'aria-pressed': 'true' }, icon('loop'));
    const speed = el('button', { class: 'vb-sp', type: 'button', title: 'Speed', text: '1×' });
    const root = el('div', { class: 'vbar' }, pp, tNow, track, tDur, stepB, stepF, loopB, speed);
    let dead = false, raf = 0, lastD = -1, lastWant = null, dragging = false;

    const frac = (ev) => { const r = track.getBoundingClientRect(); return Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)); };
    track.addEventListener('pointerdown', (ev) => {
      if (ev.target.closest('.vb-pin')) return;
      dragging = true; track.setPointerCapture(ev.pointerId);
      group.seek(frac(ev) * group.duration);
    });
    track.addEventListener('pointermove', (ev) => { if (dragging) group.seek(frac(ev) * group.duration); });
    const up = () => { dragging = false; };
    track.addEventListener('pointerup', up); track.addEventListener('pointercancel', up);
    pp.addEventListener('click', () => group.toggle());
    stepB.addEventListener('click', () => group.step(-1));
    stepF.addEventListener('click', () => group.step(1));
    loopB.addEventListener('click', () => {
      group.setLoop(!group.loop);
      loopB.classList.toggle('on', group.loop);
      loopB.setAttribute('aria-pressed', String(group.loop));
    });
    const setSpeedLabel = () => { speed.textContent = `${group.rate}×`; };
    speed.addEventListener('click', () => {
      group.setRate(SPEEDS[(SPEEDS.indexOf(group.rate) + 1) % SPEEDS.length]);
      setSpeedLabel();
    });
    setSpeedLabel();
    loopB.classList.toggle('on', group.loop);

    function rebuildMarks() {
      marks.replaceChildren();
      const d = group.duration;
      if (!d || !o.pins) return;
      for (const p of o.pins()) {
        const m = el('button', { class: 'vb-pin', type: 'button', text: String(p.n), title: `${L.fmtTime(p.t)} ${p.note || ''}`.trim() });
        m.style.left = `${Math.min(100, (p.t / d) * 100)}%`;
        m.addEventListener('click', (ev) => { ev.stopPropagation(); group.pause(); group.seek(p.t); });
        marks.append(m);
      }
    }
    function tick() {
      if (dead) return;
      const d = group.duration, t = group.time;
      if (d) {
        const pct = `${Math.min(100, (t / d) * 100)}%`;
        fill.style.width = pct; knob.style.left = pct;
        tNow.textContent = tfmt(t); tDur.textContent = L.fmtTime(d);
      }
      if (d !== lastD) { lastD = d; rebuildMarks(); }
      if (group.want !== lastWant) {
        lastWant = group.want;
        pp.replaceChildren(icon(group.want ? 'pause' : 'play'));
      }
      raf = requestAnimationFrame(tick);
    }
    raf = requestAnimationFrame(tick);
    return {
      el: root,
      update() { lastD = -1; },          // pins changed: rebuild the markers on the next frame
      destroy() { dead = true; cancelAnimationFrame(raf); },
    };
  }

  DR.media = { box, Sync, videoBar, askNote, flags, SAFE_SRC, LIVE_URL };
})(window.DR = window.DR || {});
