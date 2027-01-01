// The input under every box a person types in. The app never changes the box's text while they type.
//
// When an iPhone is busy, letters wait in line. If the app writes in the box then, to put brackets
// in a phone number for one, the phone lets the waiting letters in during that write, and React
// Native takes no notice of them. They are lost, or the next ones land in the wrong place. So this
// keeps the text in the box and only listens. React Native also writes the same text again by
// itself, and modules/keep-typing stops that.
//
// On Android that same write made a keyboard that was still starting lose every letter. The module
// stops that too.
import { type Ref, useRef, useState } from "react";
import {
  StyleSheet,
  TextInput,
  type TextInputInstance,
  type TextInputProps,
  useWindowDimensions,
} from "react-native";

interface Props extends Omit<TextInputProps, "value" | "defaultValue" | "onChangeText"> {
  ref?: Ref<TextInputInstance>;
  /** What the box should say. */
  value: string;
  onChangeText: (typed: string) => void;
  /** Only the digits count. Brackets, dashes and commas are put in when the person leaves the box. */
  isNumber?: boolean | undefined;
}

const digits = (text: string) => text.replace(/\D/g, "");

export function TypedInput({
  value,
  onChangeText,
  isNumber = false,
  onFocus,
  onBlur,
  style,
  ...rest
}: Props) {
  const { fontScale } = useWindowDimensions();
  const isTyping = useRef(false);
  /** What the person typed, while the app agrees with it. Null when the box says `value`. */
  const [typed, setTyped] = useState<string | null>(null);
  /** The text React Native was last given. It writes in the box when this changes. */
  const [given, setGiven] = useState(value);

  // Text the app didn't take, or changed itself, still has to be put right at once.
  const isKept =
    typed !== null && (typed === value || (isNumber && digits(typed) === digits(value)));
  if (typed !== null && !isKept) setTyped(null);
  if (!isKept && given !== value) setGiven(value);

  // A new look makes React Native write the text it was last given, so it gets what is there now.
  const text = StyleSheet.flatten(style) ?? {};
  const font = [text.fontFamily, text.fontSize, text.fontWeight, text.fontStyle, text.fontVariant];
  const spacing = [text.letterSpacing, text.lineHeight, text.textAlign];
  const look = [text.color, ...font, ...spacing, fontScale].map(String).join();
  const [lastLook, setLastLook] = useState(look);
  if (look !== lastLook) {
    setLastLook(look);
    if (isKept) setGiven(typed);
  }

  return (
    <TextInput
      {...rest}
      {...(isKept ? { defaultValue: given } : { value })}
      style={style}
      onChangeText={(next) => {
        if (isTyping.current) setTyped(next);
        onChangeText(next);
      }}
      onFocus={(event) => {
        isTyping.current = true;
        onFocus?.(event);
      }}
      onBlur={(event) => {
        isTyping.current = false;
        setTyped(null);
        onBlur?.(event);
      }}
    />
  );
}
