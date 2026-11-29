import { useEffect, useState, type FormEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useUnsavedChanges } from "./useUnsavedChanges.ts";
import { moduleCopy } from "./moduleCopy.ts";
import { locales, translations, type Language } from "./locales.ts";
import { budgetUsage, type Feature, type FeatureKind } from "./domain/features.ts";
import { decimalAmount, formatIls } from "./domain/money.ts";
import { evaluateAmount } from "./domain/expression.ts";
import { percentage } from "./domain/annual.ts";
import type { ReportRow } from "./domain/reports.ts";
import type { CatalogItem } from "./domain/catalog.ts";
import { confirmDialog, notifyToast } from "./ui/Feedback.tsx";

type WorkspaceKind = Exclude<FeatureKind, "settings">;
type Editor = {
  id: number | null;
  revision: number | null;
  name: string;
  payload: Record<string, unknown>;
  amount: string;
};

type FeatureHistoryEntry = {
  revision: number;
  name: string;
  payload: Record<string, unknown>;
  archived: boolean;
  recordedAt: string;
};

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

function initial(kind: WorkspaceKind): Editor {
  const date = today();
  return {
    id: null,
    revision: null,
    name: "",
    amount: "",
    payload:
      kind === "budget"
        ? { from: date.slice(0, 7) + "-01", to: date, category: "", projectId: null }
        : kind === "recurrence"
          ? {
              start: date,
              frequency: "monthly",
              calendar: "civil",
              mode: "manual",
              interval: 1,
              kind: "expense",
              category: "",
              paymentMethod: "",
              policy: "fixed",
              adar: "second",
              paused: false,
            }
          : kind === "template"
            ? {
                title: "",
                kind: "expense",
                status: "realized",
                occurredOn: date,
                category: "",
                paymentMethod: "",
                note: "",
              }
            : kind === "classification"
              ? {
                  match: "",
                  except: "",
                  mode: "exact",
                  priority: 1,
                  kind: "expense",
                  category: "",
                  paymentMethod: "",
                }
              : { color: "#087f78", note: "" },
  };
}

export function FeatureWorkspace({
  kind,
  language,
  features,
  catalog,
  version,
  onChange,
  onUseTemplate,
}: {
  kind: WorkspaceKind;
  language: Language;
  features: Feature[];
  catalog: CatalogItem[];
  version: number;
  onChange: () => void;
  onUseTemplate: (feature: Feature) => void;
}) {
  const t = translations[language];
  const w = moduleCopy[language];
  const tr = (fr: string, en: string, he: string) =>
    language === "fr" ? fr : language === "he" ? he : en;

  const [editor, setEditor] = useState<Editor>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [rows, setRows] = useState<ReportRow[]>();
  const [editScope, setEditScope] = useState("all");
  const [editFrom, setEditFrom] = useState(today());
  const [history, setHistory] = useState<{
    feature: Feature;
    versions: FeatureHistoryEntry[];
  }>();

  useEffect(() => {
    let active = true;
    if (kind !== "budget") return;
    setRows(undefined);
    invoke<ReportRow[]>("report_rows", { from: "0001-01-01", to: "9999-12-31", search: "" })
      .then((data) => {
        if (active) setRows(data);
      })
      .catch(() => {
        if (active) setError(t.error);
      });
    return () => {
      active = false;
    };
  }, [kind, version, t.error]);

  useUnsavedChanges(Boolean(editor), language);

  const visible = features.filter((f) => f.kind === kind && (showArchived || !f.archived));
  const p = editor?.payload ?? {};
  const field = (name: string, value: unknown) =>
    setEditor((previous) =>
      previous ? { ...previous, payload: { ...previous.payload, [name]: value } } : previous,
    );
  const value = (name: string) => String(p[name] ?? "");
  const money = (n: bigint) => formatIls(n, locales[language]);

  function edit(feature: Feature) {
    setEditScope("all");
    setEditFrom(today());
    setError("");
    setEditor({
      id: feature.id,
      revision: feature.revision,
      name: feature.name,
      payload: { ...feature.payload },
      amount:
        feature.payload.amountMicros != null
          ? decimalAmount(BigInt(String(feature.payload.amountMicros)))
          : "",
    });
  }

  async function saveFeature(input: {
    id: number | null;
    revision: number | null;
    kind: FeatureKind;
    name: string;
    payload: Record<string, unknown>;
    archived: boolean;
  }) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await invoke("save_feature", { input });
      setEditor(undefined);
      setHistory(undefined);
      notifyToast(tr("Enregistré.", "Saved.", "נשמר."), "success");
      onChange();
    } catch (err) {
      setError(err === "conflict" ? t.conflict : w.invalid);
    } finally {
      setBusy(false);
    }
  }

  function save(event: FormEvent) {
    event.preventDefault();
    if (!editor) return;
    try {
      let payload = { ...p };
      if (["budget", "recurrence", "template"].includes(kind)) {
        payload.amountMicros =
          kind === "recurrence" && p.variable
            ? null
            : editor.amount.trim()
              ? evaluateAmount(editor.amount).toString()
              : "";
      }
      if (kind === "template") {
        payload = {
          ...payload,
          title: String(payload.title || editor.name),
          occurredOn: today(),
        };
      }
      if (kind === "recurrence") {
        payload = {
          ...payload,
          interval: Number(payload.interval),
          count: payload.count ? Number(payload.count) : null,
        };
        const original = features.find((f) => f.id === editor.id);
        if (original && editScope === "one") {
          const exceptions = Array.isArray(original.payload.exceptions)
            ? original.payload.exceptions.filter((e) => (e as { on: string }).on !== editFrom)
            : [];
          payload = {
            ...original.payload,
            exceptions: [
              ...exceptions,
              {
                on: editFrom,
                amountMicros: payload.amountMicros,
                title: editor.name,
                category: payload.category,
                paymentMethod: payload.paymentMethod,
                note: payload.note ?? "",
              },
            ],
          };
        } else if (original && editScope === "future") {
          setBusy(true);
          setError("");
          void invoke("split_recurrence", {
            id: original.id,
            revision: original.revision,
            from: editFrom,
            name: editor.name,
            payload: { ...payload, start: editFrom, effectiveFrom: editFrom, exceptions: [] },
          })
            .then(() => {
              setEditor(undefined);
              notifyToast(tr("Série mise à jour.", "Series split.", "הסדרה עודכנה."), "success");
              onChange();
            })
            .catch(() => setError(w.invalid))
            .finally(() => setBusy(false));
          return;
        } else if (original) {
          payload = { ...payload, effectiveFrom: today() };
        }
      }
      void saveFeature({
        id: editor.id,
        revision: editor.revision,
        kind,
        name:
          kind === "recurrence" && editScope === "one"
            ? (features.find((f) => f.id === editor.id)?.name ?? editor.name)
            : editor.name,
        payload,
        archived: features.find((f) => f.id === editor.id)?.archived ?? false,
      });
    } catch {
      setError(w.invalid);
    }
  }

  async function showHistory(feature: Feature) {
    setError("");
    try {
      const versions = await invoke<FeatureHistoryEntry[]>("feature_history", { id: feature.id });
      setHistory({ feature, versions });
    } catch {
      setError(t.error);
    }
  }

  async function restoreVersion(feature: Feature, versionEntry: FeatureHistoryEntry) {
    const confirmed = await confirmDialog({ language, message: `${t.restore} ?` });
    if (!confirmed) return;
    await saveFeature({
      id: feature.id,
      revision: feature.revision,
      kind: feature.kind,
      name: versionEntry.name,
      payload: versionEntry.payload,
      archived: versionEntry.archived,
    });
  }

  const categoryInput = (
    <label>
      {t.category}
      <input
        list={`feature-categories-${kind}`}
        value={value("category")}
        onChange={(e) => field("category", e.target.value)}
      />
    </label>
  );
  const paymentInput = (
    <label>
      {t.paymentMethod}
      <input
        list="feature-payments"
        value={value("paymentMethod")}
        onChange={(e) => field("paymentMethod", e.target.value)}
      />
    </label>
  );

  return (
    <section>
      <div className="page-title">
        <h1>{w[kind]}</h1>
        <button
          type="button"
          className="primary"
          disabled={busy}
          onClick={() => {
            setEditor(initial(kind));
            setError("");
          }}
        >
          {w.create}
        </button>
      </div>
      {kind === "budget" && <p className="muted-note">{w.budgetHelp}</p>}
      {kind === "classification" && <p className="muted-note">{w.suggest}</p>}
      {editor && (
        <form className="editor surface" onSubmit={save}>
          <fieldset disabled={busy} className="module-fields">
            {kind === "recurrence" && editor.id && (
              <div className="fields">
                <label>
                  {tr("Appliquer les modifications", "Apply changes to", "החלת השינויים")}
                  <select value={editScope} onChange={(e) => setEditScope(e.target.value)}>
                    <option value="one">
                      {tr("Cette occurrence uniquement", "This occurrence only", "המופע הזה בלבד")}
                    </option>
                    <option value="future">
                      {tr(
                        "Cette occurrence et les suivantes",
                        "This and following occurrences",
                        "המופע הזה והבאים",
                      )}
                    </option>
                    <option value="all">
                      {tr(
                        "Toute la série non réalisée",
                        "Entire unrecorded series",
                        "כל הסדרה שטרם נרשמה",
                      )}
                    </option>
                  </select>
                </label>
                {editScope !== "all" && (
                  <label>
                    {tr(
                      "Date programmée de l’occurrence",
                      "Scheduled occurrence date",
                      "תאריך המופע המתוכנן",
                    )}
                    <input
                      type="date"
                      required
                      value={editFrom}
                      onChange={(e) => setEditFrom(e.target.value)}
                    />
                  </label>
                )}
                <p className="muted-note">
                  {tr(
                    "Les opérations réalisées restent inchangées. Une modification de toute la série s’applique à partir d’aujourd’hui.",
                    "Recorded transactions stay unchanged. Whole-series changes apply from today.",
                    "פעולות שנרשמו אינן משתנות. שינוי לכל הסדרה חל מהיום.",
                  )}
                </p>
              </div>
            )}
            <div className="fields">
              <label>
                {w.name}
                <input
                  autoFocus
                  required
                  maxLength={200}
                  value={editor.name}
                  onChange={(e) => setEditor({ ...editor, name: e.target.value })}
                />
              </label>
              {["project", "tag"].includes(kind) && (
                <>
                  <label>
                    {w.color}
                    <input
                      type="color"
                      value={value("color") || "#087f78"}
                      onChange={(e) => field("color", e.target.value)}
                    />
                  </label>
                  <label>
                    {w.note}
                    <input value={value("note")} onChange={(e) => field("note", e.target.value)} />
                  </label>
                </>
              )}
              {kind === "budget" && (
                <>
                  <label>
                    {w.start}
                    <input
                      type="date"
                      required
                      value={value("from")}
                      onChange={(e) => field("from", e.target.value)}
                    />
                  </label>
                  <label>
                    {w.end}
                    <input
                      type="date"
                      required
                      value={value("to")}
                      onChange={(e) => field("to", e.target.value)}
                    />
                  </label>
                </>
              )}
              {["template", "recurrence", "classification"].includes(kind) && (
                <label>
                  {t.kind}
                  <select value={value("kind")} onChange={(e) => field("kind", e.target.value)}>
                    <option value="expense">{t.expense}</option>
                    <option value="income">{t.income}</option>
                  </select>
                </label>
              )}
              {["budget", "template", "recurrence"].includes(kind) &&
                !(kind === "recurrence" && p.variable) && (
                  <label>
                    {t.amount}
                    <input
                      inputMode="decimal"
                      required={kind !== "template"}
                      value={editor.amount}
                      onChange={(e) => setEditor({ ...editor, amount: e.target.value })}
                    />
                  </label>
                )}
              {kind === "template" && (
                <>
                  <label>
                    {t.title}
                    <input
                      value={value("title")}
                      onChange={(e) => field("title", e.target.value)}
                    />
                  </label>
                  <label>
                    {t.note}
                    <input value={value("note")} onChange={(e) => field("note", e.target.value)} />
                  </label>
                </>
              )}
              {["budget", "template", "recurrence", "classification"].includes(kind) &&
                categoryInput}
              {["template", "recurrence", "classification"].includes(kind) && paymentInput}
              {kind === "budget" && (
                <label>
                  {w.project}
                  <select
                    value={value("projectId")}
                    onChange={(e) =>
                      field("projectId", e.target.value ? Number(e.target.value) : null)
                    }
                  >
                    <option value="">{w.all}</option>
                    {features
                      .filter((f) => f.kind === "project")
                      .map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name}
                        </option>
                      ))}
                  </select>
                </label>
              )}
              {kind === "classification" && (
                <>
                  <label>
                    {w.match}
                    <input
                      required
                      minLength={3}
                      value={value("match")}
                      onChange={(e) => field("match", e.target.value)}
                    />
                  </label>
                  <label>
                    {w.mode}
                    <select value={value("mode")} onChange={(e) => field("mode", e.target.value)}>
                      <option value="exact">{w.exact}</option>
                      <option value="contains">{w.contains}</option>
                    </select>
                  </label>
                  <label>
                    {w.except}
                    <input
                      value={value("except")}
                      onChange={(e) => field("except", e.target.value)}
                    />
                  </label>
                  <label>
                    {w.priority}
                    <input
                      type="number"
                      min="0"
                      max="1000"
                      value={value("priority")}
                      onChange={(e) => field("priority", Number(e.target.value))}
                    />
                  </label>
                </>
              )}
              {kind === "recurrence" && (
                <>
                  <label>
                    {w.start}
                    <input
                      required
                      type="date"
                      value={value("start")}
                      onChange={(e) => field("start", e.target.value)}
                    />
                  </label>
                  <label>
                    {w.frequency}
                    <select
                      value={value("frequency")}
                      onChange={(e) => field("frequency", e.target.value)}
                    >
                      {(["daily", "weekly", "monthly", "quarterly", "yearly"] as const).map((v) => (
                        <option key={v} value={v}>
                          {w[v]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    {w.interval}
                    <input
                      type="number"
                      required
                      min="1"
                      max="120"
                      value={value("interval")}
                      onChange={(e) => field("interval", Number(e.target.value))}
                    />
                  </label>
                  <label>
                    {w.calendar}
                    <select
                      value={value("calendar")}
                      onChange={(e) => field("calendar", e.target.value)}
                    >
                      <option value="civil">{w.civil}</option>
                      <option value="hebrew">{w.hebrew}</option>
                    </select>
                  </label>
                  <label>
                    {w.mode}
                    <select value={value("mode")} onChange={(e) => field("mode", e.target.value)}>
                      <option value="manual">{w.manual}</option>
                      <option value="auto">{w.auto}</option>
                    </select>
                  </label>
                  <label>
                    {w.policy}
                    <select
                      value={value("policy")}
                      onChange={(e) =>
                        setEditor((previous) =>
                          previous
                            ? {
                                ...previous,
                                payload: {
                                  ...previous.payload,
                                  policy: e.target.value,
                                  weekday: previous.payload.weekday ?? 0,
                                  ordinal: previous.payload.ordinal ?? 1,
                                },
                              }
                            : previous,
                        )
                      }
                    >
                      {(["fixed", "last", "firstBusiness", "lastBusiness"] as const).map((v) => (
                        <option key={v} value={v}>
                          {w[v]}
                        </option>
                      ))}
                      <option value="weekday">
                        {tr(
                          "Position du jour dans le mois",
                          "Weekday position in month",
                          "מיקום יום בחודש",
                        )}
                      </option>
                    </select>
                  </label>
                  {p.policy === "weekday" && (
                    <>
                      <label>
                        {tr("Jour (0 = dimanche)", "Weekday (0 = Sunday)", "יום (0 = ראשון)")}
                        <input
                          required
                          type="number"
                          min="0"
                          max="6"
                          value={value("weekday") || "0"}
                          onChange={(e) => field("weekday", Number(e.target.value))}
                        />
                      </label>
                      <label>
                        {tr("Position (-1 = dernier)", "Position (-1 = last)", "מיקום (-1 = אחרון)")}
                        <select
                          value={value("ordinal") || "1"}
                          onChange={(e) => field("ordinal", Number(e.target.value))}
                        >
                          {[1, 2, 3, 4, 5, -1].map((n) => (
                            <option key={n} value={n}>
                              {n}
                            </option>
                          ))}
                        </select>
                      </label>
                    </>
                  )}
                  <label>
                    {w.adar}
                    <select value={value("adar")} onChange={(e) => field("adar", e.target.value)}>
                      <option value="first">{w.first}</option>
                      <option value="second">{w.second}</option>
                    </select>
                  </label>
                  <label>
                    {w.until}
                    <input
                      type="date"
                      value={value("until")}
                      onChange={(e) => field("until", e.target.value)}
                    />
                  </label>
                  <label>
                    {w.count}
                    <input
                      type="number"
                      min="1"
                      max="10000"
                      value={value("count")}
                      onChange={(e) => field("count", e.target.value)}
                    />
                  </label>
                  <label className="checkbox-label">
                    <input
                      type="checkbox"
                      checked={Boolean(p.reminder)}
                      onChange={(e) => field("reminder", e.target.checked)}
                    />
                    {tr(
                      "Activer le rappel individuel dans l’application",
                      "Enable individual in-app reminder",
                      "הפעלת תזכורת אישית ביישום",
                    )}
                  </label>
                  <label className="checkbox-label">
                    <input
                      type="checkbox"
                      checked={Boolean(p.variable)}
                      onChange={(e) => field("variable", e.target.checked)}
                    />
                    {w.variable}
                  </label>
                </>
              )}
            </div>
            <div className="form-actions">
              <button className="primary">{w.save}</button>
              <button type="button" onClick={() => setEditor(undefined)}>
                {w.cancel}
              </button>
            </div>
          </fieldset>
        </form>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <label className="checkbox-label">
        <input
          type="checkbox"
          checked={showArchived}
          onChange={(e) => setShowArchived(e.target.checked)}
        />
        {w.archived}
      </label>
      {!visible.length ? (
        <p>{w.empty}</p>
      ) : (
        <div className="feature-cards">
          {visible.map((feature) => {
            const usage = kind === "budget" && rows ? budgetUsage(feature, rows) : null;
            return (
              <article className="surface feature-card" key={feature.id}>
                <h2>
                  <bdi>{feature.name}</bdi>
                  {feature.archived && ` · ${w.archived}`}
                </h2>
                {kind === "budget" && (
                  <p>
                    {String(feature.payload.from)} — {String(feature.payload.to)} ·{" "}
                    <bdi>{String(feature.payload.category || w.all)}</bdi>
                  </p>
                )}
                {usage ? (
                  <>
                    <p>
                      {w.budgeted} : {money(usage.amount)} · {w.used} : {money(usage.consumed)}
                    </p>
                    <p className={usage.over ? "error" : ""}>
                      {usage.over ? w.over : w.remaining} :{" "}
                      {money(usage.over ? -usage.remaining : usage.remaining)} ·{" "}
                      {percentage(usage.consumed, usage.amount)}
                    </p>
                    <progress
                      max="100"
                      value={
                        Number(
                          ((usage.consumed < 0n
                            ? 0n
                            : usage.consumed > usage.amount
                              ? usage.amount
                              : usage.consumed) *
                            10000n) /
                            usage.amount,
                        ) / 100
                      }
                    />
                  </>
                ) : (
                  kind === "budget" && !error && <p>{t.working}</p>
                )}
                {kind === "classification" && (
                  <p>
                    <bdi>{String(feature.payload.match)}</bdi> →{" "}
                    <bdi>{String(feature.payload.category || feature.payload.paymentMethod || "")}</bdi>
                  </p>
                )}
                {["project", "tag"].includes(kind) && (
                  <p>
                    <bdi>{String(feature.payload.note ?? "")}</bdi>
                  </p>
                )}
                {kind === "recurrence" && (
                  <p>
                    {w[feature.payload.frequency as "monthly"] ?? String(feature.payload.frequency)}{" "}
                    · {String(feature.payload.start)} ·{" "}
                    {feature.payload.paused
                      ? w.paused
                      : feature.payload.mode === "auto"
                        ? w.auto
                        : w.manual}
                  </p>
                )}
                <div className="settings">
                  <button type="button" disabled={busy} onClick={() => edit(feature)}>
                    {t.edit}
                  </button>
                  {kind === "template" && (
                    <button type="button" onClick={() => onUseTemplate(feature)}>
                      {w.use}
                    </button>
                  )}
                  {kind === "recurrence" && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void saveFeature({
                          ...feature,
                          payload: { ...feature.payload, paused: !feature.payload.paused },
                        })
                      }
                    >
                      {feature.payload.paused ? w.resume : w.pause}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void saveFeature({ ...feature, archived: !feature.archived })
                    }
                  >
                    {feature.archived ? w.reactivate : w.archive}
                  </button>
                  <button type="button" disabled={busy} onClick={() => void showHistory(feature)}>
                    {w.history}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
      {history && (
        <section className="surface history">
          <div className="page-title">
            <h2>
              {w.history} · {history.feature.name}
            </h2>
            <button type="button" onClick={() => setHistory(undefined)}>
              {w.close}
            </button>
          </div>
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>{t.date} (UTC)</th>
                <th>{w.name}</th>
                <th>{t.amount}</th>
                <th>{t.actions}</th>
              </tr>
            </thead>
            <tbody>
              {history.versions.map((v) => (
                <tr key={v.revision}>
                  <td>{v.revision}</td>
                  <td>{v.recordedAt}</td>
                  <td>{v.name}</td>
                  <td>
                    {v.payload.amountMicros != null
                      ? money(BigInt(String(v.payload.amountMicros)))
                      : ""}
                  </td>
                  <td>
                    <button
                      type="button"
                      disabled={busy || v.revision === history.feature.revision}
                      onClick={() => void restoreVersion(history.feature, v)}
                    >
                      {t.restore}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      <datalist id={`feature-categories-${kind}`}>
        {catalog
          .filter((c) => c.kind === (kind === "budget" ? "expense" : (p.kind ?? "expense")))
          .map((c) => (
            <option value={c.name} key={c.id} />
          ))}
      </datalist>
      <datalist id="feature-payments">
        {catalog
          .filter((c) => c.kind === "payment")
          .map((c) => (
            <option value={c.name} key={c.id} />
          ))}
      </datalist>
    </section>
  );
}
