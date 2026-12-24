---
name: openrouter-tts
description: Generate speech audio from text using OpenRouter's text-to-speech API. Use when the user asks to synthesize speech, narrate text, create a voiceover, generate an audiobook clip, read text aloud, convert text to an audio file, or mentions TTS, text-to-speech, or voice synthesis.
---

# OpenRouter Text-to-Speech

Synthesize speech via `POST /api/v1/audio/speech` using `curl`. The endpoint is OpenAI-compatible, so the OpenAI SDKs work by pointing them at `https://openrouter.ai/api/v1`. Requires `OPENROUTER_API_KEY` (get one at https://openrouter.ai/keys). If unset, stop and ask.

## One call, raw bytes back

The response body is the audio bytes — write them to a file with the extension matching `response_format`. It is **not JSON**; error responses are, so only try to parse JSON when the status is non-200.

Two response headers are worth keeping:

- `Content-Type` — `audio/mpeg` for mp3, `audio/wav` for wav, `audio/ogg` for opus, `audio/flac` for flac; for pcm it includes the sample rate and channel count, e.g. `audio/pcm;rate=24000;channels=1`. Parse these parameters if you need to wrap the raw bytes into a WAV container.
- `X-Generation-Id` — the generation ID (format `gen-tts-<timestamp>-<suffix>`), useful for tracking, debugging, and cost lookups.

### Signed URL instead of bytes (`output_delivery: "url"`)

Set `"output_delivery": "url"` (default `stream`) to have OpenRouter store the audio and return JSON instead of bytes: `{"url": "https://openrouter.ai/api/v1/audio/speech/media/...", "expires_at": 1748458800, "media_type": "audio/mpeg"}`. `response_format` still picks the codec. The URL is a bearer link — anyone holding it can download the audio until `expires_at` (Unix seconds, up to 24 hours after storage) — and the stored copy is deleted within the following day. When zero-data-retention applies (account settings, guardrails, `provider.zdr: true`, or a ZDR endpoint) or the request has no workspace, the request silently falls back to streaming raw bytes, so branch on the response `Content-Type` (`application/json` vs `audio/*`) rather than assuming JSON. If OpenRouter cannot store the audio or create the signed URL, audio up to 10 MiB (10,485,760 bytes) is returned as raw bytes instead; larger audio returns a `502` error.

### Word and character timestamps (`timestamp_granularities`)

Set `"timestamp_granularities": ["word"]` (and/or `"character"`) to get the time each word or character is spoken, e.g. for subtitles or text highlighting. Unlike `/api/v1/audio/transcriptions`, `segment` is not accepted here. When set, the response is always `application/json`, sent once the whole clip is generated (not streamed):

```json
{
  "audio": "<base64 audio>",
  "media_type": "audio/mpeg",
  "words": [{ "text": "Hello", "start": 0, "end": 0.42 }],
  "characters": [{ "text": "H", "start": 0, "end": 0.06 }]
}
```

`start` / `end` are seconds from the start of the audio, and only the requested arrays are returned. With `output_delivery: "url"` the JSON is `{url, expires_at, media_type}` plus the same arrays; if a signed URL cannot be issued (ZDR, no workspace, storage failure) it falls back to the inline JSON above, so timings are never dropped. Buffered timed audio is capped at 10 MiB; use `stream_format: "sse"` (below) for longer clips.

Support is per endpoint: the speech models API lists it under `supported_parameters.timestamp_granularities`. If no endpoint returns every requested granularity, the request fails with `404` before any provider call; a provider that returns no timings or unplayable audio yields `502`. Neither is billed.

### Streaming audio and timings over SSE (`stream_format`)

Set `"stream_format": "sse"` (default `audio`) to receive a `text/event-stream` instead of raw bytes or the buffered JSON envelope. The effective audio type is in the `X-Audio-Media-Type` response header. Each SSE `data:` frame is one JSON object discriminated by `type`:

- `{"type":"speech.audio.delta","audio":"<base64>"}` — decode each delta separately, then concatenate the bytes.
- `{"type":"speech.timestamps.delta","words":[...],"characters":[...]}` — only when `timestamp_granularities` is nonempty; same `{text, start, end}` entries as above.
- `{"type":"speech.audio.done","media_type":"audio/mpeg","usage":{"input_characters":42}}` — end of stream.
- `{"type":"error","error":{"message":"..."}}` — mid-stream failure.

SSE has no 10 MiB cap and cannot be combined with `output_delivery: "url"`. Only endpoints listing `sse` in `supported_parameters.stream_format` on the speech models API are routed to. Generated SDKs type the response as binary audio, so call the HTTP endpoint directly and parse the event stream.

### Splitting a clip into tracks (`separate_tracks`)

Some models (e.g. Seed Audio 1.5) can split one existing audio clip into speech, sound-effect and music tracks instead of generating speech. Send `"separate_tracks": true`, exactly one `input_audio` part in `input_references`, no `voice` or `timestamp_granularities`, and `speed` omitted or `1`; `input` describes the split (e.g. `"all speech in one track, background music in one track"`). The response is always JSON:

```json
{ "tracks": [{ "type": "speaker", "description": "all speech", "audio": "<base64>", "media_type": "audio/mpeg" }] }
```

`type` is `speaker`, `sfx`, `bgm`, or `composite`; up to six tracks are returned. With `output_delivery: "url"` each track carries `url` and `expires_at` instead of `audio` (falling back to inline base64 when a signed URL cannot be issued). Audio defaults to `mp3`; output is capped at 10 MiB inline or 32 MiB with URL delivery. Only endpoints listing `separate_tracks` in `supported_parameters` are routed to.

## Async speech jobs (`POST /api/v1/audio/speech/jobs`)

For long or slow generations you don't want to hold a connection open for, submit the same body as `POST /audio/speech` to `/api/v1/audio/speech/jobs`. It returns `202` with `{id, generation_id, polling_url, status: "pending"}`; poll `GET <polling_url>` (an absolute URL on the job's regional host — use it as returned) with your API key until `status` is `completed` or `failed`.

```bash
job=$(curl -sS https://openrouter.ai/api/v1/audio/speech/jobs \
  -H "Authorization: Bearer $OPENROUTER_API_KEY" -H "Content-Type: application/json" \
  -d '{"model":"openai/gpt-4o-mini-tts-2025-12-15","input":"Hello!","voice":"alloy","response_format":"mp3"}')
poll=$(echo "$job" | jq -er .polling_url) || { echo "submit failed: $job" >&2; exit 1; }
until s=$(curl -sS "$poll" -H "Authorization: Bearer $OPENROUTER_API_KEY"); \
  [[ $(echo "$s" | jq -r .status) =~ ^(completed|failed)$ ]]; do sleep 3; done
echo "$s" | jq -er .url | xargs curl -sS -o out.mp3   # signed URL: no API key needed
```

- Completed jobs carry `url` (signed download link, valid until `expires_at` — treat it like a secret), `media_type`, and `usage` (`{cost, input_characters, is_byok}`; `cost` is `null` when unknown). Failed jobs carry `error`.
- Audio is always delivered as a signed URL (`output_delivery` is treated as `url`), so the submit is rejected with `400` when a URL can't be issued: any zero-data-retention setting (`provider.zdr`, account or guardrail ZDR) or no workspace to store the audio. `stream_format: "sse"`, `timestamp_granularities`, and `separate_tracks` are also rejected, as are empty `input` and `speed` outside 0.25–4.
- Jobs still running after 15 minutes are cancelled and fail; results stay readable for 24 hours.
- Management keys and workspace members without generation-content access get status only (no `url`/`expires_at`); downloading needs an authorized inference key or session.

## Drop-in workflow

```bash
#!/usr/bin/env bash
set -euo pipefail

MODEL="openai/gpt-4o-mini-tts-2025-12-15"
VOICE="alloy"
FORMAT="mp3"                          # mp3 or pcm
INPUT="Hello! This is a text-to-speech test."
OUTPUT="speech-$(date +%Y%m%d-%H%M%S).${FORMAT}"
HEADERS=$(mktemp)

payload=$(jq -n --arg model "$MODEL" --arg input "$INPUT" \
               --arg voice "$VOICE" --arg fmt "$FORMAT" \
  '{model: $model, input: $input, voice: $voice, response_format: $fmt}')

http_code=$(curl -sS -X POST https://openrouter.ai/api/v1/audio/speech \
  -H "Authorization: Bearer $OPENROUTER_API_KEY" \
  -H "Content-Type: application/json" \
  -D "$HEADERS" \
  --output "$OUTPUT" \
  -w '%{http_code}' \
  -d "$payload")

if [[ "$http_code" != "200" ]]; then
  echo "TTS failed (HTTP $http_code):" >&2
  cat "$OUTPUT" >&2                   # error body is JSON, not audio
  rm -f "$OUTPUT" "$HEADERS"
  exit 1
fi

gen_id=$(grep -i '^x-generation-id:' "$HEADERS" | awk '{print $2}' | tr -d '\r')
rm -f "$HEADERS"
echo "Saved $(realpath "$OUTPUT") (generation_id=${gen_id:-unknown})"
```

## Discovering TTS models and voices

The speech models endpoint (`GET /api/v1/audio/speech/models`, no auth needed) lists the public speech catalog with the parameters each model accepts. `GET /api/v1/audio/speech/models/{author}/{slug}` reads one model and returns a 404 for a slug that isn't a public speech model. Private models and BYOK-only endpoints are left out, so a model missing here can still be available to your account.

```bash
# Models + their speech parameters
curl -sS "https://openrouter.ai/api/v1/audio/speech/models" \
  | jq '.data[] | {id, name, params: .output_modalities[0].supported_parameters, languages: .output_modalities[0].languages}'

# Just the voices for a specific model
curl -sS "https://openrouter.ai/api/v1/audio/speech/models/elevenlabs/eleven-v3" \
  | jq '.output_modalities[] | select(.type=="speech") | .supported_parameters.voice'
```

Each model's speech `output_modalities` entry carries `supported_parameters`, merged across every endpoint that serves it; the `endpoints` array has each provider's own (possibly narrower) values:

- `voice` — `{ "type": "enum", "values": [...] }` lists published voice IDs (a provider may also accept custom/cloned voices not listed); `{ "type": "unknown" }` means no list is published, so check the provider's docs. The model-level entry is `unknown` whenever any endpoint omits a list, so check `endpoints[]` for per-provider voice lists. Only IDs are published (no tone/gender/accent descriptions) — use the provider's voice catalog for those. Some models reject `voice` entirely (e.g. `qwen/qwen-audio-3.1-tts-next` returns `400` if set; describe the speaker in `input` instead).
- `response_format` — enum of output formats the model can return.
- `speed` — `{ "type": "range", "min", "max" }` when a range is published. Missing doesn't always mean `speed` is ignored.
- `instructions` — present when the model accepts free-text delivery instructions.

Next to `supported_parameters`, the speech entry may also carry `languages`: BCP 47 tags the provider documents (e.g. `["en", "hi", "pt-BR"]`). On the model it's the union across endpoints, and it's missing when any endpoint lists none. It isn't a request field — each model picks the language from the text, the voice, or a provider option.

The `text` entry in `input_modalities` may carry `max_characters`: the provider's confirmed limit on `input` length, summed over turns (e.g. `{"type": "text", "max_characters": 5000}` for Eleven v3). A longer request isn't sent to that provider — OpenRouter tries another provider for the model, or returns `400` when none accepts the length (ElevenLabs is allowed up to 10% over its stated limit). On the model it's the highest endpoint limit, missing when any endpoint publishes none. Missing doesn't mean unlimited: some models limit tokens instead.

To pin a request to providers that support your voice and format, use `provider.only` / `provider.ignore` (see Provider routing); `provider.order` is only a preference.

`/api/v1/models?output_modalities=speech` still includes TTS models in the general catalog (with `supported_voices`), but the speech models endpoint is the canonical source for voices and per-endpoint capabilities.

Voices are provider-namespaced: OpenAI uses short names (`alloy`, `nova`), Voxtral encodes language + persona + emotion (`en_paul_happy`), Kokoro prefixes with language/gender (`af_bella` = American female Bella; `p` = Brazilian Portuguese), Azure MAI-Voice uses `<locale>-<Name>:<Model>` (`pt-BR-Luana:MAI-Voice-2.1`), Deepgram uses `<model>-<name>-<language>` (`aura-2-agathe-fr`).

## Parameters

| Field             | Required | Notes                                                                                                             |
| ----------------- | -------- | ----------------------------------------------------------------------------------------------------------------- |
| `model`           | yes      | TTS model slug (e.g. `openai/gpt-4o-mini-tts-2025-12-15`, `mistralai/voxtral-mini-tts-2603`).                     |
| `input`           | yes      | The text to synthesize.                                                                                           |
| `voice`           | yes      | Voice identifier. Look up the exact set for your model in its `voice` parameter on the speech models endpoint (see the discovery section above). Voices are provider-namespaced — e.g. `alloy` is an OpenAI voice and will not work on Voxtral or Kokoro. |
| `response_format` | no       | `mp3`, `pcm`, `wav`, `opus`, or `flac` (`wav`, `opus`, and `flac` only on models that list them in their speech `supported_parameters.response_format` — e.g. `wav` on Gemini TTS and StepFun, `opus`/`flac` on Inworld TTS-2; others return `400`). Default is `pcm` (or `mp3` when `timestamp_granularities` is nonempty). **Set this explicitly** — the default is usually not what a user wants to save. |
| `output_delivery` | no       | `stream` (default) returns raw audio bytes; `url` returns JSON with a signed 24-hour download `url`, `expires_at`, and `media_type` (falls back to bytes under ZDR). |
| `timestamp_granularities` | no | Opt-in array of `word` and/or `character`. When set, the response is JSON with timing arrays instead of raw bytes — see below. |
| `stream_format` | no | `audio` (default) or `sse` for a `text/event-stream` of base64 audio (and timing) deltas — see above. Not combinable with `output_delivery: "url"`. |
| `separate_tracks` | no | `true` splits the one `input_audio` clip in `input_references` into tracks instead of generating speech — see above. |
| `instructions`    | no       | Free-text delivery instructions (tone, pacing, emotion) for the whole request. Only on models whose speech `supported_parameters` include `instructions` (e.g. OpenAI TTS, StepFun — StepFun caps it at 500 characters, 200 for `stepaudio-2.5-tts`, and returns `400` beyond that). |
| `speed`           | no       | Playback multiplier (e.g. `1.25`). Honored by OpenAI TTS. Other providers may accept and ignore it, or reject unknown fields — check the provider's behavior if it matters. |
| `provider`        | no       | Provider routing preferences and passthrough — see below.                                                         |

### Picking a format

- **`mp3`** (`audio/mpeg`) — compressed, ready to play in any audio app. Default choice for files the user will listen to or share.
- **`pcm`** (`audio/pcm;rate=<rate>;channels=<n>`) — uncompressed raw samples. The response `Content-Type` carries the sample rate and channel count (e.g. `rate=24000;channels=1` for OpenAI TTS), which you'll need if you wrap the bytes into a WAV container. Lower latency for real-time streaming pipelines, but not directly playable on its own. Pick this only when the user explicitly wants raw audio or is piping into a streaming system.
- **`wav`** (`audio/wav`) — uncompressed audio with a WAV header, playable as a file. Only on models whose `response_format` enum includes it (e.g. Gemini TTS, StepFun); check the speech models endpoint first.
- **`opus`** (`audio/ogg`) — Ogg Opus, low bitrate for streaming and storage; save as `.ogg`/`.opus`. **`flac`** (`audio/flac`) — lossless compressed. Both only on models whose `response_format` enum includes them (e.g. Inworld TTS-2 / TTS-2 Flash).

Match the file extension to the format — saving pcm bytes as `.mp3` produces a file no player will open, and this is the most common cause of "empty/corrupted audio" reports.

## Provider routing

`provider` accepts the same routing preferences as chat completions: `order` (provider slugs to try in order), `only` (allowlist), `ignore` (denylist), and `allow_fallbacks` (default `true`; set `false` to fail instead of falling back to providers outside `order`). Data-policy preferences `zdr` and `data_collection` are also accepted.

```json
{
  "model": "openai/gpt-4o-mini-tts-2025-12-15",
  "input": "Welcome to the show.",
  "voice": "alloy",
  "response_format": "mp3",
  "provider": { "only": ["openai"] }
}
```

## Provider-specific options

Provider passthrough goes under `provider.options.<slug>` and is only forwarded when that provider handles the request. The most useful one is OpenAI's `instructions`, which steers tone, accent, pacing, or emotion without retraining:

```json
{
  "model": "openai/gpt-4o-mini-tts-2025-12-15",
  "input": "Welcome to the show.",
  "voice": "alloy",
  "response_format": "mp3",
  "provider": {
    "options": {
      "openai": {
        "instructions": "Speak in a warm, friendly tone with a slow pace."
      }
    }
  }
}
```

For other providers, check each provider's upstream docs for available passthrough keys — naming conventions vary (camelCase for OpenAI/Google, snake_case for most others).

## OpenAI SDK compatibility

Because the endpoint mirrors OpenAI's `/audio/speech`, both OpenAI SDKs work by swapping the base URL. Prefer this when the user is already in a Python/TypeScript project and doesn't want to shell out.

```python
# Python — streaming write to file
import os
from openai import OpenAI

client = OpenAI(base_url="https://openrouter.ai/api/v1",
                api_key=os.environ["OPENROUTER_API_KEY"])

with client.audio.speech.with_streaming_response.create(
    model="openai/gpt-4o-mini-tts-2025-12-15",
    input="The quick brown fox jumps over the lazy dog.",
    voice="nova",
    response_format="mp3",
) as response:
    response.stream_to_file("output.mp3")
```

```typescript
// TypeScript — collect bytes, write once
import OpenAI from "openai";
import fs from "fs";

const client = new OpenAI({
  baseURL: "https://openrouter.ai/api/v1",
  apiKey: process.env.OPENROUTER_API_KEY!,
});

const response = await client.audio.speech.create({
  model: "openai/gpt-4o-mini-tts-2025-12-15",
  input: "The quick brown fox jumps over the lazy dog.",
  voice: "nova",
  response_format: "mp3",
});

await fs.promises.writeFile(
  "output.mp3",
  Buffer.from(await response.arrayBuffer()),
);
```

## Long inputs

TTS models have per-request character limits (usually a few thousand characters; check `input_modalities[].max_characters` on the speech models endpoint) and are priced **per character of input**, so there's no penalty to splitting. For anything long (chapters, articles, scripts):

1. Split the text at sentence or paragraph boundaries — never mid-word.
2. Synthesize each chunk with the same `model` + `voice` so prosody stays consistent.
3. Concatenate the resulting audio files. For mp3, `ffmpeg -i "concat:part1.mp3|part2.mp3" -c copy out.mp3` works for simple cases; for mixed bitrates or tight seams, re-encode via `ffmpeg -f concat -safe 0 -i list.txt output.mp3`.

Splitting also improves time-to-first-audio if you stream chunks to a user as they're generated.

## Troubleshooting

**"Empty" or unplayable audio file** — almost always a format/extension mismatch. Check `Content-Type` in the response headers: `audio/pcm` saved as `.mp3` will not play. Either re-request with `response_format: "mp3"` or save with the matching extension.

**400 with `"Model X does not exist"`** — the slug is wrong. Use the full dated slug from the models endpoint (`openai/gpt-4o-mini-tts-2025-12-15`, not `gpt-4o-mini-tts`).

**400 with a `ZodError`** — a required field is missing or the wrong type. The body looks like `{"success":false,"error":{"name":"ZodError","message":"[...]"}}` — the nested `message` JSON string names the bad path (e.g. `"path":["voice"]`).

**`speed` has no effect** — the provider probably doesn't support it. OpenAI TTS honors it; for other providers, check upstream docs before relying on it.

## References

- [TTS guide](https://openrouter.ai/docs/guides/overview/multimodal/tts)
- [Speech models API](https://openrouter.ai/api/v1/audio/speech/models)
- [Models page — filter to speech output](https://openrouter.ai/models?output_modalities=speech)
