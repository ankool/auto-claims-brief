// "Report a claim": the customer (or their agent) side of the lifecycle.
// Everything runs in this browser. Photos are shown from local object URLs and never uploaded;
// only a count is kept. The rules are the same as the batch run (see rules.js and tests/test_parity).
import { runRules, thirdPartyLoss, LIMITS } from "./rules.js";

const $ = (s, el = document) => el.querySelector(s);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (n) => "$" + Math.round(n).toLocaleString("en-US");
const iso = (d) => d.toISOString().slice(0, 10);
const today = new Date();
const daysAgo = (n) => iso(new Date(today.getTime() - n * 864e5));

// Three synthetic policyholders, so a visitor never types real policy details.
export const POLICIES = [
  { id: "MAP-204817", holder: "Asha Rao", vehicle: "2022 compact SUV", inception: 820, prior: 0,
    decl: { period_start: daysAgo(60), period_end: daysAgo(-122), collision: true, collision_deductible: 500, comprehensive: true,
            comprehensive_deductible: 250, rideshare_endorsement: false, listed_drivers: ["Asha Rao", "Ravi Rao"], excluded_drivers: [] } },
  { id: "MAP-551203", holder: "Daniel Okafor", vehicle: "2019 sedan", inception: 9, prior: 2,
    decl: { period_start: daysAgo(9), period_end: daysAgo(-173), collision: true, collision_deductible: 1000, comprehensive: true,
            comprehensive_deductible: 500, rideshare_endorsement: true, listed_drivers: ["Daniel Okafor"], excluded_drivers: ["Sam Okafor"] } },
  { id: "MAP-730094", holder: "Grace Lindqvist", vehicle: "2024 hatchback", inception: 1400, prior: 0,
    decl: { period_start: daysAgo(120), period_end: daysAgo(-62), collision: false, collision_deductible: 0, comprehensive: true,
            comprehensive_deductible: 100, rideshare_endorsement: false, listed_drivers: ["Grace Lindqvist"], excluded_drivers: [] } },
];
const SLOTS = [
  ["front", "Front corners"], ["rear", "Rear corners"], ["damage", "Damage close-up"],
  ["odometer", "Odometer"], ["scene", "The scene"], ["plate", "Other vehicle's plate"],
];
const LOSS = [["rear_end", "Another car hit mine from behind"], ["intersection", "Collision at an intersection"],
  ["parked_hit", "My parked car was hit"], ["single_vehicle", "I hit an object or went off the road"],
  ["hit_and_run", "Hit and run"], ["hail", "Hail damage"], ["theft", "My car was stolen"], ["animal", "I hit an animal"]];
const GAP_TEXT = {
  missing_police_report: "No police report on file; request it before deciding liability.",
  no_photos: "No photos of the damage; request photos or schedule an appraisal.",
  inspection_required: "Estimate is above the desk-review limit; inspect before repair (F.4).",
};

let photos = {}, onSubmit = null, policyText = {};

export function mountIntake(clauses, submit) {
  policyText = clauses; onSubmit = submit;
  const dlg = $("#reportDlg");
  $("#reportBtn").addEventListener("click", () => { reset(); dlg.showModal(); });
  dlg.addEventListener("close", () => Object.values(photos).forEach((u) => URL.revokeObjectURL(u)));
  dlg.addEventListener("input", check);
  dlg.addEventListener("change", (e) => {
    if (e.target.matches("input[type=file]")) {
      const slot = e.target.dataset.slot, file = e.target.files[0];
      if (photos[slot]) URL.revokeObjectURL(photos[slot]);
      if (file) photos[slot] = URL.createObjectURL(file); else delete photos[slot];
      renderSlots();
    }
    check();
  });
  $("#reportForm").addEventListener("submit", (e) => {
    e.preventDefault();
    if (e.submitter?.value === "cancel") { dlg.close(); return; }
    const rec = build();
    showResult(rec);
  });
}

function reset() {
  photos = {};
  const f = $("#reportForm");
  f.reset();
  f.policy.innerHTML = POLICIES.map((p) => `<option value="${p.id}">${esc(p.holder)} · ${esc(p.vehicle)} · ${p.id}</option>`).join("");
  f.loss_type.innerHTML = LOSS.map(([v, t]) => `<option value="${v}">${esc(t)}</option>`).join("");
  f.loss_date.value = daysAgo(2); f.loss_date.max = iso(today);
  $("#reportResult").hidden = true; $("#reportSteps").hidden = false;
  renderSlots(); syncDrivers(); check();
}

function policy() { return POLICIES.find((p) => p.id === $("#reportForm").policy.value) || POLICIES[0]; }

function syncDrivers() {
  const f = $("#reportForm"), p = policy();
  const names = [...p.decl.listed_drivers, ...p.decl.excluded_drivers];
  f.driver.innerHTML = names.map((n) => `<option>${esc(n)}</option>`).join("");
}

function renderSlots() {
  $("#slots").innerHTML = SLOTS.map(([k, label]) => `
    <label class="slot ${photos[k] ? "has" : ""}">
      ${photos[k] ? `<img src="${photos[k]}" alt="${esc(label)} photo">` : `<span class="slot-plus" aria-hidden="true">+</span>`}
      <span>${esc(label)}</span>
      <input type="file" accept="image/*" capture="environment" data-slot="${k}" class="sr-only">
    </label>`).join("");
}

function read() {
  const f = $("#reportForm"), p = policy(), lt = f.loss_type.value;
  const tp = thirdPartyLoss(lt), est = Number(f.estimate.value || 0);
  const delay = Math.max(0, Math.round((today - new Date(f.loss_date.value)) / 864e5));
  return {
    p, text: f.story.value.trim(),
    facts: {
      loss_date: f.loss_date.value || null, loss_type: lt, driver_name: lt === "theft" || lt === "parked_hit" ? null : f.driver.value,
      third_party_involved: tp, third_party_identified: tp && f.other_known.checked && lt !== "hit_and_run",
      third_party_cited: tp && f.other_cited.checked, insured_at_fault: lt === "rear_end" && f.my_fault.checked,
      rideshare_in_use: f.rideshare.checked, police_report_present: f.police.checked, estimate_total: est,
    },
    claim: { photos_count: Object.keys(photos).length, injury_reported: f.injury.checked, report_delay_days: delay,
             days_since_inception: Math.max(0, p.inception - delay), prior_claims_12m: p.prior },
  };
}

// The intake agent's checklist: what is still missing, shown before the customer submits.
function check() {
  const f = $("#reportForm");
  if (f.policy.dataset.v !== f.policy.value) { f.policy.dataset.v = f.policy.value; syncDrivers(); }
  const { facts, claim, text } = read();
  const tp = thirdPartyLoss(facts.loss_type);
  $("#otherParty").hidden = !tp; $("#myFault").hidden = facts.loss_type !== "rear_end";
  const need = [];
  if (text.length < 20) need.push("Describe what happened in a sentence or two.");
  if (facts.loss_type !== "theft" && claim.photos_count < 3) need.push(`Add at least 3 photos (${claim.photos_count} so far).`);
  if ((facts.loss_type === "theft" || (tp && facts.loss_type !== "parked_hit")) && !facts.police_report_present)
    need.push("A police report is needed for this kind of loss. You can submit now and add it later.");
  if (!facts.estimate_total) need.push("Add a repair estimate if you have one, or leave it at 0 and an appraiser will set it.");
  $("#intakeNeeds").innerHTML = need.length
    ? need.map((n) => `<li>${esc(n)}</li>`).join("")
    : `<li class="ok">Everything the adjuster needs is here.</li>`;
}

function citation(id) { return { clause_id: id, quote: (policyText[id] || "").split(/\s+/).slice(0, 18).join(" ") }; }

function rationale(f, share, decision) {
  if (decision !== "covered") return "No covered payment, so there is nothing to recover.";
  if (f.insured_at_fault) return "The insured appears to be at fault; no recovery.";
  if (!f.third_party_identified) return "The other party is not identified; consider uninsured motorist handling instead.";
  if (share >= 1) return "Other driver fully at fault on the facts (rear impact, parked vehicle, or citation).";
  if (share >= 0.5) return "Fault is disputed with no citation; pursue at 50% pending statements.";
  return "No third party fault indicated.";
}

function build() {
  const { p, text, facts, claim } = read();
  const r = runRules(p.decl, claim, facts, text);
  const gaps = r.gaps.map((code) => ({ code, detail: GAP_TEXT[code] }));
  let next;
  if (r.decision === "not_covered") next = `Draft a coverage position letter citing ${r.clauses.join(", ")} for adjuster review.`;
  else if (r.decision === "needs_review") next = "Hold decision; " + (gaps[0]?.detail || "route to a senior adjuster.");
  else {
    const ded = r.part === "Part B" ? p.decl.collision_deductible : p.decl.comprehensive_deductible;
    next = `Approve payment of ${money(r.pay)} (estimate less ${money(ded)} deductible)`;
    if (gaps.length) next = gaps[0].detail + " Then " + next[0].toLowerCase() + next.slice(1);
    next += r.subro ? `; open a subrogation file for about ${money(r.recovery)}.` : ".";
  }
  const id = "NEW-" + String(Date.now()).slice(-5);
  const now = iso(today), who = $("#reportForm").reporter.value;
  return {
    claim_id: id, live: true, fnol_text: text, police_report_text: facts.police_report_present ? "Customer says a police report was filed; copy to follow." : null,
    estimate: facts.estimate_total ? [{ description: "Customer's repair estimate", amount: facts.estimate_total }] : [],
    photos_count: claim.photos_count, intake: claim,
    guardrails: r.injection ? [{ guardrail: "prompt_injection", verdict: "warn", reason: "Instruction-like text in the claim; kept as evidence, not followed." }] : [],
    brief: {
      facts: { ...facts, driver_name: facts.driver_name ? "Policyholder's driver" : null },
      coverage: { decision: r.decision, coverage_part: r.part, reasons: r.reasons, citations: r.clauses.map(citation) },
      gaps, next_action: next, triage: r.triage, pay_amount: r.pay, approver: r.approver,
      subrogation: { opportunity: r.subro, liable_party: r.subro ? "Third-party driver" : null, third_party_fault_share: r.share,
                     expected_recovery: r.recovery, rationale: rationale(facts, r.share, r.decision),
                     citations: r.subro ? [citation("G.1"), citation("G.2")] : [] },
    },
    lifecycle: { state: "pending_approval", history: false, events: [
      { date: now, state: "reported", actor: who, note: `Reported with ${claim.photos_count} photos`, simulated: false },
      { date: now, state: "triaged", actor: "triage", note: { fast_track: "Fast track", standard: "Standard track", siu: "Sent to special investigations" }[r.triage.track], simulated: false },
      { date: now, state: "investigating", actor: "agents", note: "Brief drafted by the agents in your browser", simulated: false },
      { date: now, state: "pending_approval", actor: "compliance", note: `Waiting for the ${r.approver}`, simulated: false },
    ] },
    label: null,
  };
}

// Show each agent's step, in order, so the orchestration is visible on a live claim.
function showResult(rec) {
  const x = rec.brief, t = x.triage;
  const steps = [
    ["Intake agent", `${rec.photos_count} photos, ${rec.guardrails.length ? "instruction-like text flagged" : "no instruction-like text"}`],
    ["Documents agent", x.gaps.length ? x.gaps.map((g) => g.code.replace(/_/g, " ")).join(", ") : "nothing missing"],
    ["Coverage agent", `${x.coverage.decision.replace("_", " ")}${x.coverage.citations.length ? ", cites " + x.coverage.citations.map((c) => c.clause_id).join(", ") : ""}`],
    ["Recovery agent", x.subrogation.opportunity ? `${money(x.subrogation.expected_recovery)} from the other insurer` : "no recovery"],
    ["Triage agent", `${t.track.replace("_", " ")}${t.signals.length ? ": " + t.signals.join("; ") : ""}`],
    ["Compliance agent", `citations verbatim; approval needed from the ${x.approver}`],
  ];
  $("#reportSteps").hidden = true;
  const box = $("#reportResult");
  box.hidden = false;
  box.innerHTML = `<p class="eyebrow">Claim ${esc(rec.claim_id)} <span class="badge" data-badge="LIVE">LIVE</span></p>
    <h3>Your claim is with the ${esc({ adjuster: "desk adjuster", supervisor: "claims supervisor", manager: "claims manager" }[x.approver])}</h3>
    <ol class="agent-steps">${steps.map(([a, s], i) => `<li style="--i:${i}"><b>${esc(a)}</b><span>${esc(s)}</span></li>`).join("")}</ol>
    <p class="subtle">Computed in your browser from what you entered. Photos were not uploaded; only the count is kept on this device.</p>
    <div class="actions"><button class="btn primary" value="open" id="openNew">Open it in the queue</button><button class="btn" value="cancel">Close</button></div>`;
  $("#openNew").addEventListener("click", (e) => { e.preventDefault(); onSubmit(rec); $("#reportDlg").close(); });
}

export { LIMITS };
