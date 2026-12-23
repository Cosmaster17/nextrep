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
        <div className="eyebrow">Last updated 21 December 2026</div>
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
          The public site currently runs a demo with sample data. Hevy OAuth is not
          yet enabled, so connecting an account is not possible yet and no Hevy
          data is being collected through this site today. This page describes
          exactly what will happen when OAuth is switched on, before anyone is
          invited to connect.
        </p>

        <h3>What NextRep will access, and why</h3>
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

        <h3>What NextRep will never do</h3>
        <ul className="proof">
          <li>Use your Hevy data to train AI models.</li>
          <li>Sell your data, or share it for advertising.</li>
          <li>Change anything in your Hevy account without your approval.</li>
          <li>Ask for your Hevy password. Access is OAuth-only, granted and revocable in Hevy.</li>
        </ul>

        <h3>Storage and security</h3>
        <p className="proof">
          OAuth tokens are handled server-side only and stored encrypted; the
          client secret never reaches your browser. Analysis is computed by a
          deterministic engine, and any AI explanation works from those computed
          numbers within fixed safety limits. Logs exclude tokens and secrets.
        </p>

        <h3>Disconnecting and deletion</h3>
        <p className="proof">
          You can revoke NextRep&apos;s access at any time from your Hevy account
          settings. When OAuth launches, NextRep will also provide an in-app
          disconnect that deletes stored tokens and imported data. Until then,
          no account data exists to delete.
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
