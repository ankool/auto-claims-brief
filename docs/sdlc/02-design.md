# Stage 2: Design

## Shape: a workflow, not an open-ended agent
Coverage and recovery decisions must be explainable to a policyholder, an examiner or an
ombudsman. So the model does the part models are good at (reading messy text into a schema)
and auditable rules do the decision over cited wording. Each step is a traced span.

```
claim file ──► guardrail: prompt_injection ──► extract (rules | Claude structured output)
          ──► coverage_check (rules over clauses, BM25 retrieval logged) ──► gap_scan
          ──► subrogation_score ──► guardrail: citation_required ──► guardrail: human_approval
          ──► brief (queued for adjuster)      public demo only ──► guardrail: pii_redaction
```

## Key decisions
| Decision | Choice | Why |
|---|---|---|
| Model role | Extraction only, schema-constrained (`messages.parse`, Pydantic) | Keeps decisions deterministic and testable; the schema is shared with labels |
| Model | `claude-opus-5-6`, low effort, server-side refusal fallback | Default current model; extraction does not need deep reasoning |
| Baseline | Keyword rules, same schema | CI without credentials, and a measured floor the model must beat |
| Citations | Clause id + verbatim quote, verified by substring | Faithfulness is checkable without a judge model |
| Data | Seeded synthetic generator with exact labels | No real people; labels known by construction |
| Harness | Shared `agent_harness` (built in the Recall Radar project) | One trace, guardrail and eval contract across products |

## Data model
`claims_brief/models.py`: `ClaimFile`, `ExtractedFacts`, `CoverageFinding`, `Citation`, `Gap`,
`SubrogationAssessment`, `Brief`, and `ClaimLabel` for ground truth.

## Fault share rules (v1)
Rear impact by the other car or a parked-vehicle hit by an identified driver: 100% third party.
Intersection with the other driver cited: 100%; without a citation: 50% (disputed).
Insured at fault, unidentified party, or no covered payment: no recovery.

## UI
Static page, table-first claim queue, decision-ready brief, collapsible left panel with SDLC,
evals, telemetry and guardrails (shared visual direction with Recall Radar).
