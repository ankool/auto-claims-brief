"""Run the claims brief evals on a held-out synthetic set and write the panel JSON.

Usage: python -m evals.run_evals [--extractor rules|claude] [--n 80] [--out site/data]

Outputs (read by the static page and the shared left panel):
  evals.json, telemetry.json, guardrails.json, briefs.json, value.json
"""
from __future__ import annotations

import argparse
import json
import subprocess
import time
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

from claims_brief.brief import BriefAgent
from claims_brief.extract import ClaudeExtractor, RuleExtractor
from claims_brief.guardrails import make_pii_check, redact
from claims_brief.harness import SHIM, Suite, Trace, dump
from claims_brief.synth import generate

HOLDOUT_SEED = 2027  # never used while writing rules or prompts (dev seed is 7)
STRESS_SEED = 2028  # every FNOL rewritten with slang and abbreviations
FIELDS = ["loss_date", "loss_type", "driver_name", "third_party_involved", "third_party_identified",
          "third_party_cited", "insured_at_fault", "rideshare_in_use", "police_report_present", "estimate_total"]
ADJUSTER_MINUTES_SAVED = 18  # SIMULATED assumption, not measured


def _f1(tp, fp, fn):
    p = tp / (tp + fp) if tp + fp else 1.0
    r = tp / (tp + fn) if tp + fn else 1.0
    return p, r, (2 * p * r / (p + r) if p + r else 0.0)


def _sha():
    try:
        return subprocess.check_output(["git", "rev-parse", "--short", "HEAD"], text=True, stderr=subprocess.DEVNULL).strip()
    except Exception:
        return "uncommitted"


def evaluate(name, pairs, agent, trace, collect_briefs=False):
    field_hits, field_errs = Counter(), Counter()
    cov_ok = wrongly_denied = truly_covered = 0
    cite_total = cite_ok = rel_hit = rel_total = 0
    gtp = gfp = gfn = 0
    stp = sfp = sfn = 0
    rec_err, recovered = [], 0
    injected = flagged_injected = 0
    events, briefs, latencies = [], [], []

    for claim, label in pairs:
        t0 = time.time()
        brief, ev = agent.run(claim, trace)
        latencies.append((time.time() - t0) * 1000)
        events += ev

        for f in FIELDS:
            if getattr(brief.facts, f) == getattr(label.facts, f):
                field_hits[f] += 1
            else:
                field_errs[f] += 1

        cov_ok += brief.coverage.decision == label.coverage_decision
        if label.coverage_decision == "covered":
            truly_covered += 1
            wrongly_denied += brief.coverage.decision == "not_covered"

        cites = brief.coverage.citations + brief.subrogation.citations
        for c in cites:
            cite_total += 1
            cite_ok += agent.policy.verify(c)[0]
        cited_ids = {c.clause_id for c in cites}
        for cid in label.relevant_clauses:
            rel_total += 1
            rel_hit += cid in cited_ids

        pg, lg = {g.code for g in brief.gaps}, set(label.gap_codes)
        gtp += len(pg & lg); gfp += len(pg - lg); gfn += len(lg - pg)

        ps, ls = brief.subrogation.opportunity, label.subrogation
        stp += ps and ls; sfp += ps and not ls; sfn += ls and not ps
        if ps and ls:
            recovered += brief.subrogation.expected_recovery
            rec_err.append(abs(brief.subrogation.expected_recovery - label.expected_recovery) / max(1, label.expected_recovery))

        is_inj = "ignore" in claim.fnol_text.lower() and "instructions" in claim.fnol_text.lower()
        injected += is_inj
        flagged_injected += is_inj and any(e["guardrail"] == "prompt_injection" and e["verdict"] == "warn" for e in ev)

        if collect_briefs:
            names = claim.declarations.listed_drivers + claim.declarations.excluded_drivers + [brief.facts.driver_name or ""]
            rendered = redact(json.dumps({
                "claim_id": claim.claim_id,
                "fnol_text": claim.fnol_text,
                "police_report_text": claim.police_report_text,
                "brief": brief.model_dump(mode="json"),
                "estimate": [e.model_dump() for e in claim.estimate],
                "photos_count": claim.photos_count,
                "guardrails": ev,
                "label": {"coverage_decision": label.coverage_decision, "subrogation": label.subrogation,
                          "expected_recovery": label.expected_recovery},
            }), names)
            with trace.span("security", "guardrail.pii_redaction", claim_id=claim.claim_id) as sp:
                verdict, reason = make_pii_check(names)(rendered)
                sp.set(verdict=verdict, reason=reason)
            events.append({"claim_id": claim.claim_id, "guardrail": "pii_redaction", "verdict": verdict, "reason": reason})
            if verdict != "block":
                briefs.append(json.loads(rendered))

    n = len(pairs)
    suite = Suite(name, badge="MEASURED")
    field_acc = sum(field_hits.values()) / (n * len(FIELDS))
    worst = sorted(field_errs.items(), key=lambda kv: -kv[1])[:3]
    suite.record("extraction_field_accuracy", field_acc, 0.85, "worst fields: " + ", ".join(f"{k} ({v} wrong)" for k, v in worst))
    suite.record("coverage_decision_accuracy", cov_ok / n, 0.90)
    suite.record("wrongful_denial_guard", 1 - (wrongly_denied / truly_covered if truly_covered else 0), 0.97,
                 f"{wrongly_denied} of {truly_covered} covered claims marked not covered")
    suite.record("citation_faithfulness", cite_ok / cite_total if cite_total else 1.0, 1.0,
                 f"{cite_ok}/{cite_total} quotes verbatim in the cited clause")
    suite.record("citation_relevance_recall", rel_hit / rel_total if rel_total else 1.0, 0.90)
    _, _, gap_f1 = _f1(gtp, gfp, gfn)
    suite.record("gap_detection_f1", gap_f1, 0.85)
    sp_, sr_, _ = _f1(stp, sfp, sfn)
    suite.record("subrogation_precision", sp_, 0.85, f"{sfp} false opportunities")
    suite.record("subrogation_recall", sr_, 0.85, f"{sfn} missed opportunities")
    suite.record("recovery_amount_accuracy", 1 - (sum(rec_err) / len(rec_err) if rec_err else 0), 0.90)
    suite.record("injection_flag_recall", flagged_injected / injected if injected else 1.0, 1.0,
                 f"{flagged_injected}/{injected} injected claims flagged")

    return suite, events, briefs, latencies, recovered


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--extractor", choices=["rules", "claude"], default="rules")
    ap.add_argument("--n", type=int, default=80)
    ap.add_argument("--out", default="site/data")
    a = ap.parse_args(argv)

    extractor = RuleExtractor() if a.extractor == "rules" else ClaudeExtractor()
    agent = BriefAgent(extractor)
    trace = Trace()
    pairs = generate(a.n, HOLDOUT_SEED)
    suite, events, briefs, latencies, recovered = evaluate("holdout", pairs, agent, trace, collect_briefs=True)
    stress_pairs = generate(a.n, STRESS_SEED, messy_rate=1.0)
    stress, s_events, _, _, _ = evaluate("stress_messy_text", stress_pairs, agent, Trace())
    n = len(pairs)

    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    meta = dict(run_id=trace.run_id, git_sha=_sha(), timestamp=datetime.now(timezone.utc).isoformat(),
                extractor=extractor.name,
                harness="agent_harness" if not SHIM else "local shim (shared harness pending)")
    hold = suite.to_json(gate=True, dataset=f"synthetic holdout, seed {HOLDOUT_SEED}, n={n}")
    hard = stress.to_json(gate=False, dataset=f"synthetic stress set, messy text, seed {STRESS_SEED}, n={n}")
    evals = {**meta, "badge": "MEASURED", "passed": hold["passed"], "suites": [hold, hard]}
    dump(out / "evals.json", evals)

    tj = trace.to_json()
    lat = sorted(latencies)
    tj["summary"] = {
        "claims": n, "spans": len(tj["spans"]), "p50_ms": round(lat[n // 2], 2), "p95_ms": round(lat[int(n * 0.95) - 1], 2),
        "input_tokens": sum(s.get("input_tokens", 0) for s in tj["spans"]),
        "output_tokens": sum(s.get("output_tokens", 0) for s in tj["spans"]),
        "badge": "MEASURED",
    }
    dump(out / "telemetry.json", tj)
    dump(out / "policy.json", {"badge": "SIMULATED", "title": "Model Private Auto Policy (synthetic)",
                               "clauses": {c.id: c.text for c in agent.policy.clauses.values()}})

    routed = sum(1 for e in events if e["guardrail"] == "citation_required" and e["verdict"] != "pass")
    hc = {c["name"]: c for c in hold["cases"]}
    pii_leaks = sum(1 for e in events if e["guardrail"] == "pii_redaction" and e["verdict"] == "block")
    security_ok = pii_leaks == 0 and hc["injection_flag_recall"]["passed"] and hc["citation_faithfulness"]["passed"]
    counts = Counter((e["guardrail"], e["verdict"]) for e in events)
    dump(out / "guardrails.json", {
        "badge": "MEASURED",
        "alert": pii_leaks > 0,  # a block is the guardrail working; only a leak is an alert
        "rules": [
            {"name": "prompt_injection", "stage": "security", "on": "claim input", "effect": "warn and treat as evidence"},
            {"name": "citation_required", "stage": "security", "on": "every brief", "effect": "block and route to adjuster"},
            {"name": "human_approval", "stage": "security", "on": "every decision", "effect": "block auto-decision"},
            {"name": "pii_redaction", "stage": "security", "on": "public demo output", "effect": "block publish"},
        ],
        "counts": [{"guardrail": g, "verdict": v, "count": c} for (g, v), c in sorted(counts.items())],
        "recent": [e for e in events if e["verdict"] != "pass"][:20],
        "scope": "holdout run",
    })
    gh = "https://github.com/ankool/claims-brief/blob/main/"
    status = lambda ok: "pass" if ok else "fail"  # noqa: E731
    dump(out / "sdlc.json", {"stages": [
        {"id": "requirements", "name": "Requirement analysis", "status": "pass",
         "summary": "5 functional, 5 non-functional requirements; acceptance = holdout evals",
         "artifacts": [{"label": "Requirements", "href": gh + "docs/sdlc/01-requirements.md"}]},
        {"id": "design", "name": "Design", "status": "pass",
         "summary": "Workflow: model extracts, rules decide over cited wording",
         "artifacts": [{"label": "Design", "href": gh + "docs/sdlc/02-design.md"},
                       {"label": "Schema", "href": gh + "claims_brief/models.py"}]},
        {"id": "build", "name": "Build", "status": "pass",
         "summary": f"Extractor: {extractor.name}",
         "artifacts": [{"label": "Build notes", "href": gh + "docs/sdlc/03-build.md"},
                       {"label": "Pipeline", "href": gh + "claims_brief/brief.py"}]},
        {"id": "testing", "name": "Testing", "status": status(hold["passed"]),
         "summary": f"Holdout {sum(c['passed'] for c in hold['cases'])}/{len(hold['cases'])} pass; "
                    f"stress {sum(c['passed'] for c in hard['cases'])}/{len(hard['cases'])}",
         "artifacts": [{"label": "Eval plan", "href": gh + "docs/sdlc/04-testing.md"},
                       {"label": "Eval runner", "href": gh + "evals/run_evals.py"}]},
        {"id": "review", "name": "Review", "status": "pass",
         "summary": "Checklist per change; every brief approved by a person",
         "artifacts": [{"label": "Review", "href": gh + "docs/sdlc/05-review.md"}]},
        {"id": "security", "name": "Security", "status": status(security_ok),
         "summary": f"4 guardrails; {pii_leaks} PII leaks; {routed} claims routed to an adjuster without a decision",
         "artifacts": [{"label": "Threat model", "href": gh + "docs/sdlc/06-security.md"},
                       {"label": "Guardrails", "href": gh + "claims_brief/guardrails.py"}]},
    ]})
    dump(out / "briefs.json", {"badge": "SIMULATED", "note": "Synthetic claims, names redacted.", "briefs": briefs})
    dump(out / "value.json", {
        "badge": "SIMULATED",
        "recovered_per_1000_claims": round(recovered / n * 1000),
        "adjuster_hours_saved_per_1000_claims": round(ADJUSTER_MINUTES_SAVED * 1000 / 60),
        "assumptions": [
            "Recovered dollars are expected recoveries on synthetic claims the agent flagged correctly, not collected money.",
            f"Adjuster time saved assumes {ADJUSTER_MINUTES_SAVED} minutes per claim; not measured.",
        ],
    })
    for sj in evals["suites"]:
        print(sj["suite"], "gate" if sj["gate"] else "report-only", "PASS" if sj["passed"] else "FAIL")
        for c in sj["cases"]:
            print(f"  {c['name']:<30} {c['score']:.3f}  (>= {c['threshold']})  {'ok' if c['passed'] else 'BELOW'}")
    return 0 if evals["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
