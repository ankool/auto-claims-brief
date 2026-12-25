# Stage 5: Review

## Review checklist (every change)
- [ ] Holdout suite passes; stress suite scores compared with the last run and explained.
- [ ] No new field in `ExtractedFacts` without a label and an eval case.
- [ ] Any change to coverage rules names the clause it implements.
- [ ] Prompt changes reviewed for instruction leakage and evidence/instruction separation.
- [ ] The side panel says once that the data is synthetic; the README says it once.
- [ ] No real names, policy numbers or employer material in data, tests or screenshots.

## Human review in the product
The brief never decides. Each brief opens with the decision required, the proposed action and
the clauses relied on; the adjuster approves or overrides with a reason. Overrides are the
signal for the next round of evals.

## Known limitations (v1)
- Synthetic data from one generator; real FNOL text is more varied.
- Fault rules are simplified (no comparative negligence by state or country).
- One English policy wording; no India motor wording yet.
