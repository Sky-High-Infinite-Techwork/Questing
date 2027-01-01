// What a worker reads about a quest, from its title down to how it is claimed.
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { useFeature } from "../../flags/use-feature";
import { Text } from "../../theme/text";
import { useTheme } from "../../theme/theme";
import { Icon as SharedIcon } from "../../ui/icon";
import { Chip } from "./chip";
import { Icon } from "./icons";
import { places, type Quest } from "./places";
import { Top } from "./top";

interface Props {
  quest: Quest;
  now: Date;
  /** Null when the phone doesn't know, or may not say, where it is. */
  milesAway: number | null;
}

export function Details({ quest, now, milesAway }: Props) {
  const isOpen = quest.status === "open" || quest.status === "private";
  return (
    <View style={styles.details}>
      <Top quest={quest} now={now} milesAway={milesAway} isOpen={isOpen} />
      <Poster quest={quest} />
      <places.Arrival quest={quest} />
      {quest.exactPlace && <Address place={quest.exactPlace} />}
      {isOpen && quest.needsCheck && (
        <Note back="helpSoft">
          This job is inside a home, or caring for a person, so it needs a background check before
          you can apply.
        </Note>
      )}
      {quest.description !== "" && (
        <Card title="What needs doing">
          <Text kind="intro">{quest.description}</Text>
        </Card>
      )}
      {quest.tools.length > 0 && <Tools quest={quest} />}
      {quest.materials !== "none" && <Materials quest={quest} />}
      <Proof quest={quest} />
      {isOpen && (
        <Note back={quest.kind === "help" ? "helpSoft" : "accentSoft"}>{claimWords(quest)}</Note>
      )}
      <places.ReportLine quest={quest} />
    </View>
  );
}

function claimWords({ hiring, kind, posterFirstName }: Quest): string {
  if (hiring.mode === "first_come") {
    const { claimRangeMinutes } = hiring;
    const how =
      claimRangeMinutes === null
        ? "The first person there gets this job."
        : `Within ${String(claimRangeMinutes)} min? Tap I’m here to claim it.`;
    return `First come, first served. GPS checks you’re there. ${how}`;
  }
  return kind === "help"
    ? `Help requests are unpaid. ${posterFirstName} picks who helps. You still earn a rating for your public profile.`
    : `Apply and ${posterFirstName} picks who gets the job. ${posterFirstName} pays when they confirm the work is done.`;
}

function Poster({ quest }: { quest: Quest }) {
  const { card, colors } = useTheme();
  const { posterFirstName: name, posterIdVerified } = quest;
  return (
    <View style={[card, styles.poster]}>
      <View
        accessible
        accessibilityLabel={`Posted by ${name}${posterIdVerified ? ", ID verified" : ""}`}
        style={styles.posterWords}
      >
        <View style={[styles.initial, { backgroundColor: colors.accentSoft }]}>
          <Text kind="heading" color="accentText" maxFontSizeMultiplier={1.4}>
            {Array.from(name)[0]?.toUpperCase()}
          </Text>
        </View>
        <Text kind="label" weight="heavy" style={styles.shrink}>
          {name}
        </Text>
        {posterIdVerified && (
          <View style={[styles.verified, { backgroundColor: colors.good }]}>
            <Icon name="check" color={colors.surface} size={10} />
          </View>
        )}
      </View>
      <places.Message quest={quest} />
    </View>
  );
}

function Address({ place }: { place: NonNullable<Quest["exactPlace"]> }) {
  return (
    <Card title="Address">
      <Text kind="intro" selectable>
        {`${place.address}\n${place.town}, ${place.state}`}
      </Text>
    </Card>
  );
}

function Tools({ quest }: { quest: Quest }) {
  const { card, colors } = useTheme();
  const { posterFirstName: name, tools } = quest;
  return (
    <View style={[card, styles.tools]}>
      <CardTitle>Tools</CardTitle>
      {tools.map((tool, index) => {
        const isLent = tool.source === "poster_has";
        return (
          <View
            key={tool.name}
            style={[styles.tool, index > 0 && { borderTopWidth: 1, borderTopColor: colors.line }]}
          >
            <View style={[styles.toolTile, { backgroundColor: colors.accentSoft }]}>
              <Icon name="tools" color={colors.accentText} size={16} />
            </View>
            <View accessible style={styles.toolWords}>
              <Text kind="label">{tool.name}</Text>
              <Text kind="small" weight="semibold" color="muted">
                {isLent ? `${name} has it · yours to use` : "Bring one"}
              </Text>
            </View>
            {isLent ? (
              <Chip color="accentText" back="accentSoft">
                Provided
              </Chip>
            ) : (
              <places.ToolAnswer quest={quest} tool={tool.name} />
            )}
          </View>
        );
      })}
      <Text kind="small" color="muted" style={[styles.toolsNote, { borderTopColor: colors.line }]}>
        {`Tools are a guide, not a rule. Anything ${name} lends stays on site and goes back where you found it.`}
      </Text>
    </View>
  );
}

function Materials({ quest }: { quest: Quest }) {
  const { materials, posterFirstName: name, workerMaterialsAllowed } = quest;
  return (
    <Card title="Materials">
      <Text kind="intro">
        {materials === "poster_supplies"
          ? `${name} supplies the materials.`
          : `You buy the materials and ${name} pays you back. Keep your receipts.`}
        {workerMaterialsAllowed && ` You can offer to use your own, and ${name} OKs them first.`}
      </Text>
    </Card>
  );
}

function Proof({ quest }: { quest: Quest }) {
  return quest.proof.video ? <ProofWithVideo quest={quest} /> : <ProofCard quest={quest} />;
}

/** Video is switched off for now. Until it is on, a quest can't promise it. */
function ProofWithVideo({ quest }: { quest: Quest }) {
  return <ProofCard quest={quest} hasVideo={useFeature("video")} />;
}

function ProofCard({ quest, hasVideo = false }: { quest: Quest; hasVideo?: boolean }) {
  const { photos, note } = quest.proof;
  if (!photos && !note && !hasVideo) return null;
  return (
    <Card title={`Proof ${quest.posterFirstName} asks for`}>
      <View style={styles.proof}>
        {photos && <ProofPill>Before + after photos</ProofPill>}
        {note && <ProofPill>Written note</ProofPill>}
        {hasVideo && <ProofPill>Video walkthrough</ProofPill>}
      </View>
    </Card>
  );
}

function ProofPill({ children }: { children: string }) {
  return (
    <Chip color="accentText" back="accentSoft" icon="camera">
      {children}
    </Chip>
  );
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  const { card } = useTheme();
  return (
    <View style={[card, styles.card]}>
      <CardTitle>{title}</CardTitle>
      {children}
    </View>
  );
}

function CardTitle({ children }: { children: string }) {
  return (
    <Text kind="button" accessibilityRole="header">
      {children}
    </Text>
  );
}

interface NoteProps {
  back: "helpSoft" | "accentSoft";
  children: ReactNode;
}

function Note({ back, children }: NoteProps) {
  const { colors } = useTheme();
  return (
    <View style={[styles.note, { backgroundColor: colors[back] }]}>
      <View style={[styles.noteTile, { backgroundColor: colors.surface }]}>
        <SharedIcon name="lock" color={colors.accentText} size={16} />
      </View>
      <Text kind="small" style={styles.noteWords}>
        {children}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  details: { paddingHorizontal: 20, gap: 22 },
  shrink: { flexShrink: 1 },
  poster: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 14,
    paddingHorizontal: 16,
  },
  posterWords: { flex: 1, flexDirection: "row", alignItems: "center", gap: 6 },
  initial: {
    width: 44,
    height: 44,
    marginRight: 6,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
  },
  verified: {
    width: 17,
    height: 17,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
  },
  card: { padding: 16, gap: 10 },
  tools: { paddingTop: 16, paddingHorizontal: 16, paddingBottom: 6, gap: 4 },
  tool: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 10 },
  toolTile: {
    width: 36,
    height: 36,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
  },
  toolWords: { flex: 1, gap: 1 },
  toolsNote: { paddingVertical: 10, borderTopWidth: 1 },
  proof: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  note: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 18,
  },
  noteTile: {
    width: 32,
    height: 32,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  noteWords: { flex: 1 },
});
