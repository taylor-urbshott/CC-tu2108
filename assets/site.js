/*
 * Showcase behaviour (built by Claude).
 *
 *  1. Field: each project card walks around like an idle creature. It walks,
 *     stops, looks around, turns, and leaves fading footprints.
 *  2. Layout toggle: "Line them up" swaps the field for a plain grid.
 *  3. Sheet: clicking a card opens a dialog that shows Taylor's original pages
 *     in a frame (or an image gallery). The address hash (#assignment-3) opens it,
 *     so a project can be linked to directly.
 *
 * Complexity: the walk loop is O(n^2) per frame for card-to-card spacing.
 * With ~10 cards that is ~100 checks, so no spatial index is needed.
 */
(() => {
  "use strict";

  const projects = Array.isArray(window.PROJECTS) ? window.PROJECTS : [];
  const field = document.getElementById("field");
  const list = document.getElementById("critters");
  const tracksCanvas = document.getElementById("tracks");
  const toggleButtons = document.querySelectorAll(".layout-toggle button");
  const fieldHint = document.getElementById("field-hint");
  const canHover = window.matchMedia("(hover: hover)");
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const narrow = window.matchMedia("(max-width: 720px)");

  if (!projects.length) {
    list.innerHTML = '<li class="critter-empty">No projects found. Check that assets/projects.js loads.</li>';
    return;
  }

  // ---------------------------------------------------------------------------
  // Small helpers
  // ---------------------------------------------------------------------------

  const rand = (min, max) => min + Math.random() * (max - min);
  const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

  /** Shortest signed angle from a to b, in radians. */
  const angleDelta = (a, b) => Math.atan2(Math.sin(b - a), Math.cos(b - a));

  /** localStorage can be missing or throw (private mode, blocked storage). */
  const store = {
    get(key) {
      try { return window.localStorage.getItem(key); } catch { return null; }
    },
    set(key, value) {
      try { window.localStorage.setItem(key, value); } catch { /* preference just won't persist */ }
    },
  };

  /** Build an element with a class and optional text, without innerHTML. */
  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  // ---------------------------------------------------------------------------
  // Cards
  // ---------------------------------------------------------------------------

  function cameraFace() {
    const face = el("span", "critter-face");
    face.append(el("span", "lens"), el("span", null, "Uses your camera"));
    return face;
  }

  function buildCard(project) {
    const item = el("li", "critter");
    const link = el("a", "critter-link");
    link.href = `#${project.id}`;
    link.setAttribute("aria-label", `${project.label}: ${project.title}`);

    const body = el("span", "critter-body");
    if (project.thumb && !project.camera) {
      const img = el("img", "critter-thumb");
      img.src = project.thumb;
      img.alt = "";
      img.width = 480;
      img.height = 360;
      img.decoding = "async";
      // A hotlinked picture can disappear; fall back to a plain face.
      img.addEventListener("error", () => {
        const face = el("span", "critter-face", project.label);
        img.replaceWith(face);
      }, { once: true });
      body.append(img);
    } else {
      body.append(cameraFace());
    }
    body.append(el("span", "critter-label", project.label), el("span", "critter-title", project.title));

    const legs = el("span", "legs");
    legs.setAttribute("aria-hidden", "true");
    for (let i = 0; i < 4; i++) legs.append(el("span", "leg"));

    link.append(body, legs);
    item.append(link);
    list.append(item);
    return { item, link, body };
  }

  // ---------------------------------------------------------------------------
  // Footprints: a canvas behind the cards. Prints fade out over FADE_MS.
  // ---------------------------------------------------------------------------

  const tracks = (() => {
    const ctx = tracksCanvas.getContext("2d");
    const FADE_MS = 9000;
    const MAX_PRINTS = 600;
    let prints = [];
    let dpr = 1;

    function resize() {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      tracksCanvas.width = Math.round(window.innerWidth * dpr);
      tracksCanvas.height = Math.round(window.innerHeight * dpr);
    }

    function add(x, y, angle) {
      prints.push({ x, y, angle, born: performance.now() });
      if (prints.length > MAX_PRINTS) prints = prints.slice(-MAX_PRINTS);
    }

    function draw(now) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, tracksCanvas.width, tracksCanvas.height);
      prints = prints.filter((p) => now - p.born < FADE_MS);
      for (const p of prints) {
        const life = 1 - (now - p.born) / FADE_MS;
        ctx.globalAlpha = 0.32 * life;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.angle);
        ctx.fillStyle = "#1f2320";
        ctx.beginPath();
        ctx.ellipse(0, 0, 3.2, 1.6, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      ctx.globalAlpha = 1;
    }

    function clear() {
      prints = [];
      ctx.clearRect(0, 0, tracksCanvas.width, tracksCanvas.height);
    }

    return { resize, add, draw, clear };
  })();

  // ---------------------------------------------------------------------------
  // Critter behaviour
  // ---------------------------------------------------------------------------

  const WALK_SPEED = [26, 48];      // px/s
  const WALK_TIME = [2.2, 6.5];     // s
  const IDLE_TIME = [1.2, 4.5];     // s
  const STRIDE_PX = 16;             // distance between footprints
  const EDGE = 40;                  // keep-away margin from the field edges

  class Critter {
    constructor(card, index) {
      this.card = card;
      this.x = 0;
      this.y = 0;
      this.w = 0;
      this.h = 0;
      this.heading = rand(0, Math.PI * 2);
      this.turnRate = 0;              // gentle meander while walking
      this.speed = 0;
      this.cruise = rand(...WALK_SPEED);
      this.state = "idle";
      // Staggered wake-up: cards start walking one after another.
      this.timer = 0.6 + index * 0.35;
      this.targetHeading = this.heading;
      this.held = false;
      this.stride = 0;
      this.footSide = 1;
      this.lookPhase = rand(0, 10);

      const hold = () => { this.held = true; card.item.classList.add("is-held"); };
      const release = () => {
        this.held = false;
        card.item.classList.remove("is-held");
        this.enter("idle", rand(0.6, 1.4));
      };
      card.link.addEventListener("pointerenter", hold);
      card.link.addEventListener("pointerleave", release);
      card.link.addEventListener("focus", hold);
      card.link.addEventListener("blur", release);
    }

    measure() {
      this.w = this.card.item.offsetWidth;
      this.h = this.card.item.offsetHeight;
    }

    enter(state, duration) {
      this.state = state;
      this.timer = duration;
      if (state === "walk") this.cruise = rand(...WALK_SPEED);
      if (state === "turn") {
        // Mostly small course changes, sometimes a full about-face.
        const swing = Math.random() < 0.25 ? rand(2.2, 3.4) : rand(0.5, 1.6);
        this.targetHeading = this.heading + swing * (Math.random() < 0.5 ? -1 : 1);
      }
    }

    nextState() {
      if (this.state === "walk") this.enter(Math.random() < 0.55 ? "idle" : "turn", rand(...IDLE_TIME));
      else if (this.state === "idle") this.enter(Math.random() < 0.6 ? "turn" : "walk", rand(0.6, 1.2));
      else this.enter("walk", rand(...WALK_TIME));
    }

    /** Steer back toward the open field when near an edge. Returns a heading bias. */
    edgeSteer(bounds) {
      const cx = this.x + this.w / 2;
      const cy = this.y + this.h / 2;
      let ax = 0;
      let ay = 0;
      if (this.x < bounds.left + EDGE) ax += 1;
      if (this.x + this.w > bounds.right - EDGE) ax -= 1;
      if (this.y < bounds.top + EDGE) ay += 1;
      if (this.y + this.h > bounds.bottom - EDGE) ay -= 1;
      if (!ax && !ay) return null;
      // Aim roughly at the middle of the field, plus the push away from the edge.
      const mx = (bounds.left + bounds.right) / 2 - cx;
      const my = (bounds.top + bounds.bottom) / 2 - cy;
      return Math.atan2(my * 0.002 + ay, mx * 0.002 + ax);
    }

    update(dt, bounds) {
      if (this.held) {
        this.speed = 0;
        return;
      }

      this.timer -= dt;
      if (this.timer <= 0) this.nextState();

      // Speed eases toward what the current state wants.
      const want = this.state === "walk" ? this.cruise : this.state === "turn" ? this.cruise * 0.25 : 0;
      this.speed += (want - this.speed) * Math.min(1, dt * 3);

      if (this.state === "turn") {
        const d = angleDelta(this.heading, this.targetHeading);
        this.heading += clamp(d, -2.4 * dt, 2.4 * dt);
        if (Math.abs(d) < 0.05) this.enter("walk", rand(...WALK_TIME));
      } else if (this.state === "walk") {
        this.turnRate = clamp(this.turnRate + rand(-1.5, 1.5) * dt, -0.5, 0.5) * 0.98;
        this.heading += this.turnRate * dt;
      }

      if (this.speed > 1) {
        const steer = this.edgeSteer(bounds);
        if (steer !== null) this.heading += angleDelta(this.heading, steer) * Math.min(1, dt * 2.5);
      }

      const dx = Math.cos(this.heading) * this.speed * dt;
      const dy = Math.sin(this.heading) * this.speed * dt;
      this.x = clamp(this.x + dx, bounds.left, bounds.right - this.w);
      this.y = clamp(this.y + dy, bounds.top, bounds.bottom - this.h);

      // Footprints, alternating left and right of the walking line.
      this.stride += Math.hypot(dx, dy);
      if (this.stride >= STRIDE_PX) {
        this.stride = 0;
        this.footSide *= -1;
        const side = this.heading + Math.PI / 2;
        const off = 5 * this.footSide;
        tracks.add(
          this.x + this.w / 2 + Math.cos(side) * off,
          this.y + this.h - 4 + Math.sin(side) * off,
          this.heading,
        );
      }
    }

    render(time) {
      const walking = this.speed > 4;
      this.card.item.classList.toggle("is-walking", walking);
      // Lean into the direction of travel; while idle, glance left and right.
      let tilt = (Math.cos(this.heading) * this.speed) / WALK_SPEED[1] * 3.5;
      let bob = 0;
      if (walking) bob = -Math.abs(Math.sin(time * 7.5)) * 2;
      else if (this.state === "idle" && !this.held) tilt += Math.sin(time * 1.3 + this.lookPhase) * 1.6;
      this.card.body.style.setProperty("--tilt", `${tilt.toFixed(2)}deg`);
      this.card.body.style.setProperty("--bob", `${bob.toFixed(2)}px`);
      this.card.item.style.transform = `translate3d(${this.x.toFixed(1)}px, ${this.y.toFixed(1)}px, 0)`;
    }
  }

  /** Push overlapping cards apart and turn them away from each other. */
  function separate(critters) {
    for (let i = 0; i < critters.length; i++) {
      for (let j = i + 1; j < critters.length; j++) {
        const a = critters[i];
        const b = critters[j];
        const gap = 14;
        const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) + gap;
        const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) + gap;
        if (ox <= 0 || oy <= 0) continue;
        // Resolve along the axis of least overlap. A held card does not move.
        const share = a.held ? [0, 1] : b.held ? [1, 0] : [0.5, 0.5];
        if (ox < oy) {
          const dir = a.x < b.x ? -1 : 1;
          a.x += dir * ox * share[0];
          b.x -= dir * ox * share[1];
        } else {
          const dir = a.y < b.y ? -1 : 1;
          a.y += dir * oy * share[0];
          b.y -= dir * oy * share[1];
        }
        // Each turns to walk away from the other.
        const away = Math.atan2(a.y - b.y, a.x - b.x);
        if (!a.held && a.state === "walk") a.heading += angleDelta(a.heading, away) * 0.08;
        if (!b.held && b.state === "walk") b.heading += angleDelta(b.heading, away + Math.PI) * 0.08;
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Field: bounds, placement, and the animation loop
  // ---------------------------------------------------------------------------

  const cards = projects.map(buildCard);
  const critters = cards.map((card, i) => new Critter(card, i));
  let bounds = null;
  let rafId = 0;
  let last = 0;

  function computeBounds() {
    const head = document.querySelector(".masthead");
    const foot = document.querySelector(".colophon");
    return {
      left: 12,
      top: head.offsetHeight + 16,
      right: window.innerWidth - 12,
      bottom: window.innerHeight - (foot ? foot.offsetHeight + 24 : 12),
    };
  }

  /** Scatter cards without overlaps (best effort; separation fixes the rest). */
  function scatter() {
    const placed = [];
    for (const c of critters) {
      let best = null;
      for (let attempt = 0; attempt < 80; attempt++) {
        const x = rand(bounds.left, Math.max(bounds.left, bounds.right - c.w));
        const y = rand(bounds.top, Math.max(bounds.top, bounds.bottom - c.h));
        const clear = placed.every((p) => x + c.w + 20 < p.x || p.x + p.w + 20 < x || y + c.h + 20 < p.y || p.y + p.h + 20 < y);
        best = { x, y };
        if (clear) break;
      }
      c.x = best.x;
      c.y = best.y;
      placed.push(c);
    }
  }

  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000 || 0); // clamp so a stalled tab doesn't teleport cards
    last = now;
    for (const c of critters) c.update(dt, bounds);
    separate(critters);
    const t = now / 1000;
    for (const c of critters) {
      c.x = clamp(c.x, bounds.left, Math.max(bounds.left, bounds.right - c.w));
      c.y = clamp(c.y, bounds.top, Math.max(bounds.top, bounds.bottom - c.h));
      c.render(t);
    }
    tracks.draw(now);
    rafId = requestAnimationFrame(frame);
  }

  function startLoop() {
    if (rafId) return;
    last = performance.now();
    rafId = requestAnimationFrame(frame);
  }

  function stopLoop() {
    cancelAnimationFrame(rafId);
    rafId = 0;
  }

  // ---------------------------------------------------------------------------
  // Layout mode
  // ---------------------------------------------------------------------------

  let mode = "roam";

  function setMode(next, { save = true } = {}) {
    mode = next;
    document.body.classList.toggle("mode-line", mode === "line");
    toggleButtons.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mode === mode)));
    if (save) store.set("showcase-mode", mode);
    fieldHint.textContent = mode === "roam" && canHover.matches
      ? "Hover over a project to stop it, click to open it."
      : `${canHover.matches ? "Click" : "Tap"} a project to open it.`;

    if (mode === "roam") {
      critters.forEach((c) => c.measure());
      bounds = computeBounds();
      tracks.resize();
      scatter();
      critters.forEach((c, i) => { c.enter("idle", 0.4 + i * 0.3); c.render(0); });
      if (!sheet.open) startLoop();
    } else {
      stopLoop();
      tracks.clear();
      critters.forEach((c) => c.card.item.classList.remove("is-walking"));
    }
  }

  toggleButtons.forEach((b) => b.addEventListener("click", () => setMode(b.dataset.mode)));

  window.addEventListener("resize", () => {
    if (mode !== "roam") return;
    critters.forEach((c) => c.measure());
    bounds = computeBounds();
    tracks.resize();
  });

  // Pause when the tab is hidden; resume where they left off.
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stopLoop();
    else if (mode === "roam" && !sheet.open) startLoop();
  });

  // ---------------------------------------------------------------------------
  // Project sheet
  // ---------------------------------------------------------------------------

  const sheet = document.getElementById("sheet");
  const sheetLabel = document.getElementById("sheet-label");
  const sheetTitle = document.getElementById("sheet-title");
  const viewList = document.getElementById("sheet-views");
  const stage = document.getElementById("stage");
  const stageHint = document.getElementById("stage-hint");
  const stageOpen = document.getElementById("stage-open");
  const stageFoot = stageOpen.parentElement;
  let openedFromPage = false;

  /*
   * Styles added inside a frame at runtime, so the original files stay unchanged.
   * Every frame: hide the "Back" link (the sheet has its own navigation).
   * Sketches: drop the page margin and scrollbars so the canvas fills the frame.
   * fit: also center a fixed-size canvas and scale it down to fit.
   */
  const BACK_CSS = `
    body > a[href="../"], body > p:has(> a[href="../"]:only-child) { display: none !important; }`;
  const SKETCH_CSS = `
    html, body { margin: 0 !important; overflow: hidden !important; }
    canvas { display: block; }`;
  const FIT_CSS = `
    body { min-height: 100vh; display: flex !important; align-items: center; justify-content: center; background: #1f2320; }
    canvas { max-width: 100vw !important; max-height: 100vh !important; width: auto !important; height: auto !important; }`;

  function injectFrameStyles(iframe, view) {
    try {
      const doc = iframe.contentDocument;
      if (!doc || !doc.head) return;
      const style = doc.createElement("style");
      style.textContent = BACK_CSS + (view.page ? "" : SKETCH_CSS) + (view.fit ? FIT_CSS : "");
      doc.head.append(style);
    } catch {
      // Cross-origin or blocked: the page still works, just with its own margins.
    }
  }

  function showView(project, index) {
    const view = project.views[index];
    viewList.querySelectorAll("button").forEach((b, i) => b.setAttribute("aria-pressed", String(i === index)));
    stage.replaceChildren();

    if (view.gallery) {
      const gallery = el("div", "stage-gallery");
      for (const image of view.gallery) {
        const img = el("img");
        img.src = image.src;
        img.alt = image.alt;
        img.width = image.w;
        img.height = image.h;
        img.loading = "lazy";
        img.decoding = "async";
        gallery.append(img);
      }
      stage.append(gallery);
      stageOpen.hidden = true;
    } else {
      const iframe = el("iframe");
      iframe.title = view.name;
      iframe.src = view.src;
      // Camera and microphone are only granted to the sketches that need them.
      if (view.camera) iframe.allow = "camera; microphone; autoplay";
      iframe.addEventListener("load", () => injectFrameStyles(iframe, view));
      stage.append(iframe);
      stageOpen.href = view.src;
      stageOpen.hidden = false;
    }
    stageHint.textContent = view.hint || "";
    stageFoot.hidden = !view.hint && stageOpen.hidden;
  }

  function openSheet(project) {
    sheetLabel.textContent = project.label;
    sheetTitle.textContent = project.title;
    viewList.replaceChildren(
      ...project.views.map((view, i) => {
        const li = el("li");
        const button = el("button", null, view.name);
        button.type = "button";
        button.addEventListener("click", () => showView(project, i));
        li.append(button);
        return li;
      }),
    );
    // With one view the list is just noise.
    viewList.parentElement.hidden = project.views.length < 2;
    sheet.querySelector(".sheet-body").style.gridTemplateColumns = project.views.length < 2 ? "1fr" : "";

    showView(project, 0);
    stopLoop();
    if (!sheet.open) sheet.showModal();

    // Grow out of the card that was clicked (motion answers the click).
    const source = cards[projects.indexOf(project)]?.body;
    if (source && !reducedMotion.matches && sheet.animate) {
      const from = source.getBoundingClientRect();
      const to = sheet.getBoundingClientRect();
      if (from.width && to.width) {
        sheet.animate(
          [
            {
              transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})`,
              transformOrigin: "0 0",
              opacity: 0.6,
            },
            { transform: "none", transformOrigin: "0 0", opacity: 1 },
          ],
          { duration: 300, easing: "cubic-bezier(.2,.7,.2,1)" },
        );
      }
    }
  }

  function closeSheet() {
    if (sheet.open) sheet.close();
    stage.replaceChildren(); // stop sketches, camera and sound
    if (mode === "roam" && !document.hidden) startLoop();
  }

  function projectFromHash() {
    const id = decodeURIComponent(location.hash.slice(1));
    return projects.find((p) => p.id === id) || null;
  }

  function syncToHash() {
    const project = projectFromHash();
    if (project) openSheet(project);
    else closeSheet();
  }

  // Clicking a card is a normal link to #id; remember it so Close can go "back".
  list.addEventListener("click", (event) => {
    if (event.target.closest(".critter-link")) openedFromPage = true;
  });

  function leaveSheet() {
    if (openedFromPage) {
      openedFromPage = false;
      history.back(); // fires hashchange, which closes the sheet
    } else {
      history.replaceState(null, "", location.pathname + location.search);
      closeSheet();
    }
  }

  document.getElementById("sheet-close").addEventListener("click", leaveSheet);
  sheet.addEventListener("cancel", (event) => { event.preventDefault(); leaveSheet(); });
  sheet.addEventListener("click", (event) => { if (event.target === sheet) leaveSheet(); }); // backdrop
  window.addEventListener("hashchange", syncToHash);

  // ---------------------------------------------------------------------------
  // Start
  // ---------------------------------------------------------------------------

  const saved = store.get("showcase-mode");
  const initial = saved === "roam" || saved === "line" ? saved : (reducedMotion.matches || narrow.matches ? "line" : "roam");
  // Wait for the font so card sizes are measured correctly.
  (document.fonts ? document.fonts.ready : Promise.resolve()).then(() => {
    setMode(initial, { save: false });
    syncToHash();
  });
})();
