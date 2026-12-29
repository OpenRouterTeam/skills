# Change a finished model

The 3D API cannot edit a mesh. To change a model, edit the 2D image it was built from, then generate a new model from the edited image. That is a second full-price 3D run, and parts the user liked can come out slightly different. Say so first.

For a small fix to one part, or to keep the rest identical, suggest a 3D editor such as Blender instead.

## 1. Decide what to change

| Problem | Change |
|---|---|
| Shape, color, or style is wrong | Edit the image |
| A part was hidden and the model invented it | Edit the image so the part is clearly visible, or [add a view](multi-view.md) that shows it |
| Too many triangles, or flat materials | Keep the image and change `--faces` or `--pbr` |
| Made from text, with no image | Change the prompt. Expect a different model, not an edited one. |

## 2. Edit the image

Edit the image the 3D model was built from. For a stylized character, that is the chosen design, not the original photo, so the style stays the same. Use the version from before `prepare-image.ts`, if you still have it.

Quote the image edit and get a yes. Then send the request from [stylized-character.md](stylized-character.md#2-make-three-designs) with that image and this prompt:

> Change only the [part] of this [subject]. Make it [exact shape, size, color, and position], fully visible against the white background. Keep everything else exactly the same: face, markings, pose, proportions, camera angle, lighting, and the plain white background.

Describe the result you want, not the flaw. "A short, round nub on top of the rump" works better than "not so long".

**Compare the two images side by side, then show the user.** The part must be clearly visible, and nothing else should have changed. Fix the image until the user approves it, because an image edit costs far less than a 3D run.

## 3. Generate again

1. If you edited the image, run `prepare-image.ts` on it. Otherwise skip this step. Add `--keep-background` if the background is already plain, to skip the paid step.
2. Run `generate-3d.sh` with the **same model and options as before** and a new `--output` name, so the first model is kept. Quote it, get a yes, then add `--yes`.
3. Run `check-mesh.ts` on the new model and compare it with the first model's check image. It reads GLB only, so for another format, ask the user to compare the two files in their own 3D software. Confirm the fix, and look for parts that got worse. The new model can also face a different way or have different proportions. In our test, a tail edit fixed the tail, but the new model came out turned partly sideways. If the direction matters, tell the user that it needs rotating in a 3D editor.
4. Show the user both versions and the total cost, and let them choose.
