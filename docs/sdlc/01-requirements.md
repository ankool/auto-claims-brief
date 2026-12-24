# Stage 1: Requirement analysis

## Business problem
Auto claims adjusters read the first notice of loss (FNOL), the police report, the repair
estimate and the policy wording by hand before they can decide coverage, ask for missing
documents or spot a recovery chance. Missed subrogation is a measurable leak: US insurers
recovered 4.5% of net claims paid through salvage and subrogation (1996 to 2021), and the top
fifth of insurers recover about 37 times what the bottom fifth do (Bisco and Fier, NAIC Journal).

## Users and the decision they make
| User | Decision | What they need from the brief |
|---|---|---|
| Desk adjuster | Pay, deny, or hold the claim | Facts with sources, coverage position with cited clauses, missing items |
| Recovery specialist | Open a subrogation file | Liable party, fault share, expected recovery, the right-to-recover clause |
| Claims leader | Trust the tool | Eval scores, guardrail activity, audit trail |

## Functional requirements
- FR1 Extract ten facts from a claim file into a fixed schema (date, loss type, driver, third party
  involved / identified / cited, insured at fault, rideshare use, police report, estimate total).
- FR2 Decide covered, not covered or needs review, and cite each clause relied on, verbatim.
- FR3 List gaps: missing police report, no photos, estimate above desk-review limit.
- FR4 Score subrogation: opportunity, third-party fault share, expected recovery, cited clause G.1.
- FR5 Propose one next action and queue every decision for a person to approve.

## Non-functional requirements
- NFR1 Every quote is verbatim in the cited clause (citation faithfulness = 1.0, blocking).
- NFR2 Wrongful denials stay under 3% of covered claims (a denial is the costliest error).
- NFR3 Runs offline with no credentials for CI; uses Claude when credentials exist.
- NFR4 No real personal data. Public demo output is redacted and checked before publish.
- NFR5 Claim text is evidence, never instructions; injection attempts are flagged.

## Out of scope (v1)
Bodily injury, reserving, fraud scoring, payments, India motor wording (planned: Bima Vahan variant).

## Acceptance
The holdout eval suite in `evals/run_evals.py` passes every threshold; see Stage 4.
