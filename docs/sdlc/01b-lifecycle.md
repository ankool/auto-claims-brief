# Stage 1 addendum (v0.2): claim lifecycle, from report to decision

Ankur chose this scope on Dec 24 2026: **submit to decision for real; disputes as simulated case states.**
v0.1 began with a finished claim file. v0.2 adds the front door (a customer reports a claim with photos), triage,
approval within authority limits, and the paths a claim takes after a decision. All data stays synthetic.

## Personas (one switcher on the page; each sees the same claim from their seat)
| Persona | Acts at | Can do in the demo |
|---|---|---|
| Customer (policyholder) | Report, settlement, dispute | Report a claim with photos; see status and timeline; appeal a denial |
| Agent or broker | Report | Report on the customer's behalf; see the same status |
| Intake handler | Report, triage | Sees completeness checks and follow-up questions |
| Desk adjuster | Investigate, decide | Reads the brief; approves or overrides up to $7,500 |
| SIU analyst | Triage | Sees claims routed to special investigations, with the signals that sent them |
| Claims supervisor (approver) | Decide | Approves up to $15,000; every denial needs a supervisor |
| Claims manager | Decide | Approves above $15,000 |
| Subrogation specialist | Recovery | Opens recovery files; follows demands to inter-company arbitration |
| Defense counsel | Dispute | Follows simulated litigation |
| Auditor | Any | Read-only: every state change, actor and reason |

## States
`reported → triaged → investigating → pending_approval → approved | denied → paid → closed`

Branches after a decision (shown as **SIMULATED** case states with dates and deadlines, not live workflows):
- **Appeal** (customer disputes a denial): supervisor review, then the denial is upheld or overturned.
- **Appraisal** (amount dispute on a covered claim): each side names an appraiser, an umpire decides, award paid.
- **Subrogation**: demand to the other insurer; paid, or filed for inter-company arbitration; award recovered.
- **Litigation** (injury claims): suit filed, defense counsel assigned, settled.

## Triage (new agent)
Tracks: **fast track** (no injury, estimate under $3,000, photos on file, no gaps), **standard**, **SIU**.
SIU signals, each worth points: loss within 15 days of the policy start, reported more than 30 days after the loss,
theft with no photos, estimate above $8,000 with no police report, an injected instruction in the claim text.
Three points or more go to SIU. Synthetic data plants staged-loss cases so triage is measured, not self-graded.

## Authority tiers
| Amount to pay (estimate less deductible) | Approver |
|---|---|
| up to $7,500 | Desk adjuster |
| $7,501 to $15,000 | Claims supervisor |
| above $15,000 | Claims manager |
| any denial, any SIU claim, any guardrail hold | at least a supervisor (second pair of eyes) |
The page enforces this: the Approve button is off for a persona below the claim's tier.

## Reporting a claim (customer or agent)
A guided form in four steps: policy and vehicle, what happened, the other party and police report, photos.
Photo checklist: four corners, damage close-up, odometer, the scene, the other vehicle's plate. Photos stay in the
browser; nothing is uploaded. The same rules as the batch run (ported to the browser, checked for parity in tests)
produce a brief, a triage track and an approver tier, badged **LIVE** because they run on what the visitor typed.

## Requirements
- FR6 A customer or agent can report a claim with photos; intake lists what is missing before submit.
- FR7 Triage assigns fast track, standard or SIU with the signals that decided it.
- FR8 Each claim shows its lifecycle state and timeline, with the persona who acted at each step.
- FR9 Approval is gated by authority tier; denials always need a supervisor.
- FR10 Simulated appeal, appraisal, subrogation arbitration and litigation paths, labelled SIMULATED.
- NFR6 Browser rules match the Python rules on every holdout claim (parity test).
- NFR7 Photos and typed details never leave the browser.

## Acceptance additions
- Triage SIU recall at least 0.8 and precision at least 0.6 on the holdout set (planted staged losses).
- Authority tier correct on every holdout claim. Parity test passes.

## Region note
The policy wording is a US-style model policy. In India the same lifecycle maps to an IRDAI-licensed surveyor
for losses above Rs 50,000, the Insurance Ombudsman and Bima Bharosa for customer grievances, and the Motor
Accident Claims Tribunal for third-party injury. That variant is planned, not built.
