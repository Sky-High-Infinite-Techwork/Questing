// The codes the test site would have texted, behind a password. It exists only on the test site.
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";

import { inboxPassword } from "../../deploy/test/check-site.ts";
import { db } from "./database.ts";
import { isGoodPass, passCookie } from "./door.ts";
import { readInbox } from "./inbox.ts";
import styles from "../page.module.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Test inbox",
  robots: { index: false, follow: false },
};

const answers: Partial<Record<string, string>> = {
  wrong: "That's not the password. Try again.",
  locked: "Too many wrong tries. Wait 15 minutes, then try again.",
};

export default async function TestInboxPage({
  searchParams,
}: {
  searchParams: Promise<{ answer?: string | string[] }>;
}) {
  const password = inboxPassword(process.env);
  if (!password) notFound();

  const now = new Date();
  const pass = (await cookies()).get(passCookie)?.value;
  const isOpen = isGoodPass(password, pass, now);
  return (
    <main className={styles.page}>
      <h1>Test inbox</h1>
      {isOpen ? <Messages now={now} /> : <Door answer={(await searchParams).answer} />}
    </main>
  );
}

function Door({ answer }: { answer: string | string[] | undefined }) {
  const problem = answers[String(answer)];
  return (
    <form action="/test-inbox/open" method="post" className={styles.card}>
      <label htmlFor="password">Password</label>
      <input
        id="password"
        name="password"
        type="password"
        autoComplete="current-password"
        required
        aria-describedby={problem && "problem"}
      />
      {problem && (
        <p id="problem" role="alert" className={styles.problem}>
          {problem}
        </p>
      )}
      <button type="submit">Open the inbox</button>
    </form>
  );
}

async function Messages({ now }: { now: Date }) {
  const messages = await readInbox(db);
  return (
    <>
      <p className={styles.muted}>Codes from the last hour, newest first.</p>
      {messages.length === 0 && <p className={styles.card}>Nothing yet.</p>}
      <ul>
        {messages.map(({ id, sentTo, words, sentAt }) => (
          <li key={id} className={styles.card}>
            <p className={styles.words}>{words}</p>
            <p className={styles.muted}>
              To {showNumber(sentTo)}, {howLongAgo(sentAt, now)}
            </p>
          </li>
        ))}
      </ul>
      <a href="/test-inbox" className={styles.again}>
        Check again
      </a>
    </>
  );
}

function showNumber(phone: string): string {
  return phone.replace(/^\+1(\d{3})(\d{3})(\d{4})$/, "$1-$2-$3");
}

function howLongAgo(then: Date, now: Date): string {
  const minutes = Math.floor((now.getTime() - then.getTime()) / 60_000);
  if (minutes < 1) return "just now";
  return minutes === 1 ? "1 minute ago" : `${String(minutes)} minutes ago`;
}
