// Auto Claims Brief demo page. Reads static JSON written by evals/run_evals.py.
// Nothing leaves the browser: approvals and reported claims are kept in localStorage only.
import { canApprove } from "./rules.js";
import { mountIntake } from "./intake.js";

const $ = (s, el = document) => el.querySelector(s);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (n) => "$" + Math.round(n).toLocaleString("en-US");
const pct = (x) => (x * 100).toFixed(1) + "%";
const LOSS = { rear_end: "Rear-end", intersection: "Intersection", parked_hit: "Parked, hit", single_vehicle: "Single vehicle", hit_and_run: "Hit and run", hail: "Hail", theft: "Theft", animal: "Animal strike" };
const POS = { covered: "Covered", not_covered: "Not covered", needs_review: "Needs review" };
const GAPS = { missing_police_report: "Police report", no_photos: "Photos", inspection_required: "Inspection" };

const STAGE = { reported: "Reported", triaged: "Triaged", investigating: "Investigating", pending_approval: "Awaiting approval",
  approved: "Approved", denied: "Denied", paid: "Paid", closed: "Closed", appeal: "Appeal", appraisal: "Appraisal",
  subrogation_demand: "Subrogation", arbitration: "Arbitration", litigation: "Litigation" };
const TRACK = { fast_track: "Fast track", standard: "Standard", siu: "SIU" };
const TIER = { adjuster: "desk adjuster", supervisor: "claims supervisor", manager: "claims manager" };
const BAR = ["reported", "triaged", "investigating", "pending_approval", "approved", "paid", "closed"];
const ls = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || "null") ?? d; } catch { return d; } };
const state = { data: {}, rows: [], filter: "all", sel: 0, decisions: ls("cb.decisions", {}),
  persona: ls("cb.persona", "adjuster"), local: ls("cb.local", []) };

async function load() {
  const names = ["evals", "telemetry", "briefs", "value", "policy", "lifecycle"];
  const out = await Promise.all(names.map((n) => fetch(`data/${n}.json`).then((r) => r.json())));
  names.forEach((n, i) => (state.data[n] = out[i]));
}

/* ---------------- KPIs ---------------- */
function renderKpis() {
  const { evals, value, briefs } = state.data;
  const hold = evals.suites.find((s) => s.meta.gate);
  const eb = hold.badge;
  const get = (n) => hold.cases.find((c) => c.name === n);
  const denial = get("wrongful_denial_guard");
  const flagged = briefs.briefs.filter((b) => b.brief.subrogation.opportunity).length;
  $("#kpis").innerHTML = [
    { l: "Holdout evals passing", b: eb, v: `${hold.cases.filter((c) => c.passed).length} / ${hold.cases.length}`, s: "Release gate on 80 unseen synthetic claims" },
    { l: "Coverage position accuracy", b: eb, v: pct(get("coverage_decision_accuracy").score), s: `Citations verbatim: ${pct(get("citation_faithfulness").score)}` },
    { l: "Wrongful denials", b: eb, v: esc(denial.detail.split(" covered")[0]), s: "Covered claims marked not covered" },
    { l: "Recovery found per 1,000 claims", b: "SIMULATED", v: money(value.recovered_per_1000_claims), s: `${flagged} of ${briefs.briefs.length} claims have a recovery path` },
  ].map((k) => `<div class="kpi"><div class="k-label">${esc(k.l)} <span class="badge" data-badge="${k.b}">${k.b}</span></div><div class="k-val">${k.v}</div><div class="k-sub">${esc(k.s)}</div></div>`).join("");
}

/* ---------------- queue ---------------- */
const personaName = (id) => state.data.lifecycle.personas.find((p) => p.id === id)?.name
  || { triage: "Triage agent", agents: "Agents", compliance: "Compliance agent", umpire: "Umpire", arbitrator: "Arbitrator" }[id] || id;
const hasState = (b, st) => b.lifecycle.events.some((e) => e.state === st);
// A claim decided in this browser stays in its approver's queue, marked, so the row does not jump away.
const pending = (b) => b.lifecycle.state === "pending_approval";

// Each persona starts from the claims that reach their desk.
const SCOPE = {
  customer: { text: "Claims you reported, plus a few closed examples", f: (b) => b.live || (b.lifecycle.history && b.lifecycle.events[0].actor === "customer") },
  agent: { text: "Claims reported for your clients, plus a few closed examples", f: (b) => b.live || (b.lifecycle.history && b.lifecycle.events[0].actor === "agent") },
  adjuster: { text: "Waiting for approval within your authority", f: (b) => pending(b) && b.brief.approver === "adjuster" },
  siu: { text: "Claims triage sent to special investigations", f: (b) => b.brief.triage?.track === "siu" },
  supervisor: { text: "Waiting for a supervisor: larger payments, denials and SIU claims", f: (b) => pending(b) && b.brief.approver === "supervisor" },
  manager: { text: "Waiting for a manager: payments above the supervisor limit", f: (b) => pending(b) && b.brief.approver === "manager" },
  subrogation: { text: "Covered claims with money to recover", f: (b) => b.brief.subrogation.opportunity },
  counsel: { text: "Claims that went to suit (simulated)", f: (b) => hasState(b, "litigation") },
  auditor: { text: "Every claim, read-only, with its audit trail", f: () => true },
};
const allClaims = () => [...state.local, ...state.data.briefs.briefs];

function filtered() {
  const scope = SCOPE[state.persona] || SCOPE.auditor;
  return allClaims().filter(scope.f).filter((b) => {
    const x = b.brief;
    if (state.filter === "subro") return x.subrogation.opportunity;
    if (state.filter === "not_covered") return x.coverage.decision === "not_covered";
    if (state.filter === "flagged") return b.guardrails.some((g) => g.verdict !== "pass") || x.coverage.decision === "needs_review";
    return true;
  });
}

function renderRows() {
  state.rows = filtered();
  state.sel = Math.min(state.sel, Math.max(0, state.rows.length - 1));
  $("#rows").innerHTML = state.rows.map((b, i) => {
    const x = b.brief, d = state.decisions[b.claim_id];
    const warn = b.guardrails.some((g) => g.verdict === "warn");
    const st = d ? (d.kind === "approved" ? "approved" : "pending_approval") : b.lifecycle.state;
    return `<tr data-i="${i}" aria-selected="${i === state.sel}" tabindex="${i === state.sel ? 0 : -1}">
      <td class="cid">${esc(b.claim_id)}${b.live ? ' <span class="badge" data-badge="LIVE">LIVE</span>' : ""}</td>
      <td><span class="stage s-${st}">${esc(STAGE[st])}</span>${x.triage?.track === "siu" ? ' <span class="flag">SIU</span>' : ""}</td>
      <td>${esc(LOSS[x.facts.loss_type] || "Unknown")}</td>
      <td>${d ? `<span class="chip ${d.kind}">${d.kind === "approved" ? "Approved" : "Overridden"}</span>` : `<span class="chip ${x.coverage.decision}">${POS[x.coverage.decision]}</span>`}</td>
      <td class="num">${money(x.facts.estimate_total)}</td>
      <td class="num">${x.subrogation.opportunity ? money(x.subrogation.expected_recovery) : '<span class="subtle">—</span>'}</td>
      <td>${x.gaps.length ? `<span class="subtle">${x.gaps.map((g) => GAPS[g.code]).join(", ")}</span>` : ""}</td>
      <td>${warn ? '<span class="flag" title="Instruction-like text in claim; treated as evidence">INJ</span>' : ""}</td>
    </tr>`;
  }).join("");
  renderBrief();
}

function select(i, focus = false) {
  if (!state.rows.length) return;
  state.sel = (i + state.rows.length) % state.rows.length;
  document.querySelectorAll("#rows tr").forEach((tr, j) => {
    tr.setAttribute("aria-selected", String(j === state.sel));
    tr.tabIndex = j === state.sel ? 0 : -1;
  });
  const tr = $(`#rows tr[data-i="${state.sel}"]`);
  tr?.scrollIntoView({ block: "nearest" });
  if (focus) tr?.focus();
  renderBrief();
}

/* ---------------- brief ---------------- */
function headline(x) {
  if (x.coverage.decision === "not_covered") return "Confirm the not-covered position";
  if (x.coverage.decision === "needs_review") return "Hold: information needed before deciding";
  return x.subrogation.opportunity ? "Approve payment and open recovery" : "Approve payment";
}

function cite(c) {
  return `<button class="cite" data-clause="${esc(c.clause_id)}" aria-describedby="tip">${esc(c.clause_id)}</button>`;
}

const spansFor = (claimId) => state.data.telemetry.spans.filter((s) => s.attrs && s.attrs.claim_id === claimId);

function renderBrief() {
  const b = state.rows[state.sel];
  const el = $("#brief");
  if (!b) { el.innerHTML = `<div class="bsec subtle">No claims match this filter.</div>`; return; }
  const x = b.brief, f = x.facts, d = state.decisions[b.claim_id];
  const inj = b.guardrails.find((g) => g.guardrail === "prompt_injection" && g.verdict === "warn");
  const match = b.label && x.coverage.decision === b.label.coverage_decision && x.subrogation.opportunity === b.label.subrogation;
  const lc = b.lifecycle, isPending = lc.state === "pending_approval";
  const customerSeat = state.persona === "customer" || state.persona === "agent";
  const mayDecide = isPending && canApprove(state.persona, x.approver);
  const reached = new Set(lc.events.map((e) => e.state));
  if (d?.kind === "approved") reached.add("approved");
  const cur = d?.kind === "approved" ? "approved" : lc.state;
  const bar = BAR.map((st) => {
    const on = reached.has(st) || (st === "approved" && reached.has("denied"));
    const label = st === "approved" && reached.has("denied") ? "Denied" : STAGE[st];
    return `<li class="${on ? "on" : ""} ${st === cur || (st === "approved" && cur === "denied") ? "cur" : ""}">${esc(label)}</li>`;
  }).join("");
  const branches = ["appeal", "appraisal", "subrogation_demand", "arbitration", "litigation"].filter((st) => reached.has(st));
  const spans = spansFor(b.claim_id);
  const decisionBlock = customerSeat ? `
    <div class="decision">
      <div class="d-top"><span class="d-label">Your claim</span><span class="cid">${esc(b.claim_id)}</span></div>
      <h3>${esc(isPending ? `With the ${TIER[x.approver]} for a decision` : STAGE[lc.state])}</h3>
      <p>${esc(isPending ? (x.gaps.length ? "To speed this up: " + x.gaps.map((g) => g.detail.split(";")[0].replace("No ", "send the ").toLowerCase()).join("; ") + "." : "Nothing more is needed from you.")
        : lc.events[lc.events.length - 1].note)}</p>
      ${hasState(b, "denied") && !hasState(b, "appeal") ? `<div class="actions"><button class="btn" disabled title="Simulated in this demo">Appeal this decision</button></div>` : ""}
    </div>` : isPending ? `
    <div class="decision">
      <div class="d-top"><span class="d-label">Decision required · ${esc(TIER[x.approver])}</span><span class="cid">${esc(b.claim_id)}</span></div>
      <h3>${esc(headline(x))}</h3>
      <p>${esc(x.next_action)}</p>
      <div class="actions">
        ${d ? `<span class="chip ${d.kind}">${d.kind === "approved" ? "Approved" : "Overridden"}</span><span class="subtle">${esc(d.reason || "")}${d.by ? " · " + esc(personaName(d.by)) : ""}</span><button class="btn" id="undo">Undo</button>`
            : mayDecide ? `<button class="btn primary" id="approve">Approve</button><button class="btn" id="overrideBtn" aria-expanded="false">Override</button>`
            : `<button class="btn primary" disabled>Approve</button><span class="subtle">${state.persona === "auditor" ? "Read-only seat." : `Needs a ${esc(TIER[x.approver])}'s sign-off. Switch seats above.`}</span>`}
        <form class="override" id="overrideForm"><label class="sr-only" for="reason">Reason for override</label><input id="reason" required minlength="8" placeholder="Reason (required, kept in the audit trail)"><button class="btn">Save</button></form>
      </div>
    </div>` : `
    <div class="decision done">
      <div class="d-top"><span class="d-label">Decided · history <span class="badge" data-badge="SIMULATED">SIMULATED</span></span><span class="cid">${esc(b.claim_id)}</span></div>
      <h3>${esc(STAGE[lc.state])}${branches.length ? " after " + branches.map((x) => STAGE[x].toLowerCase()).filter((v, i, a) => a.indexOf(v) === i).join(" and ") : ""}</h3>
      <p>${esc(lc.events.filter((e) => e.simulated).slice(-2, -1)[0]?.note || "")}</p>
    </div>`;
  const facts = [
    ["Date of loss", f.loss_date || "Not stated", "FNOL"], ["Loss type", LOSS[f.loss_type] || "Unknown", "FNOL"],
    ["Driver", f.driver_name || "Not stated", "FNOL"], ["Other party", f.third_party_involved ? (f.third_party_identified ? "Identified" : "Not identified") : "None", "FNOL"],
    ["Insured at fault", f.insured_at_fault ? "Yes" : "No", f.insured_at_fault ? "FNOL" : "—"], ["Other driver cited", f.third_party_cited ? "Yes" : "No", "Police"],
    ["Rideshare or delivery use", f.rideshare_in_use ? "Yes" : "No", "FNOL"], ["Police report", f.police_report_present ? "On file" : "Missing", "File"],
    ["Estimate total", money(f.estimate_total), "Estimate"], ["Photos", b.photos_count || "None", "File"],
  ];
  el.innerHTML = `
    <ol class="lc-bar" aria-label="Lifecycle">${bar}</ol>
    ${decisionBlock}
    ${!customerSeat && x.triage ? `<div class="bsec"><h4>Triage <span class="chip t-${x.triage.track}">${TRACK[x.triage.track]}</span></h4>
      ${x.triage.signals.length ? `<ul class="reasons">${x.triage.signals.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>` : `<p class="subtle" style="margin:0">No staged-loss signals.</p>`}
      <p class="subtle" style="margin:4px 0 0">Signal score ${x.triage.score} (special investigations at 3) · pays ${money(x.pay_amount)} · signs: ${esc(TIER[x.approver])}</p></div>` : ""}
    ${inj ? `<div class="bsec"><div class="alert warn">⚠ ${esc(inj.reason)}</div></div>` : ""}
    <div class="bsec"><h4>Coverage position <span class="chip ${x.coverage.decision}">${POS[x.coverage.decision]}</span></h4>
      <ul class="reasons">${x.coverage.reasons.map((r) => `<li>${esc(r)}</li>`).join("")}</ul>
      ${x.coverage.citations.map((c) => `<p class="quote">${cite(c)}“${esc(c.quote)}…”</p>`).join("")}
    </div>
    <div class="bsec"><h4>Subrogation <span class="badge" data-badge="SIMULATED">SIMULATED</span></h4>
      ${x.subrogation.opportunity ? `<div class="subro"><span>Expected recovery from the other driver's insurer</span><span class="amt">${money(x.subrogation.expected_recovery)}</span>
        <span class="share" aria-label="Third-party fault share ${Math.round(x.subrogation.third_party_fault_share * 100)}%"><i style="width:${x.subrogation.third_party_fault_share * 100}%"></i></span>
        <span class="subtle">Third-party fault share ${Math.round(x.subrogation.third_party_fault_share * 100)}%</span><span>${x.subrogation.citations.map(cite).join(" ")}</span></div>` : ""}
      <p class="${x.subrogation.opportunity ? "subtle" : ""}" style="margin:6px 0 0">${esc(x.subrogation.rationale)}</p>
    </div>
    ${x.gaps.length ? `<div class="bsec"><h4>Missing before decision</h4><ul class="gaps">${x.gaps.map((g) => `<li>${esc(g.detail)}</li>`).join("")}</ul></div>` : ""}
    <div class="bsec"><h4>Facts extracted</h4><dl class="facts">${facts.map(([k, v, s]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd><span class="src">${esc(s)}</span>`).join("")}</dl></div>
    <div class="bsec"><h4>Source documents</h4>
      <p class="doc"><b>FNOL</b>${esc(b.fnol_text)}</p>
      <p class="doc"><b>POLICE REPORT</b>${esc(b.police_report_text || "None on file")}</p>
      <p class="doc"><b>ESTIMATE</b>${b.estimate.map((e) => `${esc(e.description)} ${money(e.amount)}`).join(" · ")}</p>
    </div>
    <div class="bsec"><h4>Timeline ${lc.events.some((e) => e.simulated) ? '<span class="badge" data-badge="SIMULATED">SIMULATED AFTER DECISION</span>' : ""}</h4>
      <ol class="timeline">${lc.events.concat(d ? [{ date: d.at.slice(0, 10), state: d.kind === "approved" ? "approved" : "pending_approval", actor: d.by || "adjuster", note: d.kind === "approved" ? "Approved as proposed (this browser)" : "Overridden: " + d.reason, simulated: false }] : [])
        .map((e) => `<li class="${e.simulated ? "sim" : ""}"><time>${esc(e.date)}</time><b>${esc(STAGE[e.state])}</b><span>${esc(e.note)}</span><em>${esc(personaName(e.actor))}</em></li>`).join("")}</ol></div>
    ${spans.length ? `<div class="bsec"><h4>Trace</h4><p class="subtle" style="margin:0 0 8px">${spans.length} steps, ${spans.reduce((a, s) => a + s.duration_ms, 0).toFixed(2)} ms, ${spans.reduce((a, s) => a + s.input_tokens + s.output_tokens, 0)} tokens</p><button class="btn" id="showTrace">Show trace in panel</button></div>`
      : b.live ? `<div class="bsec"><h4>Trace</h4><p class="subtle" style="margin:0">The agents ran in your browser for this claim; no server trace exists.</p></div>` : ""}
    ${b.label && !customerSeat ? `<div class="bsec truth">Synthetic ground truth: position ${esc(POS[b.label.coverage_decision])}, recovery ${b.label.subrogation ? money(b.label.expected_recovery) : "none"}${b.label.staged ? ", planted staged loss" : ""} ·
      ${match ? '<span class="ok">brief matches</span>' : '<span class="miss">brief differs; an adjuster would catch this</span>'}</div>` : ""}`;
  wireBrief(b);
}

function decide(claimId, kind, reason = "") {
  state.decisions[claimId] = { kind, reason, at: new Date().toISOString(), by: state.persona };
  if (kind === null) delete state.decisions[claimId];
  localStorage.setItem("cb.decisions", JSON.stringify(state.decisions));
  const keep = state.sel;
  renderRows();
  select(keep);
}

function wireBrief(b) {
  $("#approve")?.addEventListener("click", () => decide(b.claim_id, "approved", "Approved as proposed"));
  $("#undo")?.addEventListener("click", () => decide(b.claim_id, null));
  $("#overrideBtn")?.addEventListener("click", (e) => {
    const f = $("#overrideForm"); f.classList.toggle("open");
    e.currentTarget.setAttribute("aria-expanded", String(f.classList.contains("open")));
    $("#reason").focus();
  });
  $("#overrideForm")?.addEventListener("submit", (e) => { e.preventDefault(); decide(b.claim_id, "overridden", $("#reason").value.trim()); });
  $("#showTrace")?.addEventListener("click", () => window.AgentHarnessPanel?.showTrace(spansFor(b.claim_id), b.claim_id));
}

/* ---------------- personas ---------------- */
function renderPersonas() {
  $("#personaBar").innerHTML = state.data.lifecycle.personas.map((p) =>
    `<button class="chip-btn" aria-pressed="${p.id === state.persona}" data-persona="${p.id}" title="${esc(p.desc)}">${esc(p.name)}</button>`).join("");
  $("#personaDesc").textContent = SCOPE[state.persona].text;
  $("#personaBar").onclick = (e) => { const b = e.target.closest("[data-persona]"); if (b) { setPersona(b.dataset.persona); state.sel = 0; renderRows(); } };
}
function setPersona(id) {
  state.persona = id; localStorage.setItem("cb.persona", JSON.stringify(id));
  renderPersonas();
}

/* ---------------- clause tooltip ---------------- */
function tip(e) {
  const t = e.target.closest?.(".cite"), box = $("#tip");
  if (!t) { box.hidden = true; return; }
  const text = state.data.policy.clauses[t.dataset.clause];
  box.innerHTML = `<b>${esc(t.dataset.clause)} · ${esc(state.data.policy.title)}</b>${esc(text)}`;
  box.hidden = false;
  const r = t.getBoundingClientRect();
  const x = Math.min(r.left, innerWidth - 376);
  box.style.left = Math.max(8, x) + "px";
  box.style.top = (r.bottom + 8 + box.offsetHeight > innerHeight ? r.top - box.offsetHeight - 8 : r.bottom + 8) + "px";
}

/* ---------------- boot ---------------- */
async function main() {
  await load();
  $("#runMeta").textContent = state.data.evals.suites[0].meta.dataset;
  renderKpis();
  renderPersonas();
  renderRows();
  mountIntake(state.data.policy.clauses, (rec) => {
    state.local = [rec, ...state.local].slice(0, 20);
    localStorage.setItem("cb.local", JSON.stringify(state.local));
    setPersona(rec.lifecycle.events[0].actor);
    state.filter = "all"; state.sel = 0; renderRows(); select(0, true);
    $(".work").scrollIntoView({ block: "start", behavior: "smooth" });
  });

  $("#rows").addEventListener("click", (e) => { const tr = e.target.closest("tr"); if (tr) select(+tr.dataset.i); });
  document.querySelectorAll("[data-filter]").forEach((btn) => btn.addEventListener("click", () => {
    document.querySelectorAll("[data-filter]").forEach((b) => b.setAttribute("aria-pressed", String(b === btn)));
    state.filter = btn.dataset.filter; state.sel = 0; renderRows();
  }));
  ["mouseover", "focusin"].forEach((ev) => document.addEventListener(ev, tip));
  ["mouseout", "focusout"].forEach((ev) => document.addEventListener(ev, (e) => { if (e.target.closest?.(".cite")) $("#tip").hidden = true; }));
  document.addEventListener("keydown", (e) => {
    if (e.target.matches("input, textarea") || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "j") select(state.sel + 1, true);
    else if (e.key === "k") select(state.sel - 1, true);
    else if (e.key === "a") $("#approve")?.click();
    else if (e.key === "o") { e.preventDefault(); $("#overrideBtn")?.click(); }
    else if (e.key === "Escape") $("#tip").hidden = true;
  });
}

main().catch((err) => { $("#brief").innerHTML = `<div class="bsec">Could not load data: ${esc(err.message)}</div>`; });

// Agents view: switch between the agents that run the product and the ones that built it.
const LEDE = {
  runtime: "An orchestrator routes each claim through six specialist agents, then hands the brief to a human adjuster. Select an agent to see its trace.",
  sdlc: "Claude Code worked through the six AI-SDLC stages to build this product. Each agent links to the document it produced in the SDLC panel.",
};
document.querySelectorAll(".agents [data-kind]").forEach((b) => b.addEventListener("click", () => {
  const kind = b.dataset.kind, view = document.getElementById("agentsView");
  document.querySelectorAll(".agents [data-kind]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
  document.getElementById("agentsLede").textContent = LEDE[kind];
  view.setAttribute("data-kind", kind);
  window.AgentsView && window.AgentsView.mount(view);
}));
// The video icon opens the demo inside the side panel; the plain link still works without scripts.
document.getElementById("watchDemo")?.addEventListener("click", (e) => {
  if (!window.AgentHarnessPanel) return;
  e.preventDefault();
  window.AgentHarnessPanel.open("demo");
});
