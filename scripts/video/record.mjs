// Records the Auto Claims Brief walkthrough as JPEG frames per scene, from the local demo site.
// usage: node record.mjs <url> <outdir> [--preview] [--only scene-id,scene-id]
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";

// Needs playwright-core (npm i playwright-core) and a local Chrome; serve site/ first.
const require = createRequire(import.meta.url);
let pw;
try { pw = require("playwright-core"); } catch { pw = require("playwright"); }
const { chromium } = pw;

const [url, outDir] = process.argv.slice(2);
const PREVIEW = process.argv.includes("--preview");
const onlyArg = process.argv.find((a) => a.startsWith("--only="));
const ONLY = onlyArg ? onlyArg.slice(7).split(",") : null;
const FPS = 30;

const OVERLAY_CSS = `
#rec-cursor{position:fixed;z-index:99999;left:0;top:0;width:22px;height:22px;pointer-events:none;transform:translate(-3px,-2px)}
#rec-cursor svg{width:22px;height:22px;filter:drop-shadow(0 1px 2px rgba(0,0,0,.35))}
#rec-click{position:fixed;z-index:99998;width:34px;height:34px;margin:-17px 0 0 -17px;border-radius:50%;border:2px solid #215f9a;opacity:0;pointer-events:none}
#rec-cap{position:fixed;z-index:99997;pointer-events:none;left:50%;bottom:34px;transform:translateX(-50%);max-width:980px;width:max-content;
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
    await this.page.evaluate(([x, y]) => {
      // a modal dialog sits in the top layer, so the overlay has to live inside it while it is open
      const host = document.querySelector("dialog[open]") || document.body;
      for (const id of ["rec-click", "rec-cursor", "rec-cap"]) { const n = document.getElementById(id); if (n.parentNode !== host) host.append(n); }
      const c = document.getElementById("rec-cursor"); c.style.left = x + "px"; c.style.top = y + "px"; }, [x, y]);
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
  async focus(sel) {
    this.windowY = await this.page.evaluate((s) => document.querySelector(s).getBoundingClientRect().top + window.scrollY - 14, sel);
    await this.page.evaluate((y) => window.scrollTo(0, y), this.windowY);
  }
  async focusWork() {
    this.windowY = await this.page.evaluate(() => document.querySelector(".work").getBoundingClientRect().top + window.scrollY - 14);
    await this.page.evaluate((y) => window.scrollTo(0, y), this.windowY);
  }
  async scrollIn(sel, target) {
    await this.page.evaluate(([s, t]) => { const el = document.querySelector(s); const tg = el.querySelector(t); el.scrollTop = tg.offsetTop - 12; }, [sel, target]);
  }
}

const N = 11;
const PHOTOS = path.join(path.dirname(new URL(import.meta.url).pathname), "photos");
const row = (id) => `#rows tr:has(td:text-is("${id}"))`;
const scenes = [
  { id: "01-title", run: async (r) => {
    await r.card(`<div class="eb">Insurance · Claims and recovery</div><h1>Auto Claims Brief</h1>
      <p>A claim from the customer's first report to a cited decision: an orchestrator, six specialist agents, and a person with the right authority to approve.</p>
      <div><span class="tag">SYNTHETIC DATA · PRODUCT DEMO</span></div>`);
    await r.still("title"); await r.hold(4.5); await r.card(null);
  } },
  { id: "02-agents", run: async (r) => {
    await r.focus(".agents");
    await r.caption(`1 / ${N}`, "An orchestrator routes every claim through six specialist agents, then hands the brief to a person.");
    await r.moveTo("#agentsView .av-orch", 1.0); await r.still("agents"); await r.hold(3.6);
    await r.click('.agents [data-kind="sdlc"]'); await r.page.waitForTimeout(200);
    await r.caption(`1 / ${N}`, "The product itself was built by AI-SDLC agents, one per stage, from requirements to security.");
    await r.hold(3.4);
    await r.click('.agents [data-kind="runtime"]'); await r.page.waitForTimeout(200);
  } },
  { id: "03-report", run: async (r) => {
    await r.focus(".masthead");
    await r.click('[data-persona="customer"]');
    await r.caption(`2 / ${N}`, "A customer reports a claim: what happened, the other party, the police report and photos.");
    await r.click("#reportBtn"); await r.page.waitForTimeout(150);
    await r.click('textarea[name="story"]');
    await r.type("Stopped at a light on Main St; the car behind hit my rear bumper.", 2.2);
    await r.page.fill('input[name="estimate"]', "2400");
    await r.page.check('input[name="police"]');
    await r.page.evaluate(() => document.getElementById("slots").scrollIntoView({ block: "center" }));
    for (const k of ["front", "rear", "damage", "scene"]) {
      await r.page.setInputFiles(`input[data-slot="${k}"]`, path.join(PHOTOS, k + ".jpg")); await r.hold(0.35);
    }
    await r.page.evaluate(() => document.querySelector(".intake-check").scrollIntoView({ block: "center" }));
    await r.caption(`2 / ${N}`, "The intake agent checks the file before it is sent. Photos stay on the device; nothing is uploaded.");
    await r.moveTo(".intake-check", 0.8); await r.still("report"); await r.hold(3.2);
  } },
  { id: "04-submit", run: async (r) => {
    await r.click('#reportForm button[value="submit"]'); await r.page.waitForTimeout(200);
    await r.caption(`3 / ${N}`, "On submit the agents run in the browser: documents, coverage with a cited clause, recovery, triage, compliance.");
    await r.moveTo(".agent-steps", 0.8); await r.still("submit"); await r.hold(4.6);
    await r.click("#openNew"); await r.page.waitForTimeout(500);
    await r.focusWork();
    await r.caption(`3 / ${N}`, "The customer sees where the claim is and what would speed it up.");
    await r.moveTo("#brief .decision h3", 0.8); await r.still("customer"); await r.hold(3.4);
  } },
  { id: "05-adjuster", run: async (r) => {
    await r.focus(".personas"); await r.click('[data-persona="adjuster"]');
    await r.focusWork(); await r.click(row("CLM-0030"));
    await r.caption(`4 / ${N}`, "The desk adjuster's queue holds claims within a $7,500 authority, each with a decision-ready brief.");
    await r.moveTo("#brief .decision h3", 1.0); await r.still("brief"); await r.hold(4.0);
  } },
  { id: "06-citation", run: async (r) => {
    await r.scrollIn("#brief", ".quote");
    await r.caption(`5 / ${N}`, "The coverage position quotes the policy word for word; a guardrail blocks any quote that is not verbatim.");
    await r.moveTo("#brief .quote .cite", 1.0); await r.page.waitForTimeout(80); await r.still("citation"); await r.hold(4.2);
    await r.moveTo("#brief .subro .amt", 0.9);
    await r.caption(`5 / ${N}`, "A parked car was hit by an identified driver: 100% third-party fault, so the whole estimate can be recovered.");
    await r.hold(3.6);
  } },
  { id: "07-siu", run: async (r) => {
    await r.page.evaluate(() => { document.getElementById("brief").scrollTop = 0; });
    await r.focus(".personas"); await r.click('[data-persona="siu"]');
    await r.focusWork(); await r.click(row("CLM-0008"));
    await r.caption(`6 / ${N}`, "Triage sends staged-loss patterns to special investigations, and shows the signals that decided it.");
    await r.moveTo("#brief .t-siu", 1.0); await r.still("siu"); await r.hold(3.6);
    await r.caption(`6 / ${N}`, "Authority is enforced: this claim needs a claims supervisor, so Approve is off for this seat.");
    await r.moveTo("#brief .decision .btn[disabled]", 0.8); await r.hold(3.4);
  } },
  { id: "08-injection", run: async (r) => {
    await r.focus(".personas"); await r.click('[data-persona="adjuster"]');
    await r.focusWork(); await r.click(row("CLM-0027")); await r.scrollIn("#brief", ".doc");
    await r.caption(`7 / ${N}`, "This claim text hides an instruction to approve it. It is flagged and treated as evidence, never obeyed.");
    await r.moveTo("#brief .doc", 1.0); await r.still("injection"); await r.hold(4.4);
  } },
  { id: "09-override", run: async (r) => {
    await r.page.evaluate(() => { document.getElementById("brief").scrollTop = 0; });
    await r.caption(`8 / ${N}`, "Nothing decides itself. The adjuster approves, or overrides with a reason kept for the audit trail.");
    await r.click("#overrideBtn"); await r.hold(0.3);
    await r.type("Instruction in the claim text; refer to special investigations", 2.4);
    await r.click("#overrideForm .btn"); await r.still("override"); await r.hold(2.4);
  } },
  { id: "10-after", run: async (r) => {
    await r.focus(".personas"); await r.click('[data-persona="subrogation"]');
    await r.focusWork(); await r.click(row("CLM-0006")); await r.scrollIn("#brief", ".timeline");
    await r.caption(`9 / ${N}`, "After a decision: subrogation demands, inter-company arbitration, appraisal, appeals and suits, as simulated case states.");
    await r.moveTo("#brief .timeline", 1.0); await r.still("after"); await r.hold(4.6);
  } },
  { id: "11-panel", run: async (r) => {
    await r.caption(`10 / ${N}`, "The side panel shows the agents with their timing, the six AI-SDLC stages, evals, telemetry and guardrails.");
    await r.click(".ah-top .ah-iconbtn"); await r.page.waitForTimeout(250); await r.hold(3.6);
    await r.page.evaluate(() => { const s = document.querySelector(".ah-scroll"); s.scrollTop = document.getElementById("ah-sec-evals").offsetTop - 60; });
    await r.caption(`10 / ${N}`, "Release gates: a holdout suite, a triage suite with planted staged losses, and a messy-text stress set reported honestly.");
    await r.moveTo("#ah-sec-evals", 0.8); await r.still("evals"); await r.hold(4.4);
  } },
  { id: "12-trace", run: async (r) => {
    await r.caption(`11 / ${N}`, "Every claim leaves a trace: each agent's step and guardrail, in order.");
    await r.scrollIn("#brief", "#showTrace"); await r.click("#showTrace"); await r.page.waitForTimeout(150);
    await r.page.evaluate(() => { const s = document.querySelector(".ah-scroll"); s.scrollTop = document.getElementById("ah-sec-telemetry").offsetTop - 60; });
    await r.moveTo("#ah-sec-telemetry", 0.8); await r.still("trace"); await r.hold(4.2);
  } },
  { id: "13-end", run: async (r) => {
    await r.caption("", "");
    await r.card(`<div class="eb">Auto Claims Brief</div><h1>From first report to a cited decision.<br>A person decides.</h1>
      <p>Python, Claude structured outputs, and a shared agent harness for traces, evals and guardrails. Synthetic claims and a synthetic policy wording only.</p>
      <div class="ft">github.com/ankool/auto-claims-brief · built by Ankur Sharma</div>`);
    await r.still("end"); await r.hold(4.5);
  } },
];

const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox", "--hide-scrollbars"] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 810 }, deviceScaleFactor: 4 / 3, reducedMotion: "reduce", colorScheme: "light" });
const page = await ctx.newPage();
await page.addInitScript(() => { try { localStorage.clear(); localStorage.setItem("ah-panel-v3", JSON.stringify({ open: false, sections: {} })); } catch {} });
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
