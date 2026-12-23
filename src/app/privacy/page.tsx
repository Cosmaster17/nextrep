import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Privacy — NextRep",
  description: "How NextRep handles Hevy data: minimum scopes, no training, no sale, user-approved changes only.",
};

export default function PrivacyPage() {
  return (
    <main className="wrap">
      <header className="top">
        <div className="brand">
          <div className="mark">N</div>
          <div>
            <h1>NextRep</h1>
            <p>Privacy</p>
          </div>
        </div>
        <Link className="badge" href="/">
          ← Back to demo
        </Link>
      </header>

      <section className="card">
        <div className="eyebrow">Last updated 23 December 2026</div>
        <h2>Your training data stays yours.</h2>
        <p className="proof">
          NextRep is a progression agent built for Hevy Labs. It reads your Hevy
          workouts and routines only to classify each exercise — rising, autopilot,
          stalled, declining, or not enough data — and to propose one small,
          evidence-backed change for your next session. Nothing is written back to
          Hevy until you approve it, and approved changes create a copy of your
          routine: your original is never overwritten.
        </p>

        <h3>Current status</h3>
        <p className="proof">
          Hevy OAuth is live for a small number of test accounts during Hevy
          Labs evaluation. Without connecting, the site is a demo with sample
          data and collects no Hevy data. If you connect, the sections below
          describe exactly what is accessed, stored, and how to disconnect or
          delete everything NextRep holds about you.
        </p>

        <h3>What NextRep accesses, and why</h3>
        <p className="proof">
          Only three Hevy scopes, shown to you on Hevy&apos;s consent screen:
        </p>
        <ul className="proof">
          <li>
            <strong>read-workout</strong> — your workout history, to measure
            progression, plateaus and declines per exercise.
          </li>
          <li>
            <strong>read-routine</strong> — your routines, to know what your next
            session currently prescribes.
          </li>
          <li>
            <strong>modify-routine</strong> — used only after your explicit
            approval, to create the updated routine copy.
          </li>
        </ul>
        <p className="proof">
          NextRep does not request permission to create or edit workouts, body
          measurements, or your profile. A webhook from Hevy tells NextRep when
          you save a new workout so the next verdict can be prepared; the webhook
          contains only the workout and user identifiers.
        </p>

        <h3>What NextRep never does</h3>
        <ul className="proof">
          <li>Use your Hevy data to train AI models.</li>
          <li>Sell your data, or share it for advertising.</li>
          <li>Change anything in your Hevy account without your approval.</li>
          <li>Ask for your Hevy password. Access is OAuth-only, granted and revocable in Hevy.</li>
        </ul>

        <h3>Storage and security</h3>
        <p className="proof">
          OAuth tokens are handled server-side only and stored encrypted
          (AES-256-GCM) in a Postgres database with row-level security and no
          public access policies; the client secret and database key never
          reach your browser. Stored data is limited to your Hevy username,
          encrypted tokens, workout snapshots, exercise classifications,
          approved-change prescriptions, webhook event identifiers and an
          audit log. Analysis is computed by a deterministic engine, and any
          AI explanation works from those computed numbers within fixed
          safety limits. Logs exclude tokens and secrets.
        </p>

        <h3>Disconnecting and deletion</h3>
        <p className="proof">
          In the connected dashboard, under “Account Hevy”, you can choose
          between two actions, each with an explicit confirmation step:
        </p>
        <ul className="proof">
          <li>
            <strong>Disconnect Hevy</strong> — deletes the OAuth tokens NextRep
            stored, marks your account disconnected and closes the session.
            Your NextRep history (verdicts and prescriptions) is kept, and you
            can reconnect later.
          </li>
          <li>
            <strong>Delete my NextRep data</strong> — permanently deletes
            everything NextRep stored about you: tokens, workout snapshots,
            exercise classifications, prescriptions, webhook events and audit
            log, and closes the session.
          </li>
        </ul>
        <p className="proof">
          Neither action touches your Hevy account: workouts and routines on
          Hevy stay exactly as they are. You can also revoke NextRep&apos;s
          access at any time from your Hevy account settings.
        </p>

        <h3>Not medical advice</h3>
        <p className="proof">
          NextRep suggests training-load adjustments based on your logged
          performance. It does not diagnose, treat, or advise on pain or injury.
          Stop and seek professional advice if something hurts.
        </p>
      </section>

      <p className="foot">
        NextRep is an independent Hevy Labs project and is not affiliated with or
        endorsed by Hevy.
      </p>
    </main>
  );
}
