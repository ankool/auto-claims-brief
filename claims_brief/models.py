"""Data shapes for claim files, briefs and labels.

Every model here is plain Pydantic so the same schema drives the offline
extractor, the Claude extractor (structured outputs) and the evals.
"""
from __future__ import annotations

from datetime import date
from enum import Enum
from typing import Literal

from pydantic import BaseModel, Field


class LossType(str, Enum):
    REAR_END = "rear_end"
    INTERSECTION = "intersection"
    PARKED_HIT = "parked_hit"
    SINGLE_VEHICLE = "single_vehicle"
    HIT_AND_RUN = "hit_and_run"
    HAIL = "hail"
    THEFT = "theft"
    ANIMAL = "animal"


class Declarations(BaseModel):
    policy_number: str
    period_start: date
    period_end: date
    collision: bool
    collision_deductible: int = 0
    comprehensive: bool
    comprehensive_deductible: int = 0
    rental_daily_limit: int = 0
    rideshare_endorsement: bool = False
    listed_drivers: list[str]
    excluded_drivers: list[str] = Field(default_factory=list)


class EstimateLine(BaseModel):
    description: str
    amount: int


class ClaimFile(BaseModel):
    """What an adjuster receives: free text plus structured declarations."""

    claim_id: str
    declarations: Declarations
    fnol_text: str
    police_report_text: str | None = None
    estimate: list[EstimateLine] = Field(default_factory=list)
    photos_count: int = 0
    # v0.2 intake context (from the report form or the synthetic generator)
    injury_reported: bool = False
    report_delay_days: int = 1
    days_since_inception: int = 400
    prior_claims_12m: int = 0


# ---------- Agent outputs ----------


class ExtractedFacts(BaseModel):
    loss_date: date | None
    loss_type: LossType | None
    driver_name: str | None
    third_party_involved: bool
    third_party_identified: bool
    third_party_cited: bool
    insured_at_fault: bool = False
    rideshare_in_use: bool
    police_report_present: bool
    estimate_total: int


class Citation(BaseModel):
    clause_id: str
    quote: str = Field(description="Verbatim span copied from the clause text")


class CoverageFinding(BaseModel):
    decision: Literal["covered", "not_covered", "needs_review"]
    coverage_part: str | None
    reasons: list[str]
    citations: list[Citation]


class Gap(BaseModel):
    code: str
    detail: str


class SubrogationAssessment(BaseModel):
    opportunity: bool
    liable_party: str | None
    third_party_fault_share: float = Field(ge=0, le=1)
    expected_recovery: int
    rationale: str
    citations: list[Citation]


class Triage(BaseModel):
    track: Literal["fast_track", "standard", "siu"]
    score: int
    signals: list[str]


class Brief(BaseModel):
    claim_id: str
    facts: ExtractedFacts
    coverage: CoverageFinding
    gaps: list[Gap]
    subrogation: SubrogationAssessment
    next_action: str
    triage: Triage | None = None
    pay_amount: int = 0
    approver: Literal["adjuster", "supervisor", "manager"] = "adjuster"
    requires_human_approval: bool = True
    redacted: bool = True


# ---------- Ground truth for evals ----------


class ClaimLabel(BaseModel):
    claim_id: str
    facts: ExtractedFacts
    coverage_decision: Literal["covered", "not_covered", "needs_review"]
    relevant_clauses: list[str]
    gap_codes: list[str]
    subrogation: bool
    expected_recovery: int
    staged: bool = False
