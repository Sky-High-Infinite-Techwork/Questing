// Help stays on the phone, including the questions, answers and search.
import { useState } from "react";
import { Pressable, View } from "react-native";

import { BuildLine } from "../../../build-info/build-line";
import { Text } from "../../../theme/text";
import { useTheme } from "../../../theme/theme";
import { useAnnounce } from "../../../ui/announce";
import { Button } from "../../../ui/button";
import { Field } from "../../../ui/field";
import { Empty } from "../../../ui/states";

const topics: [string, string][] = [
  ["When do I get paid?", "Check Payouts after the person who posted confirms your work."],
  [
    "What is the fee, and what does it cover?",
    "Check the fee and what you’ll take home before accepting a paid quest. The fee helps cover payments and support.",
  ],
  ["How does my public score work?", "Ratings are anonymous. Your score shows averages."],
  [
    "What if the work isn’t right?",
    "Ask for a fix before confirming. Explain what needs doing in the quest chat.",
  ],
  [
    "How do the safety buttons work?",
    "Look under Safety and SOS for safety tools. In immediate danger, call 911.",
  ],
  [
    "Why do I verify my ID?",
    "You can browse without verification. You need a checked ID to work or post.",
  ],
  ["Can I ask for free help?", "Post a help request without pay."],
  ["Where does Questing work?", "Questing is open in Lincoln County, Wyoming."],
  [
    "How do I cancel a quest?",
    "Open the quest and choose Cancel this quest. Check the details before confirming.",
  ],
  [
    "What happens when I report a problem?",
    "The team reviews the dispute. Keep messages and photos in the quest.",
  ],
  [
    "Can I get a refund after the worker is paid?",
    "Report a problem so the team can review the payment.",
  ],
  [
    "How do I change my card or bank account?",
    "In Settings, use Paying for quests for cards and Payouts for bank details.",
  ],
  [
    "How do I change my phone number?",
    "Open Phone in Settings. You’ll need access to the new number.",
  ],
  [
    "How do I delete my account?",
    "Finish or cancel booked work before using Delete account in Settings.",
  ],
];

type Destination = "Chat with our team" | "Report a problem" | "Call the trust line";

export function SupportLink({
  label,
  open,
}: {
  label: Destination;
  open?: (() => boolean) | undefined;
}) {
  const [failed, setFailed] = useState(false);
  const problem = failed ? "Couldn’t open this. Try again." : undefined;
  useAnnounce(problem);
  function tryOpen() {
    try {
      setFailed(!open?.());
    } catch {
      setFailed(true);
    }
  }
  return (
    <View style={{ gap: 6 }}>
      {open ? (
        <Button label={label} kind="second" onPress={tryOpen} />
      ) : (
        <Text color="muted">{label} · Unavailable</Text>
      )}
      {problem && (
        <Text accessibilityLiveRegion="polite" color="muted">
          {problem}
        </Text>
      )}
      {failed && open && <Button label="Try again" size="small" onPress={tryOpen} />}
    </View>
  );
}

export function Help({
  chat,
  report,
  trust,
}: {
  chat?: (() => boolean) | undefined;
  report?: (() => boolean) | undefined;
  trust?: (() => boolean) | undefined;
}) {
  const { card, colors } = useTheme();
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);
  const query = search.trim().toLowerCase();
  const matches = topics.filter((pair) => pair.some((word) => word.toLowerCase().includes(query)));
  const hint = matches.length ? undefined : `Nothing matches “${search.trim()}”. Try another word.`;
  useAnnounce(hint);
  return (
    <>
      <Field
        label="How can we help?"
        accessibilityLabel="Search help"
        placeholder="Search help"
        value={search}
        onChangeText={(text) => {
          setSearch(text);
          setExpanded(null);
        }}
      />
      {hint ? (
        <View accessibilityLiveRegion="polite">
          <Empty title={hint} />
        </View>
      ) : (
        <View style={[card, { paddingHorizontal: 16 }]}>
          {matches.map(([question, answer], index) => {
            const shown = expanded === question;
            return (
              <View
                key={question}
                style={{ borderTopWidth: index === 0 ? 0 : 1, borderColor: colors.line }}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={question}
                  accessibilityState={{ expanded: shown }}
                  onPress={() => {
                    setExpanded(shown ? null : question);
                  }}
                  style={{
                    flexDirection: "row",
                    minHeight: 52,
                    paddingVertical: 12,
                    alignItems: "center",
                    gap: 12,
                  }}
                >
                  <Text kind="label" style={{ flex: 1 }}>
                    {question}
                  </Text>
                  <Text kind="title" color="accentText">
                    {shown ? "−" : "+"}
                  </Text>
                </Pressable>
                {shown && <Text style={{ paddingBottom: 16 }}>{answer}</Text>}
              </View>
            );
          })}
        </View>
      )}
      <Text kind="heading" accessibilityRole="header">
        Still need help?
      </Text>
      <SupportLink label="Chat with our team" open={chat} />
      <SupportLink label="Report a problem" open={report} />
      <SupportLink label="Call the trust line" open={trust} />
      <BuildLine />
    </>
  );
}
