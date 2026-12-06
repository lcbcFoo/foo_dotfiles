/* devreview page, pure logic (no DOM; also loaded by node for tests).
   Contract: remote-dev/review-spec.md (v2). Review = normalized review.json; state = the operator's draft.

   state = { v: 2, note: '', cards: { <cardId>: {
     note: '',                      free text for the card
     pick: '',                      pick / compare / stage: chosen option or variant id
     sc:   { <scenarioId>: 'ok'|'wrong' },                    stage
     it:   { <itemId>: { v: 'ok'|'wrong'|'', n: '' } },       triage
     ap:   '' | 'approve' | 'revise',  pt: { <pointId>: note },   approve
     aq:   { <questionId>: <choiceId> },                      ask
     pins: [ { t: 'id[/id]', x, y, s: seconds|null, n: note } ]
   } } } */
(function (root) {
  'use strict';

  const oneLine = (s) => String(s == null ? '' : s).replace(/\s*[\r\n]+\s*/g, ' / ').trim();

  function slug(s) {
    return String(s == null ? '' : s).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  }

  function fmtTime(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }

  const PRESETS = {
    yesno: ['yes', 'no'], approve: ['approve', 'revise'], check: ['ok', 'wrong'], triage: ['now', 'later', 'skip'],
  };
  const TEMPLATES = ['pick', 'compare', 'stage', 'triage', 'approve', 'ask'];
  const arr = (a) => (Array.isArray(a) ? a : []);

  /* Fill any missing ids, so the page copes with a hand-written fixture; devreview already does this. */
  function uniqueId(base, used) {
    let id = base || 'x';
    for (let i = 2; used.has(id); i++) id = `${base || 'x'}-${i}`;
    used.add(id);
    return id;
  }
  function withIds(list, fallback, textOf) {
    const used = new Set();
    return arr(list).map((it, i) => {
      const o = Object.assign({}, it && typeof it === 'object' ? it : { label: String(it) });
      o.id = uniqueId(typeof o.id === 'string' && o.id ? o.id : (slug(textOf(o)) || `${fallback}${i + 1}`), used);
      return o;
    });
  }

  /* -> {ok:true, review} or {ok:false, error}. Does not mutate its input. */
  function normalize(raw) {
    if (!raw || typeof raw !== 'object') return { ok: false, error: 'review.json is not a devreview review' };
    if (raw.version !== 2) return { ok: false, error: 'old review format (this page reads version 2; ask the agent to re-run devreview)' };
    if (typeof raw.id !== 'string' || !Array.isArray(raw.cards)) return { ok: false, error: 'review.json is not a devreview review' };
    const used = new Set();
    const cards = raw.cards.map((c0, i) => {
      const c = Object.assign({}, c0);
      c.id = uniqueId(typeof c.id === 'string' && c.id ? c.id : `c${i + 1}`, used);
      c.q = String(c.q == null ? '' : c.q);
      if (!TEMPLATES.includes(c.template)) { c.template = 'unknown'; return c; }
      switch (c.template) {
        case 'pick':
          c.options = withIds(c.options, 'o', (o) => o.label);
          break;
        case 'compare':
          c.views = withIds(c.views, 'v', (o) => o.label);
          c.variants = withIds(c.variants, 'v', (o) => o.label);
          if (c.baseline && typeof c.baseline === 'object') c.baseline = Object.assign({ cells: [] }, c.baseline);
          else delete c.baseline;
          break;
        case 'stage':
          c.scenarios = withIds(c.scenarios, 's', (o) => o.label);
          c.variants = withIds(c.variants, 'v', (o) => o.label);
          break;
        case 'triage':
          c.items = withIds(c.items, 'i', (o) => o.label);
          break;
        case 'approve':
          c.points = arr(c.points).map((p, k) => Object.assign({ id: `p${k + 1}` }, p && typeof p === 'object' ? p : { text: String(p) }));
          break;
        case 'ask':
          c.questions = arr(c.questions).map((q0, k) => {
            const q = Object.assign({ id: `q${k + 1}` }, q0);
            const ch = typeof q.choices === 'string' ? (PRESETS[q.choices] || []) : arr(q.choices);
            q.choices = withIds(ch.map((x) => (x && typeof x === 'object' ? x : { label: String(x) })), 'c', (o) => o.label);
            return q;
          });
          break;
        default: break;
      }
      return c;
    });
    return { ok: true, review: Object.assign({}, raw, { cards }) };
  }

  /* ids a pin / pick may legally point at, per card */
  function pickables(card) {
    if (card.template === 'pick') return card.options.map((o) => o.id);
    if (card.template === 'compare' || card.template === 'stage') return card.variants.map((v) => v.id);
    if (card.template === 'triage') return card.items.map((v) => v.id);
    return [];
  }

  function blankCard() { return { note: '', pick: '', sc: {}, it: {}, ap: '', pt: {}, aq: {}, pins: [] }; }
  function cardState(state, cid) {
    if (!state.cards[cid]) state.cards[cid] = blankCard();
    return state.cards[cid];
  }

  const str = (v, max) => (typeof v === 'string' ? v.slice(0, max || 2000) : '');
  const isOW = (v) => v === 'ok' || v === 'wrong';

  /* A draft that is stale or hand-edited must not smuggle in ids that this review does not have. */
  function cleanState(review, raw) {
    const out = { v: 2, note: '', cards: {} };
    if (!raw || typeof raw !== 'object') return out;
    out.note = str(raw.note);
    const rc = raw.cards && typeof raw.cards === 'object' ? raw.cards : {};
    for (const card of review.cards) {
      const r = rc[card.id];
      if (!r || typeof r !== 'object') continue;
      const c = blankCard();
      c.note = str(r.note);
      const ids = pickables(card);
      if (ids.includes(r.pick)) c.pick = r.pick;
      if (card.template === 'stage') {
        for (const s of card.scenarios) if (r.sc && isOW(r.sc[s.id])) c.sc[s.id] = r.sc[s.id];
      }
      if (card.template === 'triage') {
        for (const it of card.items) {
          const a = r.it && r.it[it.id];
          if (a && typeof a === 'object' && (isOW(a.v) || a.n)) c.it[it.id] = { v: isOW(a.v) ? a.v : '', n: str(a.n, 300) };
        }
      }
      if (card.template === 'approve') {
        if (r.ap === 'approve' || r.ap === 'revise') c.ap = r.ap;
        for (const p of card.points) if (r.pt && typeof r.pt[p.id] === 'string' && r.pt[p.id]) c.pt[p.id] = str(r.pt[p.id], 500);
      }
      if (card.template === 'ask') {
        for (const q of card.questions) {
          const a = r.aq && r.aq[q.id];
          if (q.choices.some((ch) => ch.id === a)) c.aq[q.id] = a;
        }
      }
      for (const p of arr(r.pins).slice(0, 60)) {
        if (!p || typeof p.t !== 'string' || !ids.includes(p.t.split('/')[0])) continue;
        const x = Number(p.x), y = Number(p.y);
        if (!(x >= 0 && x <= 100 && y >= 0 && y <= 100)) continue;
        const s = p.s == null ? null : Number(p.s);
        c.pins.push({ t: p.t.slice(0, 90), x: Math.round(x), y: Math.round(y), s: s != null && s >= 0 && isFinite(s) ? s : null, n: str(p.n, 300) });
      }
      out.cards[card.id] = c;
    }
    return out;
  }

  /* "answered" = nothing left to decide on that card (the stepper dot and the n/m counter). */
  function isAnswered(card, cs) {
    cs = cs || blankCard();
    switch (card.template) {
      case 'pick': case 'compare': return !!cs.pick;
      case 'stage': return (card.variants.length < 2 || !!cs.pick) && card.scenarios.every((s) => cs.sc[s.id]);
      case 'triage': return card.items.every((it) => cs.it[it.id] && cs.it[it.id].v);
      case 'approve': return !!cs.ap;
      case 'ask': return card.questions.every((q) => cs.aq[q.id]);
      default: return true;
    }
  }

  function cardBody(card, cs) {
    switch (card.template) {
      case 'pick': case 'compare': return cs.pick || '(unanswered)';
      case 'stage': {
        const any = !!cs.pick || card.scenarios.some((s) => cs.sc[s.id]);
        if (!any) return '(unanswered)';
        const parts = [];
        if (card.variants.length > 1) parts.push(cs.pick || '(no variant)');
        for (const s of card.scenarios) parts.push(`${s.id} ${cs.sc[s.id] || '(unanswered)'}`);
        return parts.join(' · ');
      }
      case 'triage': {
        const g = { ok: [], wrong: [], todo: [] };
        for (const it of card.items) {
          const a = cs.it[it.id] || { v: '', n: '' };
          const n = oneLine(a.n);
          g[a.v || 'todo'].push(n ? `${it.id} (${n})` : it.id);
        }
        if (g.todo.length === card.items.length) return '(unanswered)';
        return ['ok', 'wrong', 'todo'].filter((k) => g[k].length).map((k) => `${k} ${g[k].join(' ')}`).join(' · ');
      }
      case 'approve': {
        const parts = [cs.ap || '(unanswered)'];
        for (const p of card.points) if (cs.pt[p.id]) parts.push(`${p.id} ✎ ${oneLine(cs.pt[p.id])}`);
        return parts.join(' · ');
      }
      case 'ask': return card.questions.map((q) => `${q.id} ${cs.aq[q.id] || '(unanswered)'}`).join(' · ');
      default: return '(unsupported card)';
    }
  }

  /* The exact text "Copy reply" puts on the clipboard (spec: Reply). */
  function buildReply(review, state) {
    const lines = [`review ${review.id}: ${oneLine(review.title)}`];
    for (const card of review.cards) {
      const cs = (state.cards && state.cards[card.id]) || blankCard();
      const note = oneLine(cs.note);
      lines.push(`${card.id} ${card.template}: ${cardBody(card, cs)}${note ? ` — ${note}` : ''}`);
      for (const p of cs.pins) {
        lines.push(`  pin ${p.t} @${p.s != null ? `${fmtTime(p.s)} ` : ''}${p.x},${p.y}: ${oneLine(p.n) || '(no note)'}`);
      }
    }
    const note = oneLine(state.note);
    if (note) lines.push(`note: ${note}`);
    return lines.join('\n');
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

  const api = { oneLine, slug, fmtTime, normalize, cleanState, cardState, blankCard, isAnswered, buildReply, parseDiff, pickables };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DRLogic = api;
})(typeof window !== 'undefined' ? window : globalThis);
