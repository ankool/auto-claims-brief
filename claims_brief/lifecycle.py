"""Claim lifecycle: triage, authority tiers, and the states a claim moves through.

Report to decision is computed from the claim. What happens after a decision (appeal,
appraisal, subrogation arbitration, litigation) is SIMULATED from a seeded stream per claim,
so the page can show every persona's seat without pretending those outcomes were measured.
See docs/sdlc/01b-lifecycle.md.
"""
from __future__ import annotations

import random
from datetime import date, timedelta

from .models import ClaimFile, ExtractedFacts, LossType, Triage
from .synth import HIGH_ESTIMATE

FAST_TRACK_LIMIT = 3000
ADJUSTER_LIMIT = 7500
SUPERVISOR_LIMIT = 15000
SIU_THRESHOLD = 3

PERSONAS = [
    {"id": "customer", "name": "Customer", "desc": "Reports the claim, follows its status, can appeal"},
    {"id": "agent", "name": "Agent or broker", "desc": "Reports on the customer's behalf"},
    {"id": "adjuster", "name": "Desk adjuster", "desc": f"Reads briefs; approves up to ${ADJUSTER_LIMIT:,}"},
    {"id": "siu", "name": "SIU analyst", "desc": "Reviews claims triage sent to special investigations"},
    {"id": "supervisor", "name": "Claims supervisor", "desc": f"Approves up to ${SUPERVISOR_LIMIT:,} and every denial"},
    {"id": "manager", "name": "Claims manager", "desc": f"Approves above ${SUPERVISOR_LIMIT:,}"},
    {"id": "subrogation", "name": "Subrogation specialist", "desc": "Recovers payouts from at-fault insurers"},
    {"id": "counsel", "name": "Defense counsel", "desc": "Handles claims that go to suit"},
    {"id": "auditor", "name": "Auditor", "desc": "Read-only: every state change and who made it"},
]
TIER_RANK = {"adjuster": 1, "supervisor": 2, "manager": 3}
STATES = ["reported", "triaged", "investigating", "pending_approval", "approved", "denied", "paid", "closed",
          "appeal", "appraisal", "subrogation_demand", "arbitration", "litigation"]


def triage(claim: ClaimFile, facts: ExtractedFacts, gaps: list[str], injection: bool) -> Triage:
    signals, score = [], 0

    def add(points, text):
        nonlocal score
        score += points
        signals.append(text)

    if claim.days_since_inception <= 15:
        add(2, f"Loss {claim.days_since_inception} days after the policy began")
    if claim.report_delay_days > 30:
        add(2, f"Reported {claim.report_delay_days} days after the loss")
    if claim.prior_claims_12m >= 2:
        add(1, f"{claim.prior_claims_12m} other claims in the last 12 months")
    if facts.loss_type is LossType.THEFT and claim.photos_count == 0:
        add(1, "Theft with no photos")
    if facts.estimate_total > HIGH_ESTIMATE and not facts.police_report_present:
        add(1, "Large estimate with no police report")
    if injection:
        add(1, "Claim text tried to instruct the system")
    if score >= SIU_THRESHOLD:
        track = "siu"
    elif (not claim.injury_reported and facts.estimate_total < FAST_TRACK_LIMIT and claim.photos_count > 0
          and not gaps):
        track = "fast_track"
    else:
        track = "standard"
    return Triage(track=track, score=score, signals=signals)


def pay_amount(claim: ClaimFile, decision: str, part: str | None) -> int:
    if decision != "covered":
        return 0
    d = claim.declarations
    ded = d.collision_deductible if part == "Part B" else d.comprehensive_deductible
    return max(0, sum(e.amount for e in claim.estimate) - ded)


def approver_for(decision: str, pay: int, track: str) -> str:
    """Lowest tier allowed to sign. Denials and SIU claims always get a second pair of eyes."""
    if pay > SUPERVISOR_LIMIT:
        return "manager"
    if decision == "not_covered" or track == "siu" or pay > ADJUSTER_LIMIT:
        return "supervisor"
    return "adjuster"


def can_approve(persona: str, tier: str) -> bool:
    return TIER_RANK.get(persona, 0) >= TIER_RANK[tier]


def _ev(loss: date, day: int, state: str, actor: str, note: str, simulated: bool) -> dict:
    return {"date": (loss + timedelta(days=day)).isoformat(), "state": state, "actor": actor,
            "note": note, "simulated": simulated}


def timeline(claim: ClaimFile, facts: ExtractedFacts, decision: str, pay: int, approver: str, tri: Triage,
             subro: bool, recovery: int, seed: int) -> dict:
    """Events to date and, for a seeded share of claims, a SIMULATED history after the decision."""
    loss = facts.loss_date or claim.declarations.period_start
    rep = claim.report_delay_days
    reporter = "agent" if (seed + int(claim.claim_id[-4:])) % 4 == 0 else "customer"
    ev = [
        _ev(loss, rep, "reported", reporter, f"Reported with {claim.photos_count} photos", False),
        _ev(loss, rep, "triaged", "triage", {"fast_track": "Fast track", "standard": "Standard track",
                                              "siu": "Sent to special investigations"}[tri.track], False),
        _ev(loss, rep + 1, "investigating", "agents", "Brief drafted by the agents", False),
        _ev(loss, rep + 1, "pending_approval", "compliance", f"Waiting for the {approver}", False),
    ]
    r = random.Random(seed * 7919 + int(claim.claim_id[-4:]))
    if r.random() >= 0.4:  # 60% stay in the live queue for a person to decide
        return {"state": "pending_approval", "events": ev, "history": False}

    d = rep + 2 + r.randint(0, 4)
    sim = True
    if tri.track == "siu":
        ev.append(_ev(loss, d, "investigating", "siu", "SIU interview and records check", sim))
        d += r.randint(7, 21)
    if decision == "covered":
        ev.append(_ev(loss, d, "approved", approver, f"Approved ${pay:,}", sim))
        ev.append(_ev(loss, d + 3, "paid", "adjuster", f"Paid ${pay:,} to the repairer", sim))
        d += 3
        if r.random() < 0.15:
            extra = round(pay * r.uniform(0.08, 0.3))
            ev.append(_ev(loss, d + 10, "appraisal", "customer", "Customer disputes the amount; appraisers named", sim))
            ev.append(_ev(loss, d + 45, "appraisal", "umpire", f"Umpire award adds ${extra:,}", sim))
            d += 45
        if subro:
            ev.append(_ev(loss, d + 5, "subrogation_demand", "subrogation", f"Demand of ${recovery:,} sent to the other insurer", sim))
            if r.random() < 0.3:
                award = round(recovery * r.choice([0.5, 0.75, 1.0]))
                ev.append(_ev(loss, d + 65, "arbitration", "subrogation", "Other insurer declined; filed for inter-company arbitration", sim))
                ev.append(_ev(loss, d + 140, "arbitration", "arbitrator", f"Award of ${award:,}", sim))
                d += 140
            else:
                ev.append(_ev(loss, d + 40, "subrogation_demand", "subrogation", "Other insurer paid the demand", sim))
                d += 40
        if claim.injury_reported and r.random() < 0.5:
            ev.append(_ev(loss, d + 30, "litigation", "counsel", "Injury suit filed; defense counsel assigned", sim))
            ev.append(_ev(loss, d + 210, "litigation", "counsel", "Settled before trial", sim))
            d += 210
    elif decision == "not_covered":
        ev.append(_ev(loss, d, "denied", "supervisor", "Denied with a coverage position letter", sim))
        if r.random() < 0.35:
            overturn = r.random() < 0.25
            ev.append(_ev(loss, d + 12, "appeal", "customer", "Customer appeals the denial", sim))
            ev.append(_ev(loss, d + 30, "appeal", "manager", "Denial overturned on new evidence" if overturn
                          else "Denial upheld; clauses re-checked", sim))
            d += 30
    else:
        return {"state": "pending_approval", "events": ev, "history": False}
    ev.append(_ev(loss, d + 2, "closed", "adjuster", "File closed", sim))
    return {"state": "closed", "events": ev, "history": True}
