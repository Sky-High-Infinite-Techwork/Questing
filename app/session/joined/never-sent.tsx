// Tells someone who was signed out for more than 30 days that things they made never went out. The
// phone keeps only how many, because what they were was deleted with the rest.
import { useState } from "react";

import { Button } from "../../ui/button";
import { Sheet } from "../../ui/sheet";

interface Props {
  count: number;
  /** They closed it, so they know. */
  onRead: () => void;
}

export function NeverSent({ count, onRead }: Props) {
  const [isOpen, setIsOpen] = useState(true);
  const close = () => {
    if (!isOpen) return;
    setIsOpen(false);
    onRead();
  };
  const isOne = count === 1;
  return (
    <Sheet
      isOpen={isOpen}
      onClose={close}
      title={`${String(count)} ${isOne ? "thing" : "things"} never sent, because you were signed out for more than 30 days.`}
      about={isOne ? "It’s gone from this phone." : "They’re gone from this phone."}
    >
      <Button label="Got it" onPress={close} />
    </Sheet>
  );
}
