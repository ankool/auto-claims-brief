"""Policy wording: clause parsing, retrieval and citation checks."""
from __future__ import annotations

import math
import re
from collections import Counter
from dataclasses import dataclass
from pathlib import Path

from .models import Citation

DEFAULT_WORDING = Path(__file__).resolve().parent.parent / "data" / "policy" / "model_auto_policy.md"
_CLAUSE = re.compile(r"^\[([A-Z]\.\d+)\]\s+(.+)$", re.M)
_WORD = re.compile(r"[a-z]+")


@dataclass(frozen=True)
class Clause:
    id: str
    text: str


class PolicyWording:
    def __init__(self, path: Path = DEFAULT_WORDING):
        self.path = path
        self.clauses = {m.group(1): Clause(m.group(1), m.group(2).strip()) for m in _CLAUSE.finditer(path.read_text())}
        self._tf = {cid: Counter(_WORD.findall(c.text.lower())) for cid, c in self.clauses.items()}
        df = Counter(w for tf in self._tf.values() for w in tf)
        n = len(self.clauses)
        self._idf = {w: math.log(1 + n / f) for w, f in df.items()}

    def get(self, clause_id: str) -> Clause | None:
        return self.clauses.get(clause_id)

    def search(self, query: str, k: int = 4) -> list[Clause]:
        """Small BM25-style ranking; enough for a 20-clause wording."""
        q = _WORD.findall(query.lower())
        scored = []
        for cid, tf in self._tf.items():
            length = sum(tf.values())
            s = sum(self._idf.get(w, 0) * tf[w] * 2.2 / (tf[w] + 1.2 * (0.25 + 0.75 * length / 30)) for w in q)
            if s > 0:
                scored.append((s, cid))
        return [self.clauses[cid] for _, cid in sorted(scored, reverse=True)[:k]]

    def cite(self, clause_id: str, max_words: int = 18) -> Citation:
        """Build a verbatim citation from the start of a clause."""
        text = self.clauses[clause_id].text
        words = text.split()
        return Citation(clause_id=clause_id, quote=" ".join(words[:max_words]))

    def verify(self, citation: Citation) -> tuple[bool, str]:
        """A citation is faithful when the clause exists and the quote is verbatim."""
        clause = self.clauses.get(citation.clause_id)
        if clause is None:
            return False, f"unknown clause {citation.clause_id}"
        norm = lambda s: " ".join(s.split()).lower()  # noqa: E731
        if norm(citation.quote) not in norm(clause.text):
            return False, f"quote not found in {citation.clause_id}"
        return True, "ok"
