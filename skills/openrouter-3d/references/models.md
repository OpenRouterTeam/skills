# Model quirks

Checked on **2026-12-29**. This is an alpha API, so the [live guide](https://openrouter.ai/api/alpha/3d) and `GET /api/alpha/3d/models` win over this file. Get base prices from the model list and surcharges from the guide.

| Model | Input | Formats | Faces |
|---|---|---|---|
| `tencent/hy-3d-3.6` | Text or image, extra views | GLB | 3,000 to 1,500,000 |
| `tencent/hy-3d-3.1` | Text | GLB, STL | 3,000 to 1,500,000 |
| `bytedance-seed/seed3d-3.0` | Image, extra views | GLB, OBJ, STL, USDZ, FBX, USD, 3MF | 10,000 to 3,500,000 |

## Tencent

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
- These settings change the price, up or down.
- `check-mesh.ts` and `preview.ts` read GLB only.
