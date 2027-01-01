// Both apps change one hidden step of React Native, so that no typed letter gets lost. If this fails after an
// update, React Native changed near that step. On the iPhone app/modules/keep-typing then does nothing. Prove on
// both simulated phones that typing still keeps every letter before you change the words below.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import config, { putOurBoxFirst } from "../../app/app.config.ts";

const app = fileURLToPath(new URL("../../app/", import.meta.url));
const reactNative = dirname(
  createRequire(join(app, "package.json")).resolve("react-native/package.json"),
);

async function assertHas(path: string, parts: string[]) {
  const code = await readFile(join(reactNative, path), "utf8");
  for (const part of parts) assert.ok(code.includes(part), `React Native no longer has: ${part}`);
}

test("on the iPhone, React Native still has the step that keep-typing changes", async () => {
  await assertHas("React/Fabric/Mounting/ComponentViews/TextInput/RCTTextInputComponentView.mm", [
    "- (BOOL)_textOf:(NSAttributedString *)newText equals:(NSAttributedString *)oldText",
    "*_backedTextInputView;",
    "if ([self _textOf:attributedString equals:_backedTextInputView.attributedText]) {",
  ]);
});

test("on the iPhone, React Native still calls its hidden mark by the same name", async () => {
  await assertHas(
    "ReactCommon/react/renderer/textlayoutmanager/platform/ios/react/renderer/textlayoutmanager/RCTAttributedTextUtils.h",
    ['RCTAttributedStringEventEmitterKey = @"EventEmitter"'],
  );
});

const android = "ReactAndroid/src/main/java/com/facebook/react";

test("on Android, React Native still writes an empty text into an empty box", async () => {
  await assertHas(`${android}/views/textinput/ReactEditText.kt`, [
    "    if (reactTextUpdate.text.length == 0) {\n      text = null\n",
  ]);
  await assertHas(`${android}/views/textinput/ReactTextInputManager.kt`, [
    "public open class ReactTextInputManager",
    "  override fun updateExtraData(view: ReactEditText, extraData: Any) {",
    "view.maybeSetTextFromState(extraData)",
  ]);
});

test("on Android, React Native still sets up a new box with the steps that keep-typing copied", async () => {
  const path = `${android}/views/textinput/ReactTextInputManager.kt`;
  const code = await readFile(join(reactNative, path), "utf8");
  const [, steps] = /fun createViewInstance\(.*?\{\n(.*?)\n  \}\n/s.exec(code) ?? [];
  assert.equal(
    steps?.replace(/^ *\/\/.*\n/gm, ""),
    `    val editText = ReactEditText(context)
    val inputType = editText.inputType
    editText.inputType = inputType and (InputType.TYPE_TEXT_FLAG_MULTI_LINE.inv())
    editText.returnKeyType = "done"
    editText.layoutParams =
        ViewGroup.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
        )
    return editText`,
  );
});

test("on Android, React Native still takes the first box it finds, and ours goes first", async () => {
  await assertHas(`${android}/runtime/ReactInstance.kt`, [
    `      for (reactPackage in reactPackages) {
        if (reactPackage is ViewManagerOnDemandReactPackage) {
          val viewManager = reactPackage.createViewManager(context, viewManagerName)
          if (viewManager != null) {`,
  ]);
  const before =
    "PackageList(this).packages.apply {\n          // add(MyReactNativePackage())\n        }";
  assert.match(
    putOurBoxFirst(before),
    /packages\.apply \{\n +add\(0, com\.skyhighinfinitetechwork\.questing\.keeptyping\.KeepTypingPackage\(\)\)\n/,
  );
  // The step that puts it there is in every build.
  const { mods } = config as { mods?: { android?: { mainApplication?: unknown } } };
  assert.ok(mods?.android?.mainApplication);
  // A build must not go on without our box, or letters get lost again and nothing says so.
  assert.throws(() => putOurBoxFirst("PackageList(this).packages"), /no longer has one/);
  assert.throws(() => putOurBoxFirst(before + before), /no longer has one/);
});

test("on Android, our box skips only an empty write into an empty box", async () => {
  // No phone run clears a box, so a wider rule here could stop the app from clearing one and nothing would say so.
  const path =
    "modules/keep-typing/android/src/main/java/com/skyhighinfinitetechwork/questing/keeptyping/KeepTypingPackage.kt";
  const code = await readFile(join(app, path), "utf8");
  const [, rule] = /override fun setText\(.*?\{\n(.*?)\n {2}\}\n/s.exec(code) ?? [];
  assert.equal(
    rule,
    `    if (isReactWriting && words.isNullOrEmpty() && text.isNullOrEmpty()) return
    super.setText(words, type)`,
  );
  // That rule is only as narrow as this mark. It must be up for React Native's own write and down for all others.
  assert.match(code, /\n {2}var isReactWriting = false\n/);
  const [, step] = /override fun updateExtraData\(.*?\{\n(.*?)\n {2}\}\n/s.exec(code) ?? [];
  assert.equal(
    step,
    `    val box = view as KeepTypingBox
    box.isReactWriting = true
    try {
      super.updateExtraData(view, extraData)
    } finally {
      box.isReactWriting = false
    }`,
  );
  // Nothing else touches it.
  assert.equal(code.match(/isReactWriting/g)?.length, 4);
});
