// FORGE AI – Änderungsblöcke: Die KI schickt bei Änderungen nur die geänderten Stellen
// (SEARCH/REPLACE), FORGE setzt sie in die aktuelle Datei ein. Spart viel Zeit, weil nicht
// jedes Mal die ganze Datei neu geschrieben werden muss.

const OPEN_RE = /^\s*<{5,9}\s*(SEARCH|SUCHEN|SUCHE|FIND)\b/i;
const MID_RE = /^\s*={5,9}\s*$/;
const CLOSE_RE = /^\s*>{5,9}\s*(REPLACE|ERSETZEN|ERSETZE)?\s*$/i;

// Dateiendungen, die als Dateiname zählen (sonst wäre „z.B“ auch ein Dateiname)
const CODE_EXT = 'py|pyw|js|mjs|cjs|ts|mts|tsx|jsx|html|htm|css|json|java|kt|c|h|cpp|hpp|cc|cs|rs|go|lua|sh|bash|ps1|bat|cmd|sql|yml|yaml|xml|md|txt|php|rb|swift|gd|glsl|hlsl|toml|ini|vue|svg|mcfunction|gradle|csv';
const FILE_IN_INFO = new RegExp(`([\\w\\-./\\\\]+\\.(?:${CODE_EXT}))\\b`, 'i');
const FILE_AT_END = new RegExp(`([\\w\\-./\\\\]+\\.(?:${CODE_EXT}))\\s*[:)]?\\s*\\)?$`, 'i');
const FILE_ANY = new RegExp(`([\\w\\-./\\\\]+\\.(?:${CODE_EXT}))(?![\\w])`, 'gi');

export const DEFAULT_NAME = { python: 'main.py', py: 'main.py', javascript: 'main.js', js: 'main.js', typescript: 'main.ts', ts: 'main.ts', html: 'index.html', css: 'style.css' };
const EXT_LANG = { py: 'python', pyw: 'python', js: 'javascript', mjs: 'javascript', cjs: 'javascript', ts: 'typescript', mts: 'typescript', html: 'html', htm: 'html', css: 'css', json: 'json' };

export const baseName = (f) => String(f || '').split(/[\\/]/).pop();
export const langOfFile = (f) => EXT_LANG[(baseName(f).split('.').pop() || '').toLowerCase()] || '';

export function hasEdits(text) {
  return /^\s*<{5,9}\s*(SEARCH|SUCHEN|SUCHE|FIND)\b/im.test(String(text || ''));
}

// Dateiname aus einer Zeile wie „**spiel.py**“, „### spiel.py (geändert)“ oder „Datei: spiel.py:“
export function fileFromLine(line) {
  const t = String(line || '')
    .replace(/[*_`#>]/g, '')
    .trim();
  if (!t || t.length > 120) return '';
  const end = t.match(FILE_AT_END);
  if (end) return end[1];
  if (t.length > 70) return '';
  const all = [...t.matchAll(FILE_ANY)];
  return all.length ? all[all.length - 1][1] : '';
}

// Codeblöcke einer Markdown-Antwort finden (wie CommonMark: ``` oder ~~~, schließender Zaun mindestens so lang)
export function parseBlocks(md) {
  const lines = String(md || '').split('\n');
  const out = [];
  let open = null;
  let lastText = '';
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!open) {
      const m = /^ {0,3}(`{3,}|~{3,})\s*([^`]*)$/.exec(line);
      if (m) {
        const info = m[2].trim();
        const lang = info.split(/[\s:{]/)[0].toLowerCase();
        open = { fence: m[1], info, lang, start: i, body: [], prev: lastText };
        continue;
      }
      if (line.trim()) lastText = line;
    } else {
      const c = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line);
      if (c && c[1][0] === open.fence[0] && c[1].length >= open.fence.length) {
        out.push(finishBlock(open, i, true));
        open = null;
        lastText = '';
        continue;
      }
      open.body.push(line);
    }
  }
  if (open) out.push(finishBlock(open, lines.length - 1, false));
  return out;
}

function finishBlock(o, end, closed) {
  const code = o.body.join('\n');
  const b = { lang: o.lang, info: o.info, start: o.start, end, closed, code, file: '' };
  b.file = (o.info.match(FILE_IN_INFO) || [])[1] || fileFromLine(o.prev);
  if (hasEdits(code)) {
    b.edit = true;
    // Manche Modelle schreiben den Dateinamen als erste Zeile in den Block
    const firstMarker = o.body.findIndex((l) => OPEN_RE.test(l));
    const before = o.body.slice(0, Math.max(0, firstMarker)).filter((l) => l.trim());
    if (!b.file && before.length) b.file = fileFromLine(before[before.length - 1]);
    const p = parseEdits(code);
    b.edits = p.edits;
    b.openEdit = p.open;
  }
  if (b.file) b.file = baseName(b.file);
  return b;
}

// SEARCH/REPLACE-Paare aus einem Block lesen
export function parseEdits(text) {
  const edits = [];
  let mode = null;
  let s = [];
  let r = [];
  for (const line of String(text).split('\n')) {
    if (OPEN_RE.test(line)) {
      if (mode === 'r') edits.push({ search: s.join('\n'), replace: r.join('\n') }); // vergessenes Ende
      mode = 's';
      s = [];
      r = [];
      continue;
    }
    if (mode === 's' && MID_RE.test(line)) {
      mode = 'r';
      continue;
    }
    if (mode === 'r' && CLOSE_RE.test(line)) {
      edits.push({ search: s.join('\n'), replace: r.join('\n') });
      mode = null;
      continue;
    }
    if (mode === 's') s.push(line);
    else if (mode === 'r') r.push(line);
  }
  return { edits, open: mode };
}

const collapse = (l) => l.trim().replace(/\s+/g, ' ');
const leadWs = (l) => /^[ \t]*/.exec(l)[0];

function reindent(lines, from, to) {
  if (from === to) return lines;
  return lines.map((l) => {
    if (!l.trim()) return l;
    if (from && l.startsWith(from)) return to + l.slice(from.length);
    if (!from) return to + l;
    // Zeile ist weniger eingerückt als erwartet: relativen Rest übernehmen
    const w = leadWs(l);
    return to.slice(0, Math.max(0, to.length - (from.length - w.length))) + l.slice(w.length);
  });
}

function trimBlankEdges(lines) {
  let a = 0;
  let b = lines.length;
  while (a < b && !lines[a].trim()) a++;
  while (b > a && !lines[b - 1].trim()) b--;
  return lines.slice(a, b);
}

// Eine Änderung einsetzen. Erst exakt, dann immer toleranter (Leerzeichen am Zeilenende, Einrückung,
// Leerzeilen, kleine Abweichungen). Gibt null zurück, wenn die Stelle nicht eindeutig gefunden wird.
export function applyEdit(code, search, replace) {
  code = String(code ?? '');
  const eol = code.includes('\r\n') ? '\r\n' : '\n';
  const src = code.replace(/\r\n/g, '\n');
  search = String(search ?? '').replace(/\r\n/g, '\n');
  replace = String(replace ?? '').replace(/\r\n/g, '\n');
  const done = (s, how) => ({ code: eol === '\n' ? s : s.replace(/\n/g, eol), how });

  // Leeres SEARCH: neue Datei bzw. am Ende anhängen
  if (!search.trim()) {
    if (!src.trim()) return done(replace, 'new');
    return done(src.replace(/\n*$/, '\n') + replace.replace(/\n*$/, '\n'), 'append');
  }
  // 1) exakt
  const i = src.indexOf(search);
  if (i >= 0) return done(src.slice(0, i) + replace + src.slice(i + search.length), 'exact');

  const lines = src.split('\n');
  const sl = trimBlankEdges(search.split('\n'));
  const rl = replace.split('\n');
  if (!sl.length) return null;
  const splice = (from, to, repl) => done([...lines.slice(0, from), ...repl, ...lines.slice(to)].join('\n'), null);

  const findWindows = (eq) => {
    const hits = [];
    for (let a = 0; a + sl.length <= lines.length; a++) {
      let ok = true;
      for (let k = 0; k < sl.length && ok; k++) ok = eq(lines[a + k], sl[k]);
      if (ok) hits.push(a);
      if (hits.length > 1) break;
    }
    return hits;
  };
  // 2) Leerzeichen am Zeilenende egal
  let hits = findWindows((x, y) => x.trimEnd() === y.trimEnd());
  if (hits.length >= 1) return withHow(splice(hits[0], hits[0] + sl.length, trimReplace(rl, search)), 'ws');
  // 3) Einrückung egal (dann REPLACE passend einrücken)
  hits = findWindows((x, y) => collapse(x) === collapse(y));
  if (hits.length === 1) {
    const a = hits[0];
    const firstS = sl.find((l) => l.trim());
    const firstC = lines.slice(a, a + sl.length).find((l) => l.trim());
    const repl = reindent(trimReplace(rl, search), leadWs(firstS || ''), leadWs(firstC || ''));
    return withHow(splice(a, a + sl.length, repl), 'indent');
  }
  // 4) Leerzeilen egal: nur die nicht-leeren Zeilen vergleichen
  const sNon = sl.filter((l) => l.trim()).map(collapse);
  if (sNon.length) {
    const idx = [];
    lines.forEach((l, k) => l.trim() && idx.push(k));
    const cNon = idx.map((k) => collapse(lines[k]));
    const found = [];
    for (let a = 0; a + sNon.length <= cNon.length && found.length < 2; a++) {
      let ok = true;
      for (let k = 0; k < sNon.length && ok; k++) ok = cNon[a + k] === sNon[k];
      if (ok) found.push(a);
    }
    if (found.length === 1) {
      const from = idx[found[0]];
      const to = idx[found[0] + sNon.length - 1] + 1;
      const firstS = sl.find((l) => l.trim());
      const repl = reindent(trimReplace(rl, search), leadWs(firstS || ''), leadWs(lines[from]));
      return withHow(splice(from, to, repl), 'blank');
    }
  }
  // 5) Fast gleich (ab 4 Zeilen): ein eindeutiges Fenster, in dem mindestens 80 % der Zeilen passen
  //    und die erste und letzte Zeile stimmen
  if (sl.length >= 4) {
    let best = -1;
    let bestScore = 0;
    let second = 0;
    for (let a = 0; a + sl.length <= lines.length; a++) {
      if (collapse(lines[a]) !== collapse(sl[0]) || collapse(lines[a + sl.length - 1]) !== collapse(sl[sl.length - 1])) continue;
      let eqn = 0;
      for (let k = 0; k < sl.length; k++) if (collapse(lines[a + k]) === collapse(sl[k])) eqn++;
      const score = eqn / sl.length;
      if (score > bestScore) {
        second = bestScore;
        bestScore = score;
        best = a;
      } else if (score > second) second = score;
    }
    if (best >= 0 && bestScore >= 0.8 && second < bestScore) {
      const repl = reindent(trimReplace(rl, search), leadWs(sl[0]), leadWs(lines[best]));
      return withHow(splice(best, best + sl.length, repl), 'fuzzy');
    }
  }
  return null;
}

function withHow(r, how) {
  return r ? { ...r, how } : r;
}

// Hat SEARCH führende/abschließende Leerzeilen weggelassen bekommen, REPLACE genauso behandeln
function trimReplace(rl, search) {
  const s = search.split('\n');
  let out = rl;
  if (s.length && !s[0].trim() && out.length && !out[0].trim()) out = out.slice(1);
  if (s.length && !s[s.length - 1].trim() && out.length && !out[out.length - 1].trim()) out = out.slice(0, -1);
  return out;
}

// Alle Änderungen eines Blocks nacheinander anwenden
export function applyEdits(code, edits) {
  let cur = String(code ?? '');
  const failed = [];
  const how = [];
  let applied = 0;
  for (const e of edits) {
    const r = applyEdit(cur, e.search, e.replace);
    if (r) {
      cur = r.code;
      applied++;
      how.push(r.how);
    } else failed.push(e);
  }
  return { code: cur, applied, failed, how };
}

// Kleine Zeilen-Differenz für die Anzeige: gleiche Zeilen am Anfang/Ende als Kontext, dazwischen −/+
export function editDiff(search, replace, ctx = 2) {
  const a = String(search).split('\n');
  const b = String(replace).split('\n');
  let p = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p++;
  let s = 0;
  while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
  const out = [];
  const pre = a.slice(0, p);
  if (pre.length > ctx) out.push({ t: 'skip', n: pre.length - ctx });
  pre.slice(-ctx).forEach((l) => out.push({ t: ' ', l }));
  a.slice(p, a.length - s).forEach((l) => out.push({ t: '-', l }));
  b.slice(p, b.length - s).forEach((l) => out.push({ t: '+', l }));
  const suf = a.slice(a.length - s);
  suf.slice(0, ctx).forEach((l) => out.push({ t: ' ', l }));
  if (suf.length > ctx) out.push({ t: 'skip', n: suf.length - ctx });
  return out;
}

// Platzhalter statt Code („# Rest bleibt gleich“) – kleine Modelle machen das gern, dann fehlt Code
const LAZY_RE = /^\s*(#|\/\/|\/\*+|<!--|\*)\s*(\.\.\.|…)?\s*\(?\s*(der |die |das )?(rest|restliche[nrs]?|übrige[nrs]?|vorherige[nrs]?|bisherige[nrs]?|alte[nrs]?|existing|previous|remaining|same|other|unchanged|unverändert|wie (vorher|oben|bisher|gehabt)|bleibt( alles)? (gleich|unverändert|so)|code bleibt|keep (the )?(rest|existing))\b[^\n]{0,60}(code|gleich|unverändert|unchanged|before|here|hier|wie gehabt|bleibt|same|as is|functions?|funktionen)?/i;
export function lazyPlaceholders(code) {
  const out = [];
  String(code || '')
    .split('\n')
    .forEach((l, i) => {
      const t = l.trim();
      // Die KI hat FORGEs Hinweis „Code ausgeblendet“ abgeschrieben statt Code zu schreiben
      if (/^\[?FORGE:.*ausgeblendet|ältere(n)? Version.*(ausgeblendet|ausgelassen)/i.test(t)) return out.push({ line: i + 1, text: t });
      if (t.length > 110) return;
      if (!LAZY_RE.test(l)) return;
      // nur echte Auslassungen: „...“ oder typische Wörter wie „bleibt gleich“
      if (!/(\.\.\.|…|bleibt (alles )?(gleich|unverändert|so|wie)|unverändert|unchanged|existing code|wie (vorher|bisher|oben|gehabt)|same as (before|above)|rest of (the )?(code|file|functions?|program)|rest des (codes?|programms|spiels|skripts)|restliche[nrs]? (code|funktionen|teile?|programm))/i.test(t)) return;
      out.push({ line: i + 1, text: t });
    });
  return out;
}
