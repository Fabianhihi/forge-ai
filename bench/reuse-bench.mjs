// FORGE AI – Wie viel vom Chat muss die KI pro Runde neu einlesen? (Zwischenspeicher bei Qwen3.5 = Hybrid-Modell)
// Misst die Einlesezeit (bis zum ersten Token) für typische Abläufe in FORGE.
import fs from 'fs';
import path from 'path';
import { getLlama, LlamaChatSession, InputLookupTokenPredictor } from 'node-llama-cpp';
import { codeSystemPrompt } from '../src/prompts.js';

const MODEL = process.argv[2];
const here = path.dirname(new URL(import.meta.url).pathname);
const SEED = fs.readFileSync(path.join(here, 'seed-dodge.html'), 'utf8').trimEnd();

const llama = await getLlama({ gpu: false });
const model = await llama.loadModel({ modelPath: MODEL });
const context = await model.createContext({ contextSize: { min: 4096, max: 16384 } });
const sequence = context.getSequence({ tokenPredictor: new InputLookupTokenPredictor({ patternLength: { min: 2 }, predictionLength: { max: 8 } }) });
const session = new LlamaChatSession({ contextSequence: sequence, autoDisposeSequence: false });
console.log(`needsCheckpoints=${sequence.needsCheckpoints}`);

const toItem = (m) => (m.role === 'system' ? { type: 'system', text: m.content } : m.role === 'user' ? { type: 'user', text: m.content } : { type: 'model', response: [m.content] });
const sys = { role: 'system', content: codeSystemPrompt('FORGE', { edits: true }) };
const hist = [
  sys,
  { role: 'user', content: 'Mach mir ein Ausweich-Spiel als Webseite.' },
  { role: 'assistant', content: `Hier ist dein Spiel:\n\n**index.html**\n\`\`\`html\n${SEED}\n\`\`\`\n\nViel Spaß!` },
];

async function turn(label, messages, ask, { preload = false, think = 0 } = {}) {
  let pre = 0;
  if (preload) {
    const t = Date.now();
    session.setChatHistory(messages.map(toItem));
    await session.preloadPrompt('');
    pre = (Date.now() - t) / 1000;
  }
  session.setChatHistory(messages.map(toItem));
  const t0 = Date.now();
  let tFirst = 0;
  const text = await session.prompt(ask, {
    temperature: 0.6,
    topP: 0.95,
    topK: 20,
    maxTokens: 60,
    budgets: { thoughtTokens: think },
    onToken: () => {
      if (!tFirst) tFirst = Date.now();
    },
  });
  const promptSecs = ((tFirst || Date.now()) - t0) / 1000;
  console.log(`${label.padEnd(44)} Einlesen ${promptSecs.toFixed(1).padStart(6)} s${preload ? ` (vorher vorgeladen: ${pre.toFixed(1)} s)` : ''} · Checkpoints ${(sequence.checkpointsMemoryUsage / 1e6).toFixed(0)} MB`);
  messages.push({ role: 'user', content: ask }, { role: 'assistant', content: text });
  return promptSecs;
}

const m = [...hist];
await turn('1) Erste Frage (alles neu)', m, 'Mach den Spieler schneller.');
await turn('2) Nächste Frage (angehängt)', m, 'Und die Gegner rot-orange.');
await turn('3) Nächste Frage mit Nachdenken (700)', m, 'Füge einen Highscore hinzu.', { think: 700 });
await turn('4) Danach ohne Nachdenken (angehängt)', m, 'Mach den Hintergrund dunkelblau.');
await turn('5) Vorgeladen, dann gefragt', m, 'Zeig die Punkte größer an.', { preload: true });
// Alte Datei ausgeblendet (wie FORGE es macht, wenn eine neue Version kommt)
m[2] = { role: 'assistant', content: 'Hier ist dein Spiel:\n\n**index.html**\n[FORGE: Den Code dieser älteren Version von index.html hat FORGE hier ausgeblendet, um Platz zu sparen. Die aktuelle Version steht weiter unten.]\n\nViel Spaß!' };
await turn('6) Frühe Nachricht geändert (Ausblenden)', m, 'Jetzt noch ein Pause-Menü mit P.');
await turn('7) Danach angehängt', m, 'Und Ton beim Treffer.');
// Anderes Gespräch dazwischen (z. B. 3D-Designer), dann zurück
session.setChatHistory([{ type: 'system', text: 'Du baust 3D-Modelle.' }]);
await session.prompt('Baue einen Stuhl.', { maxTokens: 20, budgets: { thoughtTokens: 0 } });
await turn('8) Nach 3D-Designer zurück (ohne Vorladen)', m, 'Mach den Spieler etwas größer.');
session.setChatHistory([{ type: 'system', text: 'Du baust 3D-Modelle.' }]);
await session.prompt('Baue einen Tisch.', { maxTokens: 20, budgets: { thoughtTokens: 0 } });
await turn('9) Nach 3D-Designer zurück (mit Vorladen)', m, 'Mach die Gegner etwas kleiner.', { preload: true });
await context.dispose();
await model.dispose();
process.exit(0);
