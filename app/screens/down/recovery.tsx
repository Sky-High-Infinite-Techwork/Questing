import { ScrollView, StyleSheet } from "react-native";

import { Text } from "../../theme/text";
import { Button } from "../../ui/button";

type RecoveryProps =
  | { at: "bad-link"; onMap: () => void; onHome: () => void }
  | { at: "down" | "planned"; onCheck: () => void };

/** Groundwork only. The outage button probes availability without replaying a send. */
export function Recovery(props: RecoveryProps) {
  return (
    <ScrollView contentContainerStyle={styles.page}>
      {/* SIGN-OFF S9: keep this issue's placeholder until the final screen pass. */}
      <Text kind="heading">Waiting for sign-off</Text>
      {props.at === "bad-link" ? (
        <>
          <Button label="Find work near me" onPress={props.onMap} />
          <Button kind="second" label="Go to Home" onPress={props.onHome} />
        </>
      ) : (
        <Button label="Try again" onPress={props.onCheck} />
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flexGrow: 1, justifyContent: "center", gap: 16, padding: 24 },
});
