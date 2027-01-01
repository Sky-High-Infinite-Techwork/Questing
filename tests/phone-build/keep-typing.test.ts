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
  // Every build takes that step.
  const { mods } = config as {
    mods?: { android?: { mainApplication?: (app: object) => Promise<{ modResults: unknown }> } };
  };
  const built = await mods?.android?.mainApplication?.({
    modRequest: {},
    modResults: { contents: before },
  });
  assert.deepEqual(built?.modResults, { contents: putOurBoxFirst(before) });
  // A build must not go on without our box, or letters get lost again and nothing says so.
  assert.throws(() => putOurBoxFirst("PackageList(this).packages"), /no longer has one/);
  assert.throws(() => putOurBoxFirst(before + before), /no longer has one/);
});

// The whole file below its first words, because nearly every line can turn the fix off or make it wider. No other
// check would say so: no phone run holds the keyboard back, and none clears a box. So prove a change on a phone,
// with the keyboard held back while the box opens (issue 715), before you change it here too.
const ourBox = `package com.skyhighinfinitetechwork.questing.keeptyping

import android.content.Context
import android.text.InputType
import android.view.ViewGroup
import android.widget.TextView
import com.facebook.react.ReactPackage
import com.facebook.react.ViewManagerOnDemandReactPackage
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.ViewManager
import com.facebook.react.views.textinput.ReactEditText
import com.facebook.react.views.textinput.ReactTextInputManager

class KeepTypingPackage : ReactPackage, ViewManagerOnDemandReactPackage {
  override fun createViewManagers(
      reactContext: ReactApplicationContext
  ): List<ViewManager<in Nothing, in Nothing>> = listOf(KeepTypingInputManager())

  override fun getViewManagerNames(reactContext: ReactApplicationContext): Collection<String> =
      listOf(ReactTextInputManager.REACT_CLASS)

  override fun createViewManager(
      reactContext: ReactApplicationContext,
      viewManagerName: String,
  ): ViewManager<in Nothing, in Nothing>? =
      if (viewManagerName == ReactTextInputManager.REACT_CLASS) KeepTypingInputManager() else null
}

private class KeepTypingInputManager : ReactTextInputManager() {
  /** The same steps as React Native's own, with the box below in place of its box. */
  override fun createViewInstance(context: ThemedReactContext): ReactEditText {
    val box = KeepTypingBox(context)
    box.inputType = box.inputType and InputType.TYPE_TEXT_FLAG_MULTI_LINE.inv()
    box.returnKeyType = "done"
    box.layoutParams =
        ViewGroup.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
        )
    return box
  }

  override fun updateExtraData(view: ReactEditText, extraData: Any) {
    val box = view as KeepTypingBox
    box.isReactWriting = true
    try {
      super.updateExtraData(view, extraData)
    } finally {
      box.isReactWriting = false
    }
  }
}

private class KeepTypingBox(context: Context) : ReactEditText(context) {
  /** Only then is a write skipped. Android's own writes also change how a box looks, like a hidden password. */
  var isReactWriting = false

  override fun setText(words: CharSequence?, type: TextView.BufferType?) {
    if (isReactWriting && words.isNullOrEmpty() && text.isNullOrEmpty()) return
    super.setText(words, type)
  }
}
`;

test("on Android, our box is exactly the one that was proven on a phone", async () => {
  const path =
    "modules/keep-typing/android/src/main/java/com/skyhighinfinitetechwork/questing/keeptyping/KeepTypingPackage.kt";
  const code = await readFile(join(app, path), "utf8");
  assert.equal(code.slice(code.indexOf("\npackage ") + 1), ourBox);
});
