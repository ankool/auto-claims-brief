# Auto Claims Brief

**Takes an auto claim from the customer's first report to a decision, and finds the subrogation money most desks leave behind.**
A customer or agent reports a claim with photos; an orchestrator routes it through six specialist agents
(intake, documents, coverage, recovery, triage, compliance); a person with the right authority approves.
Every brief has facts with sources, a coverage position that quotes the policy word for word, the documents
still missing, and the recovery opportunity.

> Personal project. Synthetic claims and a synthetic policy wording only; no real people, insurers or
> employer material. Every score, dollar figure and post-decision event below comes from synthetic data,
> so it is simulated, not a measured outcome.

Live demo: https://ankool.github.io/auto-claims-brief/

## Watch it
[![Walkthrough, 1 min 46 s](site/media/walkthrough-poster.jpg)](site/media/walkthrough.mp4)

A captioned product demo: the orchestrator and its agents, a customer reporting a claim with photos, the
adjuster's cited brief and recovery, special-investigations triage with authority limits, an injection
attempt, an override with a reason, simulated arbitration after a decision, and the evals panel.
Synthetic data; no real customers.

## The business problem
Adjusters read the FNOL, police report, estimate and policy wording by hand. US insurers recovered
4.5% of net claims paid through salvage and subrogation (1996 to 2021), and the top fifth of insurers
recover about 37 times what the bottom fifth do (Bisco and Fier, NAIC Journal). Recovery is decided
by whether someone spots it early, with the right clause and the right facts.

## Latest eval scores (holdout gate)
Run `python -m evals.run_evals` to reproduce. 80 unseen synthetic claims, seed 2027.

| Metric | Score | Threshold |
|---|---|---|
| Coverage position accuracy | 0.975 | 0.90 |
| Wrongful denials (covered claims marked not covered) | 0 | < 3% |
| Citation faithfulness (quote verbatim in clause) | 1.000 | 1.00 |
| Subrogation precision / recall | 1.000 / 1.000 | 0.85 |
| Injection attempts flagged | 5 / 5 | all |
| Right approver for amount, decision and track | 0.975 | 0.95 |

**Triage gate** (500 synthetic claims with planted staged losses, seed 2029): special-investigations
recall 0.83 (29 of 35 caught), precision 0.88. Staged losses are rare, so 80 claims would hold only four.

The offline rules baseline was written against the generator's templates, so these show the
pipeline is wired correctly. The **stress suite** (every FNOL rewritten with slang) is the honest
test: rules fall to 0.84 coverage accuracy there, which is the case for the Claude extractor.
See [docs/sdlc/04-testing.md](docs/sdlc/04-testing.md).

## Value map
Expected recovery found: about $1.6M per 1,000 synthetic claims (expected, not collected).
Adjuster time saved assumes 18 minutes per claim; not measured.

## Claim lifecycle and personas
`reported → triaged → investigating → awaiting approval → approved or denied → paid → closed`, with
appeal, appraisal, subrogation arbitration and litigation as illustrative branches after a decision.
The page has a "Viewing as" switcher for nine seats (customer, agent or broker, desk adjuster, SIU analyst,
claims supervisor, claims manager, subrogation specialist, defense counsel, auditor), and Approve is off
for anyone below the claim's authority tier (adjuster up to $7,500, supervisor up to $15,000 and every
denial or SIU claim, manager above). **Report a claim** runs the same rules in the browser (`site/rules.js`,
checked against the Python rules on 280 claims by `tests/test_lifecycle.py`); photos never leave the device.
Spec: [docs/sdlc/01b-lifecycle.md](docs/sdlc/01b-lifecycle.md).

## How it works
```
claim ─► injection guardrail ─► extract facts (rules or Claude structured output)
      ─► coverage check over clause-numbered wording ─► gap scan ─► subrogation score
      ─► triage (fast track, standard, special investigations) and approver tier ─► citation guardrail ─► human-approval guardrail ─► brief queued for an adjuster
```
The model only reads messy text into a fixed schema. Coverage and recovery are auditable rules over
cited clauses, so every decision can be explained to a policyholder, examiner or ombudsman.

## AI SDLC, end to end
| Stage | Artifact |
|---|---|
| 1. Requirement analysis | [docs/sdlc/01-requirements.md](docs/sdlc/01-requirements.md) |
| 2. Design | [docs/sdlc/02-design.md](docs/sdlc/02-design.md) |
| 3. Build | [docs/sdlc/03-build.md](docs/sdlc/03-build.md) |
| 4. Testing and evals | [docs/sdlc/04-testing.md](docs/sdlc/04-testing.md) |
| 5. Review | [docs/sdlc/05-review.md](docs/sdlc/05-review.md) |
| 6. Security and governance | [docs/sdlc/06-security.md](docs/sdlc/06-security.md) |

The demo page (`site/`) shows the same evidence in a collapsible right panel: agents, SDLC stages, evals,
telemetry and guardrails, each with a badge for where its numbers come from.

## Run it
```
pip install -e .[dev]
pytest -q
python -m evals.run_evals                 # offline rules baseline, writes site/data/*.json
python -m http.server -d site 8000        # open http://localhost:8000
```
With Claude as the extractor:
```
pip install -e .[claude]
ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
python -m evals.run_evals --extractor claude
```
The Claude extractor uses `claude-opus-5-6` with structured outputs and the server-side refusal
fallback. That model requires 30-day data retention; synthetic data only.

## Human in the loop
Nothing auto-decides. Every brief carries `requires_human_approval`, a guardrail blocks any brief
without it, and the page asks the adjuster to approve or override with a reason.

## Shared harness
Traces, guardrails, eval suites, the SDLC record and the right panel (`site/panel.js`, `site/panel.css`)
come from the shared [`agent-harness`](https://github.com/ankool/agent-harness) package, also used by
Recall Radar. `export_bundle` writes the four JSON files the panel reads.
