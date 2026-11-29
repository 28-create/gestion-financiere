import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { dueThrough, occurrences, type Due } from "./domain/recurrence.ts";
import type { Feature } from "./domain/features.ts";
import { moduleCopy } from "./moduleCopy.ts";
import { locales, translations, type Language } from "./locales.ts";
import { formatIls } from "./domain/money.ts";
import { evaluateAmount } from "./domain/expression.ts";
import type { ReportRow } from "./domain/reports.ts";
import { recurrenceSuggestions } from "./domain/recurrenceSuggestions.ts";
import { confirmDialog, notifyToast } from "./ui/Feedback.tsx";
import { NavIcon } from "./ui/Icons.tsx";

export type Recorded = {
  ruleId: number;
  scheduledOn: string;
  transactionId: number | null;
  state: string;
  status: string | null;
  revision: number | null;
};

function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function RecurrenceReminders({
  features,
  enabled,
  language,
  version,
  onOpen,
}: {
  features: Feature[];
  enabled: boolean;
  language: Language;
  version: number;
  onOpen: () => void;
}) {
  const [recorded, setRecorded] = useState<Recorded[]>([]);
  const [dismissed, setDismissed] = useState("");

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    invoke<Recorded[]>("list_occurrences")
      .then((rows) => {
        if (active) setRecorded(rows);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [enabled, version]);

  if (!enabled) return null;
  const known = new Set(recorded.map((r) => `${r.ruleId}:${r.scheduledOn}`));
  const due = dueThrough(
    features.filter((f) => f.payload.reminder === true),
    today(),
    known,
  );
  const key = due.map((d) => `${d.ruleId}:${d.scheduledOn}`).join(",");
  if (!due.length || dismissed === key) return null;

  return (
    <aside className="surface individual-reminders" role="status">
      <div className="reminder-header">
        <strong className="inline-icon-label">
          <NavIcon name="bell" size={16} />
          {language === "fr"
            ? "Rappels activés"
            : language === "he"
              ? "תזכורות שהופעלו"
              : "Enabled reminders"}
        </strong>
        <div className="row-actions">
          <button type="button" onClick={onOpen}>
            {language === "fr"
              ? "Voir les échéances"
              : language === "he"
                ? "הצגת מועדים"
                : "View due dates"}
          </button>
          <button
            type="button"
            aria-label={language === "fr" ? "Fermer" : language === "he" ? "סגירה" : "Close"}
            onClick={() => setDismissed(key)}
          >
            ×
          </button>
        </div>
      </div>
      <p>{due.slice(0, 10).map((d) => `${d.name} · ${d.occurredOn}`).join(" | ")}</p>
    </aside>
  );
}

export function RecurrenceEngine({
  features,
  enabled,
  paused,
  version,
  onChange,
  onError,
}: {
  features: Feature[];
  enabled: boolean;
  paused: boolean;
  version: number;
  onChange: () => void;
  onError: (message: string) => void;
}) {
  const lock = useRef(false);
  const change = useRef(onChange);
  const error = useRef(onError);
  change.current = onChange;
  error.current = onError;

  useEffect(() => {
    if (!enabled || paused || lock.current) return;
    let active = true;
    lock.current = true;
    void (async () => {
      try {
        const recorded = await invoke<Recorded[]>("list_occurrences");
        if (!active) return;
        const known = new Set(recorded.map((r) => `${r.ruleId}:${r.scheduledOn}`));
        const due = dueThrough(features, today(), known)
          .filter((d) => d.mode === "auto" && d.amountMicros !== null)
          .slice(0, 200);
        if (due.length) {
          await invoke("record_occurrences", {
            items: due.map((d) => ({ ...d, skip: false })),
          });
          if (active) change.current();
        }
        error.current("");
      } catch {
        if (active) error.current("recurrence");
      } finally {
        lock.current = false;
      }
    })();
    return () => {
      active = false;
    };
  }, [features, enabled, paused, version]);

  return null;
}

export function RecurrencePanel({
  features,
  language,
  version,
  onChange,
}: {
  features: Feature[];
  language: Language;
  version: number;
  onChange: () => void;
}) {
  const t = translations[language];
  const w = moduleCopy[language];
  const tr = (fr: string, en: string, he: string) =>
    language === "fr" ? fr : language === "he" ? he : en;

  const [recorded, setRecorded] = useState<Recorded[]>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [variable, setVariable] = useState<Record<string, string>>({});
  const [postpone, setPostpone] = useState<Record<string, string>>({});
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [existing, setExisting] = useState<ReportRow[]>([]);
  const [calendar, setCalendar] = useState(false);

  useEffect(() => {
    let active = true;
    invoke<ReportRow[]>("report_rows", { from: "0001-01-01", to: "9999-12-31", search: "" })
      .then((rows) => {
        if (active) setExisting(rows);
      })
      .catch(() => {
        if (active) setError(t.error);
      });
    return () => {
      active = false;
    };
  }, [version, t.error]);

  useEffect(() => {
    let active = true;
    invoke<Recorded[]>("list_occurrences")
      .then((rows) => {
        if (active) setRecorded(rows);
      })
      .catch(() => {
        if (active) setError(t.error);
      });
    return () => {
      active = false;
    };
  }, [version, t.error]);

  const known = new Set((recorded ?? []).map((r) => `${r.ruleId}:${r.scheduledOn}`));
  const linkedTxIds = new Set(
    (recorded ?? []).map((r) => r.transactionId).filter((id): id is number => id !== null),
  );
  const day = today();
  const horizon = new Date(day + "T00:00:00Z");
  horizon.setUTCMonth(horizon.getUTCMonth() + 3);

  let due: Due[] = [];
  try {
    due = features
      .filter((f) => f.kind === "recurrence")
      .flatMap((f) => occurrences(f, horizon.toISOString().slice(0, 10), 10000, known))
      .sort((a, b) => a.occurredOn.localeCompare(b.occurredOn))
      .slice(0, 200);
  } catch {
    if (!error) queueMicrotask(() => setError(w.invalid));
  }

  const byMonth = due.reduce<Record<string, Due[]>>((acc, item) => {
    const month = item.occurredOn.slice(0, 7);
    (acc[month] ??= []).push(item);
    return acc;
  }, {});

  async function record(d: Due, skip: boolean) {
    setBusy(true);
    setError("");
    try {
      const key = `${d.ruleId}:${d.scheduledOn}`;
      await invoke("record_occurrences", {
        items: [
          {
            ...d,
            amountMicros: skip
              ? null
              : (d.amountMicros ?? evaluateAmount(variable[key] ?? "").toString()),
            skip,
          },
        ],
      });
      notifyToast(
        skip
          ? tr("Échéance ignorée.", "Occurrence skipped.", "המועד דולג.")
          : tr("Échéance enregistrée.", "Occurrence recorded.", "המועד נרשם."),
        "success",
      );
      onChange();
    } catch (err) {
      setError(err === "conflict" ? t.conflict : w.invalid);
    } finally {
      setBusy(false);
    }
  }

  async function move(d: Due) {
    const key = `${d.ruleId}:${d.scheduledOn}`;
    const rule = features.find((f) => f.id === d.ruleId);
    if (!rule || !postpone[key]) return;
    setBusy(true);
    setError("");
    try {
      const exceptions = Array.isArray(rule.payload.exceptions)
        ? rule.payload.exceptions.filter((e: unknown) => (e as { on: string }).on !== d.scheduledOn)
        : [];
      const prev = Array.isArray(rule.payload.exceptions)
        ? (rule.payload.exceptions.find(
            (e: unknown) => (e as { on: string }).on === d.scheduledOn,
          ) as Record<string, unknown> | undefined)
        : undefined;
      await invoke("save_feature", {
        input: {
          ...rule,
          payload: {
            ...rule.payload,
            exceptions: [...exceptions, { ...prev, on: d.scheduledOn, date: postpone[key] }],
          },
        },
      });
      notifyToast(tr("Échéance reportée.", "Occurrence postponed.", "המועד נדחה."), "success");
      onChange();
    } catch (err) {
      setError(err === "conflict" ? t.conflict : w.invalid);
    } finally {
      setBusy(false);
    }
  }

  async function amountException(d: Due) {
    const key = `${d.ruleId}:${d.scheduledOn}`;
    const rule = features.find((f) => f.id === d.ruleId);
    if (!rule || !(amounts[key] ?? "").trim()) return;
    setBusy(true);
    setError("");
    try {
      const exceptions = Array.isArray(rule.payload.exceptions) ? rule.payload.exceptions : [];
      const before = exceptions.find(
        (e: unknown) => (e as { on: string }).on === d.scheduledOn,
      ) as Record<string, unknown> | undefined;
      await invoke("save_feature", {
        input: {
          ...rule,
          payload: {
            ...rule.payload,
            exceptions: [
              ...exceptions.filter((e: unknown) => (e as { on: string }).on !== d.scheduledOn),
              {
                ...before,
                on: d.scheduledOn,
                amountMicros: evaluateAmount(amounts[key] ?? "").toString(),
              },
            ],
          },
        },
      });
      setAmounts((prev) => ({ ...prev, [key]: "" }));
      notifyToast(
        tr("Montant ponctuel enregistré.", "One-time amount updated.", "סכום חד-פעמי עודכן."),
        "success",
      );
      onChange();
    } catch {
      setError(w.invalid);
    } finally {
      setBusy(false);
    }
  }

  async function link(d: Due, row: ReportRow) {
    const confirmed = await confirmDialog({
      language,
      message: tr(
        "Lier cette opération existante sans créer de nouvelle écriture ?",
        "Link this existing transaction without creating a new entry?",
        "לקשר לפעולה קיימת ללא יצירת רישום חדש?",
      ),
    });
    if (!confirmed) return;
    setBusy(true);
    setError("");
    try {
      await invoke("link_occurrence", {
        ruleId: d.ruleId,
        revision: d.revision,
        scheduledOn: d.scheduledOn,
        transactionId: row.id,
        transactionRevision: row.revision,
      });
      notifyToast(
        tr("Opération liée à l’échéance.", "Transaction linked.", "הפעולה קושרה למועד."),
        "success",
      );
      onChange();
    } catch {
      setError(w.invalid);
    } finally {
      setBusy(false);
    }
  }

  async function createSuggestedSeries(
    suggestion: ReturnType<typeof recurrenceSuggestions>[number],
  ) {
    const confirmed = await confirmDialog({
      language,
      message: tr(
        "Créer cette série en confirmation manuelle ?",
        "Create this series in manual confirmation mode?",
        "ליצור סדרה עם אישור ידני?",
      ),
    });
    if (!confirmed) return;
    setBusy(true);
    setError("");
    try {
      await invoke("save_feature", {
        input: {
          id: null,
          revision: null,
          kind: "recurrence",
          name: suggestion.title,
          archived: false,
          payload: {
            ...suggestion,
            calendar: "civil",
            interval: 1,
            mode: "manual",
            policy: "fixed",
            amountMicros: suggestion.variable ? null : suggestion.amountMicros,
          },
        },
      });
      notifyToast(
        tr("Série créée en mode manuel.", "Series created in manual mode.", "הסדרה נוצרה במצב ידני."),
        "success",
      );
      onChange();
    } catch {
      setError(w.invalid);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="surface upcoming">
      <div className="page-title">
        <h2>{w.next}</h2>
        <button
          type="button"
          className={calendar ? "primary" : ""}
          aria-pressed={calendar}
          onClick={() => setCalendar((value) => !value)}
        >
          <span className="inline-icon-label">
            <NavIcon name="calendar" size={16} />
            {tr("Calendrier financier", "Financial calendar", "לוח שנה פיננסי")}
          </span>
        </button>
      </div>

      <details>
        <summary>
          {tr(
            "Répétitions détectées localement",
            "Locally detected repetitions",
            "חזרות שזוהו מקומית",
          )}
        </summary>
        <p className="muted-note">
          {tr(
            "Ces suggestions ne créent aucune opération et restent en confirmation manuelle après création.",
            "Suggestions create no transactions and remain in manual-confirmation mode after creation.",
            "ההצעות אינן יוצרות פעולות. סדרה שנוצרה דורשת אישור ידני.",
          )}
        </p>
        {recurrenceSuggestions(existing, features).map((suggestion, index) => (
          <article key={index} className="suggestion-row">
            <p>
              <bdi>{suggestion.title}</bdi> · {suggestion.evidence.join(" · ")} → {suggestion.start}
            </p>
            <button
              type="button"
              disabled={busy}
              onClick={() => void createSuggestedSeries(suggestion)}
            >
              {tr("Créer la série", "Create series", "יצירת סדרה")}
            </button>
          </article>
        ))}
      </details>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      {!recorded ? (
        <p>{t.working}</p>
      ) : (
        <>
          <p className="muted-note">
            {tr(
              "Les échéances futures sont des opérations programmées, sans projection financière. Les jours ouvrés sont par défaut du dimanche au jeudi.",
              "Future due dates are scheduled transactions, not forecasts. Working days default to Sunday through Thursday.",
              "מועדים עתידיים הם פעולות מתוכננות ולא תחזית. ימי עבודה כברירת מחדל הם ראשון עד חמישי.",
            )}
          </p>

          {calendar ? (
            <div className="financial-calendar">
              {Object.entries(byMonth).map(([month, items]) => (
                <section key={month} className="surface">
                  <h3>{month}</h3>
                  <ul className="calendar-list">
                    {items.map((d) => (
                      <li key={`${d.ruleId}:${d.scheduledOn}`}>
                        <span>{d.occurredOn}</span> · <bdi>{d.name}</bdi> ·{" "}
                        <strong>
                          {d.amountMicros === null
                            ? tr("Variable", "Variable", "משתנה")
                            : formatIls(BigInt(d.amountMicros), locales[language])}
                        </strong>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
              {!due.length && <p>{w.empty}</p>}
            </div>
          ) : (
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>{t.title}</th>
                    <th>{t.date}</th>
                    <th>{t.amount}</th>
                    <th>{t.actions}</th>
                  </tr>
                </thead>
                <tbody>
                  {due.map((d) => {
                    const key = `${d.ruleId}:${d.scheduledOn}`;
                    const rule = features.find((f) => f.id === d.ruleId);
                    const ruleKind = String(rule?.payload.kind ?? "");
                    const candidates = existing.filter(
                      (row) =>
                        row.status === "realized" &&
                        row.occurredOn === d.occurredOn &&
                        row.kind === ruleKind &&
                        !linkedTxIds.has(row.id),
                    );
                    return (
                      <tr key={key}>
                        <td>
                          <bdi>{d.name}</bdi>
                        </td>
                        <td>{d.occurredOn}</td>
                        <td>
                          {d.amountMicros === null ? (
                            <input
                              aria-label={t.amount}
                              value={variable[key] ?? ""}
                              onChange={(e) => setVariable({ ...variable, [key]: e.target.value })}
                            />
                          ) : (
                            <div className="row-actions">
                              <span>{formatIls(BigInt(d.amountMicros), locales[language])}</span>
                              <input
                                aria-label={tr("Montant ponctuel", "One-time amount", "סכום חד-פעמי")}
                                placeholder={tr("Exception…", "Override…", "שינוי…")}
                                className="compact-input"
                                value={amounts[key] ?? ""}
                                onChange={(e) => setAmounts({ ...amounts, [key]: e.target.value })}
                              />
                              <button
                                type="button"
                                disabled={busy || !(amounts[key] ?? "").trim()}
                                onClick={() => void amountException(d)}
                              >
                                {tr("Modifier", "Override", "עדכון")}
                              </button>
                            </div>
                          )}
                        </td>
                        <td>
                          <div className="row-actions">
                            <button
                              type="button"
                              disabled={busy || d.occurredOn > day}
                              onClick={() => void record(d, false)}
                            >
                              {w.record}
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void record(d, true)}
                            >
                              {w.skip}
                            </button>
                            <input
                              aria-label={t.date}
                              type="date"
                              value={postpone[key] ?? ""}
                              onChange={(e) => setPostpone({ ...postpone, [key]: e.target.value })}
                            />
                            <button
                              type="button"
                              disabled={busy || !postpone[key]}
                              onClick={() => void move(d)}
                            >
                              {tr("Reporter", "Postpone", "דחייה")}
                            </button>
                            {candidates.length > 0 && (
                              <select
                                aria-label={tr("Lier une opération", "Link transaction", "קישור פעולה")}
                                defaultValue=""
                                disabled={busy}
                                onChange={(e) => {
                                  const match = candidates.find(
                                    (c) => c.id === Number(e.target.value),
                                  );
                                  if (match) void link(d, match);
                                  e.target.value = "";
                                }}
                              >
                                <option value="">
                                  {tr("Lier une opération…", "Link existing…", "קישור לפעולה…")}
                                </option>
                                {candidates.map((row) => (
                                  <option key={row.id} value={row.id}>
                                    #{row.id} · {row.title} (
                                    {formatIls(BigInt(row.amountMicros), locales[language])})
                                  </option>
                                ))}
                              </select>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <details>
            <summary>{w.history}</summary>
            <p className="muted-note">
              {recorded.length} ·{" "}
              {tr(
                "Les opérations réalisées sont conservées lors des modifications de série.",
                "Actual transactions are preserved when the series changes.",
                "פעולות שבוצעו נשמרות בעת שינוי הסדרה.",
              )}
            </p>
            <div className="table-scroll">
              <table>
                <tbody>
                  {recorded
                    .slice(-100)
                    .reverse()
                    .map((r, index) => (
                      <tr key={index}>
                        <td>{features.find((f) => f.id === r.ruleId)?.name ?? r.ruleId}</td>
                        <td>{r.scheduledOn}</td>
                        <td>{r.state === "skipped" ? w.skip : t.realized}</td>
                        <td>{r.transactionId ? `#${r.transactionId}` : ""}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
    </section>
  );
}
