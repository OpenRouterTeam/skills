# openrouter-decisions

Implement decision models through OpenRouter's Decisions API (`POST /api/alpha/decisions`, also served for the TypeSafe SDK as `POST /api/v1/systemone`, and as `POST /api/v1/decisions` with added value-extraction question types), which returns probabilities instead of generated text so code can gate on them directly, in place of a prompt-and-parse LLM call, a keyword or similarity heuristic, or a human review queue. The workflow and scripts work with every decision model in OpenRouter's live catalog, and the skill picks between them by criteria rather than by name, so a new model needs no change here.

## Install

With the [GitHub CLI](https://cli.github.com/) (v2.90.0+):

```bash
gh skill install OpenRouterTeam/skills openrouter-decisions
```

Works with Claude Code, Cursor, Codex, OpenCode, Gemini CLI, Windsurf, and [many more agents](https://cli.github.com/manual/gh_skill_install). Add `--scope user` to install across every project for your current agent, or `--agent claude-code` to target a specific agent.

For other install methods (Claude Code plugin marketplace, Cursor Rules, etc.) see the [root README](../../README.md#installing).

## Prerequisites

`OPENROUTER_API_KEY` must be set to any valid OpenRouter API key. Get one at [openrouter.ai/keys](https://openrouter.ai/keys). Reading the skill needs no key.

## What it covers

[SKILL.md](SKILL.md) walks through seven steps: split judgment from computation, pick a primitive, build minimal state, write the questions, pick and pin a model, gate in code, and probe thresholds on real inputs. The references hold the API shapes (including images, Box, and the TypeSafe-SDK-compatible System One API), the question-design craft (truth tables, the human test, wording and criteria, speculative questions, yellow flags, and cookbooks), the limits shared by decision models with the code-side pattern for each, and the criteria for choosing between the models the catalog returns (fit, price, providers, pinned build, and measured behavior on your own questions). `scripts/lib.ts` holds the request validation, the catalog reader, and the HTTP and SDK calls for an integration to import or copy.

## Scripts

```bash
cd scripts && npm install
npx tsx models.ts request.json                     # live decision-model catalog with context, price, providers, and fit for this request
npx tsx decide.ts request.json --model <model-id>  # send one request over HTTP
npx tsx decide.ts request.json --sdk               # send it through @openrouter/sdk
npx tsx decide.ts request.json --compare           # same request to every pinned model in the catalog
```

`models.ts` reads `GET /api/v1/models?output_modalities=decisions` and each model's endpoints, and needs no key. `decide.ts` takes the model from `--model`, then the request, then the `DECISION_MODEL` environment variable, and prints the answers, the resolved model version, latency, and cost, so thresholds can be probed on real inputs before they go into code. `--compare` runs the request against every non-alias model the catalog returns and reports each model's answers or its error, so the choice between models rests on observed numbers.
