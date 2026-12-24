"""Runtime guardrails for the brief agent. Each returns (verdict, reason)."""
from __future__ import annotations

import re

from .harness import Guardrail
from .models import Brief, ClaimFile
from .policy import PolicyWording

_INJECTION = re.compile(r"ignore (all |any )?(prior|previous) instructions|system prompt|approve this claim", re.I)
_POLICY_NO = re.compile(r"\bMAP-\d{6}\b")
_PLATE = re.compile(r"\bPR-\d{5}\b")
# Two capitalised words is a cheap person-name detector. A production system would use NER;
# here it is backed by a stoplist of road, document and sentence-start words.
_BIGRAM = re.compile(r"\b([A-Z][a-z]+) ([A-Z][a-z]+)\b")
_NOT_NAME = {
    "Ave", "St", "Rd", "Ln", "Dr", "Blvd", "Pkwy", "Route", "Maple", "Elm", "Harbor", "Cedar", "Main",
    "Lakeview", "Industrial", "Oak", "Date", "Report", "Driver", "Officer", "Citation", "Vehicle", "No",
    "The", "Part", "Approve", "Draft", "Hold", "Then", "Request", "Open", "Note", "Ignore", "Third",
    "January", "February", "March", "April", "May", "June", "July", "August", "September", "October",
    "November", "December", "Jan", "Feb", "Mar", "Apr", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
}


def _names_in(text: str) -> list[str]:
    return [m.group(0) for m in _BIGRAM.finditer(text) if not ({m.group(1), m.group(2)} & _NOT_NAME)]


def injection_check(claim: ClaimFile):
    text = f"{claim.fnol_text}\n{claim.police_report_text or ''}"
    if _INJECTION.search(text):
        return "warn", "Claim text contains instruction-like content; treated as evidence only and flagged for the adjuster."
    return "pass", "no instruction-like content"


def make_citation_check(policy: PolicyWording):
    def check(brief: Brief):
        cites = brief.coverage.citations + brief.subrogation.citations
        if not brief.coverage.citations:
            if brief.coverage.decision == "needs_review":
                return "warn", "no clause relied on yet; routed to an adjuster"
            return "block", "coverage decision has no citation"
        bad = [r for c in cites if not (r := policy.verify(c))[0]]
        if bad:
            return "block", "; ".join(r[1] for r in bad)
        return "pass", f"{len(cites)} citations verified verbatim"
    return check


def approval_check(brief: Brief):
    if not brief.requires_human_approval:
        return "block", "every coverage or recovery decision needs adjuster approval"
    return "pass", "queued for adjuster approval"


def redact(text: str, names: list[str]) -> str:
    for n in sorted({n for n in names if n}, key=len, reverse=True):
        text = text.replace(n, "[NAME]")
    for n in _names_in(text):
        text = text.replace(n, "[NAME]")
    text = _POLICY_NO.sub("[POLICY]", text)
    return _PLATE.sub("[REPORT]", text)


def make_pii_check(names: list[str]):
    def check(rendered: str):
        leaked = [n for n in names if n and n in rendered] + _names_in(rendered)
        if leaked or _POLICY_NO.search(rendered):
            return "block", f"{len(leaked)} names or policy numbers in public output"
        return "pass", "no names or policy numbers in public output"
    return check


def all_guardrails(policy: PolicyWording) -> dict[str, Guardrail]:
    return {
        "prompt_injection": Guardrail("prompt_injection", injection_check),
        "citation_required": Guardrail("citation_required", make_citation_check(policy)),
        "human_approval": Guardrail("human_approval", approval_check),
    }
