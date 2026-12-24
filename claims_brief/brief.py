"""The claims brief pipeline: extract -> coverage -> gaps -> subrogation -> brief.

The flow is code-controlled (a workflow, not an open-ended agent): the model
only extracts facts; coverage and recovery reasoning run as auditable rules
over the cited policy wording, and a person approves every decision.
"""
from __future__ import annotations

from agent_harness import GuardrailBlocked, Trace

from .guardrails import build_rails
from .models import Brief, ClaimFile, CoverageFinding, Gap, SubrogationAssessment
from .policy import PolicyWording
from .synth import decide_coverage, fault_share, find_gaps

GAP_TEXT = {
    "missing_police_report": "No police report on file; request it before deciding liability.",
    "no_photos": "No photos of the damage; request photos or schedule an appraisal.",
    "inspection_required": "Estimate is above the desk-review limit; inspect before repair (F.4).",
}


class BriefAgent:
    def __init__(self, extractor, policy: PolicyWording | None = None):
        self.extractor = extractor
        self.policy = policy or PolicyWording()
        self.rails = build_rails(self.policy)

    def run(self, claim: ClaimFile, trace: Trace) -> tuple[Brief, list[dict]]:
        """Returns the brief and the guardrail results recorded for this claim."""
        ctx = {"subject": claim.claim_id}
        start = len(self.rails.log)

        with trace.span("security", "guardrails.input", claim_id=claim.claim_id):
            self.rails.run("input", claim, ctx, kind="claim")

        with trace.span("build", "extract", claim_id=claim.claim_id, extractor=self.extractor.name) as sp:
            facts, usage = self.extractor.extract(claim)
            if usage.get("model"):
                sp.record_usage(model=usage["model"], input_tokens=usage["input_tokens"],
                                output_tokens=usage["output_tokens"], cost_usd=usage.get("cost_usd", 0.0))

        with trace.span("build", "coverage_check", claim_id=claim.claim_id) as sp:
            decision, part, reasons, clause_ids = decide_coverage(claim, facts)
            retrieved = [c.id for c in self.policy.search(" ".join(reasons), k=3)]
            coverage = CoverageFinding(
                decision=decision, coverage_part=part, reasons=reasons,
                citations=[self.policy.cite(c) for c in clause_ids],
            )
            sp.set(decision=decision, cited=clause_ids, retrieved=retrieved)

        with trace.span("build", "gap_scan", claim_id=claim.claim_id) as sp:
            gaps = [Gap(code=g, detail=GAP_TEXT[g]) for g in find_gaps(claim, facts)]
            sp.set(gaps=[g.code for g in gaps])

        with trace.span("build", "subrogation_score", claim_id=claim.claim_id) as sp:
            share = fault_share(facts)
            opp = decision == "covered" and share >= 0.5
            recovery = round(facts.estimate_total * share) if opp else 0
            subro = SubrogationAssessment(
                opportunity=opp,
                liable_party="Third-party driver" if opp else None,
                third_party_fault_share=share,
                expected_recovery=recovery,
                rationale=_subro_rationale(facts, share, decision),
                citations=[self.policy.cite("G.1"), self.policy.cite("G.2")] if opp else [],
            )
            sp.set(opportunity=opp, fault_share=share, expected_recovery=recovery)

        brief = Brief(
            claim_id=claim.claim_id, facts=facts, coverage=coverage, gaps=gaps,
            subrogation=subro, next_action=_next_action(claim, coverage, gaps, subro),
        )
        try:
            with trace.span("security", "guardrails.output", claim_id=claim.claim_id):
                self.rails.run("output", brief, ctx, kind="brief")
        except GuardrailBlocked as blocked:
            brief.coverage = CoverageFinding(decision="needs_review", coverage_part=None,
                                             reasons=[f"Guardrail {blocked.name} blocked: {blocked.reason} Routed to an adjuster."],
                                             citations=[])
            brief.next_action = "Hold decision; an adjuster must review this claim."
        events = [{"claim_id": claim.claim_id, "guardrail": e["rail"], "verdict": e["verdict"], "reason": e["reason"]}
                  for e in self.rails.log[start:]]
        return brief, events


def _subro_rationale(facts, share: float, decision: str) -> str:
    if decision != "covered":
        return "No covered payment, so there is nothing to recover."
    if facts.insured_at_fault:
        return "The insured appears to be at fault; no recovery."
    if not facts.third_party_identified:
        return "The other party is not identified; consider uninsured motorist handling instead."
    if share >= 1.0:
        return "Other driver fully at fault on the facts (rear impact, parked vehicle, or citation)."
    if share >= 0.5:
        return "Fault is disputed with no citation; pursue at 50% pending statements."
    return "No third party fault indicated."


def _next_action(claim, coverage, gaps, subro) -> str:
    if coverage.decision == "not_covered":
        ids = ", ".join(c.clause_id for c in coverage.citations)
        return f"Draft a coverage position letter citing {ids} for adjuster review."
    if coverage.decision == "needs_review":
        return "Hold decision; " + (gaps[0].detail if gaps else "route to a senior adjuster.")
    d = claim.declarations
    ded = d.collision_deductible if coverage.coverage_part == "Part B" else d.comprehensive_deductible
    pay = max(0, sum(e.amount for e in claim.estimate) - ded)
    step = f"Approve payment of ${pay:,} (estimate less ${ded:,} deductible)"
    if gaps:
        step = gaps[0].detail + " Then " + step[0].lower() + step[1:]
    if subro.opportunity:
        step += f"; open a subrogation file for about ${subro.expected_recovery:,}."
    else:
        step += "."
    return step
