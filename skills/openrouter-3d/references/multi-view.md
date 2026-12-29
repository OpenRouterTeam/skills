# Several views to 3D

Extra views replace guesses about the sides the main image does not show. They only help when every picture shows the **same subject in the same pose**.

## 1. Sort the images

| Role | How to pass it | What it shows |
|---|---|---|
| Front | `--image` | The main view |
| Left | `--view left_view=FILE` | The subject's own left side. Its face points to the left edge of the picture. |
| Back | `--view back_view=FILE` | The back |
| Right | `--view right_view=FILE` | The subject's own right side. Its face points to the right edge of the picture. |

These are the roles for `tencent/hy-3d-3.6`. Other models can differ, so check the [live guide](https://openrouter.ai/api/alpha/3d). You do not need all four.

## 2. Compare them before paying

Look at the images side by side. All of these must match:

- **Pose:** the same leg, arm, head, and tail positions
- **Scale:** the subject fills the same share of each picture
- **Markings:** the same colors, patterns, and accessories, on the correct side
- **Camera:** level with the subject and straight on, not at an angle

**If any view disagrees, leave it out.** If none match, use the single best image and tell the user why. Conflicting views can give doubled or blended features. Casual photos of a live animal or person rarely match, because the subject moves between shots.

## 3. Prepare every view

Run `prepare-image.ts` on each image. Each background removal is a separate charge of about $0.01, so quote the total. Skip it with `--keep-background` if the backgrounds are already plain.

The tool scales each subject to fill the square. A long subject, such as a dog, then comes out smaller from the side than from the front. If the originals already share one scale and have plain backgrounds, use them as they are.

## 4. Quote, generate, and check

```bash
bash <skill-path>/scripts/generate-3d.sh --model tencent/hy-3d-3.6 --image front.png \
  --view left_view=left.png --view back_view=back.png --view right_view=right.png --output model.glb
```

Tell the user the expected charge, then add `--yes` after they agree. Extra views add $0.40 in total on this model, so a photo with views costs $1.70 instead of $1.30.

Run `check-mesh.ts` and compare each tile with the image you sent for that side. Look for doubled features and markings on the wrong side. Then run `preview.ts`.
