---
name: generate-landing-page
description: Design and build a landing page or website section using curated DESIGN.md references from OpenDesignMD and a multi-model OpenRouter MCP workflow (Gemini 4 Neon for copy, Claude Fable 5.2 for layout/UI, image generation for bespoke visuals, and a multi-model variations switcher with exact cost reporting).
---

# Multi-Model Web Design & Landing Page Workflow

Use this workflow when the user wants to design, build, or redesign a landing page, marketing site, or specific UI section with real visual taste instead of generic AI defaults.

This workflow combines:
1. **Curated design references** from [OpenDesignMD](https://opendesignmd.com) (1,186 MIT-licensed `DESIGN.md` systems extracted from real production websites) so the agent never invents taste from scratch.
2. **Multi-model delegation through the OpenRouter MCP** — routing copywriting, layout/UI design, and bespoke visuals to the models best suited for each job, and reporting exact build cost at the end.

## 1. Gather the facts brief first

Before picking references or writing code, collect a tight facts brief (ask at most 3–4 short questions if anything is missing, or inspect the user's existing repo/URL if they gave one):

- **Who it is for & what it does** (one concrete sentence)
- **Core offer & primary CTA** (what the visitor should do next)
- **Real proof points** (real numbers, quotes, logos, or features — never invent fake stats, fake customer names, or fake testimonials)
- **Brand direction & assets** (light or dark preference, mood, and whether real photos/logos already exist in the project)
- **Target stack** (detect from the repo, e.g., Next.js, Astro, Vite/React, or plain HTML/CSS)

## 2. Pull curated design references (never guess taste)

Do **not** invent a visual direction from scratch or scout random pages on the open web. Pull vetted references from OpenDesignMD's public MIT-licensed catalog:

1. Fetch the catalog index:
   `https://opendesignmd.com/api/designs.json`
   Each entry includes `slug`, `name`, `description`, `category`, `tags`, `mode` (`light` | `dark`), `fonts`, `palette`, and `preview`.
2. Filter by the user's `mode`, `category`, and `tags` (for example `minimal`, `editorial`, `technical`, `dark`, `rounded`, `dense`).
3. Present **3–5 matching directions** as a numbered list with:
   - Site name and one-line visual summary
   - Mode, font family, and primary palette hex codes
   - Preview link: `https://opendesignmd.com/designs/<slug>/`
4. If the user names an iconic brand not found in OpenDesignMD, check `https://github.com/VoltAgent/awesome-design-md` as a fallback, or inspect a live URL the user explicitly provides.

## 3. Ask for the user's move before editing project files

Once the user picks 1 or more references (unless they already told you what to do), offer these four moves and wait for their choice:

1. **Build it as a full page** — apply the chosen `DESIGN.md` system to their content and stack.
2. **Borrow one specific detail** — take only the section, layout rhythm, or interaction they name (hero, pricing, bento grid, nav, footer) and fit it into their existing site.
3. **Explore multi-model variations** — build **3 working takes in parallel** across different OpenRouter models on one standalone preview page with a **`[1] [2] [3]` top-left switcher** (showing model name + exact cost) so they can click through and pick a winner before any real project file changes.
4. **Combine references** — mix elements across references (for example, Reference A's palette and typography with Reference B's section layout).

After they choose, fetch the full `DESIGN.md` for every selected reference:
`https://opendesignmd.com/designs/<slug>/DESIGN.md`

Read its color tokens, typography scale, spacing, radii, surface rules, and anti-patterns in full before generating any UI.

## 4. Write the copy with a specialist writing model

Delegate landing-page copy to **`google/gemini-4-neon`** using the OpenRouter MCP `send-message` tool. Pass it:
- The facts brief from step 1
- The section order (for example: hero, proof strip, core value/how it works, visual/demo section, pricing or comparison, FAQ, final CTA)
- Strict writing rules:
  - Plain, direct English; use natural contractions (`don't`, `it's`, `you'll`, `can't`).
  - Zero AI-slop openers ("In today's fast-paced world...", "Unlock the power of...", "Supercharge your..."), zero fake stats, and zero hedging filler.
  - Tight, scannable headlines and subheads matched to the word-count rhythm of the chosen `DESIGN.md`.

## 5. Generate bespoke visual assets when needed

- Use the user's own product screenshots, photos, and logos first.
- Where a section needs custom hero artwork, editorial illustrations, or atmospheric visuals, call the OpenRouter MCP **`generate-image`** tool with a prompt constrained to the `DESIGN.md` color palette, lighting, and aspect ratio. Never leave broken image links or generic clipart placeholders.

## 6. Design and build the UI with specialist models

Pass the `DESIGN.md` tokens/rules, the approved copy from step 4, the asset paths from step 5, and the target stack to **`anthropic/claude-fable-5.2`** via the OpenRouter MCP **`send-message`** tool to produce the layout, typography hierarchy, spacing, and components.

*(If the user wants to swap or check newer models, call `list-models` first.)*

### If the user chose Move 3 (Explore multi-model variations)

Run **3 `send-message` calls in parallel** with the exact same `DESIGN.md`, copy, and brief across 3 distinct models — for example:
- **Take 1:** `anthropic/claude-fable-5.2` (editorial craft and layout hierarchy)
- **Take 2:** `google/gemini-4-neon` (clean, fast alternative structure)
- **Take 3:** a third frontier or open-weight model selected via `list-models` (or requested by the user)

Wrap all three working takes into **one standalone preview page** (for example `design-variations-preview.html`) with a compact fixed **`[1] [2] [3]` switcher in the top-left corner** showing each take's model ID and exact cost from **`get-generation`**. Do not modify the user's real application pages until they pick a winner (or ask to blend parts of two takes).

### Non-negotiable craft rules (every build)

- Follow the `DESIGN.md` canvas, surface, border, and accent ratios — do not fall back to generic purple-gradient dark-mode SaaS cards.
- Keep one clear visual focal point per viewport and generous breathing room.
- Ensure real responsive behavior on mobile (`390px`) as well as desktop (`1440px`).
- Keep interactive states (hover, focus-visible, active tabs/toggles) crisp and purposeful; skip noisy decorative animations.

## 7. Visual QA and cost receipt

1. **Inspect the real render:** If you have a local browser or Playwright available, start the preview and capture screenshots at **`1440×900`** (desktop) and **`390×844`** (mobile). Inspect the images directly for clipped text, horizontal overflow, low contrast, broken images, or awkward spacing, and fix any issues before handing the result back.
2. **Report the exact cost:** Call **`get-session-cost`** (and **`get-generation`** for per-model breakdowns in variations mode) and include a short receipt at the end of your reply:
   - Chosen `DESIGN.md` reference(s)
   - Models used for copy, visuals, and UI
   - Exact total dollar cost of the build
   - Next step (how to preview, switch takes, or apply the winner to the project)
