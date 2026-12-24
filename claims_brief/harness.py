"""Bridge to the shared agent_harness package.

The Recall Radar project builds agent_harness (Trace.span, Guardrail, eval
Suite, static left panel). Until it is installed, this module provides a
minimal stand-in with the same call shape so claims code does not change when
the real package lands. Swap is automatic: install agent_harness and the
import below wins.
"""
from __future__ import annotations

import json
import time
import uuid
from contextlib import contextmanager
from dataclasses import dataclass, field
from typing import Any, Callable, Literal

STAGES = ("requirements", "design", "build", "testing", "review", "security")

try:  # pragma: no cover - exercised once the shared package exists
    from agent_harness import Guardrail, Suite, Trace  # type: ignore  # noqa: F401

    SHIM = False
except ImportError:
    SHIM = True

    @dataclass
    class Span:
        stage: str
        name: str
        attrs: dict[str, Any]
        start: float
        end: float | None = None
        status: str = "ok"
        id: str = field(default_factory=lambda: uuid.uuid4().hex[:12])

        def set(self, **kw: Any) -> None:
            self.attrs.update(kw)

    class Trace:  # type: ignore[no-redef]
        def __init__(self, run_id: str | None = None):
            self.run_id = run_id or uuid.uuid4().hex[:12]
            self.spans: list[Span] = []

        @contextmanager
        def span(self, stage: str, name: str, **attrs: Any):
            if stage not in STAGES:
                raise ValueError(f"unknown SDLC stage {stage}")
            sp = Span(stage, name, {"input_tokens": 0, "output_tokens": 0, "cost_usd": 0.0, **attrs}, time.time())
            self.spans.append(sp)
            try:
                yield sp
            except Exception:
                sp.status = "error"
                raise
            finally:
                sp.end = time.time()

        def to_json(self) -> dict[str, Any]:
            return {
                "run_id": self.run_id,
                "spans": [
                    {"id": s.id, "stage": s.stage, "name": s.name, "status": s.status,
                     "duration_ms": round(((s.end or s.start) - s.start) * 1000, 2), **s.attrs}
                    for s in self.spans
                ],
            }

    Verdict = Literal["pass", "warn", "block"]

    @dataclass
    class Guardrail:  # type: ignore[no-redef]
        name: str
        check: Callable[[Any], tuple[Verdict, str]]
        stage: str = "security"

        def __call__(self, value: Any) -> tuple[Verdict, str]:
            return self.check(value)

    @dataclass
    class Suite:  # type: ignore[no-redef]
        name: str
        badge: Literal["MEASURED", "SIMULATED"] = "MEASURED"
        cases: list[dict[str, Any]] = field(default_factory=list)

        def record(self, name: str, score: float, threshold: float, detail: str = "") -> None:
            self.cases.append({"name": name, "score": round(score, 4), "threshold": threshold,
                               "passed": score >= threshold, "detail": detail})

        def to_json(self, **meta: Any) -> dict[str, Any]:
            return {"suite": self.name, "badge": self.badge, **meta, "cases": self.cases,
                    "passed": all(c["passed"] for c in self.cases)}


def dump(path, obj) -> None:
    with open(path, "w") as f:
        json.dump(obj, f, indent=2, default=str)
