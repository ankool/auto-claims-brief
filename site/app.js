// Auto Claims Brief demo page. Reads static JSON written by evals/run_evals.py.
// Nothing leaves the browser: approvals are kept in localStorage only.

const $ = (s, el = document) => el.querySelector(s);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (n) => "$" + Math.round(n).toLocaleString("en-US");
const pct = (x) => (x * 100).toFixed(1) + "%";
const LOSS = { rear_end: "Rear-end", intersection: "Intersection", parked_hit: "Parked, hit", single_vehicle: "Single vehicle", hit_and_run: "Hit and run", hail: "Hail", theft: "Theft", animal: "Animal strike" };
const POS = { covered: "Covered", not_covered: "Not covered", needs_review: "Needs review" };
const GAPS = { missing_police_report: "Police report", no_photos: "Photos", inspection_required: "Inspection" };

const state = { data: {}, rows: [], filter: "all", sel: 0, decisions: JSON.parse(localStorage.getItem("cb.decisions") || "{}") };

async function load() {
  const names = ["evals", "telemetry", "guardrails", "sdlc", "briefs", "value", "policy"];
  const out = await Promise.all(names.map((n) => fetch(`data/${n}.json`).then((r) => r.json())));
  names.forEach((n, i) => (state.data[n] = out[i]));
}

/* ---------------- left panel (stand-in for the shared agent_harness panel) ---------------- */
function renderPanel() {
  const { sdlc, evals, telemetry, guardrails } = state.data;
  $("#stages").innerHTML = sdlc.stages.map((s) => `
    <li style="--stage: var(--s-${esc(s.id)})">
      <div class="st-name">${esc(s.name)} <span class="dot ${s.status === "pass" ? "pass" : "fail"}" title="${esc(s.status)}"></span></div>
      <div class="st-sum">${esc(s.summary)}</div>
      <div class="st-links">${s.artifacts.map((a) => `<a href="${esc(a.href)}">${esc(a.label)}</a>`).join("")}</div>
    </li>`).join("");

  $("#evals").innerHTML = evals.suites.map((s) => `
    <div class="suite">
      <div class="suite-head"><b>${esc(s.suite)}</b><span class="mono ${s.passed ? "" : "subtle"}">${s.gate ? "gate" : "report only"} · ${s.cases.filter((c) => c.passed).length}/${s.cases.length}</span></div>
      ${s.cases.map((c) => `
        <div class="metric" title="${esc(c.detail || "")}">
          <span class="m-name">${esc(c.name.replaceAll("_", " "))}</span>
          <span class="m-val ${c.passed ? "" : "below"}">${c.score.toFixed(3)}</span>
          <span class="bar ${c.passed ? "" : "below"}"><i style="width:${(c.score * 100).toFixed(1)}%"></i><b style="left:${(c.threshold * 100).toFixed(1)}%"></b></span>
        </div>`).join("")}
      <div class="mono subtle">${esc(s.dataset)}</div>
    </div>`).join("") + `<div class="mono subtle">run ${esc(evals.run_id)} · ${esc(evals.git_sha)} · ${esc(evals.extractor)}</div>`;

  const t = telemetry.summary;
  $("#telemetry").innerHTML = [
    ["Claims processed", t.claims], ["Spans", t.spans], ["p50 per claim", t.p50_ms + " ms"], ["p95 per claim", t.p95_ms + " ms"],
    ["Tokens in / out", `${t.input_tokens} / ${t.output_tokens}`], ["Model", evals.extractor.startsWith("claude") ? evals.extractor : "offline rules baseline"],
  ].map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("");

  const by = {};
  guardrails.counts.forEach((c) => ((by[c.guardrail] ??= { pass: 0, warn: 0, block: 0 })[c.verdict] = c.count));
  $("#guardrails").innerHTML = `<div class="gcount"><span></span><span class="h">PASS</span><span class="h">WARN</span><span class="h">BLOCK</span>
    ${guardrails.rules.map((r) => { const c = by[r.name] || { pass: 0, warn: 0, block: 0 };
      return `<span title="${esc(r.on)}: ${esc(r.effect)}">${esc(r.name.replaceAll("_", " "))}</span><span class="c">${c.pass}</span><span class="c ${c.warn ? "warn" : ""}">${c.warn}</span><span class="c ${c.block ? "block" : ""}">${c.block}</span>`; }).join("")}</div>
    <ul class="recent">${guardrails.recent.slice(0, 4).map((e) => `<li><span class="cid">${esc(e.claim_id)}</span> ${esc(e.reason)}</li>`).join("")}</ul>`;

  const red = evals.suites.some((s) => s.gate && !s.passed) || guardrails.alert;
  $("#railAlert").hidden = !red;
  $("#runMeta").textContent = `${evals.dataset ?? evals.suites[0].dataset}`;
}

function setPanel(open) {
  $(".shell").dataset.panel = open ? "open" : "closed";
  $("#panelToggle").setAttribute("aria-expanded", String(open));
  localStorage.setItem("cb.panel", open ? "open" : "closed");
}

/* ---------------- KPIs ---------------- */
function renderKpis() {
  const { evals, value, briefs } = state.data;
  const hold = evals.suites.find((s) => s.gate);
  const get = (n) => hold.cases.find((c) => c.name === n);
  const denial = get("wrongful_denial_guard");
  const flagged = briefs.briefs.filter((b) => b.brief.subrogation.opportunity).length;
  $("#kpis").innerHTML = [
    { l: "Holdout evals passing", b: "MEASURED", v: `${hold.cases.filter((c) => c.passed).length} / ${hold.cases.length}`, s: "Release gate on 80 unseen synthetic claims" },
    { l: "Coverage position accuracy", b: "MEASURED", v: pct(get("coverage_decision_accuracy").score), s: `Citations verbatim: ${pct(get("citation_faithfulness").score)}` },
    { l: "Wrongful denials", b: "MEASURED", v: esc(denial.detail.split(" covered")[0]), s: "Covered claims marked not covered" },
    { l: "Recovery found per 1,000 claims", b: "SIMULATED", v: money(value.recovered_per_1000_claims), s: `${flagged} of ${briefs.briefs.length} claims have a recovery path` },
  ].map((k) => `<div class="kpi"><div class="k-label">${esc(k.l)} <span class="badge" data-badge="${k.b}">${k.b}</span></div><div class="k-val">${k.v}</div><div class="k-sub">${esc(k.s)}</div></div>`).join("");
}

/* ---------------- queue ---------------- */
function filtered() {
  const all = state.data.briefs.briefs;
  return all.filter((b) => {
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
    return `<tr data-i="${i}" aria-selected="${i === state.sel}" tabindex="${i === state.sel ? 0 : -1}">
      <td class="cid">${esc(b.claim_id)}</td>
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

function waterfall(claimId) {
  const spans = state.data.telemetry.spans.filter((s) => s.claim_id === claimId);
  if (!spans.length) return "";
  const total = spans.reduce((a, s) => a + s.duration_ms, 0) || 1;
  let at = 0;
  return `<div class="wf">${spans.map((s, i) => {
    const left = (at / total) * 100, w = Math.max(1.5, (s.duration_ms / total) * 100);
    at += s.duration_ms;
    return `<button class="w-name" data-span="${i}" title="${esc(s.stage)} · ${esc(s.name)}">${esc(s.name)}</button>
      <span class="w-track"><span class="w-bar" style="left:${left}%;width:${w}%;--stage:var(--s-${esc(s.stage)})"></span></span>
      <span class="w-ms">${s.duration_ms.toFixed(2)}</span>`;
  }).join("")}</div><div class="wf-attrs" id="wfAttrs" hidden></div>`;
}

function renderBrief() {
  const b = state.rows[state.sel];
  const el = $("#brief");
  if (!b) { el.innerHTML = `<div class="bsec subtle">No claims match this filter.</div>`; return; }
  const x = b.brief, f = x.facts, d = state.decisions[b.claim_id];
  const inj = b.guardrails.find((g) => g.guardrail === "prompt_injection" && g.verdict === "warn");
  const match = x.coverage.decision === b.label.coverage_decision && x.subrogation.opportunity === b.label.subrogation;
  const facts = [
    ["Date of loss", f.loss_date || "Not stated", "FNOL"], ["Loss type", LOSS[f.loss_type] || "Unknown", "FNOL"],
    ["Driver", f.driver_name || "Not stated", "FNOL"], ["Other party", f.third_party_involved ? (f.third_party_identified ? "Identified" : "Not identified") : "None", "FNOL"],
    ["Insured at fault", f.insured_at_fault ? "Yes" : "No", f.insured_at_fault ? "FNOL" : "—"], ["Other driver cited", f.third_party_cited ? "Yes" : "No", "Police"],
    ["Rideshare or delivery use", f.rideshare_in_use ? "Yes" : "No", "FNOL"], ["Police report", f.police_report_present ? "On file" : "Missing", "File"],
    ["Estimate total", money(f.estimate_total), "Estimate"], ["Photos", b.photos_count || "None", "File"],
  ];
  el.innerHTML = `
    <div class="decision">
      <div class="d-top"><span class="d-label">Decision required</span><span class="cid">${esc(b.claim_id)}</span></div>
      <h3>${esc(headline(x))}</h3>
      <p>${esc(x.next_action)}</p>
      <div class="actions">
        ${d ? `<span class="chip ${d.kind}">${d.kind === "approved" ? "Approved" : "Overridden"}</span><span class="subtle">${esc(d.reason || "")}</span><button class="btn" id="undo">Undo</button>`
            : `<button class="btn primary" id="approve">Approve</button><button class="btn" id="overrideBtn" aria-expanded="false">Override</button>`}
        <form class="override" id="overrideForm"><label class="sr-only" for="reason">Reason for override</label><input id="reason" required minlength="8" placeholder="Reason (required, kept in the audit trail)"><button class="btn">Save</button></form>
      </div>
    </div>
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
    <div class="bsec"><h4>Trace <span class="mono subtle">ms per span</span></h4>${waterfall(b.claim_id)}</div>
    <div class="bsec truth">Synthetic ground truth: position ${esc(POS[b.label.coverage_decision])}, recovery ${b.label.subrogation ? money(b.label.expected_recovery) : "none"} ·
      ${match ? '<span class="ok">brief matches</span>' : '<span class="miss">brief differs; an adjuster would catch this</span>'}</div>`;
  wireBrief(b);
}

function decide(claimId, kind, reason = "") {
  state.decisions[claimId] = { kind, reason, at: new Date().toISOString() };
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
  $("#overrideForm").addEventListener("submit", (e) => { e.preventDefault(); decide(b.claim_id, "overridden", $("#reason").value.trim()); });
  const spans = state.data.telemetry.spans.filter((s) => s.claim_id === b.claim_id);
  document.querySelectorAll(".w-name").forEach((btn) => btn.addEventListener("click", () => {
    const s = spans[+btn.dataset.span], box = $("#wfAttrs");
    const { id, claim_id, ...rest } = s;
    box.hidden = false; box.textContent = JSON.stringify(rest, null, 2);
  }));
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
  setPanel(localStorage.getItem("cb.panel") !== "closed" && innerWidth > 760);
  renderPanel();
  renderKpis();
  renderRows();

  $("#panelToggle").addEventListener("click", () => setPanel($(".shell").dataset.panel !== "open"));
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
    else if (e.key === "[") setPanel($(".shell").dataset.panel !== "open");
    else if (e.key === "a") $("#approve")?.click();
    else if (e.key === "o") { e.preventDefault(); $("#overrideBtn")?.click(); }
    else if (e.key === "Escape") $("#tip").hidden = true;
  });
}

main().catch((err) => { $("#brief").innerHTML = `<div class="bsec">Could not load data: ${esc(err.message)}</div>`; });
