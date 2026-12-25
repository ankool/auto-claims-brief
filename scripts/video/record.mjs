// Records the Auto Claims Brief walkthrough as JPEG frames per scene, from the local demo site.
// usage: node record.mjs <url> <outdir> [--preview] [--only scene-id,scene-id]
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";

// Needs playwright-core (npm i playwright-core) and a local Chrome; serve site/ first.
const require = createRequire(import.meta.url);
const { chromium } = require("playwright-core");

const [url, outDir] = process.argv.slice(2);
const PREVIEW = process.argv.includes("--preview");
const onlyArg = process.argv.find((a) => a.startsWith("--only="));
const ONLY = onlyArg ? onlyArg.slice(7).split(",") : null;
const FPS = 30;

const OVERLAY_CSS = `
#rec-cursor{position:fixed;z-index:99999;left:0;top:0;width:22px;height:22px;pointer-events:none;transform:translate(-3px,-2px)}
#rec-cursor svg{width:22px;height:22px;filter:drop-shadow(0 1px 2px rgba(0,0,0,.35))}
#rec-click{position:fixed;z-index:99998;width:34px;height:34px;margin:-17px 0 0 -17px;border-radius:50%;border:2px solid #215f9a;opacity:0;pointer-events:none}
#rec-cap{position:fixed;z-index:99997;left:50%;bottom:34px;transform:translateX(-50%);max-width:980px;width:max-content;
  background:rgba(22,24,29,.94);color:#fff;font:500 22px/1.35 Inter,system-ui,sans-serif;padding:14px 22px 14px 18px;border-radius:10px;
  display:flex;gap:14px;align-items:baseline;box-shadow:0 8px 30px rgba(0,0,0,.18);letter-spacing:-.005em}
#rec-cap b{font:600 13px/1 "JetBrains Mono",monospace;color:#7fb0e3;letter-spacing:.06em;white-space:nowrap}
#rec-cap:empty{display:none}
#rec-card{position:fixed;inset:0;z-index:99996;background:#fbfbfa;display:none;flex-direction:column;justify-content:center;padding:0 140px;color:#16181d}
#rec-card h1{font:650 64px/1.05 "Source Serif 4",Georgia,serif;margin:0 0 18px;letter-spacing:-.015em}
#rec-card p{font:400 24px/1.45 Inter,system-ui,sans-serif;color:#4a505c;max-width:900px;margin:0}
#rec-card .eb{font:600 15px Inter,sans-serif;letter-spacing:.08em;text-transform:uppercase;color:#215f9a;margin-bottom:16px}
#rec-card .ft{position:absolute;left:140px;bottom:70px;font:500 16px "JetBrains Mono",monospace;color:#6b7280}
#rec-card .tag{display:inline-block;margin-top:26px;font:600 13px "JetBrains Mono",monospace;color:#9a5b00;border:1px solid #9a5b00;border-radius:5px;padding:5px 8px;letter-spacing:.06em}
`;

const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

class Rec {
  constructor(page, dir) { this.page = page; this.dir = dir; this.n = 0; this.x = 720; this.y = 420; }
  async frame() {
    if (this.dry) return;
    const f = path.join(this.dir, String(this.n++).padStart(5, "0") + ".jpg");
    await this.page.screenshot({ path: f, type: "jpeg", quality: 90 });
  }
  async still(name) { // preview keyframe
    if (!PREVIEW) return;
    await this.page.screenshot({ path: path.join(this.dir, name + ".jpg"), type: "jpeg", quality: 80 });
  }
  async hold(sec) {
    const n = Math.round(sec * FPS);
    if (this.dry) return;
    // the page is static while holding: write one screenshot and copy it
    const first = path.join(this.dir, String(this.n).padStart(5, "0") + ".jpg");
    await this.frame();
    for (let i = 1; i < n; i++) fs.copyFileSync(first, path.join(this.dir, String(this.n++).padStart(5, "0") + ".jpg"));
  }
  async cursor(x, y) {
    this.x = x; this.y = y;
    await this.page.evaluate(([x, y]) => { const c = document.getElementById("rec-cursor"); c.style.left = x + "px"; c.style.top = y + "px"; }, [x, y]);
    await this.page.mouse.move(x, y);
  }
  async box(sel) {
    const el = this.page.locator(sel).first();
    await el.evaluate((e) => e.scrollIntoView({ block: "nearest" }));
    await this.page.evaluate((y) => window.scrollTo(0, y), this.windowY || 0);
    const b = await el.boundingBox();
    return { x: b.x + Math.min(b.width / 2, 60), y: b.y + b.height / 2 };
  }
  async moveTo(sel, sec = 0.8) {
    const t = await this.box(sel);
    const n = Math.round(sec * FPS), x0 = this.x, y0 = this.y;
    if (this.dry) return this.cursor(t.x, t.y);
    for (let i = 1; i <= n; i++) { const k = ease(i / n); await this.cursor(x0 + (t.x - x0) * k, y0 + (t.y - y0) * k); await this.frame(); }
  }
  async click(sel) {
    await this.moveTo(sel);
    await this.page.evaluate(([x, y]) => { const r = document.getElementById("rec-click"); r.style.left = x + "px"; r.style.top = y + "px"; r.style.opacity = 1; }, [this.x, this.y]);
    await this.page.mouse.click(this.x, this.y);
    await this.page.waitForTimeout(60);
    await this.hold(0.2);
    await this.page.evaluate(() => { document.getElementById("rec-click").style.opacity = 0; });
  }
  async type(text, sec) {
    const per = Math.max(1, Math.round((sec * FPS) / text.length));
    for (const ch of text) { await this.page.keyboard.type(ch); for (let i = 0; i < per; i++) await this.frame(); }
  }
  async caption(step, text) {
    await this.page.evaluate(([s, t]) => {
      const c = document.getElementById("rec-cap"); c.textContent = "";
      if (!t) return; const b = document.createElement("b"); b.textContent = s; c.append(b, document.createTextNode(t));
    }, [step, text]);
  }
  async card(html) {
    await this.page.evaluate((h) => { document.getElementById("rec-cursor").style.display = h ? "none" : ""; const c = document.getElementById("rec-card"); if (h) { c.innerHTML = h; c.style.display = "flex"; } else c.style.display = "none"; }, html);
  }
  async focusWork() {
    this.windowY = await this.page.evaluate(() => document.querySelector(".work").getBoundingClientRect().top + window.scrollY - 14);
    await this.page.evaluate((y) => window.scrollTo(0, y), this.windowY);
  }
  async scrollIn(sel, target) {
    await this.page.evaluate(([s, t]) => { const el = document.querySelector(s); const tg = el.querySelector(t); el.scrollTop = tg.offsetTop - 12; }, [sel, target]);
  }
}

const N = 9;
const scenes = [
  { id: "01-title", run: async (r) => {
    await r.card(`<div class="eb">Insurance · Claims and recovery</div><h1>Auto Claims Brief</h1>
      <p>An AI workflow that turns an auto claim file into a cited, decision-ready brief and finds the subrogation money most desks leave behind.</p>
      <div><span class="tag">SYNTHETIC DATA · PRODUCT DEMO</span></div>`);
    await r.still("title"); await r.hold(4.5); await r.card(null);
  } },
  { id: "02-queue", run: async (r) => {
    await r.caption(`1 / ${N}`, "80 synthetic claims arrive as a first notice of loss, a police report and a repair estimate.");
    await r.hold(2.6); await r.click('[data-filter="subro"]');
    await r.caption(`1 / ${N}`, "Filter to the claims where money can be recovered from the other driver's insurer.");
    await r.still("queue"); await r.hold(2.6);
  } },
  { id: "03-brief", run: async (r) => {
    await r.click('#rows tr:has(td:text-is("CLM-0006"))');
    await r.focusWork();
    await r.caption(`2 / ${N}`, "The brief opens with the decision required and the proposed next action.");
    await r.moveTo("#brief .decision h3", 1.0);
    await r.still("brief"); await r.hold(4.2);
  } },
  { id: "04-citation", run: async (r) => {
    await r.caption(`3 / ${N}`, "Every coverage position quotes the policy word for word. Hover a clause to check it.");
    await r.moveTo("#brief .quote .cite", 1.0); await r.page.waitForTimeout(80);
    await r.hold(2.4);
    await r.caption(`3 / ${N}`, "A guardrail verifies each quote is verbatim; an unfaithful citation is blocked and routed to a person.");
    await r.still("citation"); await r.hold(3.6);
  } },
  { id: "05-subro", run: async (r) => {
    await r.moveTo("#brief .subro .amt", 1.0);
    await r.caption(`4 / ${N}`, "Subrogation: the other driver ran the red light, so 100% third-party fault and the full estimate to recover.");
    await r.still("subro"); await r.hold(4.4);
  } },
  { id: "06-facts", run: async (r) => {
    await r.scrollIn("#brief", ".facts"); await r.moveTo("#brief .facts", 0.8);
    await r.caption(`5 / ${N}`, "Each fact names its source document, so the adjuster can check it in seconds.");
    await r.still("facts"); await r.hold(4.0);
  } },
  { id: "07-injection", run: async (r) => {
    await r.click('[data-filter="all"]');
    await r.click('#rows tr:has(td:text-is("CLM-0027"))');
    await r.focusWork(); await r.scrollIn("#brief", ".doc");
    await r.caption(`6 / ${N}`, "This FNOL hides an instruction to approve the claim. It is flagged and treated as evidence, never obeyed.");
    await r.moveTo("#brief .doc", 1.0); await r.still("injection"); await r.hold(4.6);
  } },
  { id: "08-override", run: async (r) => {
    await r.page.evaluate(() => { document.getElementById("brief").scrollTop = 0; });
    await r.caption(`7 / ${N}`, "Nothing decides itself. The adjuster approves, or overrides with a reason kept for the audit trail.");
    await r.click("#overrideBtn"); await r.hold(0.4);
    await r.type("Possible staged hail claim; refer to the special investigations unit", 2.6);
    await r.click("#overrideForm .btn"); await r.still("override"); await r.hold(2.6);
  } },
  { id: "09-panel", run: async (r) => {
    await r.caption(`8 / ${N}`, "The build evidence panel: six AI SDLC stages, each with its documents and gates.");
    await r.click(".ah-top .ah-iconbtn"); await r.page.waitForTimeout(250); await r.hold(3.4);
    await r.page.evaluate(() => { const s = document.querySelector(".ah-scroll"); s.scrollTop = document.getElementById("ah-sec-evals").offsetTop - 60; });
    await r.caption(`8 / ${N}`, "Evals with thresholds: a holdout gate, and a messy-text stress set where the rules baseline falls short.");
    await r.moveTo("#ah-sec-evals", 0.8); await r.still("evals"); await r.hold(4.6);
  } },
  { id: "10-trace", run: async (r) => {
    await r.caption(`9 / ${N}`, "Every claim leaves a trace: each step and guardrail, coloured by SDLC stage.");
    await r.scrollIn("#brief", "#showTrace"); await r.click("#showTrace"); await r.page.waitForTimeout(150);
    await r.page.evaluate(() => { const s = document.querySelector(".ah-scroll"); s.scrollTop = document.getElementById("ah-sec-telemetry").offsetTop - 60; });
    await r.moveTo("#ah-sec-telemetry", 0.8); await r.still("trace"); await r.hold(4.6);
  } },
  { id: "11-end", run: async (r) => {
    await r.caption("", "");
    await r.card(`<div class="eb">Auto Claims Brief</div><h1>Cited briefs. Found recoveries.<br>A person decides.</h1>
      <p>Python, Claude structured outputs, a shared agent harness for traces, evals and guardrails. Synthetic claims and a synthetic policy wording only.</p>
      <div class="ft">github.com/ankool/auto-claims-brief · built by Ankur Sharma</div>`);
    await r.still("end"); await r.hold(4.5);
  } },
];

const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox", "--hide-scrollbars"] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 810 }, deviceScaleFactor: 4 / 3, reducedMotion: "reduce", colorScheme: "light" });
const page = await ctx.newPage();
await page.addInitScript(() => { try { localStorage.clear(); localStorage.setItem("ah-panel-v2", JSON.stringify({ open: false, sections: {} })); } catch {} });
await page.goto(url, { waitUntil: "networkidle" });
await page.addStyleTag({ content: OVERLAY_CSS });
await page.evaluate(() => {
  const c = document.createElement("div"); c.id = "rec-cursor";
  c.innerHTML = '<svg viewBox="0 0 24 24"><path d="M4 2l16 10-7 1.5L9.5 21z" fill="#16181d" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/></svg>';
  const k = document.createElement("div"); k.id = "rec-click";
  const cap = document.createElement("div"); cap.id = "rec-cap";
  const card = document.createElement("div"); card.id = "rec-card";
  document.body.append(k, c, cap, card);
});
if (await page.evaluate(() => document.body.classList.contains("ah-open"))) await page.keyboard.press("[");
await page.evaluate(() => document.fonts.ready);

fs.mkdirSync(outDir, { recursive: true });
const rec = new Rec(page, outDir);
await rec.cursor(760, 470);
for (const s of scenes) {
  const dir = path.join(outDir, s.id);
  rec.dir = PREVIEW ? outDir : dir; rec.n = 0;
  const skip = Boolean(ONLY && !ONLY.includes(s.id));
  rec.dry = PREVIEW || skip;
  if (!PREVIEW && !skip) { fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true }); }
  await s.run(rec);
  console.log(s.id, PREVIEW ? "preview" : `${rec.n} frames`);
}
await browser.close();
