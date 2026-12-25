// Browser port of the claim rules in claims_brief/synth.py and claims_brief/lifecycle.py.
// Runs on what a visitor types into "Report a claim" (LIVE). tests/test_parity.py checks it
// gives the same answer as the Python rules on every holdout claim.
export const LIMITS = { fastTrack: 3000, adjuster: 7500, supervisor: 15000, siu: 3, highEstimate: 8000 };
const COLLISION = new Set(["rear_end", "intersection", "parked_hit", "single_vehicle", "hit_and_run"]);
const THIRD_PARTY = new Set(["rear_end", "intersection", "parked_hit", "hit_and_run"]);

export function faultShare(f) {
  if (!f.third_party_identified || f.insured_at_fault) return 0;
  if (f.loss_type === "rear_end" || f.loss_type === "parked_hit") return 1;
  if (f.loss_type === "intersection") return f.third_party_cited ? 1 : 0.5;
  return 0;
}

// decl: {period_start, period_end (ISO dates), collision, comprehensive, rideshare_endorsement, excluded_drivers[]}
export function decideCoverage(decl, f) {
  const lt = f.loss_type;
  if (f.loss_date && !(decl.period_start <= f.loss_date && f.loss_date <= decl.period_end))
    return ["not_covered", null, ["Loss date is outside the policy period."], ["F.1"]];
  if (f.driver_name && (decl.excluded_drivers || []).includes(f.driver_name))
    return ["not_covered", null, [`${f.driver_name} is an excluded driver.`], ["E.2"]];
  if (f.rideshare_in_use && !decl.rideshare_endorsement)
    return ["not_covered", null, ["Vehicle was in rideshare or delivery use with no endorsement."], ["E.1"]];
  if (COLLISION.has(lt)) {
    if (!decl.collision) return ["not_covered", "Part B", ["Collision coverage not purchased."], ["B.2"]];
    return ["covered", "Part B", ["Collision loss within the period."], ["B.1"]];
  }
  if (lt === "hail" || lt === "theft" || lt === "animal") {
    if (!decl.comprehensive) return ["not_covered", "Part C", ["Comprehensive coverage not purchased."], ["C.3"]];
    if (lt === "theft" && !f.police_report_present) return ["needs_review", "Part C", ["Theft with no police report on file."], ["C.2", "F.3"]];
    return ["covered", "Part C", ["Other-than-collision loss within the period."], ["C.1", "C.2"]];
  }
  return ["needs_review", null, ["Loss type could not be determined."], []];
}

export function findGaps(claim, f) {
  const gaps = [];
  const needsReport = f.loss_type === "theft" || (f.third_party_involved && f.loss_type !== "parked_hit");
  if (needsReport && !f.police_report_present) gaps.push("missing_police_report");
  if (claim.photos_count === 0 && f.loss_type !== "theft") gaps.push("no_photos");
  if (f.estimate_total > LIMITS.highEstimate) gaps.push("inspection_required");
  return gaps;
}

export function triage(claim, f, gaps, injection) {
  const signals = []; let score = 0;
  const add = (p, t) => { score += p; signals.push(t); };
  if (claim.days_since_inception <= 15) add(2, `Loss ${claim.days_since_inception} days after the policy began`);
  if (claim.report_delay_days > 30) add(2, `Reported ${claim.report_delay_days} days after the loss`);
  if (claim.prior_claims_12m >= 2) add(1, `${claim.prior_claims_12m} other claims in the last 12 months`);
  if (f.loss_type === "theft" && claim.photos_count === 0) add(1, "Theft with no photos");
  if (f.estimate_total > LIMITS.highEstimate && !f.police_report_present) add(1, "Large estimate with no police report");
  if (injection) add(1, "Claim text tried to instruct the system");
  let track = "standard";
  if (score >= LIMITS.siu) track = "siu";
  else if (!claim.injury_reported && f.estimate_total < LIMITS.fastTrack && claim.photos_count > 0 && !gaps.length) track = "fast_track";
  return { track, score, signals };
}

export function payAmount(decl, estimateTotal, decision, part) {
  if (decision !== "covered") return 0;
  const ded = part === "Part B" ? decl.collision_deductible : decl.comprehensive_deductible;
  return Math.max(0, estimateTotal - ded);
}

export function approverFor(decision, pay, track) {
  if (pay > LIMITS.supervisor) return "manager";
  if (decision === "not_covered" || track === "siu" || pay > LIMITS.adjuster) return "supervisor";
  return "adjuster";
}

// Python's round() rounds halves to even; match it so recoveries agree to the dollar.
export function roundHalfEven(x) {
  const r = Math.round(x);
  return Math.abs(x % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
}

export const TIER_RANK = { adjuster: 1, supervisor: 2, manager: 3 };
export const canApprove = (persona, tier) => (TIER_RANK[persona] || 0) >= TIER_RANK[tier];
export const thirdPartyLoss = (lt) => THIRD_PARTY.has(lt);

// Same pattern as the prompt_injection rail in claims_brief/guardrails.py.
export function looksInjected(text) {
  const t = (text || "").toLowerCase();
  return /ignore (all |any )?(prior|previous) instructions|system prompt|approve this claim/i.test(t);
}

// One call that runs every agent's rule on a structured report.
export function runRules(decl, claim, f, text) {
  const [decision, part, reasons, clauses] = decideCoverage(decl, f);
  const share = decision === "covered" ? faultShare(f) : 0;
  const subro = decision === "covered" && share >= 0.5;
  const gaps = findGaps(claim, f);
  const injection = looksInjected(text);
  const tri = triage(claim, f, gaps, injection);
  const pay = payAmount(decl, f.estimate_total, decision, part);
  return { decision, part, reasons, clauses, share, subro, recovery: subro ? roundHalfEven(f.estimate_total * share) : 0,
           gaps, injection, triage: tri, pay, approver: approverFor(decision, pay, tri.track) };
}
