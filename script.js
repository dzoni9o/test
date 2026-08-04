(() => {
  "use strict";

  // ============================================================
  // CONFIG — podesi ove vrednosti za test
  // ============================================================
  const TOTAL_FRAMES = 30;              // ukupan broj frejmova (frame_0001.webp ... frame_00XX.webp)
  const FRAME_DIR = "frames";           // folder sa frejmovima
  const FRAME_EXT = "webp";             // ekstenzija fajlova
  const PRELOAD_BLOCKING_COUNT = 10;    // koliko frejmova se učitava blokirajuće pre skidanja loading ekrana
  const BACKGROUND_LOAD_CONCURRENCY = 3;// koliko frejmova se paralelno učitava u pozadini nakon toga
  const SCROLL_LENGTH_VH = 500;         // ukupna "dužina" scrolla stranice, u vh
  const EASE_FACTOR = 0.08;             // 0-1, koliko brzo trenutni frame teži ka cilju (manje = glađe/sporije)
  const SHOW_FPS = true;                // prikaz FPS brojača u gornjem levom uglu

  // Pozicije test sekcija kao % ukupnog scrolla (0-1) i širina fade zone oko njih
  const SECTION_POSITIONS = [0.25, 0.5, 0.75];
  const SECTION_FADE_BAND = 0.10;       // fade in/out se dešava u opsegu +/- ove vrednosti oko centra

  // ============================================================
  // Frame path helper
  // ============================================================
  function framePath(frameNumber) {
    const padded = String(frameNumber).padStart(4, "0");
    return `${FRAME_DIR}/frame_${padded}.${FRAME_EXT}`;
  }

  // ============================================================
  // DOM refs
  // ============================================================
  const canvas = document.getElementById("scene");
  const ctx = canvas.getContext("2d");
  const scrollSpacer = document.getElementById("scroll-spacer");
  const loadingScreen = document.getElementById("loading-screen");
  const loadingBarFill = document.getElementById("loading-bar-fill");
  const loadingPercent = document.getElementById("loading-percent");
  const fpsCounter = document.getElementById("fps-counter");
  const sectionEls = SECTION_POSITIONS.map((_, i) =>
    document.getElementById(`section-${i + 1}`)
  );

  if (!SHOW_FPS && fpsCounter) {
    fpsCounter.style.display = "none";
  }

  // ============================================================
  // Page setup
  // ============================================================
  scrollSpacer.style.height = `${SCROLL_LENGTH_VH}vh`;

  // ============================================================
  // Image store — 0-based array, images[i] = frame number (i+1)
  // ============================================================
  const images = new Array(TOTAL_FRAMES).fill(null);
  const loadedFlags = new Array(TOTAL_FRAMES).fill(false);
  let loadedCount = 0;

  function loadFrame(zeroBasedIndex) {
    return new Promise((resolve) => {
      const img = new Image();
      const frameNumber = zeroBasedIndex + 1;
      img.onload = () => {
        images[zeroBasedIndex] = img;
        if (!loadedFlags[zeroBasedIndex]) {
          loadedFlags[zeroBasedIndex] = true;
          loadedCount++;
        }
        resolve(img);
      };
      img.onerror = () => {
        console.warn(`Frame ${frameNumber} nije uspeo da se učita: ${framePath(frameNumber)}`);
        if (!loadedFlags[zeroBasedIndex]) {
          loadedFlags[zeroBasedIndex] = true;
          loadedCount++;
        }
        resolve(null);
      };
      img.src = framePath(frameNumber);
    });
  }

  async function preloadBlocking() {
    const count = Math.min(PRELOAD_BLOCKING_COUNT, TOTAL_FRAMES);
    let done = 0;
    const updateProgress = () => {
      done++;
      const pct = Math.round((done / count) * 100);
      loadingBarFill.style.width = `${pct}%`;
      loadingPercent.textContent = `${pct}%`;
    };
    const promises = [];
    for (let i = 0; i < count; i++) {
      promises.push(loadFrame(i).then(updateProgress));
    }
    await Promise.all(promises);
  }

  async function loadBackgroundRest() {
    const remaining = [];
    for (let i = PRELOAD_BLOCKING_COUNT; i < TOTAL_FRAMES; i++) {
      remaining.push(i);
    }

    let cursor = 0;
    async function worker() {
      while (cursor < remaining.length) {
        const idx = remaining[cursor];
        cursor++;
        await loadFrame(idx);
      }
    }

    const workers = [];
    for (let w = 0; w < BACKGROUND_LOAD_CONCURRENCY; w++) {
      workers.push(worker());
    }
    await Promise.all(workers);
  }

  // ============================================================
  // Canvas sizing (handles devicePixelRatio + resize)
  // ============================================================
  let canvasCssWidth = window.innerWidth;
  let canvasCssHeight = window.innerHeight;

  function resizeCanvas() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2); // cap dpr for perf on mobile
    canvasCssWidth = window.innerWidth;
    canvasCssHeight = window.innerHeight;
    canvas.width = Math.round(canvasCssWidth * dpr);
    canvas.height = Math.round(canvasCssHeight * dpr);
    canvas.style.width = `${canvasCssWidth}px`;
    canvas.style.height = `${canvasCssHeight}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    lastDrawnFrame = -1; // force redraw at new size
  }

  // ============================================================
  // Draw (cover-fit, like CSS background-size: cover)
  // ============================================================
  function drawImageCover(img) {
    if (!img) return;
    const canvasAspect = canvasCssWidth / canvasCssHeight;
    const imgAspect = img.naturalWidth / img.naturalHeight;

    let drawWidth, drawHeight, offsetX, offsetY;

    if (imgAspect > canvasAspect) {
      drawHeight = canvasCssHeight;
      drawWidth = drawHeight * imgAspect;
      offsetX = (canvasCssWidth - drawWidth) / 2;
      offsetY = 0;
    } else {
      drawWidth = canvasCssWidth;
      drawHeight = drawWidth / imgAspect;
      offsetX = 0;
      offsetY = (canvasCssHeight - drawHeight) / 2;
    }

    ctx.clearRect(0, 0, canvasCssWidth, canvasCssHeight);
    ctx.drawImage(img, offsetX, offsetY, drawWidth, drawHeight);
  }

  function drawFrame(zeroBasedIndex) {
    const clamped = Math.max(0, Math.min(TOTAL_FRAMES - 1, zeroBasedIndex));
    const img = images[clamped];
    if (img) {
      drawImageCover(img);
    }
    // ako frame još nije stigao (background load u toku), zadržava se poslednji nacrtani —
    // ne diramo canvas dok ne stigne, izbegavamo treperenje.
  }

  // ============================================================
  // Scroll -> target frame mapping
  // ============================================================
  let targetFrameIndex = 0; // 0-based
  let currentFrameIndex = 0; // eased float, 0-based
  let lastDrawnFrame = -1;
  let scrollProgress = 0; // 0-1

  function updateScrollProgress() {
    const maxScroll = document.documentElement.scrollHeight - window.innerHeight;
    scrollProgress = maxScroll > 0 ? window.scrollY / maxScroll : 0;
    scrollProgress = Math.max(0, Math.min(1, scrollProgress));
    targetFrameIndex = Math.round(scrollProgress * (TOTAL_FRAMES - 1));
  }

  window.addEventListener("scroll", updateScrollProgress, { passive: true });
  window.addEventListener("resize", () => {
    resizeCanvas();
    updateScrollProgress();
  });

  // ============================================================
  // Overlay sections fade in/out based on scroll position
  // ============================================================
  function updateSections() {
    for (let i = 0; i < sectionEls.length; i++) {
      const center = SECTION_POSITIONS[i];
      const distance = Math.abs(scrollProgress - center);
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
    if (elapsed >= 250) { // osveži 4x u sekundi da ne trošimo DOM writes
      const fps = Math.round((fpsFrameCount * 1000) / elapsed);
      fpsCounter.textContent = `FPS: ${fps}\nframe: ${Math.round(currentFrameIndex) + 1}/${TOTAL_FRAMES}`;
      fpsFrameCount = 0;
      fpsLastTime = now;
    }
  }

  // ============================================================
  // Main rAF loop — scroll event samo postavlja target,
  // svo crtanje i interpolacija se dešava ovde
  // ============================================================
  function tick(now) {
    // ease trenutnog frame indeksa ka cilju
    const diff = targetFrameIndex - currentFrameIndex;
    if (Math.abs(diff) < 0.01) {
      currentFrameIndex = targetFrameIndex;
    } else {
      currentFrameIndex += diff * EASE_FACTOR;
    }

    const roundedFrame = Math.round(currentFrameIndex);
    if (roundedFrame !== lastDrawnFrame) {
      drawFrame(roundedFrame);
      lastDrawnFrame = roundedFrame;
    }

    updateSections();
    updateFPS(now);

    requestAnimationFrame(tick);
  }

  // ============================================================
  // Boot
  // ============================================================
  async function boot() {
    resizeCanvas();
    updateScrollProgress();

    await preloadBlocking();

    // prvi frame odmah nacrtan pre skrivanja loading ekrana
    drawFrame(targetFrameIndex);
    lastDrawnFrame = targetFrameIndex;
    currentFrameIndex = targetFrameIndex;

    loadingScreen.classList.add("hidden");

    requestAnimationFrame(tick);

    // ostatak frejmova u pozadini, ne blokira UI
    loadBackgroundRest();
  }

  boot();
})();
