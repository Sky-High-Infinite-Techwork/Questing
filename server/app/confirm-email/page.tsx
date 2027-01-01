// The page that the link in a confirm email opens. Opening it changes nothing, because mail apps open
// links too. The person's tap confirms the email.
import type { Metadata } from "next";

import { ConfirmEmail } from "./confirm-email.tsx";
import styles from "../page.module.css";

export const metadata: Metadata = {
  title: "Confirm your email · Questing",
  robots: { index: false, follow: false },
};

export default function ConfirmEmailPage() {
  return (
    <main className={styles.page}>
      {/* So a screen reader says what happened after the tap. */}
      <div aria-live="polite">
        <ConfirmEmail />
      </div>
      <noscript>
        <p className={styles.card}>This page needs JavaScript. Turn it on, then reload the page.</p>
      </noscript>
    </main>
  );
}
