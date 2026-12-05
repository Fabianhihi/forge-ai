// FORGE AI – Projektstand eines Chats: Welche Dateien gibt es, was ist die neueste Version,
// welche Änderungsblöcke wurden angewendet – und was bekommt die KI davon zu sehen.
import { parseBlocks, applyEdits, DEFAULT_NAME, baseName, langOfFile, lazyPlaceholders } from './edits.js';

// Zählt ein Codeblock als Datei? (mit Dateinamen oder ein richtiges Programm mit Standardnamen)
export function blockFile(b) {
  if (b.edit) return b.file || '';
  if (b.file) return b.file;
  if (b.code.split('\n').length >= 8 && DEFAULT_NAME[b.lang]) return DEFAULT_NAME[b.lang];
  return '';
}

function findKey(cur, file) {
  if (!file) return '';
  if (cur[file]) return file;
  const low = file.toLowerCase();
  return Object.keys(cur).find((k) => k.toLowerCase() === low) || '';
}

// Einen Änderungsblock auf den aktuellen Stand anwenden (Datei notfalls selbst finden)
export function resolveEdit(b, cur) {
  const edits = b.edits || [];
  const total = edits.length;
  const tryFile = (f) => {
    const base = cur[f] ? cur[f].code : '';
    const r = applyEdits(base, edits);
    return { file: f, base, code: r.code, applied: r.applied, failed: r.failed, how: r.how, total };
  };
  let key = findKey(cur, b.file);
  let best = null;
  if (key) best = tryFile(key);
  // Kein oder falscher Dateiname: in den anderen Dateien suchen (neueste zuerst)
  if (!best || best.applied < total) {
    const others = Object.keys(cur)
      .filter((k) => k !== key)
      .sort((a, c) => (cur[c].i ?? 0) - (cur[a].i ?? 0));
    for (const k of others) {
      const r = tryFile(k);
      if (!best || r.applied > best.applied) best = r;
      if (best.applied === total) break;
    }
  }
  // Ganz neue Datei (nur leere SEARCH-Teile)
  if ((!best || !best.applied) && b.file && !key) best = tryFile(baseName(b.file));
  if (!best) best = { file: b.file || '', base: '', code: '', applied: 0, failed: edits, how: [], total };
  best.lang = langOfFile(best.file) || b.lang || '';
  best.ok = best.applied === total && total > 0;
  return best;
}

// Den ganzen Chat durchgehen: Versionen jeder Datei + Ergebnisse der Änderungsblöcke
export function analyze(messages, upto = messages.length) {
  const cur = {};
  const versions = [];
  const results = new Map();
  const add = (v) => {
    v.n = versions.length;
    versions.push(v);
    cur[v.file] = v;
  };
  for (let i = 0; i < Math.min(upto, messages.length); i++) {
    const m = messages[i];
    if (!m) continue;
    if (m.role === 'user') {
      (m.files || []).forEach((f, fi) => {
        if (!f.image && typeof f.content === 'string' && f.name) add({ i, file: baseName(f.name), code: f.content, src: 'user', fi, lang: langOfFile(f.name) });
      });
      for (const [f, code] of Object.entries(m.snapshot || {})) add({ i, file: f, code, src: 'snapshot', lang: langOfFile(f) });
    } else if (m.role === 'assistant' && m.content) {
      const blocks = parseBlocks(m.content);
      const res = [];
      blocks.forEach((b, bi) => {
        if (b.edit) {
          if (!b.closed) return;
          const r = resolveEdit(b, cur);
          res[bi] = r;
          if (r.file && r.applied) add({ i, file: r.file, code: r.code, src: 'edit', block: bi, lang: r.lang });
        } else {
          const f = blockFile(b);
          if (f && b.closed) add({ i, file: f, code: b.code, src: 'full', block: bi, lang: b.lang || langOfFile(f) });
        }
      });
      results.set(i, { blocks, res });
    }
  }
  return { versions, results, latest: cur };
}

// Neueste Dateien vor einer Nachricht (für „Ausführen“: das ganze Projekt, nicht nur die Antwort)
export function projectFiles(messages, upto) {
  const { latest } = analyze(messages, upto);
  const out = {};
  for (const [f, v] of Object.entries(latest)) out[f] = v.code;
  return out;
}

// Vor dem Senden: Ist die neueste Version einer Datei nur durch Änderungsblöcke entstanden,
// bekommt die KI die ganze Datei einmal zu sehen (bleibt an der Nachricht, damit der Verlauf stabil bleibt).
export function addSnapshot(messages) {
  const li = messages.length - 1;
  const last = messages[li];
  if (!last || last.role !== 'user') return false;
  const { latest } = analyze(messages, li);
  let added = false;
  for (const [f, v] of Object.entries(latest)) {
    if (v.src !== 'edit') continue;
    last.snapshot = last.snapshot || {};
    if (last.snapshot[f] !== v.code) {
      last.snapshot[f] = v.code;
      added = true;
    }
  }
  return added;
}

const approxTokens = (s) => Math.ceil(String(s || '').length / 3.3);

// Verlauf für die KI bauen: ältere Versionen derselben Datei auslassen (sie stehen ja neuer weiter unten),
// und wenn es trotzdem zu lang wird, alte Nachrichten kürzen. Die neueste Version jeder Datei bleibt immer drin.
// render(m, i, plan) baut den Text einer Nachricht (Anhänge, Bilder …) – siehe app.js
export function buildHistory(messages, { maxTokens = 12000, keepLast = 4 } = {}) {
  const an = analyze(messages);
  const fullSrc = new Set(['user', 'snapshot', 'full']);
  // Eine neuere Version mit Platzhaltern („# Rest bleibt gleich“) ersetzt die alte NICHT – sonst fehlt der KI der Rest
  const lazy = new Map();
  const isLazy = (w) => {
    if (!lazy.has(w.n)) lazy.set(w.n, w.src !== 'user' && lazyPlaceholders(w.code).length > 0);
    return lazy.get(w.n);
  };
  const laterFull = (v) => an.versions.some((w) => w.n > v.n && w.file === v.file && fullSrc.has(w.src) && !isLazy(w));
  const superseded = (v) => an.versions.some((w) => w.n > v.n && w.file === v.file && !isLazy(w));
  const isLatest = (v) => an.latest[v.file] === v || !superseded(v);
  const drop = new Map(); // i -> { blocks: Map(bi -> note), files: Set(fi), snap: Set(file), keep: Set(bi) }
  const plan = (i) => {
    if (!drop.has(i)) drop.set(i, { blocks: new Map(), files: new Set(), snap: new Set(), keep: new Set() });
    return drop.get(i);
  };
  for (const v of an.versions) {
    if (isLatest(v)) {
      if (v.block != null) plan(v.i).keep.add(v.block);
      continue;
    }
    if (v.src === 'full') plan(v.i).blocks.set(v.block, `(ältere Version von **${v.file}** – ausgelassen, die aktuelle Version steht weiter unten)`);
    else if (v.src === 'user') plan(v.i).files.add(v.fi);
    else if (v.src === 'snapshot') plan(v.i).snap.add(v.file);
    else if (v.src === 'edit' && laterFull(v)) {
      const r = an.results.get(v.i).res[v.block];
      plan(v.i).blocks.set(v.block, `(Änderung an **${v.file}**: ${r.applied} ${r.applied === 1 ? 'Stelle' : 'Stellen'} geändert – schon in der aktuellen Version weiter unten enthalten)`);
    }
  }
  const textOf = (m, i, compact) => {
    const p = drop.get(i);
    if (m.role === 'assistant') {
      let c = m.content || '';
      const r = an.results.get(i);
      if (r && (p || compact)) {
        const lines = c.split('\n');
        const out = [];
        let pos = 0;
        r.blocks.forEach((b, bi) => {
          const note = p && p.blocks.get(bi);
          const keep = p && p.keep.has(bi);
          if (compact) {
            if (keep) out.push(...lines.slice(b.start - (lines[b.start - 1] && /\S/.test(lines[b.start - 1]) && lines[b.start - 1].length < 120 ? 1 : 0), b.end + 1));
          } else {
            out.push(...lines.slice(pos, b.start));
            if (note) out.push(note);
            else out.push(...lines.slice(b.start, b.end + 1));
          }
          pos = b.end + 1;
        });
        if (compact) c = (out.length ? '(Frühere Antwort, gekürzt)\n' + out.join('\n') : '(Frühere Antwort, gekürzt)');
        else c = [...out, ...lines.slice(pos)].join('\n');
      } else if (compact) c = '(Frühere Antwort, gekürzt)';
      return c;
    }
    return null; // Nutzer-Nachrichten baut app.js (Anhänge, Bilder)
  };
  const items = messages.map((m, i) => ({ m, i, plan: drop.get(i) || null, text: textOf(m, i, false), compact: false }));
  // Zu lang? Ältere Nachrichten kürzen (außer den letzten paar)
  const size = () => items.reduce((s, it) => s + approxTokens(it.text != null ? it.text : it.m.content) + (it.m.role === 'user' ? approxTokens(userExtra(it)) : 0), 0);
  let total = size();
  for (let k = 0; total > maxTokens && k < items.length - keepLast; k++) {
    const it = items[k];
    if (k === 0 && it.m.role === 'user') continue; // erste Frage zeigt, worum es geht
    it.compact = true;
    if (it.m.role === 'assistant') it.text = textOf(it.m, it.i, true);
    total = size();
  }
  return { items, analysis: an, tokens: total };
}

// Grobe Größe der Anhänge einer Nutzer-Nachricht (für das Kürzen oben)
function userExtra(it) {
  const m = it.m;
  let s = '';
  (m.files || []).forEach((f, fi) => {
    if (it.plan && it.plan.files.has(fi)) return;
    if (it.compact && f.image) return;
    s += f.content || f.description || '';
  });
  for (const [f, code] of Object.entries(m.snapshot || {})) if (!(it.plan && it.plan.snap.has(f))) s += code;
  if (m.hint && !it.compact) s += m.hint;
  return s;
}
