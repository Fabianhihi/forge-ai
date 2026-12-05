// FORGE AI – Benchmark mit dem echten Modell: Kann es Änderungen als SEARCH/REPLACE-Blöcke schreiben,
// passen sie, und wie viel schneller ist das als die ganze Datei neu zu schreiben?
// Aufruf: node bench/edit-bench.mjs <modell.gguf>   (Umgebung: BENCH_THINK=0|250|700, BENCH_ONLY=id,id)
import fs from 'fs';
import os from 'os';
import path from 'path';
import vm from 'vm';
import { execFileSync } from 'child_process';
import { getLlama, LlamaChatSession, InputLookupTokenPredictor } from 'node-llama-cpp';
import { codeSystemPrompt } from '../src/prompts.js';
import { analyze, addSnapshot, buildHistory } from '../src/project.js';
import { lazyPlaceholders } from '../src/edits.js';

const MODEL = process.argv[2];
const OUT = process.env.BENCH_OUT || 'bench-results.json';
const THINK = +(process.env.BENCH_THINK || 0);
const ONLY = process.env.BENCH_ONLY ? new Set(process.env.BENCH_ONLY.split(',')) : null;
const MAXTOK = +(process.env.BENCH_MAXTOK || 3500);
const here = path.dirname(new URL(import.meta.url).pathname);
const SEED_HTML = fs.readFileSync(path.join(here, 'seed-dodge.html'), 'utf8').trimEnd();
const SEED_PY = fs.readFileSync(path.join(here, 'seed-vokabeln.py'), 'utf8').trimEnd();
const BUGGY_HTML = SEED_HTML.replace('player.x -= player.speed * dt;', 'player.x -= playerSpeed * dt;');
const bugLine = BUGGY_HTML.split('\n').findIndex((l) => l.includes('playerSpeed')) + 1;

const seedHtml = (code = SEED_HTML) => [
  { role: 'user', content: 'Mach mir ein Ausweich-Spiel als Webseite: Rote Kugeln fallen von oben, man weicht mit den Pfeiltasten aus.' },
  { role: 'assistant', content: `Hier ist dein Ausweich-Spiel:\n\n**index.html**\n\`\`\`html\n${code}\n\`\`\`\n\nMit den Pfeiltasten oder A/D bewegst du die blaue Kugel. Leertaste startet, R startet neu.` },
];
const seedPy = () => [
  { role: 'user', content: 'Schreib mir einen kleinen Vokabeltrainer in Python (Deutsch → Englisch).' },
  { role: 'assistant', content: `Hier ist dein Vokabeltrainer:\n\n**vokabeln.py**\n\`\`\`python\n${SEED_PY}\n\`\`\`\n\nStarte ihn mit „Ausführen“ und tippe die englischen Wörter ein.` },
];

const hex = (c) => {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(c).trim());
  if (!m) return null;
  let h = m[1];
  if (h.length === 3) h = [...h].map((x) => x + x).join('');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
};
const greenish = (c) => {
  if (/green|lime|grün/i.test(c)) return true;
  const rgb = hex(c);
  if (rgb) return rgb[1] > rgb[0] + 30 && rgb[1] > rgb[2] + 10;
  const hsl = /hsl\(\s*(\d+)/i.exec(c);
  return !!hsl && +hsl[1] >= 80 && +hsl[1] <= 160;
};

const TASKS = [
  {
    id: 'farbe-tempo',
    seed: () => seedHtml(),
    file: 'index.html',
    ask: 'Mach den Spieler schneller und ändere seine Farbe zu Grün.',
    verify: (c) => {
      const p = /player\s*=\s*\{[^}]*\}/.exec(c);
      const sp = p && /speed:\s*(\d+)/.exec(p[0]);
      const col = p && /color:\s*['"`]([^'"`]+)['"`]/.exec(p[0]);
      return !!(sp && +sp[1] > 380 && col && greenish(col[1]));
    },
  },
  {
    id: 'highscore',
    seed: () => seedHtml(),
    file: 'index.html',
    ask: 'Füge einen Highscore hinzu, der oben rechts angezeigt wird und nach Game Over erhalten bleibt.',
    verify: (c) => /(high|best|rekord)/i.test(c) && /fillText\([^)]*(high|best|rekord)/i.test(c),
  },
  {
    id: 'schwieriger',
    seed: () => seedHtml(),
    file: 'index.html',
    ask: 'Die Gegner sollen mit der Zeit immer schneller werden und häufiger kommen.',
    verify: (c, before) => {
      const pick = (s) => (/function spawnEnemy[\s\S]*?\n\}/.exec(s) || [''])[0] + (/spawnTimer\s*=\s*[^;]+;/.exec(s.slice(s.indexOf('spawnEnemy();'))) || [''])[0];
      return pick(c) !== pick(before) && /(score|time|zeit|level|difficulty|schwier|elapsed|speedup|faktor|multiplier)/i.test(pick(c));
    },
  },
  {
    id: 'fehler-fix',
    seed: () => seedHtml(BUGGY_HTML),
    file: 'index.html',
    ask: `🔍 Selbstprüfung: In deinem Code wurden Fehler gefunden, bevor er gestartet wurde:\n\`\`\`\nindex.html Zeile ${bugLine}: ReferenceError: playerSpeed is not defined\n\`\`\`\n(Beim Testlauf hat FORGE das Programm kurz unsichtbar gestartet, ein paar Tasten gedrückt, geklickt und 1–5 eingegeben.)\nBehebe genau diese Fehler. Ändere nur die betroffenen Stellen mit SEARCH/REPLACE-Änderungsblöcken (Dateiname fett darüber). Nur wenn sich sehr viel ändert: ganze Datei.`,
    verify: (c) => !/playerSpeed/.test(c) || /(let|const|var)\s+playerSpeed\b/.test(c),
    think: 'mini',
  },
  {
    id: 'py-falsche-woerter',
    seed: () => seedPy(),
    file: 'vokabeln.py',
    ask: 'Zeig am Ende zusätzlich an, welche Wörter falsch waren.',
    verify: (c) => /falsch/i.test(c) && /append|\+=\s*\[|\.add\(/.test(c) && /for /.test(c),
  },
  { id: 'kette', chain: ['farbe-tempo', 'highscore'], file: 'index.html' },
  { id: 'ganze-datei', seed: () => seedHtml(), file: 'index.html', ask: 'Mach den Spieler schneller und ändere seine Farbe zu Grün.', noEdits: true, verifyFrom: 'farbe-tempo' },
];

function toPlain(it) {
  const m = it.m;
  if (m.role === 'assistant') return { role: 'assistant', content: it.text != null ? it.text : m.content };
  let c = m.content;
  for (const [f, code] of Object.entries(m.snapshot || {})) {
    if (it.plan && it.plan.snap.has(f)) continue;
    const lang = f.endsWith('.py') ? 'python' : f.endsWith('.html') ? 'html' : '';
    c += `\n\n(Von FORGE: Aktueller Stand von **${f}** mit allen bisherigen Änderungen – SEARCH-Zeilen müssen genau hieraus kopiert sein)\n\`\`\`${lang}\n${code}\n\`\`\``;
  }
  return { role: 'user', content: c };
}

function syntaxOk(file, code) {
  try {
    if (file.endsWith('.py')) {
      const f = path.join(os.tmpdir(), 'forge-bench-' + Date.now() + '.py');
      fs.writeFileSync(f, code);
      execFileSync('python3', ['-c', 'import ast,sys; ast.parse(open(sys.argv[1], encoding="utf-8").read())', f], { stdio: 'pipe' });
      return true;
    }
    const re = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
    let m;
    let n = 0;
    while ((m = re.exec(code))) {
      new vm.Script(m[1]);
      n++;
    }
    return n > 0;
  } catch {
    return false;
  }
}

const llama = await getLlama({ gpu: false });
const model = await llama.loadModel({ modelPath: MODEL });
const context = await model.createContext({ contextSize: { min: 4096, max: 16384 } });
const sequence = context.getSequence({ tokenPredictor: new InputLookupTokenPredictor({ patternLength: { min: 2 }, predictionLength: { max: 8 } }) });
const session = new LlamaChatSession({ contextSequence: sequence, autoDisposeSequence: false });
console.log(`Modell geladen: ${path.basename(MODEL)} · Kontext ${context.contextSize} · Threads ${context.currentThreads ?? '?'} · Nachdenken ${THINK}`);

const toItem = (m) => (m.role === 'system' ? { type: 'system', text: m.content } : m.role === 'user' ? { type: 'user', text: m.content } : { type: 'model', response: [m.content] });
async function generate(messages, think) {
  // Gemeinsamen Anfang (Systemprompt + Startprogramm) nur einmal einlesen: vorladen + Checkpoint
  const tPre = Date.now();
  session.setChatHistory(messages.slice(0, -1).map(toItem));
  await session.preloadPrompt('');
  if (sequence.needsCheckpoints) await sequence.takeCheckpoint();
  session.setChatHistory(messages.slice(0, -1).map(toItem));
  let tokens = 0;
  let thoughtTok = 0;
  let tFirst = 0;
  const t0 = Date.now();
  let thought = '';
  const text = await session.prompt(messages[messages.length - 1].content, {
    temperature: 0.6,
    topP: 0.95,
    topK: 20,
    maxTokens: MAXTOK,
    budgets: { thoughtTokens: think },
    onResponseChunk: (ch) => {
      if (ch.type === 'segment' && ch.segmentType === 'thought' && ch.text) thought += ch.text;
    },
    onToken: (t) => {
      if (!tFirst) tFirst = Date.now();
      tokens += t.length;
    },
  });
  const secs = (Date.now() - t0) / 1000;
  const genSecs = tFirst ? (Date.now() - tFirst) / 1000 : secs;
  thoughtTok = thought ? model.tokenize(thought).length : 0;
  return { text, tokens, thoughtTok, secs, preSecs: (t0 - tPre) / 1000, promptSecs: tFirst ? (tFirst - t0) / 1000 : 0, tps: genSecs > 0 ? tokens / genSecs : 0, thought };
}

async function runStep(messages, ask, file, { noEdits = false, think = THINK } = {}) {
  messages.push({ role: 'user', content: ask });
  addSnapshot(messages);
  const before = analyze(messages).latest[file]?.code || '';
  const h = buildHistory(messages, { maxTokens: Math.floor(context.contextSize * 0.62) - 1600 });
  const sys = { role: 'system', content: codeSystemPrompt('FORGE', { edits: !noEdits }) };
  const plain = [sys, ...h.items.map(toPlain)];
  const g = await generate(plain, think === 'mini' ? (THINK ? Math.min(250, THINK) : 0) : think);
  messages.push({ role: 'assistant', content: g.text });
  const idx = messages.length - 1;
  const an = analyze(messages);
  const r = an.results.get(idx) || { blocks: [], res: [] };
  const edits = r.blocks.filter((b) => b.edit);
  const fulls = r.blocks.filter((b) => !b.edit && b.closed && b.code.split('\n').length > 5);
  const res = r.res.filter(Boolean);
  const after = an.latest[file]?.code || before;
  return {
    format: edits.length ? (fulls.length ? 'gemischt' : 'änderung') : fulls.length ? 'ganze datei' : 'kein code',
    stellen: edits.reduce((s, b) => s + (b.edits || []).length, 0),
    applied: res.length ? res.every((x) => x.ok) : fulls.length > 0,
    how: res.flatMap((x) => x.how || []),
    failed: res.flatMap((x) => x.failed || []).map((e) => e.search.slice(0, 200)),
    changed: after !== before,
    syntax: syntaxOk(file, after),
    lazy: lazyPlaceholders(after).length,
    before,
    after,
    promptTokens: h.tokens,
    ...g,
  };
}

const results = [];
const byId = Object.fromEntries(TASKS.map((t) => [t.id, t]));
for (const t of TASKS) {
  if (ONLY && !ONLY.has(t.id)) continue;
  const t0 = Date.now();
  let r;
  if (t.chain) {
    const msgs = byId[t.chain[0]].seed();
    const steps = [];
    for (const id of t.chain) {
      const s = await runStep(msgs, byId[id].ask, t.file);
      s.ok = s.syntax && s.applied && byId[id].verify(s.after, s.before);
      steps.push({ id, ...s });
    }
    const last = steps[steps.length - 1];
    r = { ...last, steps: steps.map(({ id, ok, format, applied, tokens, secs }) => ({ id, ok, format, applied, tokens, secs })), ok: steps.every((s) => s.ok), snapshot: msgs.some((m) => m.snapshot) };
  } else {
    r = await runStep(t.seed(), t.ask, t.file, { noEdits: !!t.noEdits, think: t.think || THINK });
    const v = t.verify || byId[t.verifyFrom].verify;
    r.ok = r.syntax && r.applied && v(r.after, r.before);
  }
  r.id = t.id;
  r.total = (Date.now() - t0) / 1000;
  results.push(r);
  console.log(`\n=== ${t.id}: ${r.ok ? '✅' : '❌'} Format=${r.format} angewendet=${r.applied} Syntax=${r.syntax} geändert=${r.changed} Stellen=${r.stellen} (${r.how.join(',')}) · ${r.tokens} Token (${r.thoughtTok} Denken) in ${r.secs.toFixed(0)} s (Vorladen ${r.preSecs.toFixed(0)} s, Prompt ${r.promptSecs.toFixed(0)} s, ${r.tps.toFixed(1)} Tok/s)`);
  if (r.failed.length) console.log('  Nicht gefunden:', JSON.stringify(r.failed));
  console.log('--- Antwort ---\n' + r.text + '\n---------------');
  fs.writeFileSync(OUT, JSON.stringify(results, null, 1));
}

// Zusammenfassung
const row = (r) => `| ${r.id} | ${r.ok ? '✅' : '❌'} | ${r.format} | ${r.applied ? 'ja' : 'nein'} | ${r.syntax ? 'ok' : 'Fehler'} | ${r.tokens} | ${r.secs.toFixed(0)} s | ${r.tps.toFixed(1)} |`;
let md = `## FORGE Änderungs-Benchmark (${path.basename(MODEL)}, CPU, Nachdenken ${THINK})\n\n| Aufgabe | Ergebnis | Format | Angewendet | Syntax | Token | Zeit | Tok/s |\n|---|---|---|---|---|---|---|---|\n${results.map(row).join('\n')}\n`;
const e = results.find((r) => r.id === 'farbe-tempo');
const f = results.find((r) => r.id === 'ganze-datei');
if (e && f) md += `\n**Gleiche Aufgabe:** Änderungsblock ${e.tokens} Token / ${e.secs.toFixed(0)} s vs. ganze Datei ${f.tokens} Token / ${f.secs.toFixed(0)} s → **${(f.secs / Math.max(1, e.secs)).toFixed(1)}× schneller**\n`;
const passed = results.filter((r) => r.ok).length;
md += `\n**${passed} von ${results.length} Aufgaben bestanden.**\n`;
console.log('\n' + md);
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
await context.dispose();
await model.dispose();
process.exit(0);
