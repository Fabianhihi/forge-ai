// FORGE AI – Selbstprüfung: Code der KI prüfen, bevor du ihn startest.
// Python: Syntax, unbekannte Namen, fehlende Module (pyflakes, führt nichts aus).
// JavaScript/TypeScript: Syntax. HTML: Syntax der Skripte + kurzer unsichtbarer Testlauf mit Klicks und Tasten.
const { BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');
const runner = require('./runner');

const CHECK_DIR = path.join(os.tmpdir(), 'forge-check');
const VENDOR = path.join(__dirname, 'vendor');
const NODE = process.execPath; // Electron als Node

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function run(bin, args, { cwd, env, timeout = 20000 } = {}) {
  return new Promise((resolve) => {
    let out = '';
    let err = '';
    let done = false;
    const cp = spawn(bin, args, { cwd, env, windowsHide: true });
    const t = setTimeout(() => {
      try {
        cp.kill();
      } catch {}
    }, timeout);
    cp.stdout.on('data', (d) => (out += d));
    cp.stderr.on('data', (d) => (err += d));
    const fin = (code, e) => {
      if (done) return;
      done = true;
      clearTimeout(t);
      resolve({ code, out, err: e ? e.message : err });
    };
    cp.on('error', (e) => fin(-1, e));
    cp.on('close', (code) => fin(code));
  });
}

const lastJson = (s) => {
  const line = String(s).trim().split('\n').reverse().find((l) => l.trim().startsWith('['));
  try {
    return line ? JSON.parse(line) : null;
  } catch {
    return null;
  }
};

// ---------- Python ----------
const PY_CHECK = String.raw`
import sys, os, json, ast, importlib.util
vendor = sys.argv[1]
sys.path.insert(1, vendor)
res = []
try:
    from pyflakes import api
except Exception as e:
    print(json.dumps([{"file": "", "line": 0, "msg": "Prüfer nicht verfügbar: %s" % e, "kind": "skip"}]))
    sys.exit(0)
ERR = {"UndefinedName", "UndefinedLocal", "UndefinedExport", "DuplicateArgument", "ReturnOutsideFunction",
       "YieldOutsideFunction", "ContinueOutsideLoop", "BreakOutsideLoop", "DefaultExceptNotLast",
       "TwoStarredExpressions", "TooManyExpressionsInStarredAssignment", "PercentFormatMissingArgument",
       "PercentFormatPositionalCountMismatch", "PercentFormatExpectedMapping", "PercentFormatExpectedSequence",
       "StringDotFormatMissingArgument", "ForwardAnnotationSyntaxError", "InvalidPrintSyntax", "RaiseNotImplemented"}
cur = {"f": ""}
class R:
    def unexpectedError(self, filename, msg):
        res.append({"file": cur["f"], "line": 0, "msg": str(msg), "kind": "error"})
    def syntaxError(self, filename, msg, lineno, offset, text):
        t = (text or "").strip()
        res.append({"file": cur["f"], "line": lineno or 0, "msg": "SyntaxError: %s%s" % (msg, (" → " + t) if t else ""), "kind": "error"})
    def flake(self, m):
        name = type(m).__name__
        if name in ERR:
            res.append({"file": cur["f"], "line": m.lineno, "msg": m.message % m.message_args, "kind": "error", "type": name})
seen = set()
local = {os.path.splitext(f)[0] for f in os.listdir(".")}
for f in sys.argv[2:]:
    cur["f"] = f
    try:
        code = open(f, encoding="utf-8").read()
    except Exception as e:
        continue
    api.check(code, f, R())
    try:
        tree = ast.parse(code)
    except SyntaxError:
        continue
    for node in ast.walk(tree):
        names = []
        if isinstance(node, ast.Import):
            names = [a.name for a in node.names]
        elif isinstance(node, ast.ImportFrom) and node.level == 0 and node.module:
            names = [node.module]
        for n in names:
            top = n.split(".")[0]
            if top in seen or top in local:
                continue
            seen.add(top)
            try:
                found = importlib.util.find_spec(top) is not None
            except Exception:
                found = True
            if not found:
                res.append({"file": f, "line": getattr(node, "lineno", 0), "msg": "Modul '%s' ist nicht installiert" % top, "kind": "missing", "module": top})
print(json.dumps(res))
`;

async function checkPython(dir, pyFiles) {
  const rt = runner.detectRuntimes().python;
  const c = rt && rt._cmd;
  if (!c) {
    if (rt && rt.auto) runner.ensurePython().catch(() => {}); // fürs nächste Mal vorbereiten
    return { skipped: 'Python wird gerade eingerichtet' };
  }
  fs.writeFileSync(path.join(dir, '_forge_check.py'), PY_CHECK);
  const env = { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1', PYTHONDONTWRITEBYTECODE: '1', ...(c.forge ? { PYTHONNOUSERSITE: '1' } : {}) };
  const r = await run(c.bin, [...c.pre, '_forge_check.py', VENDOR, ...pyFiles], { cwd: dir, env, timeout: 30000 });
  const list = lastJson(r.out);
  if (!list) return { skipped: 'Python-Prüfung fehlgeschlagen: ' + (r.err || r.out).trim().split('\n').pop() };
  if (list.some((p) => p.kind === 'skip')) return { skipped: list[0].msg };
  return { problems: list };
}

// ---------- Testlauf: das Programm kurz unsichtbar starten und Laufzeitfehler finden ----------
// Nur, wenn der Code nichts Gefährliches tut (keine anderen Programme, kein Internet, keine Dateien
// außerhalb des Testordners). Fenster-Programme (tkinter …) werden nicht gestartet, pygame läuft unsichtbar.
const RISKY_PY = /\b(subprocess|os\.(system|popen|remove|unlink|rmdir|removedirs|rename|replace|kill|chdir|startfile|exec\w*|spawn\w*|walk|listdir|scandir)|shutil|socket|requests|urllib|http\.client|webbrowser|ctypes|winreg|winsound|smtplib|ftplib|telnetlib|paramiko|pyautogui|pynput|keyboard|mouse|win32\w*|multiprocessing|signal|getpass|expanduser|home\(\)|getenv|environ|__import__|importlib|glob)\b|\b(eval|exec)\s*\(|['"][A-Za-z]:[\\/]|['"]\/(home|Users|etc|usr|var|tmp|root|mnt)\b/;
const GUI_PY = /^\s*(import|from)\s+(tkinter|turtle|PyQt\d?|PySide\d?|wx|kivy|pyglet|arcade|ursina|panda3d|customtkinter)\b/m;
const RISKY_JS = /\b(child_process|cluster|worker_threads|dgram|net|tls|https?|http2|dns|os|vm|inspector|readline\/promises)\b['"]|\.(rmSync|rm|unlink|unlinkSync|rmdir|rmdirSync|rename|renameSync|chmod|chmodSync|chown|symlink|symlinkSync)\s*\(|\bhomedir\b|process\.(env|kill|chdir|exit\s*\(\s*\)\s*;?\s*\/\/)|\beval\s*\(|new Function\s*\(|['"][A-Za-z]:[\\/]|['"]\/(home|Users|etc|usr|var|tmp|root|mnt)\b|\bfetch\s*\(|require\s*\(\s*[^'"\s]/;

const PY_RUN = String.raw`
import sys, os, runpy
entry = sys.argv[1]
sys.argv = [entry]
sys.path.insert(0, os.getcwd())
if os.environ.get("FORGE_TEST_PYGAME") == "1":
    try:
        import pygame
        _get = pygame.event.get
        _n = [0]
        _keys = [pygame.K_SPACE, pygame.K_RETURN, pygame.K_RIGHT, pygame.K_UP, pygame.K_LEFT, pygame.K_DOWN, pygame.K_w, pygame.K_a, pygame.K_s, pygame.K_d, pygame.K_r, pygame.K_1]
        def _fake(*a, **k):
            ev = list(_get(*a, **k))
            _n[0] += 1
            i = _n[0]
            try:
                if i == 6:
                    ev += [pygame.event.Event(pygame.MOUSEMOTION, pos=(320, 240), rel=(4, 2), buttons=(0, 0, 0)),
                           pygame.event.Event(pygame.MOUSEBUTTONDOWN, button=1, pos=(320, 240)),
                           pygame.event.Event(pygame.MOUSEBUTTONUP, button=1, pos=(320, 240))]
                j = i - 10
                if j >= 0 and j % 3 == 0 and j // 3 < len(_keys):
                    key = _keys[j // 3]
                    nm = pygame.key.name(key)
                    ev.append(pygame.event.Event(pygame.KEYDOWN, key=key, mod=0, unicode=nm if len(nm) == 1 else ("\r" if key == pygame.K_RETURN else (" " if key == pygame.K_SPACE else "")), scancode=0))
                elif j >= 1 and j % 3 == 1 and (j - 1) // 3 < len(_keys):
                    ev.append(pygame.event.Event(pygame.KEYUP, key=_keys[(j - 1) // 3], mod=0, unicode="", scancode=0))
            except Exception:
                pass
            return ev
        pygame.event.get = _fake
    except Exception:
        pass
runpy.run_path(entry, run_name="__main__")
`;

function killTree(cp) {
  if (!cp || cp.exitCode !== null) return;
  try {
    if (process.platform === 'win32') spawn('taskkill', ['/PID', String(cp.pid), '/T', '/F'], { windowsHide: true });
    else process.kill(-cp.pid, 'SIGKILL');
  } catch {
    try {
      cp.kill('SIGKILL');
    } catch {}
  }
}

// Programm starten, ein paar Eingaben schicken, nach ms Millisekunden beenden
function trialRun(bin, args, { cwd, env, ms = 3500, stdin = '' }) {
  return new Promise((resolve) => {
    let out = '';
    let err = '';
    let done = false;
    let timedOut = false;
    const cp = spawn(bin, args, { cwd, env, windowsHide: true, detached: process.platform !== 'win32' });
    const cap = (s, d) => (s.length > 200000 ? s : s + d);
    cp.stdout.on('data', (d) => (out = cap(out, String(d))));
    cp.stderr.on('data', (d) => (err = cap(err, String(d))));
    cp.stdin.on('error', () => {});
    try {
      cp.stdin.end(stdin);
    } catch {}
    const t = setTimeout(() => {
      timedOut = true;
      killTree(cp);
    }, ms);
    const fin = (code, e) => {
      if (done) return;
      done = true;
      clearTimeout(t);
      resolve({ code, out, err: e ? e.message : err, timedOut });
    };
    cp.on('error', (e) => fin(-1, e));
    cp.on('close', (code) => fin(code));
  });
}

// Letzten Python-Fehler aus einem Traceback holen (Datei + Zeile im Code der KI)
function pyTraceback(text, names) {
  const lines = String(text).split(/\r?\n/);
  const start = lines.map((l, i) => (/^Traceback \(most recent call last\)/.test(l) ? i : -1)).filter((i) => i >= 0).pop();
  if (start == null) return null;
  let file = '';
  let line = 0;
  for (const l of lines.slice(start)) {
    const m = /^\s*File "(.+?)", line (\d+)/.exec(l);
    if (m && names.has(path.basename(m[1]))) {
      file = path.basename(m[1]);
      line = +m[2];
    }
  }
  const msg = lines
    .slice(start)
    .filter((l) => l.trim() && !/^\s/.test(l) && !/^Traceback/.test(l))
    .pop();
  return msg ? { file, line, msg: msg.trim() } : null;
}

async function trialPython(dir, entry, files) {
  const rt = runner.detectRuntimes().python;
  const c = rt && rt._cmd;
  if (!c) return { skipped: 'Testlauf: Python fehlt' };
  const code = Object.entries(files)
    .filter(([n]) => /\.py$/i.test(n))
    .map(([, v]) => String(v))
    .join('\n');
  if (GUI_PY.test(code)) return { skipped: 'Testlauf übersprungen (Fenster-Programm)' };
  if (RISKY_PY.test(code)) return { skipped: 'Testlauf übersprungen (greift auf System, Dateien oder Internet zu)' };
  fs.writeFileSync(path.join(dir, '_forge_run.py'), PY_RUN);
  const env = {
    ...process.env,
    PYTHONIOENCODING: 'utf-8',
    PYTHONUTF8: '1',
    PYTHONDONTWRITEBYTECODE: '1',
    SDL_VIDEODRIVER: 'dummy',
    SDL_AUDIODRIVER: 'dummy',
    PYGAME_HIDE_SUPPORT_PROMPT: '1',
    MPLBACKEND: 'Agg',
    FORGE_TEST_PYGAME: /^\s*(import|from)\s+pygame\b/m.test(code) ? '1' : '0',
    ...(c.forge ? { PYTHONNOUSERSITE: '1' } : {}),
  };
  const r = await trialRun(c.bin, [...c.pre, '-u', '_forge_run.py', path.basename(entry)], { cwd: dir, env, ms: 4000, stdin: '1\n2\n3\n4\n5\n' });
  if (r.timedOut || r.code === 0) return { problems: [] };
  const names = new Set(Object.keys(files).map((n) => path.basename(n)));
  const tb = pyTraceback(r.err, names);
  // Eingabe zu Ende (wir schicken nur ein paar Testeingaben) oder Abbruch ist kein Fehler des Programms
  if (!tb || /^(EOFError|KeyboardInterrupt|SystemExit)\b/.test(tb.msg)) return { problems: [] };
  if (!tb.file) return { problems: [] }; // Fehler nur in Bibliotheken ohne eigene Zeile → nicht sicher genug
  return { problems: [{ file: tb.file, line: tb.line, msg: 'Beim Testlauf: ' + tb.msg, kind: 'error', type: 'Runtime' }] };
}

async function trialNode(dir, entry, files) {
  const code = Object.entries(files)
    .filter(([n]) => /\.(m?js|cjs)$/i.test(n))
    .map(([, v]) => String(v))
    .join('\n');
  if (RISKY_JS.test(code)) return { skipped: 'Testlauf übersprungen (greift auf System, Dateien oder Internet zu)' };
  const r = await trialRun(NODE, ['--no-warnings', path.basename(entry)], { cwd: dir, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, ms: 3000, stdin: '1\n2\n3\n4\n5\n' });
  if (r.timedOut || r.code === 0) return { problems: [] };
  const names = new Set(Object.keys(files).map((n) => path.basename(n)));
  const err = String(r.err);
  const msgLine = err.split(/\r?\n/).find((l) => /^\w*(Error|Exception)\b.*:|^Uncaught /.test(l.trim()));
  if (!msgLine || /ERR_USE_AFTER_CLOSE|readline was closed/i.test(err)) return { problems: [] };
  let file = '';
  let line = 0;
  const fm = [...err.matchAll(/([^\s(]+\.(?:m?js|cjs)):(\d+)(?::\d+)?/g)].find((m) => names.has(path.basename(m[1].replace(/^file:\/\//, ''))));
  if (fm) {
    file = path.basename(fm[1].replace(/^file:\/\//, ''));
    line = +fm[2];
  }
  if (!file) return { problems: [] };
  return { problems: [{ file, line, msg: 'Beim Testlauf: ' + msgLine.trim(), kind: 'error', type: 'Runtime' }] };
}

// ---------- JavaScript / TypeScript (nur Syntax, nichts wird ausgeführt) ----------
const JS_CHECK = String.raw`
const vm = require('vm');
const fs = require('fs');
let strip = null;
try { strip = require('module').stripTypeScriptTypes; } catch {}
const out = [];
for (const s of JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))) {
  let code = s.code;
  const name = '__forge_' + s.n + (s.module ? '.mjs' : '.js');
  try {
    if (s.ts) {
      if (!strip) continue;
      code = strip(code, { mode: 'transform' });
    }
    const isModule = s.module || /^\s*(import\s+[\w{*'"]|import\s*\(|export\s)/m.test(code);
    if (isModule) {
      if (!vm.SourceTextModule) continue;
      new vm.SourceTextModule(code, { identifier: name });
    } else new vm.Script(code, { filename: name });
  } catch (e) {
    const isSyntax = e && (e.name === 'SyntaxError' || e.code === 'ERR_INVALID_TYPESCRIPT_SYNTAX');
    if (!isSyntax) continue;
    const m = String(e.stack || '').match(/__forge_\d+\.m?js:(\d+)/) || String(e.message).match(/\((\d+):\d+\)/);
    out.push({ file: s.file, line: (m ? +m[1] : 0) + (s.offset || 0), msg: 'SyntaxError: ' + String(e.message).split('\n')[0], kind: 'error' });
  }
}
console.log(JSON.stringify(out));
`;

async function checkJs(dir, sources) {
  if (!sources.length) return { problems: [] };
  fs.writeFileSync(path.join(dir, '_forge_jscheck.js'), JS_CHECK);
  fs.writeFileSync(path.join(dir, '_forge_sources.json'), JSON.stringify(sources.map((s, n) => ({ ...s, n }))));
  const r = await run(NODE, ['--experimental-vm-modules', '--no-warnings', '_forge_jscheck.js', '_forge_sources.json'], {
    cwd: dir,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    timeout: 20000,
  });
  const list = lastJson(r.out);
  if (!list) return { skipped: 'JavaScript-Prüfung fehlgeschlagen' };
  return { problems: list };
}

// Inline-Skripte aus HTML holen (mit Zeilenversatz für richtige Zeilennummern)
function htmlScripts(file, html) {
  const out = [];
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html))) {
    const attrs = m[1] || '';
    if (/\bsrc\s*=/i.test(attrs)) continue;
    const type = (/\btype\s*=\s*["']?([^"'\s>]+)/i.exec(attrs) || [])[1] || '';
    if (type && !/^(module|text\/javascript|application\/javascript|javascript)$/i.test(type)) continue;
    const before = html.slice(0, m.index + m[0].indexOf('>') + 1);
    const offset = (before.match(/\n/g) || []).length;
    if (m[2].trim()) out.push({ file, code: m[2], module: /^module$/i.test(type), offset });
  }
  return out;
}

// ---------- HTML: unsichtbarer Testlauf ----------
async function smokeWeb(files, entry, ms = 3500, models = null) {
  const { id, url } = runner.createPreview({ files, entry, test: true, models });
  const problems = [];
  const seen = new Set();
  const add = (msg, line, file) => {
    const key = msg + '|' + line;
    if (seen.has(key) || problems.length >= 8) return;
    seen.add(key);
    problems.push({ file: file || entry, line: line || 0, msg, kind: 'error' });
  };
  const w = new BrowserWindow({
    show: false,
    width: 960,
    height: 720,
    webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: false },
  });
  try {
    const wc = w.webContents;
    wc.setAudioMuted(true);
    wc.setFrameRate(30);
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    wc.on('will-navigate', (e, u) => {
      if (!String(u).startsWith('forge-run://')) e.preventDefault();
    });
    wc.on('console-message', (e, ...a) => {
      // Electron 35+: Daten im Event-Objekt, ältere Versionen: einzelne Argumente
      const level = e && e.level !== undefined ? e.level : a[0];
      const message = e && e.message !== undefined ? e.message : a[1];
      const line = e && e.lineNumber !== undefined ? e.lineNumber : a[2];
      const src = e && e.sourceId !== undefined ? e.sourceId : a[3];
      if (!(level === 'error' || level === 3)) return;
      if (/favicon|Failed to load resource/i.test(message)) return; // fehlende Dateien melden wir selbst
      const file = String(src || '').startsWith('forge-run://') ? decodeURIComponent(String(src).split('/').slice(4).join('/')) : entry;
      add(String(message).replace(/^Uncaught\s+/, ''), line, file);
    });
    wc.on('render-process-gone', (_e, d) => add('Die Seite ist abgestürzt (' + (d && d.reason) + ')', 0));
    let loaded = true;
    await Promise.race([
      w.loadURL(url).catch((err) => {
        loaded = false;
        add('Seite konnte nicht geladen werden: ' + err.message, 0);
      }),
      sleep(8000),
    ]);
    if (loaded && !w.isDestroyed()) {
      await sleep(700);
      // Wie ein Spieler: klicken und ein paar typische Tasten drücken
      const send = (ev) => {
        try {
          if (!w.isDestroyed()) wc.sendInputEvent(ev);
        } catch {}
      };
      send({ type: 'mouseMove', x: 480, y: 360 });
      send({ type: 'mouseDown', x: 480, y: 360, button: 'left', clickCount: 1 });
      send({ type: 'mouseUp', x: 480, y: 360, button: 'left', clickCount: 1 });
      for (const key of ['Space', 'Enter', 'Right', 'Up', 'Left', 'W', 'D', 'Down', 'S', 'A']) {
        await sleep(110);
        send({ type: 'keyDown', keyCode: key });
        if (key.length === 1) send({ type: 'char', keyCode: key.toLowerCase() });
        await sleep(60);
        send({ type: 'keyUp', keyCode: key });
      }
      await sleep(Math.max(500, ms - 2600));
    }
    const pv = runner.previewInfo(id);
    if (pv && pv.missing) for (const f of pv.missing) add(`Datei „${f}“ fehlt (Bilder/Sounds müssen im Code erzeugt werden)`, 0);
  } finally {
    if (!w.isDestroyed()) w.destroy();
    runner.dropPreview(id);
  }
  return { problems };
}

// ---------- Hauptfunktion ----------
// spec: { kind: 'python'|'javascript'|'typescript'|'web', files: {name: code}, entry }
async function check(spec) {
  const files = spec.files || {};
  const dir = path.join(CHECK_DIR, Date.now().toString(36) + Math.random().toString(36).slice(2, 6));
  fs.mkdirSync(dir, { recursive: true });
  const result = { problems: [], checked: [], skipped: [] };
  const merge = (r, label) => {
    if (r.skipped) result.skipped.push(r.skipped);
    else result.checked.push(label);
    if (r.problems) result.problems.push(...r.problems);
  };
  try {
    for (const [name, content] of Object.entries(files)) {
      const safe = path.basename(name).replace(/[^\w.\- ]+/g, '_');
      if (safe && !safe.startsWith('_forge_')) fs.writeFileSync(path.join(dir, safe), content);
    }
    // Nur die Dateien prüfen, die die KI gerade geschrieben hat (die anderen liegen nur zum Importieren dabei)
    const focus = Array.isArray(spec.focus) && spec.focus.length ? new Set(spec.focus.map((f) => path.basename(f))) : null;
    const names = Object.keys(files)
      .map((n) => path.basename(n))
      .filter((n) => !focus || focus.has(n));
    const entry = path.basename(spec.entry || '');
    if (spec.kind === 'python') {
      const st = await checkPython(dir, names.filter((n) => /\.py$/i.test(n)));
      merge(st, 'Syntax & Namen');
      // Testlauf nur, wenn die Prüfung oben sauber war und keine Module fehlen
      if (spec.runTest !== false && !st.skipped && !(st.problems || []).length && /\.py$/i.test(entry)) merge(await trialPython(dir, entry, files), 'Testlauf');
    } else if (spec.kind === 'javascript' || spec.kind === 'typescript') {
      const src = names.filter((n) => /\.(m?js|cjs|ts|mts)$/i.test(n)).map((n) => ({ file: n, code: files[n] || files[Object.keys(files).find((k) => path.basename(k) === n)], ts: /\.m?ts$/i.test(n), module: /\.m(js|ts)$/i.test(n) }));
      const st = await checkJs(dir, src);
      merge(st, 'Syntax');
      if (spec.runTest !== false && spec.kind === 'javascript' && !st.skipped && !(st.problems || []).length && /\.(m?js|cjs)$/i.test(entry)) merge(await trialNode(dir, entry, files), 'Testlauf');
    } else if (spec.kind === 'web') {
      const src = [];
      for (const [n, c] of Object.entries(files)) {
        const b = path.basename(n);
        if (focus && !focus.has(b) && b !== path.basename(spec.entry || '')) continue;
        if (/\.html?$/i.test(b)) src.push(...htmlScripts(b, String(c)));
        else if (/\.m?js$/i.test(b)) src.push({ file: b, code: String(c), module: /\.mjs$/i.test(b) });
      }
      const syn = await checkJs(dir, src);
      merge(syn, 'Syntax');
      // Testlauf nur, wenn die Syntax stimmt (sonst ist der Fehler schon klar)
      if (!syn.problems || !syn.problems.length) merge(await smokeWeb(files, spec.entry || 'index.html', spec.ms || 3500, spec.models), 'Testlauf');
    }
  } catch (err) {
    result.skipped.push('Prüfung fehlgeschlagen: ' + err.message);
  } finally {
    fs.rm(dir, { recursive: true, force: true }, () => {});
  }
  return result;
}

module.exports = { check, htmlScripts, pyTraceback };
