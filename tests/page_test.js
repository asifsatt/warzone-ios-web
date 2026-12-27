// The page in Chromium as an iPhone, on your own copy of the game:
//   node tests/page_test.js <WarZone .lha> <folder for screenshots>
const { chromium, devices } = require("playwright");
const fs = require("fs"), path = require("path");
const [game, shots] = process.argv.slice(2);
let bad = 0;
const check = (what, ok, more = "") => { if (!ok) ++bad; console.log(`${ok ? "ok  " : "FAIL"} ${what} ${more}`); };

(async () => {
  const browser = await chromium.launch({ args: ["--autoplay-policy=user-gesture-required", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  const context = await browser.newContext({ ...devices["iPhone 13"] });
  const page = await context.newPage(), errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/*", (r) => r.request().url() === "http://page/"
    ? r.fulfill({ contentType: "text/html", body: fs.readFileSync(path.join(__dirname, "../index.html")) }) : r.abort());
  await page.addInitScript(() => localStorage.setItem("warzone-gpu", "force"));
  const shot = (n) => page.screenshot({ path: path.join(shots, `${n}.png`) });
  await page.goto("http://page/");
  await shot("setup");
  check("no sideways scroll", await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.setInputFiles("#gameFile", { name: "x.lha", mimeType: "", buffer: Buffer.from("not a game at all, only some text") });
  await page.waitForSelector("#problem:not([hidden])");
  check("a wrong file is explained", /isn’t Warzone/.test(await page.textContent("#problem")));
  await page.setInputFiles("#gameFile", game);
  await page.waitForSelector("#play:text-is('Start')");
  await page.waitForTimeout(300);
  await page.reload();
  await page.waitForSelector("#play:text-is('Start')");
  check("the file is kept over a reload", true);
  await page.tap("#play");
  await page.waitForFunction(() => App.frames > 5 || !document.getElementById("menu").hidden);

  // To the first level by hand, then checked as it runs. (Drawing in software
  // here is far slower than a phone, so the game's rate is checked without it.)
  await page.evaluate(() => { App.running = false; const c = App.engine(); window.run = (n, j) => { for (let i = 0; i < n; ++i) { c._web_joystick(j); c._web_frame(); } }; run(700, 0); });
  await page.evaluate(() => { document.getElementById("graphics").click(); App.redraw(); });
  await shot("title");
  await page.evaluate(() => { document.getElementById("graphics").click(); run(12, 16); run(60, 1); });
  await page.evaluate(() => { document.getElementById("pause").click(); document.getElementById("resume").click(); });
  const rate = async (ms) => {
    const at = () => page.evaluate(() => [App.frames, performance.now(), Scene.view(App.engine()).ints[0]]);
    const a = await at(); await page.waitForTimeout(ms); const b = await at();
    return [(b[0] - a[0]) / (b[1] - a[1]) * 1000, (b[2] - a[2]) / (b[1] - a[1]) * 1000];
  };
  check("graphics as they were", await page.evaluate(() => App.look()) === "original");
  await page.keyboard.down("ArrowUp");           // driving, so that no life is lost meanwhile
  const [fps, ups] = await rate(3000);
  await page.keyboard.up("ArrowUp");
  await page.evaluate(() => document.getElementById("game").classList.remove("keys"));
  check("50 frames and 10 updates a second", Math.abs(fps - 50) < 2 && Math.abs(ups - 10) < 1, `${fps.toFixed(1)} ${ups.toFixed(1)}`);
  check("sound plays", await page.evaluate(() => App.Sound.context.state === "running" && App.Sound.peak > 0.05), String(await page.evaluate(() => App.Sound.peak)));

  // Touch: steer and fire at once.
  const touch = await context.newCDPSession(page), send = (type, points) => touch.send("Input.dispatchTouchEvent", { type, touchPoints: points });
  const s = await page.locator("#stick").boundingBox(), middle = async (id, n) => { const b = await page.locator(id).boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2, id: n }; };
  check("Bomb is clear of the steering half", (await page.locator("#b").boundingBox()).x >= s.x + s.width);
  const p0 = { x: s.x + s.width / 2, y: s.y + s.height * 0.7, id: 1 }, p1 = { ...p0, x: p0.x + 40, y: p0.y - 40 }, a = await middle("#a", 2), b = await middle("#b", 3);
  await send("touchStart", [p0]);
  await send("touchMove", [p1]);
  await send("touchStart", [p1, a]);
  check("steer and fire at once", await page.evaluate(() => `${App.held.stick},${App.held.a}`) === "9,16");
  await shot("touch");
  await send("touchEnd", []);
  check("letting go stops", await page.evaluate(() => !App.held.stick && !App.held.a));
  await page.evaluate(() => { const c = App.engine(), was = c._web_key; window.keys = []; c._web_key = (k) => { keys.push(k); was(k); }; });
  await send("touchStart", [b]);
  await send("touchEnd", []);
  check("Bomb presses the space bar, once", await page.evaluate(() => keys.join()) === "64" && !(await page.evaluate(() => App.held.a)), await page.evaluate(() => `${keys.join()}; ${App.running}; ${App.held.a}; ${document.getElementById("menuText").textContent}`));

  // The HD drawing: motion between the game's own pictures.
  const hd = await page.evaluate(() => {
    App.running = false;
    while (App.look() !== "hd") document.getElementById("graphics").click();
    const c = App.engine(), gl = App.gpu.gl, hash = (part) => {
      const w = App.canvas.width, h = App.canvas.height, d = new Uint8Array(w * h * 4);
      App.redraw(part);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, d);
      let n = 7; for (let i = 0; i < d.length; i += 4) n = (Math.imul(n, 31) + d[i] * 65536 + d[i + 1] * 256 + d[i + 2]) | 0;
      return n;
    };
    const seen = [];
    let wrong = 0, moved = 0;
    c._web_invincible(1);                    // so that the drive goes on
    for (let i = 0; i < 100; ++i) {
      run(1, 1);
      const s = Scene.view(c).ints;
      if (s[1] === 1) { wrong = Math.max(wrong, s[7]); if (s[3] !== s[4]) ++moved; }
      if (s[1] === 1 && s[3] !== s[4] && seen.length < 20) seen.push(hash(0), hash(0.5));
    }
    c._web_invincible(0);
    return { size: `${App.canvas.width}x${App.canvas.height}`, different: new Set(seen).size, wrong, moved, look: App.look(), error: gl.getError() };
  });
  check("HD at 4 times the size, a new picture every time", hd.size === "1280x800" && hd.different >= 18 && hd.look === "hd" && !hd.error, JSON.stringify(hd));
  check("the scene agrees with the game's picture", hd.wrong < 50 && hd.moved > 20);
  await shot("hd");

  // A life lost, and its explosion, still in HD.
  const lost = await page.evaluate(() => { for (let i = 0; i < 3000; ++i) { run(1, 0); if (Scene.view(App.engine()).ints[1] === 2) { run(12, 0); App.redraw(); return Scene.view(App.engine()).ints[1] === 2; } } return false; });
  check("a lost tank is shown on the HD ground", lost);
  await shot("lost");

  await page.evaluate(() => { document.getElementById("pause").click(); });
  await page.waitForTimeout(200);
  await shot("paused");
  const lives = await page.evaluate(() => { const at = App.engine()._web_slave() - 0xf0000, h = App.engine().HEAPU8; document.getElementById("lives").click(); document.getElementById("shield").click(); run(1, 0); return [h[at + 0x11ab9], h[at + 0x101c2]].join(); });
  check("infinite lives and invincible reach the game", lives === "0,66", lives);
  await page.setViewportSize({ width: 844, height: 390 });
  await page.evaluate(() => { document.getElementById("resume").click(); App.running = false; });
  await page.waitForTimeout(200);
  const v = await page.locator("#screen").boundingBox(), A = await page.locator("#a").boundingBox(), B = await page.locator("#b").boundingBox();
  check("landscape: the buttons are beside the picture", v.height <= 390 && A.x >= v.x + v.width - 1 && B.y >= A.y + A.height - 1 && B.y + B.height <= 390, JSON.stringify([v, A, B]));
  await page.evaluate(() => App.redraw());
  await shot("landscape");
  check("no script errors", !errors.length, errors.join("; "));
  await browser.close();
  console.log(bad ? `${bad} FAILED` : "page: all passed");
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
