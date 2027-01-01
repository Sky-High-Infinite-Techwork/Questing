# UI rules

For every screen in the app. The parts are in this folder. Use them before you make your own, so the app looks and feels like one thing.

## The parts

| Part | Use it for |
| --- | --- |
| `Button` | Every button with words. `main` is the one thing to do here, one per screen. `second` is the other choice. `danger` can't be undone. `plain` is a quiet way out. `small` sits beside or under words. `hasTap` gives a light tap in the hand, only for I'm in, Pass, and Confirm and pay |
| `Field` | Every box a person types in. `problem` says what is wrong and what to do |
| `ChoicePill` | One choice out of a few short ones, such as a town. Put them in a `View` with the `radiogroup` role and a name |
| `PickedMark` | Any other choice that is picked, when only its color would change. It sits over the corner, so nothing moves. `ChoicePill` has it already |
| `Sheet` | A question or a short job over the screen. Keep it on the screen and change `isOpen`, so it can slide away |
| `Skeleton`, `Bone`, `SkeletonRows` | A first load. Copy the shape of what is coming |
| `Empty` | A list with nothing in it. Say what will show up, or what to do next |
| `LoadProblem` | A first load that failed, with nothing older to show |
| `StatusLine` | How the last update went, when older things are still on screen. Give it `savedAt` |
| `WaitingLine`, in `app/outbox/` | On a thing that is saved on this phone and hasn't gone out. It draws `SendingLine`, and its buttons work |
| `JobPicture` | The scene for a kind of work. 56 by 56 with corners of 18 on a card, or as wide as the screen at the top of a quest |
| `GlassButton` | A round button with an icon, over a picture, such as Back. `label` is what a screen reader says |
| `useToast` | What just happened. Never for something a person must act on. The screen needs a `ToastProvider` above it |
| `words` | The lines every section says the same way. A screen with its own line in the design uses its own |

To see them all, start the app with `EXPO_PUBLIC_QUESTING_GALLERY=1 npm run app`. The gallery opens in place of the app. A normal build leaves it out. When you add a part or a state, add it there too.

## Colors

- Take them from `useTheme().colors`. The lint refuses a raw color in `app/screens/`.
- `accent` and `primary` are for fills. Words and icons in the accent color use `accentText`.
- `danger`, `good`, `help` and `care` always come with words or an icon. Color alone says nothing to some people.
- A card is `useTheme().card`.

## Words

- All words go through `Text`, with a `kind`. Don't set a font size.
- Never cut words off or fix the height of anything with words in it. Use `minHeight`, and let rows wrap.

## Spacing and sizes

| What | Size |
| --- | --- |
| Side of a screen | 18, or 16 for cards under the sky |
| Between cards | 16 |
| Between things in a card or a sheet | 12 to 14 |
| Inside a card | 16 |
| Corners | card 24, button 18, field 16, small button and line 14, sheet 28 |
| Main button | at least 56 tall |
| Anything a person taps | at least 44 by 44, with `hitSlop` if it looks smaller |

## Movement

- Use `useSpring` or `useReduceMotion` from `app/theme/motion.ts`. With Reduce Motion on, things are there at once.
- Only move `transform` and `opacity`, with the native driver.

## Screen readers

- A title has `accessibilityRole="header"`. A thing that is tapped has a role and a name.
- Words that show up by themselves are read out. The parts do this. For your own, use `useAnnounce` and `accessibilityLiveRegion="polite"` with the same words.
- A picture that only decorates is hidden.

## Don't

- Don't open a sheet from a sheet. Close the first one.
- Don't show a toast while a sheet is open. The sheet covers it.
- Don't turn a button off without saying why. Dim it with `isReady={false}`, and answer the tap or add a `note`.
- Don't show a loading shape over things that are already there. Use `StatusLine`.
- Don't say something failed when it may have gone through.

A pull request that changes a screen has a picture in light and one in dark.
