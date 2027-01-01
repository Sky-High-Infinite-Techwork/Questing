// Settings and Safety share this fixture. Only the caller can acknowledge a change.
import { emergencyContact, usPhone } from "@questing/shared/fields";
import { useRef, useState } from "react";
import { Pressable, type TextInputInstance, View } from "react-native";

import { Text } from "../../../theme/text";
import { useTheme } from "../../../theme/theme";
import { useAnnounce } from "../../../ui/announce";
import { Button } from "../../../ui/button";
import { Field } from "../../../ui/field";
import { SendingLine } from "../../../ui/sending-line";
import { Sheet } from "../../../ui/sheet";
import { SkeletonRows } from "../../../ui/skeleton";
import { Empty, LoadProblem } from "../../../ui/states";
import { StatusLine } from "../../../ui/status-line";

type Contact = ReturnType<typeof emergencyContact.parse>;
export type Change = { emergencyContact: Contact | null };
type Saved = {
  account: string;
  revision: number;
  savedAt: Date;
  confirmed: Contact | null;
  pending?: Change | undefined;
};
type Props = {
  account: string;
  saved?: Saved;
  status: "updating" | "failed" | "noSignal" | null;
  retry: () => void;
  // In-memory fixtures only. A false result leaves the editor open for correction.
  stage: (change: Change) => boolean;
  pick?: () => Pick<Contact, "name" | "phone"> | "denied" | "failed" | null;
};

const relationships = ["Parent", "Partner", "Friend", "Sibling"];

function summary(contact: Contact) {
  return [contact.name, contact.phone, contact.relationship].join(" · ");
}

export function EmergencyContact(props: Props) {
  const { account, saved, status, retry } = props;
  if (!account || !saved || saved.account !== account) {
    if (status === "noSignal") return <Empty title="Connect to load your settings." />;
    if (status === "failed") return <LoadProblem what="your settings" onRetry={retry} />;
    return <SkeletonRows label="Emergency contact" count={1} />;
  }
  return <Row key={JSON.stringify([account, saved.revision])} {...props} saved={saved} />;
}

function Row({ saved, status, stage, pick }: Props & { saved: Saved }) {
  const [open, setOpen] = useState(false);
  const { confirmed, pending } = saved;
  const waiting = confirmed
    ? "Waiting to send. Alerts still go to your saved contact."
    : "Waiting to send. You don’t have a saved contact yet.";
  function close() {
    setOpen(false);
  }
  function edit() {
    setOpen(true);
  }
  return (
    <View style={{ gap: 12 }}>
      <Text kind="heading" accessibilityRole="header">
        Emergency contact
      </Text>
      <StatusLine status={status} savedAt={saved.savedAt} />
      {pending && confirmed && <Text kind="label">Saved contact</Text>}
      <Text>{confirmed ? summary(confirmed) : "Not added yet"}</Text>
      {pending ? (
        <View style={{ gap: 6 }}>
          <SendingLine sending={{ at: "waiting", own: waiting }} />
          <Text weight="bold">
            {pending.emergencyContact ? summary(pending.emergencyContact) : "Remove contact"}
          </Text>
        </View>
      ) : (
        <>
          <Button kind="second" label={confirmed ? "Edit" : "Add"} onPress={edit} />
          <Sheet title="Emergency contact" isOpen={open} onClose={close}>
            {open && <Editor confirmed={confirmed} pick={pick} stage={stage} close={close} />}
          </Sheet>
        </>
      )}
    </View>
  );
}

// Never clip a paste or reinterpret a foreign calling prefix as a local area code.
function validPhone(phone: string) {
  const value = phone.trim();
  return (!value.includes("+") || /^\+1[^+]*$/.test(value)) && usPhone.safeParse(value).success;
}

function phoneProblem(phone: string) {
  if (validPhone(phone)) return undefined;
  // Only an explicit +1 is unambiguously a prefix on an incomplete number.
  const local = phone
    .trim()
    .replace(/^\+1/, "")
    .replace(/[\s().-]/g, "");
  return /^\d{0,9}$/.test(local)
    ? "Enter all 10 digits"
    : "That number doesn’t look right. Check it again.";
}

type EditorProps = Pick<Props, "stage"> & {
  confirmed: Contact | null;
  pick: Props["pick"];
  close: () => void;
};

function Editor({ confirmed, stage, pick, close }: EditorProps) {
  const { colors } = useTheme();
  const [draft, setDraft] = useState(confirmed ?? { name: "", phone: "", relationship: "" });
  const { name, phone, relationship } = draft;
  const [removing, remove] = useState(false);
  const [notice, say] = useState("");
  const [nameError, setNameError] = useState<string>();
  const [phoneError, setPhoneError] = useState<string>();
  const nameInput = useRef<TextInputInstance>(null);
  const mobile = useRef<TextInputInstance>(null);
  const busy = useRef(false);
  useAnnounce(notice);

  function change(fields: Partial<Contact>) {
    setDraft((old) => ({ ...old, ...fields }));
    if (fields.name !== undefined) setNameError(undefined);
    if (fields.phone !== undefined) setPhoneError(undefined);
    say("");
  }

  function submit(contact: Contact | null) {
    if (busy.current) return;
    busy.current = true;
    if (stage({ emergencyContact: contact })) close();
    else {
      busy.current = false;
      say("Couldn’t save this. Try again.");
    }
  }

  function save() {
    const parsed = emergencyContact.safeParse(draft);
    const badName = !emergencyContact.shape.name.safeParse(name).success;
    const numberError = phoneProblem(phone);
    if (badName || numberError) {
      say("");
      if (badName) setNameError(name.trim() ? "Keep this to 100 characters." : "Add a name");
      setPhoneError(numberError);
      (badName ? nameInput : mobile).current?.focus();
    } else if (!parsed.success || !relationships.includes(relationship)) {
      say("Pick how you know them.");
    } else if (
      confirmed &&
      parsed.data.name === confirmed.name &&
      parsed.data.phone === confirmed.phone &&
      relationship === confirmed.relationship
    ) {
      close();
    } else submit(parsed.data);
  }

  function choose() {
    const person = pick?.();
    if (!person) return;
    if (typeof person === "string")
      say("Couldn’t open that contact. Type their name and phone number.");
    else if (!validPhone(person.phone))
      say("No US phone number found. Type one or pick someone else.");
    else change({ name: person.name, phone: person.phone, relationship: "" });
  }

  function confirmRemoval() {
    submit(null);
  }

  function toggleRemoval() {
    remove(!removing);
    say("");
  }

  const problem = !!notice && (
    <Text accessibilityLiveRegion="polite" color="danger">
      {notice}
    </Text>
  );
  if (removing && confirmed)
    return (
      <>
        <Text kind="heading" accessibilityRole="header">
          Remove emergency contact?
        </Text>
        <Text>{summary(confirmed)}</Text>
        {problem}
        <Button kind="danger" label="Remove" onPress={confirmRemoval} />
        <Button kind="plain" label="Cancel" onPress={toggleRemoval} />
      </>
    );

  return (
    <>
      <Text color="muted">
        Only add someone who has agreed to get safety alerts from Questing. We’ll text this person
        if you send a safety alert or share a trip. They can reply STOP at any time.
      </Text>
      {/* Keep unsigned privacy and location details out of the notice. */}
      <Text color="muted">Waiting for sign-off</Text>
      {pick && <Button kind="second" label="Pick from my contacts" onPress={choose} />}
      <Field
        label="Name"
        problem={nameError}
        input={nameInput}
        value={name}
        autoComplete="off"
        autoCapitalize="words"
        placeholder="Who should we text?"
        onChangeText={(next) => {
          change({ name: next });
        }}
      />
      <Field
        label="Mobile number"
        problem={phoneError}
        input={mobile}
        value={phone}
        inputMode="tel"
        autoComplete="off"
        placeholder="(307) 555-0100"
        onChangeText={(next) => {
          change({ phone: next });
        }}
      />
      <Text kind="label">How do you know them?</Text>
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel="How do you know them?"
        style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}
      >
        {relationships.map((label) => {
          const checked = label === relationship;
          return (
            <Pressable
              key={label}
              accessibilityRole="radio"
              accessibilityState={{ checked }}
              onPress={() => {
                change({ relationship: label });
              }}
              style={{
                minHeight: 44,
                justifyContent: "center",
                paddingHorizontal: 14,
                borderRadius: 22,
                backgroundColor: checked ? colors.accentSoft : colors.surface,
                borderWidth: 1,
                borderColor: checked ? colors.accent : colors.line,
              }}
            >
              <Text weight="bold" color={checked ? "accentText" : "ink"}>
                {label}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {problem}
      <Button label="Save contact" onPress={save} />
      {confirmed && <Button kind="plain" label="Remove contact" onPress={toggleRemoval} />}
    </>
  );
}
