/**
 * Capture the README screenshots at 2x from the browser preview.
 *
 *   worker/.venv/Scripts/python scripts/demo_library.py <demo folder> <models folder>
 *   node scripts/screenshots.mjs <demo folder>
 *
 * Needs Google Chrome (or CHROME=<path to a Chromium browser>).
 */
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const out = join(root, "docs", "screenshots");
const PORT = 9444;
const chromePath =
  process.env.CHROME ??
  {
    win32: "C:/Program Files/Google/Chrome/Application/chrome.exe",
    darwin: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  }[process.platform] ??
  "google-chrome";

const SHOTS = [
  { file: "hero-dark", theme: "solarized-dark", size: [1440, 860] },
  { file: "hero-light", theme: "solarized-light", size: [1440, 860] },
  { file: "spectrum-dark", theme: "solarized-dark", size: [1360, 1240], card: "Average spectrum" },
  { file: "spectrum-light", theme: "solarized-light", size: [1360, 1240], card: "Average spectrum" },
  { file: "spectrogram-dark", theme: "solarized-dark", size: [1360, 1240], card: "Spectrogram" },
  { file: "spectrogram-light", theme: "solarized-light", size: [1360, 1240], card: "Spectrogram" },
  { file: "batch", theme: "clay-dark", size: [1360, 860], select: 1, preset: "Music", side: "a", at: 0.45 },
  { file: "themes", theme: "graphite", size: [1360, 860], settings: true },
];
const LANGUAGES = ["ja", "es", "ko", "de"];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const vite = spawn(process.execPath, [join(root, "node_modules/vite/bin/vite.js")], {
  cwd: root,
  stdio: "ignore",
  env: { ...process.env, VITE_RESONA_MOCK: "1", RESONA_DEMO_DIR: resolve(process.argv[2]) },
});
const chrome = spawn(
  chromePath,
  ["--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), "resona-shots-"))}`,
    "--no-first-run", "--hide-scrollbars", "--mute-audio", "about:blank"],
  { stdio: "ignore" },
);

async function connect() {
  for (let i = 0; i < 60; i++) {
    try {
      const page = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find((t) => t.type === "page");
      const ws = new WebSocket(page.webSocketDebuggerUrl);
      await new Promise((ok, fail) => ((ws.onopen = ok), (ws.onerror = fail)));
      let id = 0;
      const pending = new Map();
      ws.onmessage = (e) => {
        const m = JSON.parse(e.data);
        pending.get(m.id)?.(m);
      };
      return (method, params = {}) =>
        new Promise((ok, fail) => {
          pending.set(++id, (m) => (m.error ? fail(new Error(m.error.message)) : ok(m.result)));
          ws.send(JSON.stringify({ id, method, params }));
        });
    } catch {
      await sleep(250);
    }
  }
  throw new Error("Chrome did not start");
}

try {
  const cdp = await connect();
  const run = async (expression) => {
    const r = await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description);
    return r.result.value;
  };
  const until = async (expression) => {
    for (let i = 0; i < 80; i++) {
      if (await run(`(() => !!(${expression}))()`).catch(() => false)) return;
      await sleep(250);
    }
    throw new Error(`Timed out: ${expression}`);
  };
  await cdp("Page.enable");
  for (const s of SHOTS) {
    const [width, height] = s.size;
    await cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: false });
    await cdp("Page.navigate", { url: `http://localhost:1420/?scenario=library&theme=${s.theme}` });
    await until(`document.querySelectorAll('[role="option"]').length === 5`);
    if (s.select) {
      await sleep(1500);
      await run(`document.querySelectorAll('[role="option"]')[${s.select}].click()`);
    }
    await until(`[...document.querySelectorAll("button")].some((b) => b.textContent.trim() === "Enhanced" && !b.disabled)`);
    if (s.card === "Spectrogram") await run(`[...document.querySelectorAll("button")].find((b) => b.textContent === "Over time").click()`);
    await sleep(5500); // toasts disappear
    if (s.preset) await run(`[...document.querySelectorAll('[aria-label="Preset"] button')].find((b) => b.textContent === ${JSON.stringify(s.preset)}).click()`);
    if (s.side === "a") await run(`dispatchEvent(new KeyboardEvent("keydown", { key: "a" }))`);
    // Move the playhead by clicking the waveform, so the played part is shown in full colour.
    const box = await run(`(() => { const r = document.querySelector("main .cursor-pointer").getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
    const point = { x: box.x + box.w * (s.at ?? 0.62), y: box.y + box.h / 2, button: "left", clickCount: 1 };
    await cdp("Input.dispatchMouseEvent", { type: "mousePressed", ...point });
    await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", ...point });
    await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 1 });
    if (s.settings) await run(`document.querySelector('[aria-label="Settings"]').click()`);
    await sleep(700);
    let clip;
    if (s.card) {
      clip = await run(`(() => {
        const el = [...document.querySelectorAll("section")].find((e) => e.querySelector("h2")?.textContent === ${JSON.stringify(s.card)});
        el.scrollIntoView({ block: "end" });
        const r = el.getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width, height: r.height, scale: 1 };
      })()`);
    }
    const { data } = await cdp("Page.captureScreenshot", { format: "png", clip });
    writeFileSync(join(out, `${s.file}.png`), Buffer.from(data, "base64"));
    console.log(`${s.file}.png`);
  }

  // The settings rail in several languages, side by side.
  const panels = [];
  await cdp("Emulation.setDeviceMetricsOverride", { width: 1360, height: 860, deviceScaleFactor: 2, mobile: false });
  for (const lang of LANGUAGES) {
    await cdp("Page.navigate", { url: `http://localhost:1420/?scenario=library&theme=solarized-dark&lang=${lang}` });
    await until(`document.documentElement.lang === "${lang}" && document.querySelectorAll('[role="option"]').length === 5`);
    await sleep(5500);
    const clip = await run(`(() => { const r = [...document.querySelectorAll("aside")].at(-1).getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height, scale: 1 }; })()`);
    panels.push({ ...clip, data: (await cdp("Page.captureScreenshot", { format: "png", clip })).data });
  }
  const gap = 12;
  const size = { width: Math.ceil(panels.reduce((w, p) => w + p.width + gap, -gap)), height: Math.ceil(panels[0].height) };
  await cdp("Page.navigate", { url: "about:blank" });
  await cdp("Emulation.setDeviceMetricsOverride", { ...size, deviceScaleFactor: 2, mobile: false });
  await cdp("Emulation.setDefaultBackgroundColorOverride", { color: { r: 0, g: 0, b: 0, a: 0 } });
  await run(`document.body.style.cssText = "margin:0;display:flex;gap:${gap}px"; document.body.innerHTML = ${JSON.stringify(
    panels.map((p) => `<img width="${p.width}" height="${p.height}" style="border-radius:10px" src="data:image/png;base64,${p.data}">`).join(""),
  )}; Promise.all([...document.images].map((i) => i.decode())).then(() => 1)`);
  writeFileSync(join(out, "languages.png"), Buffer.from((await cdp("Page.captureScreenshot", { format: "png" })).data, "base64"));
  console.log("languages.png");
} finally {
  chrome.kill();
  vite.kill();
}
