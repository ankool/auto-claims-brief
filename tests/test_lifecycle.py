import json
import shutil
import subprocess
from pathlib import Path

import pytest
from agent_harness import Trace

from claims_brief.brief import Orchestrator
from claims_brief.extract import RuleExtractor
from claims_brief.lifecycle import approver_for, can_approve, timeline, triage
from claims_brief.synth import decide_coverage, fault_share, find_gaps, generate

ROOT = Path(__file__).resolve().parents[1]


def test_authority_tiers():
    assert approver_for("covered", 7500, "standard") == "adjuster"
    assert approver_for("covered", 7501, "standard") == "supervisor"
    assert approver_for("covered", 15001, "standard") == "manager"
    assert approver_for("not_covered", 0, "fast_track") == "supervisor"  # denials need a second pair of eyes
    assert approver_for("covered", 900, "siu") == "supervisor"
    assert can_approve("manager", "supervisor") and not can_approve("adjuster", "supervisor")
    assert not can_approve("customer", "adjuster")


def test_triage_signals_and_tracks():
    claim, label = generate(1, 2029)[0]
    early = claim.model_copy(update={"days_since_inception": 5, "report_delay_days": 40})
    t = triage(early, label.facts, [], False)
    assert t.track == "siu" and t.score >= 4 and len(t.signals) >= 2
    calm = claim.model_copy(update={"days_since_inception": 900, "report_delay_days": 1, "prior_claims_12m": 0})
    assert triage(calm, label.facts, [], False).track != "siu"


def test_every_brief_has_triage_and_tier():
    o, tr = Orchestrator(RuleExtractor()), Trace("t")
    for c, _ in generate(30, 2027):
        b, _ = o.run(c, tr)
        assert b.triage is not None and b.approver in {"adjuster", "supervisor", "manager"}
        if b.coverage.decision == "not_covered":
            assert b.approver != "adjuster"


def test_timeline_marks_post_decision_events_simulated():
    o, tr = Orchestrator(RuleExtractor()), Trace("t")
    seen_history = False
    for c, _ in generate(40, 2027):
        b, _ = o.run(c, tr)
        lc = timeline(c, b.facts, b.coverage.decision, b.pay_amount, b.approver, b.triage,
                      b.subrogation.opportunity, b.subrogation.expected_recovery, seed=2027)
        states = [e["state"] for e in lc["events"]]
        assert states[:4] == ["reported", "triaged", "investigating", "pending_approval"]
        assert not any(e["simulated"] for e in lc["events"][:4])
        assert all(e["simulated"] for e in lc["events"][4:])
        seen_history |= lc["history"]
    assert seen_history


@pytest.mark.skipif(shutil.which("node") is None, reason="node not installed")
def test_browser_rules_match_python(tmp_path):
    cases, want = [], []
    for c, label in generate(80, 2027) + generate(200, 2029):
        f, d = label.facts, c.declarations
        dec, part, reasons, clauses = decide_coverage(c, f)
        gaps = find_gaps(c, f)
        inj = "ignore" in c.fnol_text.lower() and "instructions" in c.fnol_text.lower()
        tri = triage(c, f, gaps, inj)
        share = fault_share(f) if dec == "covered" else 0.0
        subro = dec == "covered" and share >= 0.5
        from claims_brief.lifecycle import pay_amount
        pay = pay_amount(c, dec, part)
        cases.append({"decl": json.loads(d.model_dump_json()), "claim": json.loads(c.model_dump_json(exclude={"declarations"})),
                      "facts": json.loads(f.model_dump_json()), "text": c.fnol_text})
        want.append({"decision": dec, "part": part, "clauses": clauses, "gaps": gaps, "track": tri.track,
                     "score": tri.score, "pay": pay, "approver": approver_for(dec, pay, tri.track),
                     "recovery": round(f.estimate_total * share) if subro else 0})
    (tmp_path / "cases.json").write_text(json.dumps(cases))
    script = tmp_path / "run.mjs"
    script.write_text(
        f"import {{ runRules }} from {json.dumps((ROOT / 'site' / 'rules.js').as_uri())};\n"
        "import fs from 'fs';\n"
        f"const cases = JSON.parse(fs.readFileSync({json.dumps(str(tmp_path / 'cases.json'))}));\n"
        "const out = cases.map(c => { c.claim.estimate_total = c.facts.estimate_total; const r = runRules(c.decl, c.claim, c.facts, c.text);\n"
        "  return {decision: r.decision, part: r.part, clauses: r.clauses, gaps: r.gaps, track: r.triage.track,\n"
        "          score: r.triage.score, pay: r.pay, approver: r.approver, recovery: r.recovery}; });\n"
        "console.log(JSON.stringify(out));\n")
    got = json.loads(subprocess.run(["node", str(script)], capture_output=True, text=True, check=True).stdout)
    bad = [(i, w, g) for i, (w, g) in enumerate(zip(want, got)) if w != g]
    assert not bad, bad[:3]
