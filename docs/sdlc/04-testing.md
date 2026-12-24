# Stage 4: Testing and evals

## Unit tests (`tests/`)
Determinism of the generator, clause parsing, citation verification rejecting paraphrase,
retrieval, approval always required, no recovery without a covered payment, injection flagged,
redaction.

## Eval suites (`evals/run_evals.py`)
| Suite | Data | Gate |
|---|---|---|
| `holdout` | 80 synthetic claims, seed 2027, never used while writing rules or prompts; 15% messy text | Blocks release |
| `stress_messy_text` | 80 claims, seed 2028, every FNOL rewritten with slang and abbreviations | Reported, not gating |

| Metric | Threshold | Why it matters |
|---|---|---|
| extraction_field_accuracy | 0.85 | Everything downstream depends on facts |
| coverage_decision_accuracy | 0.90 | The core adjuster decision |
| wrongful_denial_guard (1 − rate) | 0.97 | Denying a covered claim is the costliest error |
| citation_faithfulness | 1.00 | Every quote verbatim in its clause |
| citation_relevance_recall | 0.90 | Cites the clauses the decision actually rests on |
| gap_detection_f1 | 0.85 | Missing documents found early |
| subrogation_precision / recall | 0.85 | False demands cost goodwill; missed ones cost money |
| recovery_amount_accuracy | 0.90 | Recovery estimate close to label |
| injection_flag_recall | 1.00 | Every injected instruction flagged |

## Honest reading of the scores
The rules baseline was written against the generator's templates, so near-perfect holdout
scores show the pipeline is wired correctly, not that rules generalise. The stress suite is the
real test: rules drop to about 0.84 coverage accuracy when wording changes ("rearended", "big
buck", "got taken"). That gap is the case for the Claude extractor, which is scored on the same
suites when credentials are present. All figures are on synthetic data.
