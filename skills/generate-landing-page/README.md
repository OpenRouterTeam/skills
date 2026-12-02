# generate-landing-page

Design and build landing pages or website sections using curated `DESIGN.md` references from [OpenDesignMD](https://opendesignmd.com) and a multi-model OpenRouter MCP workflow.

## Install

With the [GitHub CLI](https://cli.github.com/) (v2.90.0+):

```bash
gh skill install OpenRouterTeam/skills generate-landing-page
```

Works with Claude Code, Cursor, Codex, OpenCode, Gemini CLI, Windsurf, and [many more agents](https://cli.github.com/manual/gh_skill_install). Add `--scope user` to install across every project for your current agent, or `--agent claude-code` to target a specific agent.

For other install methods (Claude Code plugin marketplace, Cursor Rules, OpenRouter MCP `/generate-landing-page` prompt, etc.) see the [root README](../../README.md#installing).

## What it covers

See [SKILL.md](SKILL.md) for the full workflow, including:

- Pulling curated, MIT-licensed `DESIGN.md` design systems from OpenDesignMD instead of guessing visual taste
- A 4-move scoping gate: full page build, single detail/section, multi-model variations switcher (`[1] [2] [3]`), or combining references
- Routing copywriting to `google/gemini-4-neon`, UI/layout to `anthropic/claude-fable-5.2` (plus parallel models in variations mode), and bespoke visuals to `generate-image` via OpenRouter MCP
- Desktop (`1440px`) and mobile (`390px`) visual QA and exact cost reporting via `get-session-cost` / `get-generation`
