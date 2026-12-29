#!/usr/bin/env bash
# Submit, poll, and download an OpenRouter 3D generation job.
set -euo pipefail

API="https://openrouter.ai/api/alpha/3d"

usage() {
  cat <<'EOF'
Usage:
  generate-3d.sh --model ID (--prompt TEXT | --image PATH_OR_URL) [options] [--yes]
  generate-3d.sh --job JOB_ID [--output FILE]

  --model ID           Model from GET /api/alpha/3d/models
  --prompt TEXT        Text-to-3D (use this or --image, not both)
  --image SRC          Image-to-3D: local PNG/JPEG/WebP/GIF, or https:// URL
  --view ROLE=SRC      Extra viewpoint, repeatable (back_view, left_view, right_view, ...)
  --format FMT         output_format, such as glb
  --faces N            face_count
  --pbr                enable_pbr
  --provider-options JSON  provider.options, keyed by provider slug (see references/models.md)
  --output FILE        Default: model-<timestamp>.<format>
  --job JOB_ID         Resume polling and download an existing job (no new charge)
  --yes                Submit. Without it, print the price and exit.
EOF
}

die() { echo "Error: $*" >&2; exit 1; }
need_value() { [ "$#" -ge 2 ] && [ -n "$2" ] || die "$1 needs a value"; }

MODEL="" PROMPT="" IMAGE="" FORMAT="" FACES="" PBR=false OPTIONS="" OUTPUT="" JOB="" YES=false
VIEWS=()
while [ $# -gt 0 ]; do
  case "$1" in
    --model)  need_value "$@"; MODEL=$2; shift 2 ;;
    --prompt) need_value "$@"; PROMPT=$2; shift 2 ;;
    --image)  need_value "$@"; IMAGE=$2; shift 2 ;;
    --view)   need_value "$@"; VIEWS+=("$2"); shift 2 ;;
    --format) need_value "$@"; FORMAT=$2; shift 2 ;;
    --faces)  need_value "$@"; FACES=$2; shift 2 ;;
    --provider-options) need_value "$@"; OPTIONS=$2; shift 2 ;;
    --output) need_value "$@"; OUTPUT=$2; shift 2 ;;
    --job)    need_value "$@"; JOB=$2; shift 2 ;;
    --pbr) PBR=true; shift ;;
    --yes) YES=true; shift ;;
    -h|--help) usage; exit 0 ;;
    *) usage >&2; die "unknown option: $1" ;;
  esac
done

for cmd in curl jq base64; do command -v "$cmd" >/dev/null || die "$cmd is required"; done
[ -n "${OPENROUTER_API_KEY:-}" ] || die "set OPENROUTER_API_KEY (https://openrouter.ai/keys)"

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
# A file, because other users on the machine can read command-line arguments.
(umask 077 && printf 'Authorization: Bearer %s\n' "$OPENROUTER_API_KEY" >"$TMP/auth")
AUTH="@$TMP/auth"

# Check a local image against the model's limits, which come from the model list.
# Only PNG states its size at a fixed offset; the API checks the other formats.
TOTAL_BYTES=0
limit() { jq -r --arg k "$1" '.input_modalities[] | select(.type == "image") | .supported_inputs[$k] | .value? // empty' "$TMP/model.json"; }
check_image_limits() {
  local src=$1 mime=$2 bytes max width height sides
  bytes=$(wc -c <"$src" | tr -d ' ')
  max=$(limit max_content_size_bytes)
  if [ -n "$max" ] && [ "$bytes" -gt "$max" ]; then
    die "$src is $bytes bytes. $MODEL accepts at most $max bytes per image. Shrink it with prepare-image.ts"
  fi
  TOTAL_BYTES=$((TOTAL_BYTES + bytes))
  max=$(limit max_total_content_size_bytes)
  if [ -n "$max" ] && [ "$TOTAL_BYTES" -gt "$max" ]; then
    die "the images add up to more than $max bytes, the most $MODEL accepts in one request"
  fi
  [ "$mime" = image/png ] || return 0
  width=$((16#$(od -An -tx1 -j 16 -N 4 "$src" | tr -d ' \n')))
  height=$((16#$(od -An -tx1 -j 20 -N 4 "$src" | tr -d ' \n')))
  sides=$(jq -r '.input_modalities[] | select(.type == "image") | .supported_inputs.side_length // empty | "\(.min) \(.max)"' "$TMP/model.json")
  [ -n "$sides" ] || return 0
  if [ "$width" -lt "${sides% *}" ] || [ "$height" -lt "${sides% *}" ] || [ "$width" -gt "${sides#* }" ] || [ "$height" -gt "${sides#* }" ]; then
    die "$src is ${width}x$height pixels. $MODEL needs each side between ${sides% *} and ${sides#* } pixels"
  fi
}

# Print the base price and what the options add. Surcharges differ by model and
# the model list does not include them, so the known ones are here. Check them
# against the API guide.
print_quote() {
  local views=false
  [ "${#VIEWS[@]}" -eq 0 ] || views=true
  jq -nr --arg model "$MODEL" --arg kind "$kind" --arg price "$PRICE" --arg format "$FORMAT" --arg faces "$FACES" --arg options "$OPTIONS" --argjson pbr "$PBR" --argjson views "$views" '
    def usd: (. * 10000 | round) as $n
      | ($n % 10000 + 10000 | tostring | .[1:] | sub("0{1,2}$"; "")) as $cents
      | "$\(($n - $n % 10000) / 10000).\($cents)";
    ($price | tonumber) as $base
    | { "tencent/hy-3d-3.1": {pbr: ($base * 0.5), faces: ($base * 0.5), views: ($base * 0.5), stl: ($base * 0.25)},
        "tencent/hy-3d-3.6": {pbr: 0, faces: 0, views: 0.4} }[$model] as $known
    | [ (if $pbr then {name: "PBR", add: $known.pbr} else empty end),
        (if $faces != "" then {name: "custom face count", add: $known.faces} else empty end),
        (if $views then {name: "extra views", add: $known.views} else empty end),
        (if $format == "stl" then {name: "STL output", add: $known.stl} else empty end),
        (if $options != "" then {name: "provider options", add: null} else empty end) ] as $used
    | [$used[] | select(.add == null) | .name] as $unknown
    | "\($model), \($kind)-to-3D",
      "  Base price:      \($base | usd)",
      ($used[] | select(.add != null) | "  \(.name): +\(.add | usd)"),
      (if $unknown == [] then "  Expected charge: \($base + ([$used[].add] | add // 0) | usd)"
       else "  Unknown effect on price: \($unknown | join(", ")). Check the API guide" end),
      "  The final charge is usage.cost in the finished job. It can differ from this quote."'
}

# Write an image source to a file as a URL or data URI. Files, not arguments:
# a base64 image is larger than the command-line length limit.
image_url_file() {
  local src=$1 out=$2 mime
  case "$src" in
    https://*) printf '%s' "$src" >"$out"; return ;;
    http://*) die "image URLs must use https://" ;;
  esac
  [ -f "$src" ] || die "no such image: $src"
  # Detect by content: extensions are often wrong.
  case "$(head -c 12 "$src" | od -An -tx1 | tr -d ' \n')" in
    89504e47*) mime=image/png ;;
    ffd8ff*) mime=image/jpeg ;;
    52494646????????57454250) mime=image/webp ;;
    47494638*) mime=image/gif ;;
    *) die "$src is not a PNG, JPEG, WebP, or GIF" ;;
  esac
  if [ -n "$ACCEPTED" ] && ! grep -qx "$mime" <<<"$ACCEPTED"; then
    die "$MODEL does not accept $mime ($src). Convert it to one of: $(tr '\n' ' ' <<<"$ACCEPTED")"
  fi
  check_image_limits "$src" "$mime"
  { printf 'data:%s;base64,' "$mime"; base64 <"$src" | tr -d '\n'; } >"$out"
}

if [ -z "$JOB" ]; then
  [ -n "$MODEL" ] || { usage >&2; die "--model is required"; }
  if [ -n "$PROMPT" ] && [ -n "$IMAGE" ]; then die "use --prompt or --image, not both"; fi
  [ -n "$PROMPT$IMAGE" ] || die "--prompt or --image is required"
  if [ "${#VIEWS[@]}" -gt 0 ] && [ -z "$IMAGE" ]; then die "--view needs --image"; fi

  curl -fsS "$API/models" -H "$AUTH" >"$TMP/models.json" || die "could not list 3D models"
  jq -e --arg m "$MODEL" '.data[] | select(.id == $m)' "$TMP/models.json" >"$TMP/model.json" ||
    die "$MODEL is not a 3D model. Available: $(jq -r '[.data[].id] | join(", ")' "$TMP/models.json")"

  kind=text; [ -z "$IMAGE" ] || kind=image
  jq -e --arg k "$kind" 'any(.input_modalities[]; .type == $k)' "$TMP/model.json" >/dev/null ||
    die "$MODEL does not accept $kind input"
  ACCEPTED=$(jq -r '.input_modalities[] | select(.type == "image") | .supported_inputs.formats.values[]?' "$TMP/model.json")
  PRICE=$(jq -r --arg k "$kind" 'if $k == "image" then .pricing.image_request // .pricing.request else .pricing.request end' "$TMP/model.json")
  [ -n "$PRICE" ] && [ "$PRICE" != null ] || die "$MODEL lists no $kind price, so nothing can be quoted"
  if $PBR; then
    jq -e '.supported_parameters.enable_pbr != null' "$TMP/model.json" >/dev/null || die "$MODEL does not support --pbr"
  fi
  if [ "${#VIEWS[@]}" -gt 0 ]; then
    jq -e '.supported_parameters.images != null' "$TMP/model.json" >/dev/null || die "$MODEL does not support --view"
  fi
  if [ -n "$FACES" ]; then
    case "$FACES" in *[!0-9]*) die "--faces must be a whole number" ;; esac
    jq -e --argjson n "$FACES" '.supported_parameters.face_count | . != null and $n >= .min and $n <= .max' "$TMP/model.json" >/dev/null ||
      die "--faces must fit $(jq -c '.supported_parameters.face_count' "$TMP/model.json")"
  fi
  if [ -n "$FORMAT" ]; then
    jq -e --arg f "$FORMAT" '.supported_parameters.output_format.values // [] | index($f)' "$TMP/model.json" >/dev/null ||
      die "--format must be one of $(jq -c '.supported_parameters.output_format.values' "$TMP/model.json")"
  fi

  if [ -n "$OPTIONS" ]; then
    jq -e 'type == "object" and all(.[]; type == "object")' >/dev/null 2>&1 <<<"$OPTIONS" ||
      die "--provider-options must be JSON keyed by provider slug, such as '{\"seed\":{\"geometry_quality\":\"low\"}}'"
    jq -e --argjson o "$OPTIONS" '(.allowed_passthrough_parameters // []) as $ok | [$o[] | keys[]] | all(. as $k | $ok | index($k))' "$TMP/model.json" >/dev/null ||
      die "$MODEL accepts these provider options: $(jq -c '.allowed_passthrough_parameters // []' "$TMP/model.json")"
  fi

  jq -n --arg model "$MODEL" --arg prompt "$PROMPT" --arg format "$FORMAT" --arg faces "$FACES" --arg options "$OPTIONS" --argjson pbr "$PBR" '
    {model: $model}
    + (if $prompt != "" then {prompt: $prompt} else {} end)
    + (if $format != "" then {output_format: $format} else {} end)
    + (if $faces != "" then {face_count: ($faces | tonumber)} else {} end)
    + (if $options != "" then {provider: {options: ($options | fromjson)}} else {} end)
    + (if $pbr then {enable_pbr: true} else {} end)' >"$TMP/body.json"
  if [ -n "$IMAGE" ]; then
    image_url_file "$IMAGE" "$TMP/image"
    jq --rawfile u "$TMP/image" '.image_url = $u' "$TMP/body.json" >"$TMP/next" && mv "$TMP/next" "$TMP/body.json"
  fi
  for view in ${VIEWS[@]+"${VIEWS[@]}"}; do
    case "$view" in *=*) ;; *) die "--view must look like back_view=back.png" ;; esac
    image_url_file "${view#*=}" "$TMP/image"
    jq --rawfile u "$TMP/image" --arg r "${view%%=*}" '.images += [{role: $r, url: $u}]' "$TMP/body.json" >"$TMP/next" && mv "$TMP/next" "$TMP/body.json"
  done

  print_quote >&2
  if ! $YES; then echo "Nothing submitted. Add --yes to run it." >&2; exit 0; fi

  code=$(curl -sS -o "$TMP/submit.json" -w '%{http_code}' -X POST "$API" \
    -H "$AUTH" -H "Content-Type: application/json" --data-binary @"$TMP/body.json") ||
    die "the submit request broke off. The job may exist: check https://openrouter.ai/activity before retrying"
  [ "$code" = 202 ] || die "submit returned HTTP $code: $(cat "$TMP/submit.json")"
  JOB=$(jq -r '.id' "$TMP/submit.json")
  echo "Submitted $JOB (resume with --job $JOB)" >&2
fi

last="" fails=0
while :; do
  code=$(curl -sS -o "$TMP/job.json" -w '%{http_code}' "$API/$JOB" -H "$AUTH") || code=000
  case "$code" in 400|401|403|404|410) die "polling $JOB returned HTTP $code: $(cat "$TMP/job.json")" ;; esac
  if [ "$code" = 200 ]; then
    st=$(jq -r '.status' "$TMP/job.json")
    [ "$st" = "$last" ] || { echo "Status: $st" >&2; last=$st; }
    case "$st" in
      completed) break ;;
      failed|expired) die "job $st: $(jq -c '.error // "no details"' "$TMP/job.json")" ;;
    esac
    fails=0
  else
    fails=$((fails + 1))
    [ "$fails" -lt 10 ] || die "polling keeps failing. Resume with --job $JOB"
  fi
  sleep 10
done

content=$(jq -r '.unsigned_urls[0] // empty' "$TMP/job.json")
[ -n "$content" ] || die "job completed, but this key cannot download its file"
size=$(jq -r '.metadata.size_bytes // empty' "$TMP/job.json")

# Meshes run to tens of MB and a dropped connection leaves a truncated file, so
# resume until the size matches. Each try gets a fresh signed URL, fetched
# without the API key.
: >"$TMP/mesh"
type=""
for _ in 1 2 3 4 5 6 7 8; do
  url=$(curl -fsS -o /dev/null -w '%{redirect_url}' -H "$AUTH" "$content") || { sleep 2; continue; }
  if type=$(curl -fsS -C - -o "$TMP/mesh" -w '%{content_type}' "$url") && [ -z "$size" ]; then size=$(wc -c <"$TMP/mesh" | tr -d ' '); fi
  [ "$(wc -c <"$TMP/mesh" | tr -d ' ')" != "$size" ] || break
done
[ -n "$size" ] && [ "$(wc -c <"$TMP/mesh" | tr -d ' ')" = "$size" ] || die "download incomplete. Resume with --job $JOB"
if [ -z "$OUTPUT" ]; then
  # A resumed job does not say which format it was submitted with.
  if [ -z "$FORMAT" ]; then
    case "$(head -c 4 "$TMP/mesh" | tr -d '\0') $type" in
      glTF*) FORMAT=glb ;;
      *stl*) FORMAT=stl ;;
      *model/obj*) FORMAT=obj ;;
      *usdz*) FORMAT=usdz ;;
      *) FORMAT=bin; echo "Could not tell the file format. Rename the file to match the one you requested" >&2 ;;
    esac
  fi
  OUTPUT="model-$(date +%Y%m%d-%H%M%S).$FORMAT"
fi
mv "$TMP/mesh" "$OUTPUT"

jq --arg out "$OUTPUT" '{job_id: .id, model, saved: $out, cost: .usage.cost, metadata, expires_at}' "$TMP/job.json"
