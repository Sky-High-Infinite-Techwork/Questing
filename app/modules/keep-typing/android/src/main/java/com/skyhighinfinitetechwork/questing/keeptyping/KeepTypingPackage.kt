// Keeps typed letters from going missing on Android. The app never calls this. It works by being in the build.
//
// When an empty box opens or is tapped, React Native 0.88 writes its empty text in once more. The words
// stay the same, but Android takes any write as new text. It counts the keyboard's link to the box up by
// one and tells the keyboard. A keyboard that is still starting misses that, keeps the old number, and
// Android then throws away every letter it sends. The box stays empty until the person leaves it and
// comes back (issue 715).
//
// So this skips that one write: nothing, into a box that already holds nothing. Everything else React
// Native does in that step still happens, and any real change of text is still written.
//
// app.config.ts puts this package ahead of React Native's own, which is how its box is used instead.
// tests/phone-build/keep-typing.test.ts fails when a new React Native changes what this counts on.
package com.skyhighinfinitetechwork.questing.keeptyping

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
