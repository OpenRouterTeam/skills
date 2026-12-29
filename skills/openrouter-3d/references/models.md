# Model quirks and surcharges

Checked on **2026-12-29**. This is an alpha API, so the [live guide](https://openrouter.ai/api/alpha/3d) and `GET /api/alpha/3d/models` win over this file.

| Model | Input | Base price | Formats | Faces |
|---|---|---|---|---|
| `tencent/hy-3d-3.6` | Text or image, extra views | $1.40 text, $1.30 image | GLB | 3,000 to 1,500,000 |
| `tencent/hy-3d-3.1` | Text | $0.40 | GLB, STL | 3,000 to 1,500,000 |
| `bytedance-seed/seed3d-3.0` | Image, extra views | $0.504 | GLB, OBJ, STL, USDZ, FBX, USD, 3MF | 10,000 to 3,500,000 |

## Tencent

Surcharges depend on the model. They add together, and the model list does not include them:

| Option | `hy-3d-3.6` | `hy-3d-3.1` |
|---|---|---|
| PBR | None | 50% of the base price |
| Custom face count | None | 50% of the base price |
| Extra views | $0.40 in total, however many you send | Not available, text input only |
| STL | Not available | 25% of the base price |

`generate-3d.sh` quotes these amounts. `usage.cost` is always the final charge.

- PBR is off by default. STL cannot carry PBR materials.
- `hy-3d-3.6` accepts PNG and JPEG only, up to 4 MiB each.
- Extra views can be `back_view`, `left_view`, and `right_view`.

## Seed3D

Its own settings go through `--provider-options`, keyed by `seed`:

```bash
bash <skill-path>/scripts/generate-3d.sh --model bytedance-seed/seed3d-3.0 --image photo.png \
  --format stl --faces 20000 --provider-options '{"seed":{"geometry_quality":"low","texture":false}}'
```

- Below 30,000 faces it needs `geometry_quality: "low"`.
- OBJ and STL need `texture: false`. Without it, the request returns a 400.
- STL is limited to 300,000 faces, which is also the default for STL.
- These settings change the price. The command above cost $0.168, below the base price.
- `check-mesh.ts` and `preview.ts` read GLB only.
