// The page: the player's files, the screen, the controls and the speakers
// around the core (src/main.cpp).
"use strict";
const App = (() => {
  const $ = (id) => document.getElementById(id);
  const app = { frames: 0, pictures: 0, running: false, log: [] };
  let game = null, core = null;

  // ---- what is kept on this device ------------------------------------------
  const open = () => new Promise((yes, no) => {
    const r = indexedDB.open("warzone", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("files");
    r.onsuccess = () => yes(r.result);
    r.onerror = () => no(r.error);
  });
  async function store(mode, act) {
    const db = await open();
    try {
      return await new Promise((yes, no) => {
        const t = db.transaction("files", mode), r = act(t.objectStore("files"));
        t.oncomplete = () => yes(r.result);
        t.onerror = t.onabort = () => no(t.error || new Error("not saved"));
      });
    } finally {
      db.close();
    }
  }
  const keep = (key, value) => store("readwrite", (s) => s.put(value, key)).then(() => true, () => false);
  const kept = (key) => store("readonly", (s) => s.get(key)).catch(() => null);
  const setting = (key, value) => {
    try {
      if (value === undefined) return localStorage.getItem("warzone-" + key);
      localStorage.setItem("warzone-" + key, value);
      return true;
    } catch { return null; }
  };

  // ---- the speakers: blocks of the mix queued a little ahead -----------------------
  const RATE = 48000, BLOCK = 960, AHEAD = 0.09;
  const Sound = {
    context: null, next: 0, on: setting("sound") !== "off", peak: 0,
    unlock() {                              // iOS lets sound start only from a tap
      try {
        // Heard even with the ring switch on silent (iOS 17 on).
        if (navigator.audioSession) navigator.audioSession.type = "playback";
        this.context ??= new (window.AudioContext || window.webkitAudioContext)({ sampleRate: RATE });
        if (this.context.state !== "running") this.context.resume().catch(() => {});
      } catch (e) { app.log.push(`sound: ${e.message}`); }
    },
    fill() {
      const c = this.context;
      if (!c || c.state !== "running") return;
      if (this.next < c.currentTime) this.next = Math.ceil((c.currentTime + 0.02) * RATE) / RATE;
      while (this.next < c.currentTime + AHEAD) {
        const at = core._web_mix(BLOCK) >> 1, pcm = core.HEAP16.subarray(at, at + BLOCK * 2);
        const b = c.createBuffer(2, BLOCK, RATE), l = b.getChannelData(0), r = b.getChannelData(1);
        for (let i = 0; i < BLOCK; ++i) {
          l[i] = pcm[2 * i] / 32768;
          r[i] = pcm[2 * i + 1] / 32768;
          if (l[i] > this.peak) this.peak = l[i];
        }
        if (this.on) {
          const s = c.createBufferSource();
          s.buffer = b;
          s.connect(c.destination);
          s.start(this.next);
        }
        this.next += BLOCK / RATE;
      }
    },
  };

  // ---- the controls -------------------------------------------------------------
  const UP = 1, DOWN = 2, LEFT = 4, RIGHT = 8, FIRE = 16;
  const held = { stick: 0, a: 0, b: 0, keys: 0 };
  let flick = 0;
  let auto = setting("auto") === "on", endless = setting("lives") === "on", shield = setting("shield") === "on";
  const BOMB = 0x40;                        // the Amiga's space bar
  const bomb = () => { if (core && app.running) core._web_key(BOMB); };
  const KEYS = { ArrowUp: UP, ArrowDown: DOWN, ArrowLeft: LEFT, ArrowRight: RIGHT, KeyZ: FIRE, ControlLeft: FIRE, KeyW: UP, KeyS: DOWN, KeyA: LEFT, KeyD: RIGHT };
  let padBomb = false;
  // Eight ways from a direction, or none inside the dead zone.
  function ways(x, y, dead) {
    if (Math.hypot(x, y) < dead) return 0;
    const slice = Math.round(Math.atan2(y, x) / (Math.PI / 4)) & 7;
    return [RIGHT, RIGHT | DOWN, DOWN, DOWN | LEFT, LEFT, LEFT | UP, UP, UP | RIGHT][slice];
  }
  function gamepad() {
    let bits = 0, two = false;
    for (const p of navigator.getGamepads?.() ?? []) {
      if (!p) continue;
      const b = (i) => p.buttons[i]?.pressed;
      bits |= ways(p.axes[0] || 0, p.axes[1] || 0, 0.4) | (b(12) && UP) | (b(13) && DOWN) | (b(14) && LEFT) | (b(15) && RIGHT);
      if (b(0) || b(7)) bits |= FIRE;
      if (b(1) || b(2)) two = true;
    }
    if (two && !padBomb) bomb();
    padBomb = two;
    return bits;
  }
  function joystick() {
    let bits = held.stick | held.a | held.keys | gamepad();
    // A touch that came and went since the last frame still counts for one.
    if (!held.stick) bits |= flick & 15;
    bits |= flick & FIRE;
    flick = 0;
    if (bits & (UP | DOWN)) if ((bits & (UP | DOWN)) === (UP | DOWN)) bits &= ~(UP | DOWN);
    if ((bits & (LEFT | RIGHT)) === (LEFT | RIGHT)) bits &= ~(LEFT | RIGHT);
    if (auto && bits & FIRE && app.frames % 12 >= 6) bits &= ~FIRE;
    return bits;
  }
  // iOS doesn't always say that a finger has gone (a swipe from the edge, a
  // notification, the page put away), which would leave a direction held. So
  // each control can be let go, and every touch checks it against the fingers
  // that are really on the screen.
  const controls = [];                      // [its zone, how many fingers it thinks it has, let go down to n]
  const letGo = () => { for (const c of controls) c.keep(0); held.keys = flick = 0; };
  function watchTouches() {
    const check = (e) => {
      for (const c of controls) {
        const n = [...e.touches].filter((t) => c.zone.contains(t.target)).length;
        if (c.count() > n) c.keep(n);
      }
    };
    for (const type of ["touchstart", "touchend", "touchcancel"]) document.addEventListener(type, check, { capture: true, passive: true });
    // Ours alone: no swipe back, zoom or magnifier from the controls.
    for (const c of controls) for (const type of ["touchstart", "touchmove"])
      c.zone.addEventListener(type, (e) => { if (e.cancelable && !e.target.closest("button:not(.pad)")) e.preventDefault(); }, { passive: false });
    for (const type of ["blur", "pagehide", "orientationchange"]) addEventListener(type, letGo);
  }
  function stick() {
    // The left half of the screen, picture included. Nothing shows: the tank
    // steers from wherever the finger lands.
    const zone = $("stick"), REACH = 16, DEAD = 5;      // CSS pixels: small, so a turn takes a flick
    let finger = null, cx = 0, cy = 0;
    $("steer").hidden = setting("steered") === "yes";
    const move = (e) => {
      const x = e.clientX, y = e.clientY;
      const d = Math.hypot(x - cx, y - cy);
      // Pushed past its reach, the stick comes along, so turning back is quick.
      if (d > REACH) { cx = x - (x - cx) * REACH / d; cy = y - (y - cy) * REACH / d; }
      held.stick = ways(x - cx, y - cy, DEAD);
      flick |= held.stick;
      if (held.stick && !$("steer").hidden) { $("steer").hidden = true; setting("steered", "yes"); }
    };
    const begin = (e) => {                   // the newest finger has the stick
      finger = e.pointerId;
      cx = e.clientX;
      cy = e.clientY;
      try { zone.setPointerCapture(finger); } catch {}
      move(e);
    };
    zone.addEventListener("pointerdown", begin);
    zone.addEventListener("pointermove", (e) => {
      if (e.pointerId === finger) move(e);
      else if (finger === null && e.buttons) begin(e);      // let go for it, but still there
    });
    const drop = () => {
      finger = null;
      held.stick = 0;
    };
    for (const end of ["pointerup", "pointercancel", "lostpointercapture"]) zone.addEventListener(end, (e) => { if (e.pointerId === finger) drop(); });
    controls.push({ zone, count: () => (finger === null ? 0 : 1), keep: (n) => { if (!n) drop(); } });
  }
  function pads() {
    // A finger anywhere on the right side fires; near Bomb, that.
    const zone = $("fire"), list = [[$("a"), "a", FIRE], [$("b"), "b", 0]], fingers = new Map();
    const show = () => list.forEach(([e, key, bit]) => {
      const on = [...fingers.values()].includes(key);
      if (on && key === "b" && !e.classList.contains("on")) bomb();
      held[key] = on ? bit : 0;
      flick |= held[key];
      e.classList.toggle("on", on);
    });
    const nearest = (e) => list.map(([p, key]) => {
      const b = p.getBoundingClientRect();
      return [Math.hypot(e.clientX - b.left - b.width / 2, e.clientY - b.top - b.height / 2) - b.width / 2, key];
    }).sort((x, y) => x[0] - y[0])[0][1];
    const set = (e) => { fingers.set(e.pointerId, nearest(e)); show(); };
    zone.addEventListener("pointerdown", (e) => {
      if (e.target === $("pause")) return;
      try { zone.setPointerCapture(e.pointerId); } catch {}
      set(e);
    });
    zone.addEventListener("pointermove", (e) => { if (fingers.has(e.pointerId)) set(e); });
    for (const end of ["pointerup", "pointercancel", "lostpointercapture"]) zone.addEventListener(end, (e) => { fingers.delete(e.pointerId); show(); });
    controls.push({ zone, count: () => fingers.size, keep: (n) => {
      for (const id of [...fingers.keys()].slice(0, fingers.size - n)) fingers.delete(id);       // the oldest
      show();
    } });
  }

  // ---- the screen ------------------------------------------------------------------
  // On the graphics chip where there is one, else the core does the smoothing.
  let canvas = $("screen"), fresh = true;
  let hdScene = null;
  const gpu = setting("gpu") === "off" ? null : Screen.create(canvas, setting("gpu") === "force", () => { fresh = true; hdScene?.lost(); if (core) draw(); });
  hdScene = gpu && Scene.create(gpu.gl);
  if (!gpu && setting("gpu") !== "off") {           // a canvas tried for one kind of drawing may not do the other
    const plain = canvas.cloneNode();
    canvas.replaceWith(plain);
    canvas = plain;
  }
  const paint = gpu ? null : canvas.getContext("2d", { alpha: false });
  let rows = 0, scale = 0;
  // "hd": the scene drawn anew (js/scene.js) and at the screen's own rate;
  // "smooth": the game's picture at 4 times its size, edges smoothed (2 without
  // a graphics chip, or as it is if even that takes too long); "original".
  const MOST = gpu ? 4 : 2, LOOKS = gpu ? ["hd", "smooth", "original"] : ["smooth", "original"];
  let look = LOOKS.includes(setting("graphics")) ? setting("graphics") : LOOKS[0], most = MOST, spent = 0, drawn = 0, clock = 0;
  // HD at 4 times the size, or less if the screen has to wait for it (30 a second is iOS saving power).
  let fine = 4, waited = 0, counted = 0;
  function pace(ms) {
    if (ms > 250) return;                   // back from elsewhere
    waited += ms;
    if (++counted < 90) return;
    const mean = waited / counted;
    if (fine === 4 && mean > 22) fine = 3;
    else if (fine === 3 && mean > 42) fine = 2;
    waited = counted = 0;
  }
  const UPDATE = 5;                         // frames between the game's own pictures
  // part: how far into the next frame it is.
  function drawScene(part) {
    if (look !== "hd") return false;
    const s = Scene.view(core);
    if (!s.ints[1]) return false;
    if (rows !== 200 || scale !== fine) shape(200, fine);
    try {
      hdScene.draw(s, Math.min(1, Math.max(0, (s.ints[2] - 1 + part) / UPDATE)), clock, canvas.width, canvas.height);
    } catch (e) {                           // not on this graphics chip
      app.log.push(`${e.message}\n`);
      LOOKS.shift();
      look = LOOKS[0];
      labels();
      return false;
    }
    fresh = true;
    return true;
  }
  function shape(want, k) {
    rows = want;
    scale = k;
    canvas.width = 320 * k;
    canvas.height = want * k;
    fresh = true;
    canvas.style.imageRendering = k > 1 ? "auto" : "pixelated";
    canvas.style.aspectRatio = `${4 * 256} / ${3 * want}`;
  }
  function draw(part = 0) {
    if (drawScene(part)) return;
    // The rows the game's display uses (at least 200), so the picture fills the
    // screen; the 256 of a PAL screen are 4:3.
    const top = core._web_top(), bottom = core._web_bottom();
    const want = Math.min(256, Math.max(200, bottom - top)), from = Math.max(0, Math.min(256 - want, Math.round((top + bottom - want) / 2)));
    const k = look !== "original" ? most : 1;
    if (want !== rows || k !== scale) shape(want, k);
    const began = performance.now();
    let at = core._web_screen() + from * 320 * 4;
    if (!core._web_changed(at, want) && !fresh) return;
    fresh = false;
    if (gpu) return gpu.draw(core.HEAPU8.subarray(at, at + 320 * want * 4), want, k);
    if (k > 1) at = core._web_upscale(at, want, k);
    paint.putImageData(new ImageData(new Uint8ClampedArray(core.HEAPU8.buffer, at, 320 * want * k * k * 4), 320 * k, want * k), 0, 0);
    spent += performance.now() - began;
    if (++drawn === 100) {
      app.drawing = spent / drawn;
      if (k > 1 && app.drawing > 7) most = k / 2;
      spent = drawn = 0;
    }
  }
  const size = () => {
    const css = getComputedStyle($("game"));
    document.documentElement.style.setProperty("--h", `${innerHeight - parseFloat(css.paddingTop) - parseFloat(css.paddingBottom)}px`);
  };

  // ---- running -----------------------------------------------------------------------
  const FRAME = 1000 / 50;                  // PAL
  let last = 0, owed = 0, next = 0;
  function tick(now) {
    if (!app.running) return;
    next = requestAnimationFrame(tick);
    if (look === "hd" && scale === fine && rows === 200) pace(now - last);
    owed = Math.min(owed + now - last, FRAME * 5);     // behind: don't try to catch it all up
    last = now;
    try {
      let ran = false;
      while (owed >= FRAME) {
        owed -= FRAME;
        core._web_joystick(joystick());
        core._web_frame();
        ++app.frames;
        ran = true;
      }
      if (ran || look === "hd") {             // HD: the motion between frames too
        clock = now / 1000;
        draw(owed / FRAME);
        ++app.pictures;
      }
      Sound.fill();
    } catch (e) {
      crash(e);
    }
  }
  function run() {
    if (app.running || !core) return;
    $("menu").hidden = true;
    app.running = true;
    last = performance.now();
    owed = 0;
    cancelAnimationFrame(next);             // one from before a pause may still be due
    next = requestAnimationFrame(tick);
  }
  function menu(title, text) {
    app.running = false;
    letGo();
    $("menuTitle").textContent = title;
    $("menuText").hidden = !text;
    $("menuText").textContent = text || "";
    $("resume").hidden = !!text;
    $("copy").hidden = !text;
    $("copy").textContent = "Copy report";
    $("menu").hidden = false;
  }
  function crash(e) {
    core = null;
    menu("The game stopped", `${e?.message || e}\nframe ${app.frames}; ${navigator.userAgent}\n\n${app.log.slice(-60).join("").slice(-3000)}`);
  }

  async function start() {
    core = null;
    app.running = false;
    app.frames = 0;
    app.log.length = 0;
    const host = {
      log: (line) => { app.log.push(line); if (app.log.length > 2000) app.log.splice(0, 1000); },
      readFile: (name) => game.get(name.toLowerCase()) || null,
      readSave: (name) => {
        const v = setting(name);
        return v ? Uint8Array.from(atob(v), (c) => c.charCodeAt(0)) : null;
      },
      writeSave: (name, bytes) => setting(name, btoa(String.fromCharCode(...bytes))) === true,
    };
    $("play").textContent = "Starting…";
    try {
      core = await createCore({ host }).catch((e) => {
        app.log.push(`no WebAssembly (${e.message}): using JavaScript\n`);
        return createCoreJs({ host });
      });
      const slave = Files.slave(game.get("slave"));
      core.HEAPU8.set(slave, core._web_slave());
      core._web_start();
      core._web_endless_lives(endless ? 1 : 0);
      core._web_invincible(shield ? 1 : 0);
      fresh = true;
      $("setup").hidden = true;
      $("game").hidden = false;
      size();
      scrollTo(0, 0);
      run();
    } catch (e) {
      crash(e);
    }
    show();
  }

  // ---- choosing files --------------------------------------------------------------------
  const problem = (text) => { $("problem").hidden = !text; $("problem").textContent = text || ""; };
  function show() {
    $("gameState").textContent = game ? "Ready. The game is kept in this browser." : "";
    $("hint").hidden = !!game;
    $("play").textContent = game ? "Start" : "Choose game file";
  }
  async function pick(input, state) {
    const files = [...input.files];
    input.value = "";
    if (!files.length) return;
    problem();
    const before = $(state).textContent;
    $(state).textContent = "Reading…";
    await new Promise((r) => setTimeout(r, 30));       // let that be seen
    try {
      game = await Files.sort(files);
      $(state).textContent = before;
      if (!(await keep("game", game))) problem("The game is ready to play, but this browser won’t keep it: you’ll pick it again next time.");
      navigator.storage?.persist?.().catch(() => {});
    } catch (e) {
      $(state).textContent = before;
      problem(e.message);
    }
    show();
  }

  // ---- wiring ---------------------------------------------------------------------------
  $("gameFile").onchange = (e) => pick(e.target, "gameState");
  $("play").onclick = () => {
    if (!game) return $("gameFile").click();
    problem();
    Sound.unlock();
    start();
  };
  $("change").onclick = () => $("gameFile").click();
  $("copy").onclick = async () => {
    try { await navigator.clipboard.writeText($("menuText").textContent); $("copy").textContent = "Copied"; }
    catch { getSelection().selectAllChildren($("menuText")); }
  };
  $("pause").onclick = () => menu("Paused");
  $("resume").onclick = () => { Sound.unlock(); run(); };
  $("restart").onclick = () => { Sound.unlock(); start(); };
  $("quit").onclick = () => {
    app.running = false;
    core = null;
    $("menu").hidden = $("game").hidden = true;
    $("setup").hidden = false;
  };
  const labels = () => {
    $("sound").textContent = `Sound: ${Sound.on ? "on" : "off"}`;
    $("lives").textContent = `Infinite lives: ${endless ? "on" : "off"}`;
    $("shield").textContent = `Invincible: ${shield ? "on" : "off"}`;
    $("graphics").textContent = `Graphics: ${{ hd: "new HD", smooth: "smoothed", original: "original" }[look]}`;
    $("auto").textContent = `Auto-fire: ${auto ? "on" : "off"}`;
  };
  $("sound").onclick = () => { Sound.on = !Sound.on; setting("sound", Sound.on ? "on" : "off"); labels(); };
  $("lives").onclick = () => { endless = !endless; core?._web_endless_lives(endless ? 1 : 0); setting("lives", endless ? "on" : "off"); labels(); };
  $("shield").onclick = () => { shield = !shield; core?._web_invincible(shield ? 1 : 0); setting("shield", shield ? "on" : "off"); labels(); };
  $("graphics").onclick = () => { look = LOOKS[(LOOKS.indexOf(look) + 1) % LOOKS.length]; most = MOST; spent = drawn = 0; fresh = true; setting("graphics", look); labels(); if (core) draw(1); };
  $("auto").onclick = () => { auto = !auto; setting("auto", auto ? "on" : "off"); labels(); };
  labels();
  stick();
  pads();
  watchTouches();
  addEventListener("keydown", (e) => {
    if (!app.running) return;
    if (e.code === "Escape") return menu("Paused");
    if (e.code === "Space") { e.preventDefault(); if (!e.repeat) bomb(); return; }
    if (!KEYS[e.code]) return;
    e.preventDefault();
    held.keys |= KEYS[e.code];
    $("game").classList.add("keys");          // a keyboard: the picture takes the whole screen
  });
  addEventListener("keyup", (e) => { held.keys &= ~(KEYS[e.code] || 0); });
  addEventListener("pointerdown", (e) => {
    if (e.pointerType === "touch") $("game").classList.remove("keys");
    if (app.running) Sound.unlock();          // after a call or Siri took the speakers
  });
  addEventListener("resize", size);
  document.addEventListener("visibilitychange", () => { if (document.hidden && app.running) menu("Paused"); });
  document.addEventListener("gesturestart", (e) => e.preventDefault());
  $("game").addEventListener("touchmove", (e) => e.preventDefault(), { passive: false });

  if (document.querySelector("link[rel=manifest]")) navigator.serviceWorker?.register("sw.js").catch(() => {});
  (async () => {
    game = (await kept("game")) || game;
    show();
  })();
  return Object.assign(app, { Sound, held, bomb, look: () => look, joystick, gpu, redraw: (part) => { fresh = true; draw(part); }, canvas, engine: () => core });
})();
