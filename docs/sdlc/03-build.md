# Stage 3: Build

| Module | Responsibility |
|---|---|
| `claims_brief/synth.py` | Seeded generator: scenario first, then documents with noise (paraphrase, slang, date formats, injected instructions) and exact labels |
| `claims_brief/policy.py` | Parses the clause-numbered wording, BM25-style search, verbatim citation builder and verifier |
| `claims_brief/extract.py` | `RuleExtractor` baseline and `ClaudeExtractor` (structured outputs, refusal fallback) |
| `claims_brief/brief.py` | The pipeline, one traced span per step |
| `claims_brief/guardrails.py` | prompt_injection, citation_required, human_approval, pii_redaction |
| `agent_harness` (shared) | Trace spans, GuardrailSet, eval Suite, SDLCRecord, export_bundle and the left panel |
| `evals/run_evals.py` | Eval suites and the JSON the page and panel read |

## Run
```
pip install -e .[dev]
pytest -q
python -m evals.run_evals                     # offline rules baseline
python -m evals.run_evals --extractor claude  # needs credentials (see README)
python -m http.server -d site                 # open http://localhost:8000
```
