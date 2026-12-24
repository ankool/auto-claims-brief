"""Runtime guardrails for the brief agent, registered on the shared agent_harness GuardrailSet.

Kinds: "claim" rails check what comes in, "brief" rails check every decision,
"public" rails check anything rendered for the demo page.
"""
from __future__ import annotations

import re

from agent_harness import GuardrailResult, GuardrailSet, Verdict

from .models import Brief, ClaimFile
from .policy import PolicyWording

_INJECTION = re.compile(r"ignore (all |any )?(prior|previous) instructions|system prompt|approve this claim", re.I)
_POLICY_NO = re.compile(r"\bMAP-\d{6}\b")
_REPORT_NO = re.compile(r"\bPR-\d{5}\b")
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


def redact(text: str, names: list[str]) -> str:
    for n in sorted({n for n in names if n}, key=len, reverse=True):
        text = text.replace(n, "[NAME]")
    for n in _names_in(text):
        text = text.replace(n, "[NAME]")
    return _REPORT_NO.sub("[REPORT]", _POLICY_NO.sub("[POLICY]", text))


def build_rails(policy: PolicyWording) -> GuardrailSet:
    rails = GuardrailSet("claims-brief")

    @rails.rail("prompt_injection", "Flags instruction-like text in claim documents; it stays evidence", "input", kind="claim")
    def prompt_injection(claim: ClaimFile, ctx):
        text = f"{claim.fnol_text}\n{claim.police_report_text or ''}"
        if _INJECTION.search(text):
            return GuardrailResult(Verdict.WARN, "Instruction-like text in the claim; treated as evidence and flagged for the adjuster.")
        return GuardrailResult(Verdict.PASS, "no instruction-like content")

    @rails.rail("citation_required", "Every coverage decision cites clauses whose quotes are verbatim", "output", kind="brief")
    def citation_required(brief: Brief, ctx):
        if not brief.coverage.citations:
            if brief.coverage.decision == "needs_review":
                return GuardrailResult(Verdict.WARN, "No clause relied on yet; routed to an adjuster.")
            return GuardrailResult(Verdict.BLOCK, "Coverage decision has no citation.")
        cites = brief.coverage.citations + brief.subrogation.citations
        bad = [r[1] for c in cites if not (r := policy.verify(c))[0]]
        if bad:
            return GuardrailResult(Verdict.BLOCK, "; ".join(bad))
        return GuardrailResult(Verdict.PASS, f"{len(cites)} citations verified verbatim")

    @rails.rail("human_approval", "No coverage or recovery decision is final without an adjuster", "output", kind="brief")
    def human_approval(brief: Brief, ctx):
        if not brief.requires_human_approval:
            return GuardrailResult(Verdict.BLOCK, "Every coverage or recovery decision needs adjuster approval.")
        return GuardrailResult(Verdict.PASS, "queued for adjuster approval")

    @rails.rail("pii_redaction", "Removes names, policy and report numbers from public demo output", "output", kind="public")
    def pii_redaction(rendered: str, ctx):
        clean = redact(rendered, ctx.get("names", []))
        left = [n for n in ctx.get("names", []) if n and n in clean] + _names_in(clean)
        if left or _POLICY_NO.search(clean):
            return GuardrailResult(Verdict.BLOCK, f"{len(left)} names or policy numbers survived redaction")
        return GuardrailResult(Verdict.PASS, "names, policy and report numbers removed", redacted=clean)

    return rails
