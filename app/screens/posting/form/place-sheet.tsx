import { serviceTowns, type ServiceTown } from "@questing/shared/service-area";
import { use, useEffect, useRef, useState } from "react";
import { Linking, Platform, View } from "react-native";

import { AddressLookupContext } from "../../../location/address-lookup";
import { Text } from "../../../theme/text";
import { Button } from "../../../ui/button";
import { Field } from "../../../ui/field";
import { Sheet } from "../../../ui/sheet";
import { findPlace, type Place } from "./place-lookup";

const problems = {
  permission: "Allow location to add a new address, or use a saved place.",
  settings: "We need the spot so workers can find it. Check the address, or allow location.",
  missing: "We couldn't find that address. Use where you are now, if you're at the job.",
  offline: "No signal, so we can't look up that address. Use a saved place, or where you are now.",
  unclear: "We couldn’t get a good fix on where you are. Step outside and try again.",
  empty: "Add the address",
};

interface Props {
  saved: readonly Place[];
  online: boolean;
  onClose: () => void;
  onPick: (place: Place) => void;
}

// Mount a fresh sheet each time Change is tapped. Closing it cancels even a late phone answer.
export function PlaceSheet({ saved, online, onClose, onPick }: Props) {
  const lookup = use(AddressLookupContext);
  const [address, setAddress] = useState("");
  const [town, setTown] = useState<ServiceTown | null>(null);
  const [picking, setPicking] = useState(false);
  const [problem, setProblem] = useState<keyof typeof problems | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef<symbol | null>(null);
  useEffect(
    () => () => {
      pending.current = null;
    },
    [],
  );

  function close() {
    pending.current = null;
    onClose();
  }

  async function save(source: "address" | "here") {
    if (pending.current) return;
    if (!address.trim()) {
      setProblem("empty");
      return;
    }
    if (!town) {
      setPicking(true);
      return;
    }
    if (source === "address" && !online) {
      setProblem("offline");
      return;
    }
    const ticket = Symbol();
    pending.current = ticket;
    setBusy(true);
    setProblem(null);
    const result = await findPlace(address, town, source, lookup);
    if (pending.current !== ticket) return;
    pending.current = null;
    setBusy(false);
    if (typeof result === "string") setProblem(result);
    else onPick(result);
  }

  return (
    <Sheet isOpen title="Where is the job?" onClose={close}>
      <View style={{ gap: 12 }}>
        {saved.slice(0, 3).map((place) => (
          <Button
            key={place.address + " " + place.town}
            kind="second"
            label={place.address + ", " + place.town}
            isBusy={busy}
            onPress={() => {
              onPick(place);
            }}
          />
        ))}
        <Field
          label="Address"
          testID="job-address"
          value={address}
          editable={!busy}
          maxLength={200}
          onChangeText={(value) => {
            setAddress(value);
            setProblem(null);
          }}
        />
        <Button
          kind="second"
          label={town ? town + ", WY" : "Town"}
          isBusy={busy}
          onPress={() => {
            setPicking(!picking);
          }}
        />
        {picking ? (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {serviceTowns.map((name) => (
              <Button
                key={name}
                label={name}
                kind="plain"
                size="small"
                onPress={() => {
                  setTown(name);
                  setPicking(false);
                  setProblem(null);
                }}
              />
            ))}
          </View>
        ) : (
          <>
            {Platform.OS === "android" && (
              <Text>
                {
                  "Your phone needs location turned on to find this address. We only use it for this job's spot."
                }
              </Text>
            )}
            {problem && <Text accessibilityRole="alert">{problems[problem]}</Text>}
            {(problem === "permission" || problem === "settings") && (
              <Button
                kind="second"
                label="Settings"
                onPress={() => {
                  void Linking.openSettings().catch(() => {
                    setProblem("settings");
                  });
                }}
              />
            )}
            <Button
              kind="second"
              label="Use where I am now"
              isBusy={busy}
              onPress={() => {
                void save("here");
              }}
            />
            <Button
              label="Save"
              isBusy={busy}
              onPress={() => {
                void save("address");
              }}
            />
          </>
        )}
      </View>
    </Sheet>
  );
}
