"""Multi-agent claims workflow: an orchestrator routes each claim through specialist agents
(intake, coverage, recovery, documents, compliance) and hands every decision to a person.

The orchestration is code-controlled, not an open-ended agent loop: the model only extracts
facts; coverage and recovery reasoning run as auditable rules over the cited policy wording.
"""
from __future__ import annotations

from agent_harness import GuardrailBlocked, Trace

from .guardrails import build_rails
from .models import Brief, ClaimFile, CoverageFinding, Gap, SubrogationAssessment
from .policy import PolicyWording
from .lifecycle import approver_for, pay_amount, triage
from .synth import decide_coverage, fault_share, find_gaps

GAP_TEXT = {
    "missing_police_report": "No police report on file; request it before deciding liability.",
    "no_photos": "No photos of the damage; request photos or schedule an appraisal.",
    "inspection_required": "Estimate is above the desk-review limit; inspect before repair (F.4).",
}


AGENTS = [
    {"id": "orchestrator", "engine": "deterministic", "glyph": "OR", "depends_on": [], "name": "Claims orchestrator", "kind": "runtime",
     "role": "Plans each claim's route, hands work to specialists, skips steps that cannot apply, escalates to a person"},
    {"id": "intake", "engine": "deterministic", "glyph": "IN", "depends_on": ["orchestrator"], "name": "Intake agent", "kind": "runtime",
     "role": "Screens claim text for injected instructions and extracts ten facts into the schema (rules or Claude)"},
    {"id": "coverage", "engine": "deterministic", "glyph": "§", "depends_on": ["intake"], "name": "Coverage agent", "kind": "runtime",
     "role": "Checks the facts against the policy wording and cites each clause verbatim"},
    {"id": "recovery", "engine": "deterministic", "glyph": "$", "depends_on": ["coverage"], "name": "Recovery agent", "kind": "runtime",
     "role": "Scores third-party fault and expected subrogation recovery on covered claims"},
    {"id": "documents", "engine": "deterministic", "glyph": "DOC", "depends_on": ["intake"], "name": "Documents agent", "kind": "runtime",
     "role": "Finds missing police reports, photos and inspections before a decision"},
    {"id": "triage", "engine": "deterministic", "glyph": "TR", "depends_on": ["intake", "documents"], "name": "Triage agent", "kind": "runtime",
     "role": "Scores severity and staged-loss signals; routes to fast track, standard or special investigations; sets the approver tier"},
    {"id": "compliance", "engine": "deterministic", "glyph": "✓", "depends_on": ["coverage", "recovery", "triage"], "name": "Compliance agent", "kind": "runtime",
     "role": "Runs output guardrails: verbatim citations, human approval; blocks and reroutes on failure"},
    {"id": "adjuster", "engine": "human", "glyph": "AJ", "depends_on": ["compliance"], "name": "Human adjuster", "kind": "runtime",
     "role": "Approves or overrides every decision with a reason"},
]


class Orchestrator:
    """Routes one claim through specialist agents. Code-controlled, so every route is auditable:
    the model only extracts facts; coverage and recovery run as rules over cited wording."""

    def __init__(self, extractor, policy: PolicyWording | None = None):
        self.extractor = extractor
        self.policy = policy or PolicyWording()
        self.rails = build_rails(self.policy)
        self.handoffs: list[dict] = []

    def agents(self) -> list[dict]:
        """The registry for this run: intake is an LLM agent only when the Claude extractor runs."""
        out = [dict(a) for a in AGENTS]
        llm = getattr(self.extractor, "name", "").startswith("claude")
        for a in out:
            if a["id"] == "intake":
                a["engine"] = "llm" if llm else "deterministic"
                a["model"] = getattr(self.extractor, "model", None) if llm else getattr(self.extractor, "name", None)
        return out

    def _handoff(self, claim_id, to, reason, frm="orchestrator"):
        self.handoffs.append({"claim_id": claim_id, "from": frm, "to": to, "reason": reason})

    def run(self, claim: ClaimFile, trace: Trace) -> tuple[Brief, list[dict]]:
        """Returns the brief and the guardrail results recorded for this claim."""
        cid = claim.claim_id
        ctx = {"subject": cid}
        start = len(self.rails.log)

        with trace.span("build", "orchestrator.plan", claim_id=cid, agent="orchestrator") as plan:
            self._handoff(cid, "intake", "new claim file")
            with trace.span("security", "intake.screen", claim_id=cid, agent="intake"):
                self.rails.run("input", claim, ctx, kind="claim")
            with trace.span("build", "intake.extract", claim_id=cid, agent="intake", extractor=self.extractor.name) as sp:
                facts, usage = self.extractor.extract(claim)
                if usage.get("model"):
                    sp.record_usage(model=usage["model"], input_tokens=usage["input_tokens"],
                                    output_tokens=usage["output_tokens"], cost_usd=usage.get("cost_usd", 0.0))

            self._handoff(cid, "coverage", "facts extracted")
            with trace.span("build", "coverage.check", claim_id=cid, agent="coverage") as sp:
                decision, part, reasons, clause_ids = decide_coverage(claim, facts)
                retrieved = [c.id for c in self.policy.search(" ".join(reasons), k=3)]
                coverage = CoverageFinding(decision=decision, coverage_part=part, reasons=reasons,
                                           citations=[self.policy.cite(c) for c in clause_ids])
                sp.set(decision=decision, cited=clause_ids, retrieved=retrieved)

            if decision == "covered":
                self._handoff(cid, "recovery", "covered payment; look for a responsible third party")
                with trace.span("build", "recovery.score", claim_id=cid, agent="recovery") as sp:
                    share = fault_share(facts)
                    opp = share >= 0.5
                    recovery = round(facts.estimate_total * share) if opp else 0
                    sp.set(opportunity=opp, fault_share=share, expected_recovery=recovery)
            else:
                share, opp, recovery = 0.0, False, 0
                self._handoff(cid, "recovery", f"skipped: {decision.replace('_', ' ')}, nothing to recover", frm="orchestrator")
            subro = SubrogationAssessment(
                opportunity=opp, liable_party="Third-party driver" if opp else None,
                third_party_fault_share=share, expected_recovery=recovery,
                rationale=_subro_rationale(facts, share, decision),
                citations=[self.policy.cite("G.1"), self.policy.cite("G.2")] if opp else [],
            )

            self._handoff(cid, "documents", "check what is missing before a decision")
            with trace.span("build", "documents.gaps", claim_id=cid, agent="documents") as sp:
                gaps = [Gap(code=g, detail=GAP_TEXT[g]) for g in find_gaps(claim, facts)]
                sp.set(gaps=[g.code for g in gaps])

            self._handoff(cid, "triage", "route the claim and set who may approve it")
            with trace.span("build", "triage.route", claim_id=cid, agent="triage") as sp:
                injected = any(e["rail"] == "prompt_injection" and e["verdict"] != "pass" for e in self.rails.log[start:])
                tri = triage(claim, facts, [g.code for g in gaps], injected)
                pay = pay_amount(claim, decision, part)
                approver = approver_for(decision, pay, tri.track)
                sp.set(track=tri.track, score=tri.score, approver=approver)

            brief = Brief(claim_id=cid, facts=facts, coverage=coverage, gaps=gaps,
                          subrogation=subro, next_action=_next_action(claim, coverage, gaps, subro),
                          triage=tri, pay_amount=pay, approver=approver)
            self._handoff(cid, "compliance", "draft brief ready")
            try:
                with trace.span("security", "compliance.check", claim_id=cid, agent="compliance"):
                    self.rails.run("output", brief, ctx, kind="brief")
                self._handoff(cid, "adjuster", "brief queued for approval", frm="compliance")
            except GuardrailBlocked as blocked:
                brief.coverage = CoverageFinding(decision="needs_review", coverage_part=None,
                                                 reasons=[f"Guardrail {blocked.name} blocked: {blocked.reason} Routed to an adjuster."],
                                                 citations=[])
                brief.next_action = "Hold decision; an adjuster must review this claim."
                brief.pay_amount, brief.approver = 0, "supervisor"
                self._handoff(cid, "adjuster", f"escalated: {blocked.name} blocked", frm="compliance")
            plan.set(route=[h["to"] for h in self.handoffs if h["claim_id"] == cid and not h["reason"].startswith("skipped")])

        events = [{"claim_id": cid, "guardrail": e["rail"], "verdict": e["verdict"], "reason": e["reason"]}
                  for e in self.rails.log[start:]]
        return brief, events


BriefAgent = Orchestrator  # backwards-compatible name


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
