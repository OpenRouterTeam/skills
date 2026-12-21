---
name: openrouter-video
description: Generate videos from text prompts (and optional reference or frame images) using OpenRouter's asynchronous video generation API. Use when the user asks to create, generate, or make a video or animation from a description, animate an existing image, or turn a prompt into a short video clip.
---

# OpenRouter Video

Generate videos via OpenRouter's async `POST /api/v1/videos` using `curl` + `jq`. Requires `OPENROUTER_API_KEY` (get one at https://openrouter.ai/keys). If unset, stop and ask.

## The three steps

Video generation is async: submit → poll → download. A single request can't return the video because generation takes 30s–a few minutes. Tell the user the job was submitted so they know the delay is expected.

1. `POST /api/v1/videos` → `{ id, polling_url, status: "pending" }` (`polling_url` is an absolute URL on the job's regional OpenRouter host — use it as returned instead of rebuilding from `id`)
2. `GET <polling_url>` every ~30s until `status` is `completed` (terminal failures: `failed`, `cancelled`, `expired` — surface the `error` field verbatim)
   - While the job is in flight the response may also carry `status_detail` (`submitting` / `queued_at_provider` under `pending`, `generating` / `finalizing` under `in_progress`) and `progress` (0–100, only while `generating` and only for providers that report it). Both are optional and absent once the job finishes — show them to the user, but decide completion from `status` alone.
3. `GET <unsigned_urls[0]>` as returned **with the auth header** and redirects disabled → MP4 bytes. Both `polling_url` and `unsigned_urls` point at the job's regional host (`https://openrouter.ai`, `https://eu.openrouter.ai`, or `https://us.openrouter.ai`), so verify each URL matches your configured OpenRouter origin before attaching `Authorization: Bearer`. If you use a signed link from `urls` instead, follow its redirect without sending your API key.

## Pick parameters from the models endpoint, don't guess

`resolution`, `aspect_ratio`, `duration`, and `frame_images[].frame_type` are per-model. Before the first submit for a new model (or whenever the user asks for something specific), fetch the model's capabilities and only send values from the returned sets:

```bash
curl -sS https://openrouter.ai/api/v1/videos/models \
  | jq '.data[] | select(.id == "MODEL_ID")'
```

Fields on each model worth knowing: `supported_resolutions`, `default_resolution` (the tier the model renders and bills at when the request omits both `resolution` and `size`; omitted when not published — also shown as `default` on the `resolution` entry in `output_modalities` `supported_parameters`), `supported_aspect_ratios`, `supported_sizes`, `supported_durations` (often discrete like `[4,6,8]`, not a range), `supported_frame_images` (which `frame_type` values are accepted), `supported_tasks` (`generate` / `edit` / `extend`; `null` = generate only), `supported_qualities` (`low` / `high` rendering tiers, or `null`), `generate_audio` (the default for the request parameter; models with always-on audio report `true` and omit `generate_audio` from `output_modalities` `supported_parameters`) and `seed` (capability bool), `pricing_skus`, and `allowed_passthrough_parameters`. An out-of-set value returns a 400, so validate client-side.

## Full workflow (drop-in)

```bash
#!/usr/bin/env bash
set -euo pipefail

API_ORIGIN="${OPENROUTER_API_ORIGIN:-https://openrouter.ai}"
case "$API_ORIGIN" in
  https://openrouter.ai|https://eu.openrouter.ai|https://us.openrouter.ai) ;;
  *) echo "Invalid OpenRouter API origin: $API_ORIGIN" >&2; exit 1 ;;
esac

PROMPT="a golden retriever playing fetch on a sunny beach"
MODEL="google/veo-3.1"
OUTPUT="video-$(date +%Y%m%d-%H%M%S).mp4"

# Build payload — extend with resolution/aspect_ratio/duration/etc. as needed.
payload=$(jq -n --arg model "$MODEL" --arg prompt "$PROMPT" \
  '{model: $model, prompt: $prompt}')

submit=$(curl -fsS -X POST "$API_ORIGIN/api/v1/videos" \
  -H "Authorization: Bearer $OPENROUTER_API_KEY" \
  -H "Content-Type: application/json" \
  -d "$payload")

poll_url=$(echo "$submit" | jq -er '.polling_url')
case "$poll_url" in
  "$API_ORIGIN"/api/v1/videos/*) ;;
  *) echo "Unexpected polling_url origin: $poll_url" >&2; exit 1 ;;
esac
echo "Submitted $(echo "$submit" | jq -r '.id')" >&2

while :; do
  sleep 30
  resp=$(curl -fsS "$poll_url" -H "Authorization: Bearer $OPENROUTER_API_KEY")
  # Avoid the name `status` — zsh treats it as read-only.
  st=$(echo "$resp" | jq -r '.status')
  echo "Status: $st $(echo "$resp" | jq -r '[.status_detail, (.progress | if . then "\(.)%" else empty end)] | map(select(.)) | join(" ")')" >&2
  case "$st" in
    completed) break ;;
    failed|cancelled|expired)
      echo "Generation $st: $(echo "$resp" | jq -r '.error // "unknown"')" >&2
      exit 1 ;;
  esac
done

content_url=$(echo "$resp" | jq -er '.unsigned_urls[0]')
case "$content_url" in
  "$API_ORIGIN"/api/v1/videos/*) ;;
  *) echo "Unexpected content URL origin: $content_url" >&2; exit 1 ;;
esac
curl -fsS "$content_url" \
  -H "Authorization: Bearer $OPENROUTER_API_KEY" \
  --output "$OUTPUT"

echo "$resp" | jq --arg out "$(realpath "$OUTPUT")" \
  '{job_id: .id, generation_id, video_saved: $out, usage}'
```

## Parameters

Required: `model`, `prompt` (a blank or whitespace-only prompt is rejected). Common optional fields:

- `task` (`generate` | `edit` | `extend`) — `edit` transforms and `extend` continues a source clip passed as one `video_url` entry in `input_references` (or `previous_job_id` on models with continuation); `generate` treats video inputs as references. Only models whose `supported_tasks` lists the value accept it (`400` otherwise). Omit it to keep each model's earlier behavior (e.g. Gemini Omni treats a lone `video_url` as the source to edit). With `extend`, `duration` sets the length of the added segment. On xAI, `edit` takes no `duration` (source ≤ 8.7s), `extend` adds 2–10s (default 6) to a 2–15s source, and both reject `resolution`, `aspect_ratio`, `size`, `seed`, `generate_audio` and `frame_images`; Gemini Omni requires `duration` for edit/extend of a `video_url` source and accepts only `extend` (or no `task`) with `previous_job_id`. The older provider options (`task` for Gemini Omni, `reference_task_type` for Alibaba HappyWan) still work; a conflicting top-level `task` returns `400`.
- `duration` (int) — must be one of the model's `supported_durations`. `-1` lets the model choose the length (e.g. following an input video); send it only when `-1` is in `supported_durations` (currently some BytePlus Seedance models).
- `resolution` (string) / `aspect_ratio` (string) / `size` (string, `"WxH"`) — `size` is interchangeable with resolution + aspect_ratio, and is checked against the same `supported_resolutions` / `supported_aspect_ratios` / `supported_sizes` lists (unsupported values return `400`). Omitting both `resolution` and `size` uses the model's `default_resolution`, which can be pricier than the cheapest tier shown as the starting price — pass `resolution` explicitly to control cost; an explicit `size` sets the resolution instead. Omit `aspect_ratio` to use the model default; on models with adaptive aspect ratio (e.g. Seedance) that follows the input image or video.
- `generate_audio` (bool) — filters routing: `true` excludes endpoints that explicitly disable audio, `false` excludes endpoints that always generate audio, and `400` is returned if no otherwise eligible endpoint accepts the requested value. When omitted, endpoints with optional audio use their declared default; if none is declared, audio is off unless the provider applies its own default (xAI does), so send `false` explicitly for a silent video.
- `quality` (`low` | `high`) — speed vs. quality tier; only accepted by models that advertise `supported_qualities`.
- `seed` (int) — only send it if the model's `seed` capability is true; otherwise submit returns `400` instead of silently dropping it. Determinism is not guaranteed for every provider.
- `callback_url` (HTTPS) — webhook instead of polling.
- `frame_images[]` — image-to-video; each entry is `{ type: "image_url", image_url: { url }, frame_type: "first_frame" | "last_frame" }`. Each `frame_type` may appear at most once, and only values in `supported_frame_images` are accepted (`400` otherwise).
- `input_references[]` — reference-to-video (style guidance); same entry shape, no `frame_type`. A reference modality the model doesn't support is rejected with `400`, not ignored. Combining `input_references` with `frame_images` is provider-specific: some models reject it (`400` on submit or a failed job), some use only the frame images, and some use both (e.g. Runway applies references as style guidance alongside the frames).
- `previous_job_id` (string) — ID of a completed video job to edit or extend. The new job runs on the same model and endpoint as the previous one; only models that support continuation accept it. Ownership is checked against your OpenRouter account, not the request's `user`, so if one account serves many end users, verify the signed-in user owns the job before forwarding a client-supplied ID.
- `provider.order` / `provider.only` / `provider.ignore` / `provider.allow_fallbacks` — provider routing preferences (provider slugs). `allow_fallbacks` (default `true`) controls whether routing may pick a provider outside `order` when none of the listed ones is eligible; `false` with `order` returns a routing `404` instead. A job submits to one endpoint and is never retried on a backup provider if submission fails.
- `provider.data_collection` (`allow` default, or `deny`) — `deny` excludes endpoints that train on your data, but not endpoints that retain prompts. `provider.zdr: true` is accepted but no video endpoint currently offers Zero Data Retention, so it fails routing (no job is started).
- `provider.options.<slug>.<key>` — provider passthrough (Google Veo nests keys in `parameters`), see below.

Image `url` can be a public `https://` URL or a local-file data URL: `MIME=image/png; B64=$(base64 < file.png | tr -d '\n'); url="data:${MIME};base64,${B64}"`. Reference and frame URLs on `openrouter.ai` hosts or Cloudflare Tunnel hosts (`*.cfargotunnel.com`) are refused at submit with a `400`; the exception is a 24-hour signed link from `urls` on a completed image, video or speech job (`/api/v1/{images,videos,audio/speech}/media/<token>`, no query string), which you can chain in as a reference. Don't pass `unsigned_urls` — re-host the bytes or send a data URL instead. `bytedance/seedance-2.0` and `bytedance/seedance-2.5` reject reference or frame images and videos of real people; on OpenRouter's BytePlus account, a face generated with `bytedance-seed/seedream-5-5` or `bytedance-seed/seedream-5-0-lite` and sent unmodified as a data URL within 30 days is accepted (`seedream-4.5` and cross-account BYOK images do not qualify).

## Provider passthrough

Provider-specific params are keyed by the slug of the provider the request is routed to; only the matched provider's options are forwarded. Google Veo models are the only video models that nest them in a `parameters` object (`provider.options.<slug>.parameters.<key>`). Every other video model, including other Google video models, takes its keys directly under the slug (`provider.options.<slug>.<key>`); a `parameters` object sent to them is not forwarded, and Runway video upscale rejects any provider options. The allowed keys for a given model are listed (flat) in `allowed_passthrough_parameters` on the models endpoint — but the meaning, value range, and required combinations come from the *upstream provider's* API docs (Google Vertex, Alibaba Dashscope, Kwai, ByteDance Volc Engine, MiniMax, OpenAI, etc.). Read the upstream docs before using an unfamiliar key; casing conventions differ between providers (Google/OpenAI use camelCase, most others use snake_case).

Google Veo example:

```json
{
  "model": "google/veo-3.1",
  "prompt": "a time-lapse of a flower blooming",
  "provider": {
    "options": {
      "google-vertex": {
        "parameters": {
          "personGeneration": "allow",
          "negativePrompt": "blurry, low quality"
        }
      }
    }
  }
}
```

Any other video model, e.g. Seedance 2.0 served by the Seed provider (use the `byteplus` slug when it is routed to BytePlus):

```json
{
  "model": "bytedance/seedance-2.0",
  "prompt": "a time-lapse of a flower blooming",
  "provider": {
    "options": {
      "seed": {
        "watermark": false
      }
    }
  }
}
```

## Errors and billing

- Submit errors (`POST /api/v1/videos`) happen before a job exists, so `4xx` responses are never billed. Notable causes: `400` unsupported parameter value (the message lists supported values) or bad `previous_job_id`; `402` balance/key limit can't cover the estimated cost (holds for your other running jobs count — if `Retry-After` is present, wait and retry); `403` HIPAA workspace (Videos API unavailable), key/guardrail spend limit reached, or prompt flagged by required moderation; `404` no available endpoint (e.g. ZDR filtered all) or `previous_job_id` not found; `409` the `previous_job_id` job isn't completed (wait if still running; failed/cancelled/expired jobs can never be continued); `413` prompt over the moderation budget; `429` honor `Retry-After`.
- A `5xx`/`503` from submit can leave the outcome unknown — the job may have started and can still bill. Don't blindly resubmit (a retry can create a second paid job) unless the message says moderation or the spending hold failed.
- To retry submits safely, send an `Idempotency-Key: <unique-id>` header on `POST /api/v1/videos` (non-HIPAA workspaces only, else `403`). The key is scoped to your organization, workspace, data region, API key and creator (a rotated key starts a new scope). An identical retry within 24 hours of acceptance returns the original `202` receipt (same job ID), not current job status — poll for that. While the first submit is still in progress a retry returns `409` (up to 15 minutes); if its outcome stays unresolved, retries return `503` for the rest of the claim window. Reusing a key with a different valid body returns `422`.
- Accepted jobs place a hold for the estimated cost; billing happens on completion with a usable video (`usage.cost` on the poll response). Failed/cancelled/expired jobs are usually released, but a job whose output the provider blocked in moderation can still be charged.
- Poll every 10–30s and back off on `429`. A `completed` job can briefly report `in_progress` while the result is stored — keep polling until terminal.
- `/content` returns `404` before `completed` (and for failed/cancelled/expired jobs), `400` for an out-of-range `index`, `409` if the provider says the video isn't ready yet (retry shortly), and `410` once the provider has deleted it. After `expires_at`, OpenRouter's stored copy and signed `urls` are gone; `/content` may still serve from the provider until it returns `410` (or a `5xx` for some providers). Download promptly.
- `/content` honors a single `Range: bytes=` header: it usually returns `206 Partial Content` with `Content-Range`, falls back to the full video with `200` when the provider can't serve ranges, and returns `416` (empty body, `Content-Range` gives the total size) when the range starts past the end. Use ranges to resume an interrupted download or to stream into a player.
- Even with `callback_url`, keep a timeout and fallback poll: if webhook delivery exhausts its retries, the job can complete and bill without a callback.

## Webhooks (optional)

Pass `callback_url` (HTTPS) in the submit body. On terminal state, OpenRouter POSTs a `video.generation.{completed,failed,cancelled,expired}` event. Each delivery carries `X-OpenRouter-Idempotency-Key: <job_id>-<status>`. If a signing secret is configured on the workspace, verify `X-OpenRouter-Signature: t=<ts>,v1=<hmac>` — HMAC-SHA256 of `<ts>,<raw_body>` with the secret, reject timestamps older than ~5 minutes.

## References

- [Video generation guide](https://openrouter.ai/docs/guides/overview/multimodal/video-generation)
- [Video API errors and billing](https://openrouter.ai/docs/api_reference/videos#errors)
- [Models page (filter by video output)](https://openrouter.ai/models?output_modalities=video)

Video generation is not ZDR-eligible because the provider must temporarily retain the output for the async download step.
