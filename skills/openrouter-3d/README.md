# openrouter-3d

Generate textured 3D models from an image or text prompt via OpenRouter's asynchronous 3D API (alpha). Turns a photo, several views, or a description into a checked GLB with an offline browser preview.

## Install

With the [GitHub CLI](https://cli.github.com/) (v2.90.0+):

```bash
gh skill install OpenRouterTeam/skills openrouter-3d
```

Works with Claude Code, Cursor, Codex, OpenCode, Gemini CLI, Windsurf, and [many more agents](https://cli.github.com/manual/gh_skill_install). Add `--scope user` to install across every project for your current agent, or `--agent claude-code` to target a specific agent.

For other install methods (Claude Code plugin marketplace, Cursor Rules, etc.) see the [root README](../../README.md#installing).

## Prerequisites

- `OPENROUTER_API_KEY` environment variable. Get a key at [openrouter.ai/keys](https://openrouter.ai/keys).
- `bash`, `curl`, and `jq` to generate and download models.
- Optional: Node.js 22.12+ for image preparation, the mesh check, and the browser preview (`npm install` in `scripts/`). The mesh check also needs Chrome, Chromium, or Edge.

## What it covers

See [SKILL.md](SKILL.md) for the full reference, including:

- Discovering 3D models, their prices, and supported parameters
- Photo to 3D, several views to 3D, and text to 3D
- Photo to stylized character, where you choose a design before paying for 3D
- Changing a finished model by editing its image and generating again
- Preparing an image: background removal, cropping, and size limits
- Showing the price before any paid call, resuming interrupted jobs, and verifying downloads
- Checking the finished mesh from several angles
- Building a single HTML preview that works offline
