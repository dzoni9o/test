import * as THREE from "./vendor/three/three.module.min.js";

// ============================================================
// CONFIG — podesi ove vrednosti za test
// ============================================================
const SCROLL_LENGTH_VH = 600;     // ukupna "dužina" scrolla stranice, u vh
const EASE_FACTOR = 0.06;         // 0-1, koliko brzo kamera teži ka scroll cilju (manje = glađe/sporije)
const LOOK_AHEAD = 0.015;         // koliko daleko napred na putanji kamera "gleda" (0-1 udeo putanje)
const SHOW_FPS = true;            // prikaz FPS brojača u gornjem levom uglu
const FOV = 62;

// Pozicije narativnih beat-ova (0-1 udeo ukupne putanje) i širina fade zone teksta oko njih
const SECTION_POSITIONS = [0.20, 0.55, 0.88]; // utičnica / tabla / prekidač+sijalica
const SECTION_FADE_BAND = 0.09;

// Boje — usklađeno sa #0A0A0A / #EAFF00 paletom
const COLOR_BG = 0x0a0a0a;
const COLOR_ACCENT = 0xeaff00;
const COLOR_WIRE_LIVE = 0x9a6a3a;   // braon — fazni provodnik
const COLOR_WIRE_NEUTRAL = 0x3b82f6; // plavi — neutralni provodnik
const COLOR_WIRE_GROUND = 0x8fce4d;  // zeleno-žuti — uzemljenje

// ============================================================
// DOM refs
// ============================================================
const canvas = document.getElementById("scene");
const scrollSpacer = document.getElementById("scroll-spacer");
const loadingScreen = document.getElementById("loading-screen");
const fpsCounter = document.getElementById("fps-counter");
const sectionEls = SECTION_POSITIONS.map((_, i) =>
  document.getElementById(`section-${i + 1}`)
);

if (!SHOW_FPS && fpsCounter) {
  fpsCounter.style.display = "none";
}

scrollSpacer.style.height = `${SCROLL_LENGTH_VH}vh`;

// ============================================================
// Renderer / scene / camera
// ============================================================
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setClearColor(COLOR_BG, 1);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(COLOR_BG, 3, 19);

const camera = new THREE.PerspectiveCamera(
  FOV,
  window.innerWidth / window.innerHeight,
  0.05,
  100
);

// ============================================================
// Svetla — meko ambijentalno popunjavanje + "baterijska lampa" koja
// prati kameru (spot light, jeftino: bez senki) + svetlo sijalice
// koje se pali na kraju putanje.
// ============================================================
const hemiLight = new THREE.HemisphereLight(0x8fa0c0, 0x0a0806, 0.55);
scene.add(hemiLight);

const headlamp = new THREE.SpotLight(0xfff3e0, 3.2, 11, 0.55, 0.5, 1.6);
headlamp.castShadow = false;
scene.add(headlamp);
const headlampTarget = new THREE.Object3D();
scene.add(headlampTarget);
headlamp.target = headlampTarget;

const bulbLight = new THREE.PointLight(0xffdca8, 0, 6, 2);
bulbLight.castShadow = false;
scene.add(bulbLight);

function resizeRenderer() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  needsRender = true;
}

// ============================================================
// Putanja kamere kroz "kuću" — svaka tačka je jedan narativni beat.
// Redosled: soba -> utičnica -> ulazak -> buzir (žice) -> razvodna tabla
// -> izlazak -> spratna tabla -> prekidač -> sijalica.
// ============================================================
const waypoints = [
  [0, 1.6, 12],    // 0  ulazak u prostoriju
  [0, 1.5, 8],     // 1  hodanje kroz sobu
  [0, 1.3, 4],     // 2  približavanje zidu
  [0, 1.2, 1.2],   // 3  ispred utičnice
  [0, 1.2, -0.8],  // 4  ulazak kroz utičnicu (portal)
  [0.3, 1.1, -3],  // 5  ulazak u buzir
  [1.2, 0.9, -6],  // 6  buzir skreće
  [1.0, 0.5, -9],  // 7  buzir se spušta
  [0.2, 0.3, -12], // 8  prilaz tabli
  [0, 0.2, -15],   // 9  razvodna tabla
  [0, 0.2, -18],   // 10 izlazak iz table
  [0, 1.5, -21],   // 11 podizanje ka spratnoj tabli
  [0, 2.2, -24],   // 12 spratna tabla
  [3, 2.0, -27],   // 13 okret ka prekidaču
  [5.5, 1.4, -29], // 14 prekidač
  [5.8, 2.6, -31], // 15 ka sijalici
  [6.0, 2.9, -33], // 16 sijalica (kraj)
];

const pathPoints = waypoints.map((p) => new THREE.Vector3(...p));
const cameraCurve = new THREE.CatmullRomCurve3(pathPoints, false, "catmullrom", 0.4);

// Sub-curve kroz buzir (od utičnice do table) — koristi se za geometriju cevi i žica
const conduitPoints = waypoints.slice(4, 10).map((p) => new THREE.Vector3(...p));
const conduitCurve = new THREE.CatmullRomCurve3(conduitPoints, false, "catmullrom", 0.4);

// ============================================================
// Helperi za osvetljene pune površine + tanka accent ivica (bez
// wireframe-a preko cele scene, samo kao suptilan detalj po ivicama)
// ============================================================
function litMesh(geometry, color, { roughness = 0.7, metalness = 0.1, opacity = 1, emissive = 0x000000, emissiveIntensity = 0 } = {}) {
  const mat = new THREE.MeshStandardMaterial({
    color,
    roughness,
    metalness,
    transparent: opacity < 1,
    opacity,
    emissive,
    emissiveIntensity,
    side: opacity < 1 ? THREE.DoubleSide : THREE.FrontSide,
    depthWrite: opacity >= 1,
  });
  return new THREE.Mesh(geometry, mat);
}

function accentEdges(geometry, color = COLOR_ACCENT, opacity = 0.5) {
  const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity });
  return new THREE.LineSegments(new THREE.EdgesGeometry(geometry), mat);
}

// ============================================================
// Scena: pod / soba (kontekst na početku putanje)
// ============================================================
function makeFloorTexture() {
  const size = 256;
  const cvs = document.createElement("canvas");
  cvs.width = cvs.height = size;
  const c = cvs.getContext("2d");
  c.fillStyle = "#232320";
  c.fillRect(0, 0, size, size);
  c.strokeStyle = "rgba(234,255,0,0.10)";
  c.lineWidth = 2;
  const step = size / 8;
  for (let i = 0; i <= 8; i++) {
    c.beginPath();
    c.moveTo(i * step, 0);
    c.lineTo(i * step, size);
    c.stroke();
    c.beginPath();
    c.moveTo(0, i * step);
    c.lineTo(size, i * step);
    c.stroke();
  }
  const tex = new THREE.CanvasTexture(cvs);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(10, 40);
  return tex;
}

const floor = litMesh(new THREE.PlaneGeometry(14, 50), 0xffffff, { roughness: 0.95, metalness: 0 });
floor.material.map = makeFloorTexture();
floor.rotation.x = -Math.PI / 2;
floor.position.set(0, 0, -10);
scene.add(floor);

const wallGeo = new THREE.PlaneGeometry(6, 3);
const wall = litMesh(wallGeo, 0x38352e, { roughness: 0.92, metalness: 0 });
wall.position.set(0, 1.5, 0.85);
scene.add(wall);

// ============================================================
// Utičnica (na zidu, na putu kamere) — plastična maska sa dve rupe + portal prsten
// ============================================================
const outletGroup = new THREE.Group();
const outletPlate = litMesh(new THREE.BoxGeometry(0.28, 0.28, 0.02), 0xe9e4d4, { roughness: 0.45, metalness: 0 });
outletGroup.add(outletPlate);
outletGroup.add(accentEdges(new THREE.BoxGeometry(0.28, 0.28, 0.02), COLOR_ACCENT, 0.35));

[-0.05, 0.05].forEach((dx) => {
  const hole = litMesh(new THREE.CylinderGeometry(0.025, 0.025, 0.03, 12), 0x0c0c0c, { roughness: 0.8, metalness: 0 });
  hole.rotation.x = Math.PI / 2;
  hole.position.set(dx, 0, 0.01);
  outletGroup.add(hole);
});

const portalRing = new THREE.Mesh(
  new THREE.RingGeometry(0.16, 0.19, 24),
  new THREE.MeshBasicMaterial({ color: COLOR_ACCENT, transparent: true, opacity: 0.6, side: THREE.DoubleSide })
);
outletGroup.add(portalRing);

outletGroup.position.set(0, 1.2, 0.86);
scene.add(outletGroup);

// ============================================================
// Buzir (conduit tube) sa žicama unutra
// ============================================================
const TUBE_SEGMENTS = 48;
const conduitRadius = 0.22;

const conduitGeo = new THREE.TubeGeometry(conduitCurve, TUBE_SEGMENTS, conduitRadius, 8, false);
const conduitMesh = litMesh(conduitGeo, 0x59564a, { roughness: 0.55, metalness: 0.05, opacity: 0.38 });
conduitMesh.material.depthWrite = false;
scene.add(conduitMesh);
scene.add(accentEdges(conduitGeo, COLOR_ACCENT, 0.22));

function buildWireTube(angleOffset, radiusOffset, color) {
  const frames = conduitCurve.computeFrenetFrames(TUBE_SEGMENTS, false);
  const pts = [];
  for (let i = 0; i <= TUBE_SEGMENTS; i++) {
    const t = i / TUBE_SEGMENTS;
    const center = conduitCurve.getPointAt(t);
    const normal = frames.normals[i];
    const binormal = frames.binormals[i];
    const offset = normal
      .clone()
      .multiplyScalar(Math.cos(angleOffset) * radiusOffset)
      .add(binormal.clone().multiplyScalar(Math.sin(angleOffset) * radiusOffset));
    pts.push(center.clone().add(offset));
  }
  const wireCurve = new THREE.CatmullRomCurve3(pts, false);
  const geo = new THREE.TubeGeometry(wireCurve, TUBE_SEGMENTS, 0.028, 6, false);
  return litMesh(geo, color, { roughness: 0.35, metalness: 0 });
}

scene.add(buildWireTube(0, 0.09, COLOR_WIRE_LIVE));
scene.add(buildWireTube((Math.PI * 2) / 3, 0.09, COLOR_WIRE_NEUTRAL));
scene.add(buildWireTube((Math.PI * 4) / 3, 0.09, COLOR_WIRE_GROUND));

// ============================================================
// Razvodna tabla (waypoint 9) — kućište sa redom osigurača
// ============================================================
function buildPanel(width, height, depth, rows, cols) {
  const g = new THREE.Group();
  const caseGeo = new THREE.BoxGeometry(width, height, depth);
  g.add(litMesh(caseGeo, 0x2b2b28, { roughness: 0.4, metalness: 0.5 }));
  g.add(accentEdges(caseGeo, COLOR_ACCENT, 0.3));

  const breakerW = (width * 0.8) / cols;
  const breakerH = (height * 0.65) / rows;
  const startX = -width * 0.4 + breakerW / 2;
  const startY = height * 0.25;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const breakerGeo = new THREE.BoxGeometry(breakerW * 0.7, breakerH * 0.7, depth * 0.5);
      const breaker = litMesh(breakerGeo, 0xdcdcd4, { roughness: 0.5, metalness: 0 });
      breaker.position.set(
        startX + c * breakerW,
        startY - r * breakerH,
        depth * 0.3
      );
      g.add(breaker);

      const led = new THREE.Mesh(
        new THREE.CircleGeometry(breakerW * 0.08, 8),
        new THREE.MeshBasicMaterial({ color: COLOR_ACCENT })
      );
      led.position.set(
        startX + c * breakerW,
        startY - r * breakerH + breakerH * 0.22,
        depth * 0.3 + depth * 0.26
      );
      g.add(led);
    }
  }
  return g;
}

const distributionPanel = buildPanel(1.1, 1.4, 0.25, 3, 4);
distributionPanel.position.set(0, 0.9, -15.6);
scene.add(distributionPanel);

// ============================================================
// Spratna tabla (waypoint 12) — veće kućište, viša na "zidu hodnika"
// ============================================================
const floorPanel = buildPanel(1.6, 2.0, 0.3, 5, 5);
floorPanel.position.set(0, 2.2, -24.6);
scene.add(floorPanel);

// ============================================================
// Prekidač (waypoint 14)
// ============================================================
const switchGroup = new THREE.Group();
const switchPlate = litMesh(new THREE.BoxGeometry(0.24, 0.24, 0.02), 0xe9e4d4, { roughness: 0.45, metalness: 0 });
switchGroup.add(switchPlate);
switchGroup.add(accentEdges(new THREE.BoxGeometry(0.24, 0.24, 0.02), COLOR_ACCENT, 0.3));
const rocker = litMesh(new THREE.BoxGeometry(0.09, 0.14, 0.03), 0xf5f2e8, { roughness: 0.35, metalness: 0 });
rocker.position.z = 0.02;
switchGroup.add(rocker);
switchGroup.position.set(5.65, 1.4, -29.3);
switchGroup.rotation.y = -Math.PI / 5;
scene.add(switchGroup);

// ============================================================
// Sijalica (waypoint 16) — filament + glow sprite (bez real-time svetla, jeftinije)
// ============================================================
const bulbGroup = new THREE.Group();
const bulbGeo = new THREE.SphereGeometry(0.16, 16, 12);
const bulbGlass = litMesh(bulbGeo, 0xfff6df, { roughness: 0.15, metalness: 0, opacity: 0.35 });
bulbGroup.add(bulbGlass);

const filamentPts = [];
for (let i = 0; i <= 8; i++) {
  const t = i / 8;
  filamentPts.push(new THREE.Vector3(
    Math.sin(t * Math.PI * 3) * 0.05,
    -0.08 + t * 0.16,
    Math.cos(t * Math.PI * 3) * 0.05
  ));
}
const filamentGeo = new THREE.BufferGeometry().setFromPoints(filamentPts);
const filament = new THREE.Line(filamentGeo, new THREE.LineBasicMaterial({ color: 0xfff3c4 }));
bulbGroup.add(filament);

function makeGlowTexture() {
  const size = 128;
  const cvs = document.createElement("canvas");
  cvs.width = size;
  cvs.height = size;
  const ctx2d = cvs.getContext("2d");
  const grad = ctx2d.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, "rgba(234,255,0,0.9)");
  grad.addColorStop(0.4, "rgba(234,255,0,0.35)");
  grad.addColorStop(1, "rgba(234,255,0,0)");
  ctx2d.fillStyle = grad;
  ctx2d.fillRect(0, 0, size, size);
  return new THREE.CanvasTexture(cvs);
}

const glowSprite = new THREE.Sprite(
  new THREE.SpriteMaterial({
    map: makeGlowTexture(),
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  })
);
glowSprite.scale.set(1.4, 1.4, 1.4);
bulbGroup.add(glowSprite);

bulbGroup.position.set(6.0, 2.95, -33.4);
scene.add(bulbGroup);

// ============================================================
// Scroll -> putanja mapping
// ============================================================
let targetProgress = 0; // 0-1
let currentProgress = 0; // eased, 0-1
let needsRender = true;

function updateScrollProgress() {
  const maxScroll = document.documentElement.scrollHeight - window.innerHeight;
  targetProgress = maxScroll > 0 ? window.scrollY / maxScroll : 0;
  targetProgress = Math.max(0, Math.min(1, targetProgress));
  needsRender = true;
}

window.addEventListener("scroll", updateScrollProgress, { passive: true });
window.addEventListener("resize", () => {
  resizeRenderer();
  updateScrollProgress();
});

// ============================================================
// Overlay narativne sekcije — fade in/out oko beat pozicija
// ============================================================
function updateSections() {
  for (let i = 0; i < sectionEls.length; i++) {
    const center = SECTION_POSITIONS[i];
    const distance = Math.abs(currentProgress - center);
    const opacity = Math.max(0, 1 - distance / SECTION_FADE_BAND);
    const el = sectionEls[i];
    el.style.opacity = opacity.toFixed(3);
    el.style.pointerEvents = opacity > 0.05 ? "auto" : "none";
  }
}

// ============================================================
// FPS counter
// ============================================================
let fpsFrameCount = 0;
let fpsLastTime = performance.now();

function updateFPS(now) {
  if (!SHOW_FPS) return;
  fpsFrameCount++;
  const elapsed = now - fpsLastTime;
  if (elapsed >= 250) {
    const fps = Math.round((fpsFrameCount * 1000) / elapsed);
    fpsCounter.textContent = `FPS: ${fps}\nputanja: ${Math.round(currentProgress * 100)}%`;
    fpsFrameCount = 0;
    fpsLastTime = now;
  }
}

// ============================================================
// Kamera duž putanje
// ============================================================
const tmpTarget = new THREE.Vector3();

function updateCamera() {
  const p = cameraCurve.getPointAt(currentProgress);
  camera.position.copy(p);

  const lookT = Math.min(1, currentProgress + LOOK_AHEAD);
  tmpTarget.copy(cameraCurve.getPointAt(lookT));
  camera.lookAt(tmpTarget);

  // "baterijska lampa" prati kameru i gleda u istom pravcu
  headlamp.position.copy(p);
  headlampTarget.position.copy(tmpTarget);

  // portal prsten na utičnici blago pulsira, jeftino (samo scale)
  const pulse = 1 + Math.sin(performance.now() * 0.003) * 0.05;
  portalRing.scale.set(pulse, pulse, 1);

  // glow i svetlo sijalice se pojačavaju kako se kamera približava kraju putanje
  const glowStart = 0.9;
  const glowT = Math.max(0, (currentProgress - glowStart) / (1 - glowStart));
  glowSprite.material.opacity = glowT;
  bulbLight.intensity = glowT * 2.4;
  filament.material.color.setRGB(1, 0.95 - glowT * 0.15, 0.77 - glowT * 0.4);
  bulbGlass.material.emissive.setHex(0xfff3c4);
  bulbGlass.material.emissiveIntensity = glowT * 0.9;
}

// ============================================================
// Main rAF loop
// ============================================================
function tick(now) {
  const diff = targetProgress - currentProgress;
  if (Math.abs(diff) > 0.0004) {
    currentProgress += diff * EASE_FACTOR;
    needsRender = true;
  } else if (currentProgress !== targetProgress) {
    currentProgress = targetProgress;
    needsRender = true;
  }

  if (needsRender) {
    updateCamera();
    updateSections();
    renderer.render(scene, camera);
    needsRender = false;
  }

  updateFPS(now);
  requestAnimationFrame(tick);
}

// ============================================================
// Boot
// ============================================================
function boot() {
  resizeRenderer();
  updateScrollProgress();
  updateCamera();
  updateSections();
  renderer.render(scene, camera);

  loadingScreen.classList.add("hidden");
  requestAnimationFrame(tick);
}

boot();
