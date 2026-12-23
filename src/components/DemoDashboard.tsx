"use client";

import { useMemo, useState } from "react";
import { demoHistories, demoRoutine, demoSummary } from "@/lib/demo-data";
import {
  assessExercise,
  buildRoutineCopy,
  proposeChanges,
  type ChangeDecision,
  type ExerciseSet,
} from "@/lib/engine";

type Tab = "prove" | "diff" | "ciclo";

const statusClass: Record<string, string> = {
  Sale: "pill up",
  "Pilota automatico": "pill auto",
  Stallo: "pill stall",
  Calo: "pill down",
  "Dati insufficienti": "pill muted-pill",
};

function formatSets(sets: ExerciseSet[]): string {
  const weights = [...new Set(sets.map((set) => set.weightKg))];
  const reps = sets.map((set) => set.reps).join("/");
  return weights.length === 1
    ? `${weights[0]} kg × ${reps}`
    : sets.map((set) => `${set.weightKg}×${set.reps}`).join(", ");
}

export function DemoDashboard({ oauthStatus }: { oauthStatus?: string }) {
  const [tab, setTab] = useState<Tab>("prove");
  const [decisions, setDecisions] = useState<Record<string, ChangeDecision>>({});
  const assessments = useMemo(() => demoHistories.map(assessExercise), []);
  const changes = useMemo(() => proposeChanges(demoHistories, demoRoutine), []);
  const copy = useMemo(
    () => buildRoutineCopy(demoRoutine, changes, decisions),
    [changes, decisions],
  );
  const approved = changes.filter((change) => decisions[change.id] === "approved");
  const rejected = changes.filter((change) => decisions[change.id] === "rejected");

  return (
    <main className="wrap">
      <header className="top">
        <div className="brand">
          <div className="mark" aria-hidden="true">N</div>
          <div>
            <h1>NextRep</h1>
            <p>Hevy registra. NextRep decide la prossima mossa.</p>
          </div>
        </div>
        <div className="top-actions">
          <span className="badge">Demo · verdetto 21 dic 2026</span>
          <a className="connect" href="/api/hevy/connect">Connect Hevy</a>
        </div>
      </header>

      {oauthStatus === "missing-config" && (
        <div className="notice" role="status">
          OAuth Hevy non ancora configurato in locale. La demo resta completa; aggiungi le variabili in
          <code> .env.local</code> per attivare il collegamento reale.
        </div>
      )}
      {oauthStatus === "connected" && (
        <div className="notice success" role="status">Hevy collegato. Import e analisi reale sono il prossimo step server.</div>
      )}
      {(oauthStatus === "denied" || oauthStatus === "invalid-state" || oauthStatus === "token-error") && (
        <div className="notice warning" role="status">Collegamento Hevy non completato ({oauthStatus}). Nessun dato è stato modificato.</div>
      )}

      <section className="hero">
        <article className="card">
          <div className="eyebrow">Verdetto post-allenamento</div>
          <h2>Seduta in progresso.<br />Due esercizi sono pronti a salire.</h2>
          <p><strong>{demoSummary.title}</strong> · {demoSummary.dateLabel} · confronto con la seduta B dell’11 dicembre.</p>
          <div className="stats">
            <div className="stat"><b>{demoSummary.reps}</b><span>ripetizioni, da {demoSummary.previousReps}</span></div>
            <div className="stat"><b>{demoSummary.volumeKg.toLocaleString("it-IT")} kg</b><span>volume, da {demoSummary.previousVolumeKg.toLocaleString("it-IT")} kg</span></div>
            <div className="stat"><b>{demoSummary.sets}</b><span>serie, invariate</span></div>
            <div className="stat"><b>0</b><span>esercizi in calo</span></div>
          </div>
        </article>
        <aside className="card">
          <div className="eyebrow">Prossima missione</div>
          <div className="mission">
            <p><b>Trasforma uno stallo in progresso.</b></p>
            <p>{demoSummary.mission}</p>
          </div>
          <p className="muted">L’agente propone. Tu approvi. Solo dopo la conferma NextRep crea una routine copia in Hevy.</p>
        </aside>
      </section>

      <nav className="tabs" aria-label="Schermate NextRep">
        <button className={tab === "prove" ? "tab active" : "tab"} onClick={() => setTab("prove")}>1 · Prove</button>
        <button className={tab === "diff" ? "tab active" : "tab"} onClick={() => setTab("diff")}>2 · Diff routine</button>
        <button className={tab === "ciclo" ? "tab active" : "tab"} onClick={() => setTab("ciclo")}>3 · Circuito agente</button>
      </nav>

      {tab === "prove" && (
        <section className="grid" aria-label="Prove per esercizio">
          {assessments.map((assessment) => (
            <article className="exercise" key={assessment.exerciseId}>
              <span className={statusClass[assessment.status]}>{assessment.status}</span>
              <h3>{assessment.name}</h3>
              {assessment.evidence.map((line) => <p className="proof" key={line}>{line}</p>)}
              <div className="bar" aria-label={`Confidenza ${assessment.confidence}%`}>
                <i style={{ width: `${assessment.confidence}%` }} />
              </div>
              <p className="muted">Confidenza {assessment.confidence}%{assessment.readyToProgress ? " · pronto a salire" : ""}</p>
            </article>
          ))}
        </section>
      )}

      {tab === "diff" && (
        <section className="card" aria-label="Diff routine">
          <div className="eyebrow">Prossima seduta B · anteprima modifiche</div>
          <h2>Approva solo ciò che vuoi cambiare</h2>
          <p className="muted">Simulazione locale generata dal motore deterministico. Nessun pulsante chiama Hevy.</p>
          <div className="diff">
            {changes.map((change) => {
              const decision = decisions[change.id] ?? "pending";
              return (
                <article className={decision === "pending" ? "change" : "change done"} key={change.id}>
                  <div>
                    <h3>{change.exerciseName} · {change.priority === "primary" ? "priorità" : "secondaria"}</h3>
                    <p><span className="old">{formatSets(change.before)}</span> → <span className="new">{formatSets(change.after)}</span></p>
                    <p className="proof">{change.rationale}</p>
                    <p className="status">{change.safetyNote} Stato: {decision === "approved" ? "approvata" : decision === "rejected" ? "rifiutata" : "in attesa"}.</p>
                  </div>
                  <div className="actions">
                    <button className="btn approve" onClick={() => setDecisions((current) => ({ ...current, [change.id]: "approved" }))}>Approva</button>
                    <button className="btn reject" onClick={() => setDecisions((current) => ({ ...current, [change.id]: "rejected" }))}>Rifiuta</button>
                  </div>
                </article>
              );
            })}
          </div>
          <div className="summary" aria-live="polite">
            {copy ? (
              <><strong>Anteprima locale:</strong> creerei “{copy.title}” con {approved.map((change) => change.exerciseName).join(", ")}.
              {rejected.length > 0 && <> Rifiutate: {rejected.map((change) => change.exerciseName).join(", ")}.</>} Nessuna scrittura reale su Hevy.</>
            ) : (
              <><strong>Routine copia non ancora creata.</strong> Approva almeno una modifica per vedere l’anteprima finale.</>
            )}
          </div>
        </section>
      )}

      {tab === "ciclo" && (
        <section className="flow" aria-label="Circuito agente">
          {[
            ["01 Osserva", "Webhook Hevy quando salvi un allenamento."],
            ["02 Decide", "Motore deterministico + AI vincolata da limiti sicuri."],
            ["03 Propone", "Prove, confidenza e diff leggibile."],
            ["04 Agisce", "Routine copia solo dopo la tua conferma."],
            ["05 Verifica", "Confronta prescrizione e risultato, poi adatta."],
          ].map(([title, text]) => (
            <div className="step" key={title}><b>{title}</b><p>{text}</p></div>
          ))}
        </section>
      )}

      <p className="foot">
        Demo per Hevy Labs con dati di esempio. Nessuna chiave API, nessun token e nessuna chiamata Hevy dal frontend.{" "}
        <a href="/privacy">Privacy</a>
      </p>
    </main>
  );
}
