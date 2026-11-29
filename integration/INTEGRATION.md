# Company integration

Clearance is an ordered agent network. A company system sends a brief and a list of agent ids. The module returns one artifact per desk and, if you want a review bundle, the files to commit.

This package does not call Raphael, Cursor, Claude, or any other vendor. It writes the handoff each desk should receive. A person or your own worker does the tool.

## Install

The module is plain ESM. No build step and no dependencies.

```js
import { runChain, buildRepo, AGENTS, PRESETS } from "./index.mjs";
```

Copy the `integration/` directory into the service that will own the run, or depend on this repository at a pinned commit.

## Call

```js
const brief = "A one-page site for a neighborhood bakery that takes weekend orders.";
const ids = ["perplexity", "napkin", "v0", "cursor", "bolt", "gamma"];

const artifacts = runChain(ids, brief);
const files = buildRepo(brief, ids, artifacts, "Integrate: bakery site");
```

`integration/schema.json` is the request shape: `brief`, `agentIds` (1 to 8), optional `commit`. `runChain` validates that shape. It throws a `RunError` if the brief is empty, if `agentIds` is missing or longer than 8, or if an id is not in the catalog. Unknown ids are not skipped.

For a non-interactive preset run that writes the packaged folder:

```bash
node integration/run.mjs --preset site --brief brief.txt --out out/site-run
```

Stdout is exactly one JSON object (`schema_version: "1"`), defined in `run-result.schema.json`. That shape is the proposed Gateway contract v1. This repository is not wired to the Gateway. Logs go to stderr.

Exit codes: `0` completed, `2` not_executed, `3` awaiting_approval, `4` blocked_consent, `1` failed. `not_executed` covers validation failures, unknown ids, and `--dry-run` (a plan with no artifacts). Rights-sensitive desks stay blocked until a grant is recorded in `--consent-file`. In this non-interactive CLI, a missing consent file is `blocked_consent`. A consent file with no record for the desk is `awaiting_approval`. A recorded denial is `blocked_consent`. Consent is never assumed.

The CLI only writes local handoff files. It does not call vendors, publish, or deploy, and `--allow-network` / `--allow-training-data-writes` do not enable those actions here. `node example.mjs` still prints the ship-a-site handoffs without writing to disk.

## What comes back

Each artifact:

| Field | Meaning |
|---|---|
| `agentId` | Catalog id |
| `title` | `{Name} · {delivers}` |
| `sections` | Three blocks for a person. The third is always "Pass forward". |
| `handoff` | The only sentence the next desk is allowed to treat as input |
| `summary` | Section bodies joined. Safe to ignore |
| `requiresConsent` | `true` when the desk is rights-sensitive |

`files` is `{ path, content }[]`: a README, `workflow.json`, and `steps/NN-{id}.md`. The manifest has no timestamps. When a rerun command is provided, the README includes it.

## Handoff rule

The original brief is passed to every desk, clipped to 120 characters inside the template. The previous desk contributes only its `handoff` string, prefixed with its name. Sections are not forwarded. The first desk is told that nothing is upstream.

If a desk's handoff, trimmed, is the single line `stop` (any case), the chain ends after that desk. Later ids do not run. A brief or sentence that merely contains the word "stop" does not end the chain.

Rights-sensitive desks (`deepswap`, `eleven`, `did`, `cleanup`, `otter`, `sadtalker`, `kling`, `runway`) set `requiresConsent: true` on the artifact. The run still only writes the handoff. It does not block, and it does not act on anyone's behalf.

If `agent.id` has no template, `voice` falls back to the catalog blurb, the upstream line, a generic handoff, and a "Pass forward" section. All thirty current ids have a template.

## Presets

| Id | Chain |
|---|---|
| `site` | perplexity, napkin, v0, cursor, bolt, gamma |
| `film` | krea, runway, kling, opus, did |
| `notes` | otter, notion, claude, jasper |
| `song` | suno, musiio, eleven |
| `photo` | clipdrop, cleanup, magnific, removebg |
| `desk` | perplexity, phind, poe, claude, gamma |

Ids and vendor URLs also live in `catalog/agents.json` at the repository root.

## What not to send

Do not put secrets, customer audio, or a person's likeness in `brief`. The brief is copied into the handoff text and into every generated file. Face and voice desks require consent in the written card. They will not block a chain on your behalf.
