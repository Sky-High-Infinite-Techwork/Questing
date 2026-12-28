// The iPhone app changes one hidden step of React Native, so that fast typing keeps every letter.
// app/modules/keep-typing does nothing when that step is gone. If this fails after an update, prove on
// the simulated iPhone that fast typing still keeps every letter.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const app = fileURLToPath(new URL("../../app/", import.meta.url));
const reactNative = dirname(
  createRequire(join(app, "package.json")).resolve("react-native/package.json"),
);

async function assertHas(path: string, parts: string[]) {
  const code = await readFile(join(reactNative, path), "utf8");
  for (const part of parts) assert.ok(code.includes(part), `React Native no longer has: ${part}`);
}

test("React Native still has the step that keep-typing changes", async () => {
  await assertHas("React/Fabric/Mounting/ComponentViews/TextInput/RCTTextInputComponentView.mm", [
    "- (BOOL)_textOf:(NSAttributedString *)newText equals:(NSAttributedString *)oldText",
    "*_backedTextInputView;",
    "if ([self _textOf:attributedString equals:_backedTextInputView.attributedText]) {",
  ]);
});

test("React Native still calls its hidden mark by the same name", async () => {
  await assertHas(
    "ReactCommon/react/renderer/textlayoutmanager/platform/ios/react/renderer/textlayoutmanager/RCTAttributedTextUtils.h",
    ['RCTAttributedStringEventEmitterKey = @"EventEmitter"'],
  );
});
