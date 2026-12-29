---
name: accessibility-check
description: Use when a Questing PR changes screens, styles, colors or text sizes, during the probe (QA) pass, to catch small text, low contrast and missing labels.
---

# Accessibility check

## Finished result

Each screen the PR touches is readable in light and dark mode, with text big enough, contrast high enough, and labels a screen reader can read.

## Steps

1. List the screens the diff touches: `git diff --name-only origin/main...HEAD -- app`. A change in `app/theme/` or `app/ui/` touches every screen that uses it.
2. Open each one in the running app, or from the screenshots in the phone-journeys proof of this exact head, in light and dark mode.
3. Text size: body text is at least 14, and no label is 12 or smaller. Look at the sizes given to the theme's text and at each `fontSize` in the diff.
4. Contrast: normal text at least 4.5 to 1, large text and icons at least 3 to 1. Work it out from the two colors in `app/theme/`, in light and in dark. Small colored icons, like rating stars in light mode, are the easiest to miss.
5. Color is not the only signal. A state shown by color also has text or a shape.
6. Every button, field and icon button has a label a screen reader can read, and tap areas are at least 44 by 44.
7. Text still fits when the phone's text size is large.

The decisions behind the text and contrast rules are in `01-goals/DECISIONS.md` in Questing-Ops.

## Pass or fail

Fail on any small text, any contrast under the bar, a control with no label, or a state shown only by color. A screen you could not open goes under `Not tested`, never under pass.

## Output

Add to the probe result, one line per finding:

```
- app/<screen>.tsx line <n>: <what fails>, <measured value>, <what must be true>.
```

## Speed

- Check only the screens the PR touches.
- Use the phone-journeys screenshots when they exist for this head, instead of building the app again.
