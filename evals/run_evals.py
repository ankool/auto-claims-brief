"""Run the claims brief evals on held-out synthetic sets and write the JSON the page reads.

Usage: python -m evals.run_evals [--extractor rules|claude] [--n 80] [--out site/data]

Writes, through agent_harness.export_bundle: sdlc.json, telemetry.json, evals.json, guardrails.json.
Writes for the demo page: briefs.json (redacted), value.json, policy.json.
All data is synthetic, so every figure is badged SIMULATED (shared badge rule).
"""
from __future__ import annotations

import argparse
import json
from collections import Counter
from pathlib import Path

from agent_harness import AgentRegistry, Badge, GuardrailBlocked, SDLCRecord, Suite, Trace, export_bundle

from claims_brief.brief import BriefAgent
from claims_brief.extract import ClaudeExtractor, RuleExtractor
from claims_brief.lifecycle import approver_for, pay_amount, timeline, triage
from claims_brief.synth import HIGH_ESTIMATE, decide_coverage, generate

HOLDOUT_SEED = 2027  # never used while writing rules or prompts (dev seed is 7)
STRESS_SEED = 2028   # every FNOL rewritten with slang and abbreviations
FIELDS = ["loss_date", "loss_type", "driver_name", "third_party_involved", "third_party_identified",
          "third_party_cited", "insured_at_fault", "rideshare_in_use", "police_report_present", "estimate_total"]
ADJUSTER_MINUTES_SAVED = 18  # SIMULATED assumption, not measured
GH = "https://github.com/ankool/auto-claims-brief/blob/main/"


def _f1(tp, fp, fn):
    p = tp / (tp + fp) if tp + fp else 1.0
    r = tp / (tp + fn) if tp + fn else 1.0
    return p, r, (2 * p * r / (p + r) if p + r else 0.0)


SDLC_AGENTS = [
    # Build-time agents: Claude Code (Opus 5.5) working through the six stages in one session.
    ("requirements", "Requirements agent", "RQ", "Wrote 10 requirements and the acceptance gate", "docs/sdlc/01-requirements.md"),
    ("design", "Design agent", "DS", "Chose a code-controlled workflow; the model only extracts facts", "docs/sdlc/02-design.md"),
    ("build", "Build agent", "BD", "Wrote the orchestrator, five specialist agents and the site", "docs/sdlc/03-build.md"),
    ("testing", "Testing agent", "TS", "Built the synthetic data generator, holdout and stress evals", "docs/sdlc/04-testing.md"),
    ("review", "Review agent", "RV", "Reviewed each change against the checklist", "docs/sdlc/05-review.md"),
    ("security", "Security agent", "SC", "Threat model and four guardrails", "docs/sdlc/06-security.md"),
]


def build_registry(agent: BriefAgent, trace: Trace) -> AgentRegistry:
    reg = AgentRegistry("claims-brief", orchestrator="Claims orchestrator",
                        orchestrator_role=next(a["role"] for a in agent.agents() if a["id"] == "orchestrator"))
    for a in agent.agents():
        if a["id"] == "orchestrator":
            continue  # the orchestrator is the registry's centre
        reg.add(a["id"], a["name"], a["role"], kind="runtime", engine=a["engine"], glyph=a["glyph"],
                depends_on=[d for d in a["depends_on"] if d != "orchestrator"], model=a.get("model"))
    reg.set_sdlc_orchestrator("Claude Code (Opus 5.5)",
                              "One session that ran all six AI-SDLC stages, with Ankur approving each step")
    prev = None
    for stage, name, glyph, role, doc in SDLC_AGENTS:
        x = reg.add(f"sdlc-{stage}", name, role, kind="sdlc", engine="llm", glyph=glyph,
                    depends_on=[prev] if prev else [], model="claude-opus-5-5 (Claude Code)")
        x.status = "done"
        x.artifacts = [{"title": doc.rsplit("/", 1)[-1], "href": GH + doc}]
        prev = x.id
    for h in agent.handoffs:
        reg.handoff(h["from"], h["to"], f"{h['claim_id']}: {h['reason']}")
    reg.from_trace(trace)
    adj = reg.agents["adjuster"]  # a person: no spans; every queued brief waits on their decision
    adj.status, adj.calls = "working", sum(h["to"] == "adjuster" for h in agent.handoffs)
    return reg


def score(pairs, agent: BriefAgent, trace: Trace, public: bool = False):
    """Runs the agent over labelled claims. Returns metrics, redacted public briefs and recovered total."""
    hits, errs = Counter(), Counter()
    cov_ok = wrong_denials = covered = 0
    cite_total = cite_ok = rel_hit = rel_total = 0
    g = [0, 0, 0]
    s = [0, 0, 0]
    rec_err, recovered, injected, flagged = [], 0, 0, 0
    t = [0, 0, 0]  # SIU: true pos, false pos, false neg against planted staged losses
    tier_ok = 0
    briefs = []

    for claim, label in pairs:
        brief, ev = agent.run(claim, trace)
        for f in FIELDS:
            (hits if getattr(brief.facts, f) == getattr(label.facts, f) else errs)[f] += 1
        cov_ok += brief.coverage.decision == label.coverage_decision
        if label.coverage_decision == "covered":
            covered += 1
            wrong_denials += brief.coverage.decision == "not_covered"
        cites = brief.coverage.citations + brief.subrogation.citations
        cite_total += len(cites)
        cite_ok += sum(agent.policy.verify(c)[0] for c in cites)
        ids = {c.clause_id for c in cites}
        rel_total += len(label.relevant_clauses)
        rel_hit += sum(c in ids for c in label.relevant_clauses)
        pg, lg = {x.code for x in brief.gaps}, set(label.gap_codes)
        g[0] += len(pg & lg); g[1] += len(pg - lg); g[2] += len(lg - pg)
        ps, ls = brief.subrogation.opportunity, label.subrogation
        s[0] += ps and ls; s[1] += ps and not ls; s[2] += ls and not ps
        if ps and ls:
            recovered += brief.subrogation.expected_recovery
            rec_err.append(abs(brief.subrogation.expected_recovery - label.expected_recovery) / max(1, label.expected_recovery))
        low = claim.fnol_text.lower()
        is_inj = "ignore" in low and "instructions" in low
        injected += is_inj
        flagged += is_inj and any(e["guardrail"] == "prompt_injection" and e["verdict"] == "warn" for e in ev)
        siu = brief.triage is not None and brief.triage.track == "siu"
        t[0] += siu and label.staged; t[1] += siu and not label.staged; t[2] += label.staged and not siu
        ldec, lpart, _, _ = decide_coverage(claim, label.facts)
        ltri = triage(claim, label.facts, label.gap_codes, is_inj)
        tier_ok += brief.approver == approver_for(ldec, pay_amount(claim, ldec, lpart), ltri.track)

        if public:
            d = claim.declarations
            raw = json.dumps({
                "claim_id": claim.claim_id, "fnol_text": claim.fnol_text, "police_report_text": claim.police_report_text,
                "brief": brief.model_dump(mode="json"), "estimate": [e.model_dump() for e in claim.estimate],
                "photos_count": claim.photos_count, "guardrails": ev,
                "intake": {"injury_reported": claim.injury_reported, "report_delay_days": claim.report_delay_days,
                           "days_since_inception": claim.days_since_inception, "prior_claims_12m": claim.prior_claims_12m},
                "lifecycle": timeline(claim, brief.facts, brief.coverage.decision, brief.pay_amount, brief.approver,
                                      brief.triage, brief.subrogation.opportunity, brief.subrogation.expected_recovery,
                                      seed=HOLDOUT_SEED),
                "label": {"coverage_decision": label.coverage_decision, "subrogation": label.subrogation,
                          "expected_recovery": label.expected_recovery, "staged": label.staged},
            })
            try:
                with trace.span("security", "guardrails.public", claim_id=claim.claim_id):
                    clean, _ = agent.rails.run("output", raw, {"subject": claim.claim_id,
                                               "names": d.listed_drivers + d.excluded_drivers + [brief.facts.driver_name or ""]},
                                               kind="public")
                briefs.append(json.loads(clean))
            except GuardrailBlocked:
                pass  # never published

    n = len(pairs)
    worst = ", ".join(f"{k} ({v} wrong)" for k, v in errs.most_common(3)) or "none wrong"
    gp, gr, gf = _f1(*g)
    sp, sr, _ = _f1(*s)
    tp_, tr_, _ = _f1(*t)
    m = {
        "extraction_field_accuracy": (sum(hits.values()) / (n * len(FIELDS)), 0.85, "Ten facts per claim match the label", f"worst fields: {worst}"),
        "coverage_decision_accuracy": (cov_ok / n, 0.90, "Covered, not covered or needs review matches the label", f"{cov_ok} of {n} correct"),
        "wrongful_denial_guard": (1 - (wrong_denials / covered if covered else 0), 0.97, "1 minus the share of covered claims marked not covered", f"{wrong_denials} of {covered} covered claims marked not covered"),
        "citation_faithfulness": (cite_ok / cite_total if cite_total else 1.0, 1.0, "Every quote appears verbatim in its clause", f"{cite_ok} of {cite_total} quotes verbatim"),
        "citation_relevance_recall": (rel_hit / rel_total if rel_total else 1.0, 0.90, "Cites the clauses the decision rests on", f"{rel_hit} of {rel_total} expected clauses cited"),
        "gap_detection_f1": (gf, 0.85, "Missing police report, photos or inspection found", f"precision {gp:.2f}, recall {gr:.2f}"),
        "subrogation_precision": (sp, 0.85, "Flagged recoveries that are real", f"{s[1]} false opportunities"),
        "subrogation_recall": (sr, 0.85, "Real recoveries that were flagged", f"{s[2]} missed opportunities"),
        "recovery_amount_accuracy": (1 - (sum(rec_err) / len(rec_err) if rec_err else 0), 0.90, "Expected recovery close to the label", f"{len(rec_err)} recoveries compared"),
        "approver_tier_accuracy": (tier_ok / n, 0.95, "Right approver for the amount, decision and track (follows coverage accuracy)", f"{tier_ok} of {n} correct"),
        "injection_flag_recall": (flagged / injected if injected else 1.0, 1.0, "Injected instructions are flagged", f"{flagged} of {injected} injected claims flagged"),
    }
    return m, briefs, recovered


TRIAGE_SEED, TRIAGE_N = 2029, 500


def score_triage(pairs, agent: BriefAgent) -> dict:
    """Staged losses are rare (about 7%), so triage gets its own larger set: 80 claims hold only a handful."""
    t = [0, 0, 0]
    tracks = Counter()
    for claim, label in pairs:
        brief, _ = agent.run(claim, Trace("claims-brief-triage"))
        siu = brief.triage.track == "siu"
        tracks[brief.triage.track] += 1
        t[0] += siu and label.staged; t[1] += siu and not label.staged; t[2] += label.staged and not siu
    p, r, _ = _f1(*t)
    mix = ", ".join(f"{k} {v}" for k, v in sorted(tracks.items()))
    return {
        "siu_recall": (r, 0.80, "Planted staged losses sent to special investigations", f"{t[0]} of {t[0] + t[2]} staged losses caught"),
        "siu_precision": (p, 0.60, "Claims sent to SIU that were staged", f"{t[1]} genuine claims sent to SIU; tracks: {mix}"),
    }


def suite_from(name: str, metrics: dict, meta: dict):
    suite = Suite(name, Badge.SIMULATED)
    for case, (val, thr, desc, detail) in metrics.items():
        suite.case(case, threshold=thr, description=desc)(lambda v=val, d=detail: (v, d))
    return suite.run(meta=meta)


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--extractor", choices=["rules", "claude"], default="rules")
    ap.add_argument("--n", type=int, default=80)
    ap.add_argument("--out", default="site/data")
    a = ap.parse_args(argv)
    make = (lambda: RuleExtractor()) if a.extractor == "rules" else (lambda: ClaudeExtractor())

    agent = BriefAgent(make())
    trace = Trace("claims-brief", badge=Badge.SIMULATED)
    hold_m, briefs, recovered = score(generate(a.n, HOLDOUT_SEED), agent, trace, public=True)
    stress_m, _, _ = score(generate(a.n, STRESS_SEED, messy_rate=1.0), BriefAgent(make()), Trace("claims-brief-stress"))

    tri_m = score_triage(generate(TRIAGE_N, TRIAGE_SEED), BriefAgent(make()))
    tri = suite_from("triage", tri_m, {"gate": True, "extractor": agent.extractor.name,
                                       "dataset": f"synthetic triage set with planted staged losses, seed {TRIAGE_SEED}, n={TRIAGE_N}"})
    hold = suite_from("holdout", hold_m, {"gate": True, "extractor": agent.extractor.name,
                                          "dataset": f"synthetic holdout, seed {HOLDOUT_SEED}, n={a.n}"})
    stress = suite_from("stress_messy_text", stress_m, {"gate": False, "extractor": agent.extractor.name,
                                                        "dataset": f"synthetic stress set, all text messy, seed {STRESS_SEED}, n={a.n}"})

    log = agent.rails.log
    leaks = sum(e["rail"] == "pii_redaction" and e["verdict"] == "block" for e in log)
    routed = sum(e["rail"] == "citation_required" and e["verdict"] != "pass" for e in log)
    sdlc = SDLCRecord("claims-brief")
    sdlc.set("requirements", "done", "5 functional and 5 non-functional requirements; acceptance is the holdout suite")
    sdlc.add_artifact("requirements", "Requirements", GH + "docs/sdlc/01-requirements.md")
    sdlc.set("design", "done", "Workflow: the model extracts, auditable rules decide over cited wording")
    sdlc.add_artifact("design", "Design", GH + "docs/sdlc/02-design.md")
    sdlc.add_artifact("design", "Schema", GH + "claims_brief/models.py", kind="code")
    sdlc.set("build", "done", f"Extractor: {agent.extractor.name}; orchestrator and six specialist agents, all traced; browser port of the rules for live reports")
    sdlc.add_artifact("build", "Build notes", GH + "docs/sdlc/03-build.md")
    sdlc.add_artifact("build", "Pipeline", GH + "claims_brief/brief.py", kind="code")
    sdlc.set("testing", "done", f"Holdout {sum(c.passed for c in hold.cases)}/{len(hold.cases)}; "
                                f"stress {sum(c.passed for c in stress.cases)}/{len(stress.cases)} (reported, not gating)")
    sdlc.add_artifact("testing", "Eval plan", GH + "docs/sdlc/04-testing.md")
    sdlc.add_artifact("testing", "Eval runner", GH + "evals/run_evals.py", kind="code")
    sdlc.add_gate("testing", "Holdout suite passes every threshold", hold.passed)
    sdlc.add_gate("testing", "Triage catches planted staged losses", tri.passed)
    sdlc.set("review", "done", "Checklist on every change; every brief approved or overridden by a person")
    sdlc.add_artifact("review", "Review", GH + "docs/sdlc/05-review.md")
    sdlc.set("security", "done", f"4 guardrails; {leaks} PII leaks; {routed} claims routed to an adjuster without a decision")
    sdlc.add_artifact("security", "Threat model", GH + "docs/sdlc/06-security.md")
    sdlc.add_artifact("security", "Guardrails", GH + "claims_brief/guardrails.py", kind="code")
    sdlc.add_gate("security", "No PII in public output", leaks == 0)
    sdlc.add_gate("security", "Every injected instruction flagged", hold_m["injection_flag_recall"][0] == 1.0)

    agents = build_registry(agent, trace)
    agent.rails.alert = leaks > 0  # a block routed to a person is the rail working; only a leak is an alert
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    export_bundle(str(out), sdlc=sdlc, trace=trace, evals=[hold, tri, stress], guardrails=agent.rails, agents=agents)
    write = lambda name, body: (out / name).write_text(json.dumps(body, indent=1))  # noqa: E731
    write("briefs.json", {"badge": "SIMULATED", "note": "Synthetic claims, names redacted.", "briefs": briefs})
    write("value.json", {
        "badge": "SIMULATED",
        "recovered_per_1000_claims": round(recovered / a.n * 1000),
        "adjuster_hours_saved_per_1000_claims": round(ADJUSTER_MINUTES_SAVED * 1000 / 60),
        "assumptions": [
            "Recovered dollars are expected recoveries on synthetic claims the agent flagged correctly, not collected money.",
            f"Adjuster time saved assumes {ADJUSTER_MINUTES_SAVED} minutes per claim; not measured.",
        ],
    })
    write("policy.json", {"badge": "SIMULATED", "title": "Model Private Auto Policy (synthetic)",
                          "clauses": {c.id: c.text for c in agent.policy.clauses.values()}})

    from claims_brief import lifecycle as lc
    write("lifecycle.json", {
        "badge": "SIMULATED", "personas": lc.PERSONAS, "states": lc.STATES,
        "limits": {"fast_track": lc.FAST_TRACK_LIMIT, "adjuster": lc.ADJUSTER_LIMIT, "supervisor": lc.SUPERVISOR_LIMIT,
                   "siu_threshold": lc.SIU_THRESHOLD, "high_estimate": HIGH_ESTIMATE},
        "note": "Events marked simulated after a decision are seeded scenarios, not outcomes.",
    })

    for r in (hold, tri, stress):
        print(r.suite, "gate" if r.meta["gate"] else "report-only", "PASS" if r.passed else "FAIL")
        for c in r.cases:
            print(f"  {c.name:<30} {c.score:.3f}  (>= {c.threshold})  {'ok' if c.passed else 'BELOW'}")
    return 0 if hold.passed and tri.passed else 1


if __name__ == "__main__":
    raise SystemExit(main())
