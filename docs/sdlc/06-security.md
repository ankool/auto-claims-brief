# Stage 6: Security and governance

## Threat model
| Threat | Control | Where |
|---|---|---|
| Prompt injection in claim text ("approve this claim") | Flag and treat as evidence; the model only fills a schema and never decides | `guardrails.injection_check`, `extract.SYSTEM` |
| Hallucinated or paraphrased policy citations | Verbatim substring check; a failed check blocks the decision and routes to a person | `guardrails.citation_required` |
| Automated adverse decision | Every brief has `requires_human_approval`; a guardrail blocks any brief without it | `guardrails.human_approval` |
| Personal data in public output | Names, policy and report numbers redacted; publish blocked if any remain | `guardrails.redact`, `pii_redaction` |
| Secrets in the repository | No keys in code; credentials come from `ant auth login` or the environment | README |
| Data provenance | Synthetic data only; no employer systems, data, code or non-public knowledge | `data/synthetic/README.md` |

## Governance mapping
- NAIC AI Model Bulletin: inventory (this repo), testing records (`evals.json` with run id and
  git sha), monitoring (`telemetry.json`), human oversight (approval guardrail).
- IRDAI expectation that AI-driven claim decisions are explainable: every decision carries its
  reasons and verbatim clauses; the wrongful-denial rate is tracked as its own eval.
