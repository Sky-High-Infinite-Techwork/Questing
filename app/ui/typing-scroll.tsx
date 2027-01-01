// A scroll area that keeps the box a person types in above the keyboard. It goes inside a
// KeyboardAvoidingView, which makes it shorter when the keyboard opens.
import { type ReactNode, type RefObject, useRef } from "react";
import {
  ScrollView,
  type ScrollViewInstance,
  type StyleProp,
  StyleSheet,
  TextInput,
  View,
  type ViewInstance,
  type ViewStyle,
} from "react-native";

interface Props {
  /** How the things inside are laid out. */
  style: StyleProp<ViewStyle>;
  /** For a screen that scrolls it by itself. */
  scrollRef?: RefObject<ScrollViewInstance | null>;
  children: ReactNode;
}

export function TypingScroll({ style, scrollRef, children }: Props) {
  const ownRef = useRef<ScrollViewInstance>(null);
  const scroll = scrollRef ?? ownRef;
  const content = useRef<ViewInstance>(null);
  const scrolled = useRef(0);

  /** The keyboard takes the bottom of the screen, so this runs each time it opens. */
  function showTyping(height: number) {
    const box = TextInput.State.currentlyFocusedInput();
    if (!box || !content.current) return;
    box.measureLayout(content.current, (_left, top, _width, boxHeight) => {
      const needed = top + boxHeight + ROOM_UNDER_TYPING - height;
      if (needed > scrolled.current) scroll.current?.scrollTo({ y: needed });
    });
  }

  return (
    <ScrollView
      ref={scroll}
      style={styles.fill}
      keyboardShouldPersistTaps="handled"
      scrollEventThrottle={16}
      onScroll={({ nativeEvent }) => {
        scrolled.current = nativeEvent.contentOffset.y;
      }}
      onLayout={({ nativeEvent }) => {
        showTyping(nativeEvent.layout.height);
      }}
    >
      <View ref={content} style={style}>
        {children}
      </View>
    </ScrollView>
  );
}

/** Enough to see what is under the box too. */
const ROOM_UNDER_TYPING = 80;

const styles = StyleSheet.create({ fill: { flex: 1 } });
