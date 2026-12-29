// The tools a job needs, and who brings each one.
import type { ToolSource } from "@questing/shared/choices";
import { jobSuggestions } from "@questing/shared/job-suggestions";
import type { JobType } from "@questing/shared/job-types";
import { useRef, useState } from "react";
import {
  AccessibilityInfo,
  Pressable,
  StyleSheet,
  type TextInputInstance,
  View,
} from "react-native";

import { Text } from "../../../theme/text";
import { useTheme } from "../../../theme/theme";
import { Button } from "../../../ui/button";
import { useToast } from "../../../ui/toast";
import { TypedInput } from "../../../ui/typed-input";
import { Icon } from "./icons";
import { findTool, LONGEST_TOOL, MOST_TOOLS, type Tool } from "./options";

const MOST_SUGGESTIONS = 5;

const sources: { source: ToolSource; label: string }[] = [
  { source: "worker_brings", label: "Worker brings" },
  { source: "poster_has", label: "I have it" },
];

interface Props {
  tools: Tool[];
  jobType: JobType;
  onChange: (tools: Tool[]) => void;
}

export function ToolsCard({ tools, jobType, onChange }: Props) {
  const { card, colors } = useTheme();
  const toast = useToast();
  const suggestions = jobSuggestions[jobType].usualTools
    .filter((name) => !findTool(tools, name))
    .slice(0, MOST_SUGGESTIONS);

  /** False when the list is full, so what was typed can stay. */
  function add(name: string): boolean {
    const listed = findTool(tools, name);
    if (listed) {
      toast(`${listed.name} is already on the list`, "heads up");
      return true;
    }
    if (tools.length >= MOST_TOOLS) {
      toast(`You can list up to ${String(MOST_TOOLS)} tools.`, "heads up");
      return false;
    }
    onChange([...tools, { name, source: "worker_brings" }]);
    // The new row is not where a screen reader is, so it is read out.
    AccessibilityInfo.announceForAccessibility(`${name} added`);
    return true;
  }

  return (
    <View style={[card, styles.card]}>
      <View style={styles.words}>
        <Text weight="heavy" color="muted" accessibilityRole="header">
          Tools for the job{tools.length > 0 && ` · ${String(tools.length)}`}
        </Text>
        <Text kind="small" color="muted">
          List what the job needs. Mark the ones you have, and the worker can use yours.
        </Text>
      </View>

      {tools.length === 0 ? (
        <View
          style={[styles.none, { backgroundColor: colors.surfaceSoft, borderColor: colors.line }]}
        >
          <Text kind="small" color="muted">
            No tools listed. Workers will just show up ready.
          </Text>
        </View>
      ) : (
        <View>
          {tools.map((tool, index) => (
            <ToolRow
              key={tool.name}
              tool={tool}
              isFirst={index === 0}
              onPick={(source) => {
                onChange(tools.map((other) => (other === tool ? { ...tool, source } : other)));
              }}
              onRemove={() => {
                onChange(tools.filter((other) => other !== tool));
                AccessibilityInfo.announceForAccessibility(`${tool.name} removed`);
              }}
            />
          ))}
        </View>
      )}

      {suggestions.length > 0 && (
        <View style={styles.suggestions}>
          <View style={styles.common}>
            <Icon name="spark" color={colors.accentText} size={13} />
            <Text kind="small" weight="bold" color="muted" style={styles.commonWords}>
              Common for {jobType}
            </Text>
          </View>
          <View style={styles.chips}>
            {suggestions.map((name) => (
              <Pressable
                key={name}
                accessibilityRole="button"
                accessibilityLabel={`Add ${name}`}
                onPress={() => {
                  add(name);
                }}
                style={({ pressed }) => [
                  styles.chip,
                  { borderColor: colors.line, opacity: pressed ? 0.7 : 1 },
                ]}
              >
                <Icon name="plus" color={colors.accentText} size={13} />
                <Text kind="small" weight="semibold" style={styles.chipWords}>
                  {name}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>
      )}

      <AddTool onAdd={add} />
    </View>
  );
}

interface ToolRowProps {
  tool: Tool;
  isFirst: boolean;
  onPick: (source: ToolSource) => void;
  onRemove: () => void;
}

function ToolRow({ tool: { name, source }, isFirst, onPick, onRemove }: ToolRowProps) {
  const { colors } = useTheme();
  return (
    <View style={[styles.tool, !isFirst && { borderTopWidth: 1, borderColor: colors.line }]}>
      <View style={styles.toolTop}>
        <View style={styles.toolWords}>
          <Text kind="label">{name}</Text>
          <Text kind="small" color="muted">
            {source === "poster_has" ? "Worker can use yours" : "Worker brings their own"}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Remove ${name}`}
          onPress={onRemove}
          style={({ pressed }) => [styles.remove, pressed && styles.pressed]}
        >
          <View style={[styles.removeCircle, { backgroundColor: colors.surfaceSoft }]}>
            <Icon name="remove" color={colors.muted} size={13} />
          </View>
        </Pressable>
      </View>
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel={`Who has this tool, ${name}`}
        style={[styles.sources, { backgroundColor: colors.segment }]}
      >
        {sources.map((choice) => {
          const isPicked = choice.source === source;
          return (
            <Pressable
              key={choice.source}
              accessibilityRole="radio"
              // Every tool has the same two, so each says which tool it is for.
              accessibilityLabel={`${choice.label}, ${name}`}
              accessibilityState={{ checked: isPicked }}
              onPress={() => {
                onPick(choice.source);
              }}
              hitSlop={{ top: 3, bottom: 3 }}
              style={[
                styles.source,
                isPicked && {
                  backgroundColor: colors.surface,
                  boxShadow: `0 1px 3px ${colors.ink}1F`,
                },
              ]}
            >
              <Text
                kind="small"
                weight="bold"
                color={!isPicked ? "muted" : source === "poster_has" ? "accentText" : "ink"}
                style={styles.sourceWords}
              >
                {choice.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function AddTool({ onAdd }: { onAdd: (name: string) => boolean }) {
  const { colors, hasTypeface, textScale } = useTheme();
  const input = useRef<TextInputInstance>(null);
  const [typed, setTyped] = useState("");
  const [isTyping, setIsTyping] = useState(false);
  const name = typed.trim();

  function add() {
    if (name === "") input.current?.focus();
    else if (onAdd(name)) setTyped("");
  }

  return (
    <View style={styles.add}>
      {/* Tapping anywhere on the box starts typing. A screen reader goes to the input itself. */}
      <Pressable
        accessible={false}
        onPress={() => input.current?.focus()}
        style={[
          styles.addBox,
          {
            backgroundColor: colors.surfaceSoft,
            borderColor: isTyping ? colors.accent : colors.line,
          },
        ]}
      >
        <Icon name="tools" color={colors.muted} size={15} />
        <TypedInput
          ref={input}
          accessibilityLabel="Add a tool"
          placeholder="Add a tool"
          placeholderTextColor={colors.muted}
          selectionColor={colors.accent}
          value={typed}
          onChangeText={setTyped}
          maxLength={LONGEST_TOOL}
          returnKeyType="done"
          // The keyboard stays up, so a few tools can go in one after another.
          submitBehavior="submit"
          onSubmitEditing={add}
          onFocus={() => {
            setIsTyping(true);
          }}
          onBlur={() => {
            setIsTyping(false);
          }}
          style={[
            styles.input,
            { color: colors.ink, fontSize: 16 * textScale },
            hasTypeface ? { fontFamily: "NationalPark_500Medium" } : { fontWeight: "500" },
          ]}
        />
      </Pressable>
      <Button label="Add" size="small" isReady={name !== ""} onPress={add} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: { paddingVertical: 14, paddingHorizontal: 16, gap: 10 },
  words: { gap: 3 },
  none: {
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderStyle: "dashed",
  },
  tool: { paddingVertical: 10, gap: 8 },
  toolTop: { flexDirection: "row", alignItems: "center", gap: 4 },
  toolWords: { flex: 1, gap: 1 },
  // Room for a finger around the small circle, without making the row taller.
  remove: {
    width: 44,
    height: 44,
    marginVertical: -4,
    marginRight: -6,
    alignItems: "center",
    justifyContent: "center",
  },
  removeCircle: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  pressed: { opacity: 0.7 },
  sources: { flexDirection: "row", borderRadius: 12, padding: 3 },
  source: {
    flex: 1,
    minHeight: 38,
    borderRadius: 9,
    paddingHorizontal: 6,
    alignItems: "center",
    justifyContent: "center",
  },
  sourceWords: { textAlign: "center" },
  suggestions: { gap: 8 },
  common: { flexDirection: "row", alignItems: "center", gap: 6 },
  commonWords: { flexShrink: 1 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: {
    minHeight: 44,
    paddingLeft: 11,
    paddingRight: 14,
    borderRadius: 22,
    borderWidth: 1,
    borderStyle: "dashed",
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  chipWords: { flexShrink: 1 },
  add: { flexDirection: "row", gap: 8 },
  addBox: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: 14,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  input: { flex: 1, minWidth: 0, padding: 0 },
});
