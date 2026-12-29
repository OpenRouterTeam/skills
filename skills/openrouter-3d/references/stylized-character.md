# Photo to stylized character

The 3D API cannot restyle a mesh, so change the style in the image first, then build the model from it. An image design costs cents and a 3D model costs dollars, so the user picks a design **before** you pay for 3D.

## 1. Quote the whole workflow

Get current prices, then tell the user the total and wait for a yes:

| Step | Price on 2026-12-29 |
|---|---|
| Three designs, `black-forest-labs/flux-3-1-image`, 2K, high quality | 3 × $0.045 |
| Background removal, `recraft/remove-background` | $0.01 |
| 3D model, `tencent/hy-3d-3.6` with `--pbr` | $1.30 |
| **Total** | **$1.445** |

```bash
# Image prices. Get the 3D price from generate-3d.sh without --yes.
for m in black-forest-labs/flux-3-1-image recraft/remove-background; do
  curl -sS "https://openrouter.ai/api/v1/images/models/$m/endpoints" | jq -c '.endpoints[].pricing'
done
```

This yes covers three designs and one background removal. Ask again before any redo and before the 3D step.

## 2. Make three designs

Vary one thing between the three, such as proportions or material, so the user has a real choice. Prompt template:

> Turn the [subject] in this photo into a [style, such as vinyl toy or animated film] character. Exaggerate the proportions: a large round head, big eyes, a small body, and short legs. Keep [the markings, colors, and accessories that identify it]. Full body, standing, three-quarter front view, legs clearly separated, nothing cropped. Plain white background, no shadow, no ground, no text.

Name the exaggeration. "Gently stylized" tends to come back looking like the photo, while "large round head and short legs" works.

Use the `openrouter-images` skill if it is installed, or call the API. Send the image from a file, because base64 is too long for a command line:

```bash
# Set the type to match the photo's real format: image/jpeg, image/png, or image/webp
{ printf 'data:image/jpeg;base64,'; base64 <photo.jpg | tr -d '\n'; } >photo.url
jq -n --rawfile url photo.url --arg prompt "$PROMPT" '{
  model: "black-forest-labs/flux-3-1-image", prompt: $prompt,
  resolution: "2K", quality: "high", aspect_ratio: "1:1", output_format: "png",
  input_references: [{type: "image_url", image_url: {url: $url}}]
}' >body.json
curl -sS https://openrouter.ai/api/v1/images -H "Authorization: Bearer $OPENROUTER_API_KEY" \
  -H "Content-Type: application/json" --data-binary @body.json >design-1.json
jq -e '.usage.cost' design-1.json || jq . design-1.json   # prints the error if the request failed
jq -r '.data[0].b64_json' design-1.json | base64 --decode >design-1.png
```

Look at each design for cropped limbs, merged legs, wrong markings, and **parts that are mostly hidden, such as a tail**. The mesh copies mistakes and invents what it cannot see: in our test, a short tail that was barely visible became a long one. A redo is another charge, so offer it to the user and get a yes first.

## 3. Stop and let the user choose

Show all three images and ask which one to build. **Do not pick for them, and do not start the 3D job until they answer.** If they want changes, make a new design first.

## 4. Build the chosen design

1. **Prepare:** `prepare-image.ts design-2.png --model tencent/hy-3d-3.6 --output design-prepared.png --yes`. Look at the result.
2. **Quote:** run `generate-3d.sh` with `--image design-prepared.png --pbr` and no `--yes`. Ask how the model will be used, since the default has about 2 million triangles. For web or games, add `--faces 50000`. Tell the user the expected charge, and get a yes.
3. **Generate:** add `--yes`.
4. **Check:** run `check-mesh.ts` and compare every tile with the chosen design, including the tail and outline.
5. **Preview:** run `preview.ts` and give the user the HTML file and the GLB.

Report what every step cost, added up, and any flaw you saw.
