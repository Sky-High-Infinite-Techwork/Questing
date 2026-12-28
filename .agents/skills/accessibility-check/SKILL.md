---
name: accessibility-check
description: Use when a Questing PR changes screens, styles, colors or text sizes, during the probe (QA) pass, to catch small text, low contrast and missing labels.
---

# Accessibility check

## Finished result

Each screen the PR touches is readable in light and dark mode, with text big enough, contrast high enough, and labels a screen reader can read.

## Steps

1. List the screens the diff touches: `git diff --name-only origin/main...HEAD -- app`.
2. Open each one on the simulated phone, or from the screenshots in the phone-journeys proof, in light and dark mode.
3. Text size: body text is at least 14, and no label is 10 to 12 (Skyy, Dec 27, 2026: fix all small text). Check `fontSize` in the diff.
4. Contrast: normal text at least 4.5 to 1, large text and icons at least 3 to 1. Watch the gold stars in light mode, which failed before. Use a contrast checker on the two colors from the theme file.
5. Color is not the only signal. A state shown by color also has text or a shape.
6. Every button, field and icon button has an `accessibilityLabel`, and tap areas are at least 44 by 44.
7. Text still fits when the phone's text size is large.

## Pass or fail

Fail on any small text, any contrast under the bar, a control with no label, or a state shown only by color.

## Output

Add to the probe result, one line per finding:

```
- app/<screen>.tsx line <n>: <what fails>, <measured value>, <what must be true>.
```

## Speed

- Check only the screens the PR touches.
- Use the phone-journeys screenshots when they exist, instead of building the app again.
