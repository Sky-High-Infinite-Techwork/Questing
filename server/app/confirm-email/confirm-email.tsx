"use client";
// The button that confirms an email, and what it says after.
import { useState } from "react";

import styles from "../page.module.css";

type Step = "ready" | "sending" | "confirmed" | "expired" | "failed";

export function ConfirmEmail() {
  const [step, setStep] = useState<Step>("ready");

  const isSending = step === "sending";
  const confirm = () => {
    if (isSending) return;
    setStep("sending");
    void sendToken(window.location.hash.slice(1)).then(setStep);
  };

  if (step === "confirmed") {
    return (
      <>
        <h1>Your email is confirmed</h1>
        <p className={styles.card}>You can close this page and go back to Questing.</p>
      </>
    );
  }
  if (step === "expired") {
    return (
      <>
        <h1>This link no longer works</h1>
        <p className={styles.card}>Go to your email in the Questing app and send a new one.</p>
      </>
    );
  }
  return (
    <>
      <h1>Confirm your email</h1>
      <div className={styles.card}>
        <p>Your receipts and your data will come to this email. You never need it to log in.</p>
        {step === "failed" && (
          <p className={styles.problem}>
            We couldn’t confirm it. Check your connection and try again.
          </p>
        )}
        <button type="button" aria-disabled={isSending} onClick={confirm}>
          {isSending ? "Confirming…" : "Confirm my email"}
        </button>
      </div>
    </>
  );
}

async function sendToken(linkToken: string): Promise<Step> {
  if (!linkToken) return "expired";
  try {
    const response = await fetch("/actions/confirmEmail", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ linkToken }),
      signal: AbortSignal.timeout(20_000),
    });
    const answer = (await response.json()) as { ok: boolean; code?: string };
    if (answer.ok) return "confirmed";
    return answer.code === "link_expired" || answer.code === "bad_input" ? "expired" : "failed";
  } catch {
    return "failed";
  }
}
