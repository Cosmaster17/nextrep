"use client";

import { useEffect, useMemo, useState } from "react";
import { demoHistories, demoRoutine, demoSummary } from "@/lib/demo-data";
import {
  assessExercise,
  buildRoutineCopy,
  proposeChanges,
  type ChangeDecision,
  type ExerciseAssessment,
  type ExerciseSet,
  type Routine,
  type RoutineChange,
} from "@/lib/engine";
import type { HevyImportResult, ImportSummary } from "@/lib/hevy-import";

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

interface DashboardData {
  mode: "demo" | "real";
  badge: string;
  headline: string;
  subline: string;
  summary: ImportSummary;
  assessments: ExerciseAssessment[];
  routine: Routine | null;
  routineFingerprint?: string;
  changes: RoutineChange[];
  routineSource?: HevyImportResult["routineSource"];
  importedWorkouts?: number;
  importedRoutines?: number;
  username?: string;
}

const demoData: DashboardData = {
  mode: "demo",
  badge: "Demo · verdetto 21 dic 2026",
  headline: "Seduta in progresso.\nDue esercizi sono pronti a salire.",
  subline: `${demoSummary.title} · ${demoSummary.dateLabel} · confronto con la seduta B dell’11 dicembre.`,
  summary: {
    latestTitle: demoSummary.title,
    latestDateLabel: demoSummary.dateLabel,
    reps: demoSummary.reps,
    previousReps: demoSummary.previousReps,
    volumeKg: demoSummary.volumeKg,
    previousVolumeKg: demoSummary.previousVolumeKg,
    sets: demoSummary.sets,
    downCount: 0,
    readyCount: 2,
    mission: demoSummary.mission,
  },
  assessments: demoHistories.map(assessExercise),
  routine: demoRoutine,
  changes: proposeChanges(demoHistories, demoRoutine),
};

function realData(result: HevyImportResult): DashboardData | null {
  if (!result.summary) return null;
  const ready = result.summary.readyCount;
  return {
    mode: "real",
    badge: `Hevy collegato · ${result.importedWorkouts} allenamenti importati`,
    headline:
      ready > 0
        ? `Ultima seduta analizzata.\n${ready} ${ready === 1 ? "esercizio è pronto" : "esercizi sono pronti"} a salire.`
        : "Ultima seduta analizzata.\nNessuna progressione forzata.",
    subline: `${result.summary.latestTitle} · ${result.summary.latestDateLabel}${
      result.summary.previousReps !== null
        ? " · confronto con la precedente seduta omonima"
        : " · prima seduta omonima importata"
    }`,
    summary: result.summary,
    assessments: result.assessments,
    routine: result.routine,
    routineFingerprint: result.routineFingerprint,
    changes: result.changes,
    routineSource: result.routineSource,
    importedWorkouts: result.importedWorkouts,
    importedRoutines: result.importedRoutines,
    username: result.username,
  };
}

type ImportState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "real"; data: DashboardData }
  | { kind: "empty"; importedWorkouts: number }
  | { kind: "expired" }
  | { kind: "error" };

export function DemoDashboard({
  oauthStatus,
  hasSession,
}: {
  oauthStatus?: string;
  hasSession?: boolean;
}) {
  const [state, setState] = useState<ImportState>(
    hasSession || oauthStatus === "connected" ? { kind: "loading" } : { kind: "idle" },
  );
  const [accountNotice, setAccountNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!hasSession && oauthStatus !== "connected") return;
    let cancelled = false;
    fetch("/api/hevy/import", { cache: "no-store" })
      .then(async (response) => {
        const payload = (await response.json().catch(() => null)) as
          | (HevyImportResult & { ok: true })
          | { ok: false; error?: string }
          | null;
        if (cancelled) return;
        if (response.ok && payload?.ok) {
          const data = realData(payload);
          setState(
            data
              ? { kind: "real", data }
              : { kind: "empty", importedWorkouts: payload.importedWorkouts },
          );
        } else if (response.status === 401) {
          setState({ kind: "expired" });
        } else {
          setState({ kind: "error" });
        }
      })
      .catch(() => {
        if (!cancelled) setState({ kind: "error" });
      });
    return () => {
      cancelled = true;
    };
  }, [hasSession, oauthStatus]);

  const data = state.kind === "real" ? state.data : demoData;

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
          <span className="badge">
            {state.kind === "loading" ? "Import Hevy in corso…" : data.badge}
            {data.mode === "real" && data.username ? ` · @${data.username}` : ""}
          </span>
          {data.mode !== "real" && (
            <a className="connect" href="/api/hevy/connect">Connect Hevy</a>
          )}
        </div>
      </header>

      {oauthStatus === "missing-config" && (
        <div className="notice" role="status">
          OAuth Hevy non ancora configurato in locale. La demo resta completa; aggiungi le variabili in
          <code> .env.local</code> per attivare il collegamento reale.
        </div>
      )}
      {state.kind === "loading" && (
        <div className="notice" role="status">
          Hevy collegato: sto importando allenamenti e routine per il verdetto reale…
        </div>
      )}
      {state.kind === "real" && (
        <div className="notice success" role="status">
          Dati reali importati da Hevy: {data.importedWorkouts} allenamenti, {data.importedRoutines}{" "}
          routine. Nessuna scrittura su Hevy finché non approvi le modifiche e confermi la creazione della copia.
        </div>
      )}
      {state.kind === "empty" && (
        <div className="notice warning" role="status">
          Hevy collegato, ma nessun allenamento importabile trovato ({state.importedWorkouts}{" "}
          importati). Salva una seduta su Hevy e ricarica: sotto vedi la demo.
        </div>
      )}
      {state.kind === "expired" && (
        <div className="notice warning" role="status">
          Sessione Hevy scaduta o non valida. Ricollega Hevy per vedere il verdetto reale; sotto
          resta la demo.
        </div>
      )}
      {state.kind === "error" && (
        <div className="notice warning" role="status">
          Import Hevy non riuscito in questo momento. Nessun dato è stato modificato; sotto resta la
          demo, riprova ricaricando la pagina.
        </div>
      )}
      {accountNotice && (
        <div className="notice success" role="status">{accountNotice}</div>
      )}
      {(oauthStatus === "denied" || oauthStatus === "invalid-state" || oauthStatus === "token-error") && (
        <div className="notice warning" role="status">Collegamento Hevy non completato ({oauthStatus}). Nessun dato è stato modificato.</div>
      )}

      <DashboardView data={data} />

      <AccountActions
        enabled={state.kind === "real" || state.kind === "empty"}
        onDone={(mode, persisted) => {
          setState({ kind: "idle" });
          setAccountNotice(
            mode === "delete"
              ? persisted
                ? "Dati NextRep cancellati e Hevy disconnesso. Allenamenti e routine su Hevy sono intatti; sotto vedi la demo."
                : "Sessione chiusa. Nessun database configurato, quindi non c'erano dati NextRep salvati da cancellare; sotto vedi la demo."
              : persisted
                ? "Hevy disconnesso: token salvati rimossi, storico NextRep conservato. Allenamenti e routine su Hevy sono intatti; sotto vedi la demo."
                : "Sessione chiusa. Nessun database configurato, quindi nessun token era salvato lato server; sotto vedi la demo.",
          );
        }}
      />

      <p className="foot">
        {data.mode === "real"
          ? "Verdetto calcolato dal motore deterministico sui tuoi dati Hevy importati. Token solo lato server, nessuna chiamata Hevy dal frontend e nessuna scrittura senza approvazione. "
          : "Demo per Hevy Labs con dati di esempio. Nessuna chiave API, nessun token e nessuna chiamata Hevy dal frontend. "}
        <a href="/privacy">Privacy</a>
      </p>
    </main>
  );
}

function DashboardView({ data }: { data: DashboardData }) {
  const [tab, setTab] = useState<Tab>("prove");
  const [decisions, setDecisions] = useState<Record<string, ChangeDecision>>({});
  const { summary, assessments, routine, changes } = data;
  const copy = useMemo(
    () => (routine ? buildRoutineCopy(routine, changes, decisions) : null),
    [routine, changes, decisions],
  );
  const approved = changes.filter((change) => decisions[change.id] === "approved");
  const rejected = changes.filter((change) => decisions[change.id] === "rejected");
  const [createState, setCreateState] = useState<
    | { kind: "idle" }
    | { kind: "confirming" }
    | { kind: "creating" }
    | { kind: "success"; title: string; verified: boolean; alreadyExists: boolean }
    | { kind: "error"; message: string }
  >({ kind: "idle" });

  const decide = (changeId: string, decision: ChangeDecision) => {
    setDecisions((current) => ({ ...current, [changeId]: decision }));
    setCreateState({ kind: "idle" });
  };

  const createCopy = async () => {
    if (!routine || data.mode !== "real" || approved.length === 0) return;
    setCreateState({ kind: "creating" });
    try {
      const response = await fetch("/api/hevy/routine-copy", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          routineId: routine.id,
          routineFingerprint: data.routineFingerprint,
          approvedChangeIds: approved.map((change) => change.id),
        }),
      });
      const payload = (await response.json().catch(() => null)) as
        | { ok: true; title: string; verified: boolean; alreadyExists: boolean }
        | { ok: false; error?: string }
        | null;
      if (response.ok && payload?.ok) {
        setCreateState({
          kind: "success",
          title: payload.title,
          verified: payload.verified,
          alreadyExists: payload.alreadyExists,
        });
      } else {
        const messages: Record<string, string> = {
          "diff-changed":
            "La routine o il diff sono cambiati da quando li hai visti: nessuna scrittura fatta. Ricarica la pagina e approva il nuovo diff.",
          "hevy-forbidden":
            "Hevy ha rifiutato la creazione (403): potresti aver raggiunto il limite di routine del tuo piano. Libera spazio su Hevy e riprova.",
          "session-expired": "Sessione Hevy scaduta: ricollega Hevy e riprova.",
          "not-copyable":
            "Questa routine non è copiabile in sicurezza (esercizi senza template Hevy). Nessuna scrittura fatta.",
        };
        setCreateState({
          kind: "error",
          message:
            messages[payload && !payload.ok ? (payload.error ?? "") : ""] ??
            "Creazione non riuscita. Nessuna modifica alla routine originale; puoi riprovare.",
        });
      }
    } catch {
      setCreateState({
        kind: "error",
        message: "Creazione non riuscita per un problema di rete. Puoi riprovare.",
      });
    }
  };

  return (
    <>
      <section className="hero">
        <article className="card">
          <div className="eyebrow">
            {data.mode === "real" ? "Verdetto reale post-allenamento" : "Verdetto post-allenamento"}
          </div>
          <h2>
            {data.headline.split("\n").map((line) => (
              <span key={line}>
                {line}
                <br />
              </span>
            ))}
          </h2>
          <p>
            <strong>{summary.latestTitle}</strong> · {data.subline.split(" · ").slice(1).join(" · ")}
          </p>
          <div className="stats">
            <div className="stat">
              <b>{summary.reps}</b>
              <span>
                ripetizioni
                {summary.previousReps !== null ? `, da ${summary.previousReps}` : ""}
              </span>
            </div>
            <div className="stat">
              <b>{summary.volumeKg.toLocaleString("it-IT")} kg</b>
              <span>
                volume
                {summary.previousVolumeKg !== null
                  ? `, da ${summary.previousVolumeKg.toLocaleString("it-IT")} kg`
                  : ""}
              </span>
            </div>
            <div className="stat"><b>{summary.sets}</b><span>serie di lavoro</span></div>
            <div className="stat"><b>{summary.downCount}</b><span>esercizi in calo</span></div>
          </div>
        </article>
        <aside className="card">
          <div className="eyebrow">Prossima missione</div>
          <div className="mission">
            <p><b>Trasforma uno stallo in progresso.</b></p>
            <p>{summary.mission}</p>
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
          {assessments.length === 0 && (
            <article className="exercise">
              <h3>Nessun esercizio comparabile</h3>
              <p className="proof">L’ultima seduta non contiene serie di lavoro con ripetizioni valide.</p>
            </article>
          )}
        </section>
      )}

      {tab === "diff" && (
        <section className="card" aria-label="Diff routine">
          <div className="eyebrow">
            {routine ? `Routine: ${routine.title}` : "Diff routine"}
            {data.mode === "real" && data.routineSource === "latest-workout"
              ? " · ricostruita dall’ultima seduta"
              : ""}
          </div>
          <h2>Approva solo ciò che vuoi cambiare</h2>
          <p className="muted">
            {data.mode === "real"
              ? "Diff generato dal motore deterministico sui dati importati. Approvare segna le modifiche: la scrittura su Hevy avviene solo con la conferma esplicita qui sotto."
              : "Simulazione locale generata dal motore deterministico. In demo nessun pulsante chiama Hevy."}
          </p>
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
                    <button className="btn approve" onClick={() => decide(change.id, "approved")}>Approva</button>
                    <button className="btn reject" onClick={() => decide(change.id, "rejected")}>Rifiuta</button>
                  </div>
                </article>
              );
            })}
            {changes.length === 0 && (
              <article className="change">
                <div>
                  <h3>Nessuna micro-modifica proposta</h3>
                  <p className="proof">
                    Nessun esercizio della routine è in pilota automatico con confidenza sufficiente:
                    NextRep osserva e consolida, senza forzare progressioni.
                  </p>
                </div>
              </article>
            )}
          </div>
          <div className="summary" aria-live="polite">
            {copy ? (
              <><strong>Routine copia pronta:</strong> “{copy.title}” con {approved.map((change) => change.exerciseName).join(", ")}.
              {rejected.length > 0 && <> Rifiutate: {rejected.map((change) => change.exerciseName).join(", ")}.</>}</>
            ) : (
              <><strong>Routine copia non ancora creata.</strong> Approva almeno una modifica per prepararla.</>
            )}
            {data.mode !== "real" && (
              <p className="muted">In demo la creazione su Hevy è disabilitata: collega Hevy per creare la copia reale.</p>
            )}
            {data.mode === "real" && approved.length > 0 && createState.kind === "idle" && (
              <p><button className="btn approve" onClick={() => setCreateState({ kind: "confirming" })}>Crea routine copia su Hevy</button></p>
            )}
            {createState.kind === "confirming" && copy && (
              <div>
                <p><strong>Confermi la creazione?</strong> NextRep creerà su Hevy una nuova routine “{copy.title}” con le sole modifiche approvate. La routine originale non verrà modificata.</p>
                <p className="actions">
                  <button className="btn approve" onClick={createCopy}>Conferma e crea la copia</button>
                  <button className="btn reject" onClick={() => setCreateState({ kind: "idle" })}>Annulla</button>
                </p>
              </div>
            )}
            {createState.kind === "creating" && <p>Creazione della routine copia su Hevy in corso…</p>}
            {createState.kind === "success" && (
              <p><strong>{createState.alreadyExists ? "Copia già presente su Hevy:" : "Routine copia creata su Hevy:"}</strong> “{createState.title}”{createState.verified ? " · verificata con read-back" : " · creata, verifica read-back non riuscita: controllala su Hevy"}. L’originale è intatta.</p>
            )}
            {createState.kind === "error" && (
              <div>
                <p>{createState.message}</p>
                <p><button className="btn approve" onClick={() => setCreateState({ kind: "confirming" })}>Riprova</button></p>
              </div>
            )}
          </div>
        </section>
      )}

      {tab === "ciclo" && (
        <section className="flow" aria-label="Circuito agente">
          {[
            ["01 Osserva", "Import Hevy di allenamenti e routine, poi webhook a ogni salvataggio."],
            ["02 Decide", "Motore deterministico + AI vincolata da limiti sicuri."],
            ["03 Propone", "Prove, confidenza e diff leggibile."],
            ["04 Agisce", "Routine copia solo dopo la tua conferma."],
            ["05 Verifica", "Confronta prescrizione e risultato, poi adatta."],
          ].map(([title, text]) => (
            <div className="step" key={title}><b>{title}</b><p>{text}</p></div>
          ))}
        </section>
      )}
    </>
  );
}

type AccountMode = "disconnect" | "delete";

function AccountActions({
  enabled,
  onDone,
}: {
  enabled: boolean;
  onDone: (mode: AccountMode, persisted: boolean) => void;
}) {
  const [pending, setPending] = useState<AccountMode | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (mode: AccountMode) => {
    setWorking(true);
    setError(null);
    try {
      const response = await fetch("/api/hevy/disconnect", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode, confirm: true }),
      });
      const payload = (await response.json().catch(() => null)) as
        | { ok: true; mode: AccountMode; persisted: boolean }
        | { ok: false; error?: string }
        | null;
      if (response.ok && payload?.ok) {
        setPending(null);
        onDone(payload.mode, payload.persisted);
      } else {
        setError(
          "Operazione non riuscita: nessun dato è stato cancellato in modo parziale non recuperabile, puoi riprovare.",
        );
      }
    } catch {
      setError("Operazione non riuscita per un problema di rete. Puoi riprovare.");
    } finally {
      setWorking(false);
    }
  };

  return (
    <section className="card" aria-label="Account Hevy" style={{ marginTop: 18 }}>
      <div className="eyebrow">Account Hevy</div>
      <p className="muted">
        <strong>Disconnetti Hevy</strong> rimuove i token salvati da NextRep e chiude la
        sessione, conservando lo storico NextRep (verdetti e prescrizioni).{" "}
        <strong>Cancella i miei dati NextRep</strong> elimina tutto ciò che NextRep ha
        salvato su di te. In entrambi i casi allenamenti e routine su Hevy restano intatti.
      </p>
      {!enabled && (
        <p className="muted">
          In demo non c&apos;è nessun account collegato: collega Hevy per usare queste azioni.
        </p>
      )}
      {pending === null ? (
        <p className="actions">
          <button
            className="btn"
            disabled={!enabled || working}
            onClick={() => setPending("disconnect")}
          >
            Disconnetti Hevy
          </button>
          <button
            className="btn reject"
            disabled={!enabled || working}
            onClick={() => setPending("delete")}
          >
            Cancella i miei dati NextRep
          </button>
        </p>
      ) : (
        <div aria-live="polite">
          <p>
            {pending === "disconnect" ? (
              <>
                <strong>Confermi la disconnessione?</strong> I token Hevy salvati da NextRep
                verranno rimossi e la sessione chiusa. Lo storico NextRep resta conservato e
                potrai ricollegarti quando vuoi. Su Hevy non cambia nulla.
              </>
            ) : (
              <>
                <strong>Confermi la cancellazione definitiva?</strong> Tutti i dati salvati da
                NextRep (token, storico, prescrizioni, audit) verranno eliminati e la sessione
                chiusa. Allenamenti e routine su Hevy restano intatti, ma lo storico NextRep
                non sarà recuperabile.
              </>
            )}
          </p>
          <p className="actions">
            <button
              className={pending === "delete" ? "btn reject" : "btn approve"}
              disabled={working}
              onClick={() => run(pending)}
            >
              {working
                ? "Operazione in corso…"
                : pending === "disconnect"
                  ? "Conferma disconnessione"
                  : "Conferma cancellazione definitiva"}
            </button>
            <button className="btn" disabled={working} onClick={() => setPending(null)}>
              Annulla
            </button>
          </p>
        </div>
      )}
      {error && (
        <p className="muted" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
