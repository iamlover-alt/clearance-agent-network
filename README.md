<img src="brand/mark.svg" alt="Clearance mark" width="64" height="64">

# Clearance

Agent network for thirty creative tools. A company integrates the module in [`integration/`](integration/). The console composes a chain and packages a run. This repository is the contract those systems share.

Clearance is not affiliated with, endorsed by, or a partner of the vendors linked in this catalog.

## Integrate

```js
import { runChain, buildRepo } from "./integration/index.mjs";

const ids = ["perplexity", "napkin", "v0", "cursor", "bolt", "gamma"];
const brief = "A one-page site for a neighborhood bakery that takes weekend orders.";
const artifacts = runChain(ids, brief);
const files = buildRepo(brief, ids, artifacts, "Integrate: bakery site");
```

The call is local. It does not contact the vendors. Read [`integration/INTEGRATION.md`](integration/INTEGRATION.md) for the handoff rule, the request schema, and the six presets.

## Run

A non-interactive preset run writes a packaged folder. It only writes handoffs; it does not call vendors.

```bash
node integration/run.mjs --preset site --brief brief.txt --out out/site-run
```

Stdout is one JSON object (`schema_version: "1"`, see [`integration/run-result.schema.json`](integration/run-result.schema.json)). That is the proposed Gateway contract v1; this repository does not wire runs through the Gateway. `npm test` smokes the six presets and the CLI statuses. See [`docs/CI.md`](docs/CI.md).

## Workflows

- **Ship a site** — Research, diagram, interface, code, deploy, deck.
- **Product film** — Still, two motion desks, cutdowns, a presenter.
- **Meeting to memo** — Transcript, doc, long edit, public draft.
- **Song drop** — Write it, tag it, read the hook.
- **Photo finish** — Clean light, erase, upscale, cut out.
- **Research desk** — Sources, the code angle, a model check, the close.

## Catalog

Thirty agents across picture, motion, voice, sound, code, search, and words. Each entry in [`catalog/agents.json`](catalog/agents.json) links to the real product.

Clearance writes the handoff. It does not impersonate someone who did not agree.
