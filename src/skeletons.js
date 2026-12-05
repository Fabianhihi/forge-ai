// FORGE AI – Bewährte Grundgerüste für neue Programme. Kleine Modelle bauen damit viel
// zuverlässigere Spiele: Spielschleife, Zustände (Start/Spiel/Game Over), Neustart, Steuerung.

const PYGAME = `import sys
import random
import pygame

pygame.init()
BREITE, HOEHE = 800, 600
screen = pygame.display.set_mode((BREITE, HOEHE))
pygame.display.set_caption("Mein Spiel")
clock = pygame.time.Clock()
font = pygame.font.SysFont(None, 36)
big = pygame.font.SysFont(None, 72)


def text(t, f, farbe, x, y):
    bild = f.render(t, True, farbe)
    screen.blit(bild, bild.get_rect(center=(x, y)))


class Spieler:
    def __init__(self):
        self.rect = pygame.Rect(BREITE // 2 - 20, HOEHE - 80, 40, 40)
        self.tempo = 360  # Pixel pro Sekunde

    def update(self, dt, keys):
        if keys[pygame.K_LEFT] or keys[pygame.K_a]:
            self.rect.x -= int(self.tempo * dt)
        if keys[pygame.K_RIGHT] or keys[pygame.K_d]:
            self.rect.x += int(self.tempo * dt)
        self.rect.clamp_ip(screen.get_rect())

    def draw(self):
        pygame.draw.rect(screen, (80, 200, 255), self.rect, border_radius=6)


def neues_spiel():
    return {"spieler": Spieler(), "punkte": 0, "zustand": "start"}


spiel = neues_spiel()
while True:
    dt = clock.tick(60) / 1000
    for e in pygame.event.get():
        if e.type == pygame.QUIT:
            pygame.quit()
            sys.exit()
        if e.type == pygame.KEYDOWN:
            if spiel["zustand"] == "start" and e.key in (pygame.K_SPACE, pygame.K_RETURN):
                spiel["zustand"] = "spiel"
            elif spiel["zustand"] == "gameover" and e.key in (pygame.K_SPACE, pygame.K_r):
                spiel = neues_spiel()
                spiel["zustand"] = "spiel"

    if spiel["zustand"] == "spiel":
        spiel["spieler"].update(dt, pygame.key.get_pressed())
        # Spiel-Logik: Gegner bewegen, Kollisionen prüfen, Punkte zählen, bei Treffer: spiel["zustand"] = "gameover"

    screen.fill((18, 20, 28))
    spiel["spieler"].draw()
    text(f"Punkte: {spiel['punkte']}", font, (255, 255, 255), 90, 24)
    if spiel["zustand"] == "start":
        text("MEIN SPIEL", big, (255, 210, 80), BREITE // 2, HOEHE // 2 - 40)
        text("Pfeiltasten/A-D bewegen · Leertaste starten", font, (200, 200, 200), BREITE // 2, HOEHE // 2 + 20)
    elif spiel["zustand"] == "gameover":
        text("GAME OVER", big, (255, 90, 90), BREITE // 2, HOEHE // 2 - 40)
        text("R oder Leertaste: nochmal", font, (220, 220, 220), BREITE // 2, HOEHE // 2 + 20)
    pygame.display.flip()`;

const CANVAS = `<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<title>Mein Spiel</title>
<style>
  html, body { margin: 0; height: 100%; background: #111; overflow: hidden; font-family: system-ui, sans-serif; }
  canvas { display: block; }
</style>
</head>
<body>
<canvas id="c"></canvas>
<script>
const cv = document.getElementById('c');
const ctx = cv.getContext('2d');
function resize() { cv.width = innerWidth; cv.height = innerHeight; }
addEventListener('resize', resize); resize();

const keys = {};
addEventListener('keydown', (e) => { keys[e.code] = true; if (e.code === 'Space') e.preventDefault(); onPress(e.code); });
addEventListener('keyup', (e) => { keys[e.code] = false; });
cv.addEventListener('pointerdown', () => onPress('Space'));

// Töne ohne Dateien
let audio = null;
function beep(freq = 440, dur = 0.08) {
  try {
    audio = audio || new AudioContext();
    const o = audio.createOscillator(), g = audio.createGain();
    o.frequency.value = freq; g.gain.value = 0.08;
    o.connect(g).connect(audio.destination); o.start(); o.stop(audio.currentTime + dur);
  } catch {}
}

let state, player, score;
function reset() {
  player = { x: cv.width / 2, y: cv.height - 80, w: 40, h: 40, speed: 420 };
  score = 0;
}
function onPress(code) {
  if (state === 'start' && (code === 'Space' || code === 'Enter')) { state = 'play'; beep(660); }
  else if (state === 'over' && (code === 'Space' || code === 'KeyR')) { reset(); state = 'play'; }
}

function update(dt) {
  if (state !== 'play') return;
  if (keys.ArrowLeft || keys.KeyA) player.x -= player.speed * dt;
  if (keys.ArrowRight || keys.KeyD) player.x += player.speed * dt;
  player.x = Math.max(player.w / 2, Math.min(cv.width - player.w / 2, player.x));
  // Spiel-Logik: Gegner bewegen, Kollisionen prüfen, score erhöhen, bei Treffer: state = 'over'
}

function draw() {
  ctx.fillStyle = '#12141c'; ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.fillStyle = '#50c8ff'; ctx.fillRect(player.x - player.w / 2, player.y - player.h / 2, player.w, player.h);
  ctx.fillStyle = '#fff'; ctx.font = '22px system-ui'; ctx.textAlign = 'left';
  ctx.fillText('Punkte: ' + score, 16, 32);
  ctx.textAlign = 'center';
  if (state === 'start') {
    ctx.font = 'bold 54px system-ui'; ctx.fillText('MEIN SPIEL', cv.width / 2, cv.height / 2 - 30);
    ctx.font = '22px system-ui'; ctx.fillText('Pfeiltasten/A-D bewegen · Leertaste oder Klick zum Starten', cv.width / 2, cv.height / 2 + 20);
  } else if (state === 'over') {
    ctx.font = 'bold 54px system-ui'; ctx.fillText('GAME OVER', cv.width / 2, cv.height / 2 - 30);
    ctx.font = '22px system-ui'; ctx.fillText('R oder Leertaste: nochmal', cv.width / 2, cv.height / 2 + 20);
  }
}

let last = performance.now();
function loop(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  update(dt); draw();
  requestAnimationFrame(loop);
}
reset(); state = 'start';
requestAnimationFrame(loop);
</script>
</body>
</html>`;

const THREE_GAME = `<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<title>Mein 3D-Spiel</title>
<style>
  html, body { margin: 0; height: 100%; overflow: hidden; background: #000; font-family: system-ui, sans-serif; }
  #hud { position: fixed; left: 14px; top: 10px; color: #fff; font-size: 20px; text-shadow: 0 1px 3px #000; pointer-events: none; }
</style>
</head>
<body>
<div id="hud">Punkte: 0</div>
<script type="module">
import * as THREE from 'three';

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x87b5e6);
scene.fog = new THREE.Fog(0x87b5e6, 40, 140);
const camera = new THREE.PerspectiveCamera(65, innerWidth / innerHeight, 0.1, 500);

scene.add(new THREE.HemisphereLight(0xffffff, 0x445533, 1.1));
const sun = new THREE.DirectionalLight(0xffffff, 2);
sun.position.set(20, 40, 15); sun.castShadow = true;
scene.add(sun);

const ground = new THREE.Mesh(new THREE.PlaneGeometry(300, 300), new THREE.MeshStandardMaterial({ color: 0x4f8a3c }));
ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true;
scene.add(ground);

const player = new THREE.Mesh(new THREE.BoxGeometry(1, 2, 1), new THREE.MeshStandardMaterial({ color: 0x3aa0ff }));
player.position.y = 1; player.castShadow = true;
scene.add(player);

const keys = {};
addEventListener('keydown', (e) => (keys[e.code] = true));
addEventListener('keyup', (e) => (keys[e.code] = false));
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

let score = 0;
const hud = document.getElementById('hud');
const clock = new THREE.Clock();
const tmp = new THREE.Vector3();

function update(dt) {
  const speed = 8;
  if (keys.KeyW || keys.ArrowUp) player.position.z -= speed * dt;
  if (keys.KeyS || keys.ArrowDown) player.position.z += speed * dt;
  if (keys.KeyA || keys.ArrowLeft) player.position.x -= speed * dt;
  if (keys.KeyD || keys.ArrowRight) player.position.x += speed * dt;
  // Spiel-Logik: Gegner, Sammeln, Kollisionen (z. B. mit Box3 oder Abstand), score erhöhen
  hud.textContent = 'Punkte: ' + score + '  ·  WASD/Pfeiltasten';
  // Kamera folgt dem Spieler weich
  tmp.set(player.position.x, player.position.y + 6, player.position.z + 10);
  camera.position.lerp(tmp, 1 - Math.pow(0.001, dt));
  camera.lookAt(player.position);
}

renderer.setAnimationLoop(() => {
  const dt = Math.min(0.05, clock.getDelta());
  update(dt);
  renderer.render(scene, camera);
});
</script>
</body>
</html>`;

const SKELETONS = [
  { id: 'pygame', lang: 'python', file: 'spiel.py', code: PYGAME, test: (t) => /pygame|python[- ]?spiel|spiel in python|python.*(game|spiel)|(game|spiel).*python/i.test(t) },
  { id: 'three', lang: 'html', file: 'index.html', code: THREE_GAME, test: (t) => /\b3d\b|three\.?js|dreidimensional|ego[- ]?shooter|first[- ]person|third[- ]person|open[- ]?world|minecraft|voxel/i.test(t) && !/python|pygame/i.test(t) },
  {
    id: 'canvas',
    lang: 'html',
    file: 'index.html',
    code: CANVAS,
    test: (t) =>
      /\b(spiel|game|snake|tetris|pong|breakout|flappy|jump ?'?n'? ?run|jump and run|platformer|shooter|space ?invaders|asteroids|pac-?man|arcade|runner|clicker|geschicklichkeit)\b/i.test(t) && !/python|pygame|\b3d\b|three|java\b|c#|unity|unreal|godot|minecraft|roblox|lua/i.test(t),
  },
];

// Passt ein Grundgerüst zu dieser (ersten) Anfrage? Nur bei neuen Programmen, nicht bei Fragen.
export function skeletonFor(text) {
  const t = String(text || '');
  if (t.length > 1500 || /```/.test(t)) return null;
  if (!/\b(mach|bau|erstell|programmier|schreib|code|entwickel|create|make|build|write|ich (will|möchte|hätte gern)|gib mir)/i.test(t)) return null;
  const s = SKELETONS.find((k) => k.test(t));
  return s || null;
}

export function skeletonHint(s) {
  return `(Hinweis von FORGE: Dieses Grundgerüst läuft in FORGE garantiert fehlerfrei – Spielschleife, Start/Game Over, Neustart, Steuerung. Übernimm seine Struktur und schreib darauf aufbauend das gewünschte Programm VOLLSTÄNDIG aus, mit echter Spiel-Logik statt der Kommentare. Dateiname: ${s.file}
\`\`\`${s.lang}
${s.code}
\`\`\`)`;
}

export const SKELETON_LIST = SKELETONS.map(({ id, lang, file, code }) => ({ id, lang, file, code }));
