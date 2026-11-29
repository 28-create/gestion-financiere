import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  draftFromRow,
  gridPayload,
  pastedDrafts,
  sortGridMulti,
  type Draft,
} from "./domain/grid.ts";
import {
  categoryAllocations,
  csvCell,
  summarize,
  transactionsCsv,
  transactionsSheet,
  type ReportRow,
} from "./domain/reports.ts";
import { writeXlsx } from "./domain/xlsx.ts";
import { saveBytes, saveText } from "./services/exports.ts";
import { decimalAmount, formatIls } from "./domain/money.ts";
import { availableItems, type CatalogItem } from "./domain/catalog.ts";
import { locales, translations, type Language } from "./locales.ts";
import { gridCopy } from "./gridCopy.ts";
import { confirmDialog, notifyToast } from "./ui/Feedback.tsx";

const columns = [
  "occurredOn",
  "title",
  "kind",
  "amountMicros",
  "category",
  "paymentMethod",
  "status",
  "note",
] as const;

type Column = (typeof columns)[number];

function preferences(): { order: Column[]; hidden: Column[]; widths: Record<string, number> } {
  try {
    const value = JSON.parse(localStorage.getItem("ledger.columns") ?? "null");
    const order = columns.filter((c) => !value?.order?.includes(c));
    for (const c of value?.order ?? []) {
      if (columns.includes(c) && !order.includes(c)) order.push(c);
    }
    return {
      order,
      hidden: (value?.hidden ?? ["status", "note"]).filter((c: Column) => columns.includes(c)),
      widths: value?.widths ?? {},
    };
  } catch {
    return { order: [...columns], hidden: ["status", "note"], widths: {} };
  }
}

function localDay(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function LedgerTable({
  from,
  to,
  search,
  kind,
  language,
  version,
  catalog,
  showNetBalance = true,
  disabled,
  onChange,
  onDirty,
  onBusy,
  onEdit,
  onHistory,
  onDetails,
}: {
  from: string;
  to: string;
  search: string;
  kind: "income" | "expense" | undefined;
  language: Language;
  version: number;
  catalog: CatalogItem[];
  showNetBalance?: boolean;
  disabled: boolean;
  onChange: () => void;
  onDirty: (dirty: boolean) => void;
  onBusy: (busy: boolean) => void;
  onEdit: (row: ReportRow) => void;
  onHistory: (id: number) => void;
  onDetails: (row: ReportRow) => void;
}) {
  const t = translations[language];
  const w = gridCopy[language];
  const tr = (fr: string, en: string, he: string) =>
    language === "fr" ? fr : language === "he" ? he : en;
  const lock = useRef(false);

  const [loaded, setLoaded] = useState<{ scope: string; rows: ReportRow[] }>();
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [reload, setReload] = useState(0);
  const scope = JSON.stringify([from, to, search, version, reload]);
  const rows = loaded?.scope === scope ? loaded.rows : undefined;

  const [editing, setEditing] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [selected, setSelected] = useState<number[]>([]);
  const [filters, setFilters] = useState({ category: "", paymentMethod: "", status: "" });
  const [sort, setSort] = useState<{ field: Column; direction: "asc" | "desc" }>({
    field: "occurredOn",
    direction: "desc",
  });
  const [secondary, setSecondary] = useState<{ field: Column | ""; direction: "asc" | "desc" }>({
    field: "",
    direction: "asc",
  });
  const [group, setGroup] = useState<"" | "category" | "payment">("");
  const [globalTotals, setGlobalTotals] = useState<
    { incomeMicros: string; expenseMicros: string; count: number }[]
  >();
  const [context, setContext] = useState<{ row: ReportRow; x: number; y: number }>();
  const [prefs, setPrefs] = useState(preferences);
  const [page, setPage] = useState(0);
  const [paste, setPaste] = useState("");
  const [bulkField, setBulkField] = useState<"category" | "paymentMethod">("category");
  const [bulkValue, setBulkValue] = useState("");

  useEffect(() => {
    const close = () => setContext(undefined);
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("click", close);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("keydown", key);
    };
  }, []);

  const pending = Object.values(drafts);
  const dirty = pending.length > 0;

  useEffect(() => {
    onDirty(dirty);
    return () => onDirty(false);
  }, [dirty, onDirty]);

  useEffect(() => {
    const handler = (event: BeforeUnloadEvent) => {
      if (dirty) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);

  useEffect(() => {
    localStorage.setItem("ledger.columns", JSON.stringify(prefs));
  }, [prefs]);

  useEffect(() => {
    let active = true;
    setLoaded(undefined);
    setError("");
    setSelected([]);
    setPage(0);
    if (!from || !to || from > to) {
      setError(t.filterError);
      return;
    }
    invoke<ReportRow[]>("report_rows", { from, to, search })
      .then((data) => {
        if (active) setLoaded({ scope, rows: data });
      })
      .catch(() => {
        if (active) setError(t.error);
      });
    return () => {
      active = false;
    };
  }, [from, to, search, scope, t.error, t.filterError]);

  useEffect(() => {
    let active = true;
    setGlobalTotals(undefined);
    Promise.all([
      invoke<{ incomeMicros: string; expenseMicros: string; count: number }>("ledger_totals", {
        from: "0001-01-01",
        to: "9999-12-31",
        kind: kind ?? null,
      }),
      invoke<{ incomeMicros: string; expenseMicros: string; count: number }>("ledger_totals", {
        from,
        to,
        kind: kind ?? null,
      }),
    ])
      .then((value) => {
        if (active) setGlobalTotals(value);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [from, to, kind, version, reload]);

  const filtered = useMemo(
    () =>
      sortGridMulti(
        (rows ?? []).filter(
          (row) =>
            (!kind || row.kind === kind) &&
            (!filters.category ||
              categoryAllocations(row).some(
                (a) => (a.category || null) === JSON.parse(filters.category),
              )) &&
            (!filters.paymentMethod ||
              (row.paymentMethod || null) === JSON.parse(filters.paymentMethod)) &&
            (!filters.status || row.status === filters.status),
        ),
        [sort, ...(secondary.field ? [{ field: secondary.field, direction: secondary.direction }] : [])],
      ),
    [rows, kind, filters, sort, secondary],
  );

  const pageCount = Math.max(1, Math.ceil(filtered.length / 50));
  const current = Math.min(page, pageCount - 1);
  const pageRows = filtered.slice(current * 50, current * 50 + 50);
  const selection = (rows ?? []).filter((r) => selected.includes(r.id));
  const shown = prefs.order.filter((c) => !prefs.hidden.includes(c));
  const labels: Record<Column, string> = {
    occurredOn: t.date,
    title: t.title,
    kind: t.kind,
    amountMicros: t.amount,
    category: t.category,
    paymentMethod: t.paymentMethod,
    status: t.status,
    note: t.note,
  };

  const totals = (data: ReportRow[]) =>
    data
      .filter((r) => r.status === "realized")
      .reduce(
        (s, r) => {
          s[r.kind === "income" ? "income" : "expense"] += BigInt(r.amountMicros);
          return s;
        },
        { income: 0n, expense: 0n },
      );

  const summary = totals(filtered);
  const selectedSummary = totals(selection);
  const money = (n: bigint) => formatIls(n, locales[language]);

  function update(draft: Draft, field: keyof Draft, value: string) {
    setDrafts((previous) => ({ ...previous, [draft.key]: { ...draft, [field]: value } }));
    setMessage("");
  }

  function revealEntryColumns() {
    setPrefs((previous) => ({
      ...previous,
      hidden: previous.hidden.filter((c) => !["occurredOn", "title", "amountMicros"].includes(c)),
    }));
  }

  function add(rowKind: Draft["kind"]) {
    if (pending.length >= 1000) {
      setError(w.limit);
      return;
    }
    const key = crypto.randomUUID();
    setDrafts((previous) => ({
      ...previous,
      [key]: {
        key,
        id: null,
        revision: null,
        title: "",
        kind: rowKind,
        status: "realized",
        occurredOn: localDay(),
        amount: "",
        category: "",
        paymentMethod: "",
        note: "",
      },
    }));
    revealEntryColumns();
    setEditing(true);
  }

  function duplicate(row: ReportRow) {
    if (pending.length >= 1000) {
      setError(w.limit);
      return;
    }
    const key = crypto.randomUUID();
    const draft = { ...draftFromRow(row), key, id: null, revision: null };
    setDrafts((previous) => ({ ...previous, [key]: draft }));
    revealEntryColumns();
    setEditing(true);
  }

  async function run(action: () => Promise<void>) {
    if (lock.current || disabled) return;
    lock.current = true;
    onBusy(true);
    setError("");
    setMessage("");
    try {
      await action();
    } catch (err) {
      setError(
        err === "conflict"
          ? t.conflict
          : err instanceof Error && err.message.startsWith(w.invalid)
            ? err.message
            : t.error,
      );
    } finally {
      lock.current = false;
      onBusy(false);
    }
  }

  async function discard(): Promise<boolean> {
    if (!dirty) {
      setEditing(false);
      setMessage("");
      return true;
    }
    const confirmed = await confirmDialog({ language, message: w.discardConfirm, danger: true });
    if (confirmed) {
      setDrafts({});
      setEditing(false);
      setMessage("");
      return true;
    }
    return false;
  }

  async function trashRows(targetRows: { id: number; revision: number }[]) {
    const confirmed = await confirmDialog({ language, message: w.deleteConfirm, danger: true });
    if (!confirmed) return;
    await run(async () => {
      await invoke("trash_grid", { rows: targetRows });
      notifyToast(
        tr("Opération(s) déplacée(s) vers la corbeille.", "Moved to trash.", "הועבר לסל המחזור."),
        "info",
      );
      onChange();
    });
  }

  function preparePaste(rowKind: Draft["kind"]) {
    try {
      const parsed = pastedDrafts(paste, rowKind);
      if (!parsed.length) {
        setError(w.skipEmpty);
        return;
      }
      if (parsed.length + pending.length > 1000) throw Error("size");
      setDrafts((previous) => {
        const next = { ...previous };
        for (const row of parsed) {
          const key = crypto.randomUUID();
          next[key] = { ...row, key };
        }
        return next;
      });
      revealEntryColumns();
      setEditing(true);
      setPaste("");
      setError("");
    } catch {
      setError(`${w.invalid} ${w.limit}`);
    }
  }

  function bulk() {
    try {
      if (new Set([...pending.map((d) => d.key), ...selection.map((r) => `saved-${r.id}`)]).size > 1000) {
        throw Error("size");
      }
      setDrafts((previous) => {
        const next = { ...previous };
        for (const row of selection) {
          const draft = next[`saved-${row.id}`] ?? draftFromRow(row);
          next[draft.key] = { ...draft, [bulkField]: bulkValue };
        }
        return next;
      });
      setEditing(true);
    } catch {
      setError(w.limit);
    }
  }

  function cell(draft: Draft, column: Column) {
    if (column === "kind") return t[draft.kind];
    if (column === "status") {
      return (
        <select
          aria-label={t.status}
          disabled={disabled}
          value={draft.status}
          onChange={(e) => update(draft, "status", e.target.value)}
        >
          {(["realized", "planned", "pending"] as const).map((s) => (
            <option key={s} value={s}>
              {t[s]}
            </option>
          ))}
        </select>
      );
    }
    const field = column === "amountMicros" ? "amount" : column;
    const list =
      column === "category"
        ? `grid-${draft.kind}-categories`
        : column === "paymentMethod"
          ? "grid-payments"
          : undefined;
    if (column === "note") {
      return (
        <textarea
          aria-label={labels[column]}
          disabled={disabled}
          rows={2}
          value={draft.note}
          onChange={(e) => update(draft, "note", e.target.value)}
        />
      );
    }
    return (
      <input
        aria-label={labels[column]}
        disabled={disabled}
        type={column === "occurredOn" ? "date" : "text"}
        list={list}
        maxLength={column === "title" ? 200 : undefined}
        value={draft[field]}
        onChange={(e) => update(draft, field, e.target.value)}
      />
    );
  }

  function display(row: ReportRow, column: Column) {
    if (column === "amountMicros") return money(BigInt(row.amountMicros));
    if (column === "kind") return t[row.kind as "income" | "expense"];
    if (column === "status") return t[row.status as "realized" | "planned" | "pending"];
    return row[column] ?? "";
  }

  const extras = pending.filter((d) => d.id === null || !pageRows.some((r) => r.id === d.id));

  return (
    <section className="grid-ledger">
      <div className="totals">
        {[
          [t.income, summary.income],
          [t.expense, summary.expense],
          ...(showNetBalance ? [[t.balance, summary.income - summary.expense]] : []),
        ].map(([label, value]) => (
          <div className="metric surface" key={String(label)}>
            <span>{String(label)}</span>
            <strong>
              <bdi>{money(value as bigint)}</bdi>
            </strong>
          </div>
        ))}
      </div>

      {globalTotals && (
        <details className="surface totals-detail">
          <summary>
            {tr(
              "Total général et total de la période",
              "Overall and period totals",
              "סיכומים כלליים ולתקופה",
            )}
          </summary>
          {globalTotals.map((value, i) => (
            <p key={i}>
              {i === 0 ? tr("Toutes les dates", "All dates", "כל התאריכים") : `${from} – ${to}`} ·{" "}
              {t.income}: {money(BigInt(value.incomeMicros))} · {t.expense}:{" "}
              {money(BigInt(value.expenseMicros))}
              {showNetBalance && (
                <>
                  {" "}
                  · {t.balance}:{" "}
                  {money(BigInt(value.incomeMicros) - BigInt(value.expenseMicros))}
                </>
              )}{" "}
              · {t.count}: {value.count}
            </p>
          ))}
        </details>
      )}

      <p className="muted-note">
        {t.realizedTotals} · {t.count} : {filtered.length}
      </p>

      <fieldset disabled={disabled} className="grid-controls">
        <div className="settings">
          <button type="button" onClick={() => setEditing((v) => !v)} aria-pressed={editing}>
            {w.edit}
          </button>
          {kind !== "income" && (
            <button type="button" onClick={() => add("expense")}>
              {w.addExpense}
            </button>
          )}
          {kind !== "expense" && (
            <button type="button" onClick={() => add("income")}>
              {w.addIncome}
            </button>
          )}
          <button
            type="button"
            className={dirty ? "primary" : ""}
            disabled={!dirty}
            onClick={() =>
              void run(async () => {
                const changes = pending.map((draft, index) => {
                  try {
                    return gridPayload(draft);
                  } catch {
                    throw new Error(`${w.invalid} #${index + 1} · ${draft.title}`);
                  }
                });
                await invoke("save_grid", { changes });
                setDrafts({});
                setEditing(false);
                setMessage(w.saved);
                notifyToast(w.saved, "success");
                onChange();
              })
            }
          >
            {w.save} ({pending.length})
          </button>
          <button type="button" disabled={!dirty} onClick={() => void discard()}>
            {w.discard}
          </button>
          <button
            type="button"
            onClick={() => {
              void discard().then((ok) => {
                if (ok) setReload((v) => v + 1);
              });
            }}
          >
            {w.refresh}
          </button>
          <button
            type="button"
            disabled={!rows}
            onClick={() =>
              void run(async () => {
                const saved = await saveText("operations.csv", transactionsCsv(filtered));
                if (saved) notifyToast(tr("Export CSV enregistré.", "CSV exported.", "קובץ CSV נשמר."), "success");
              })
            }
          >
            {w.export}
          </button>
          <button
            type="button"
            disabled={!selection.length}
            onClick={() =>
              void run(async () => {
                const saved = await saveText("operations.csv", transactionsCsv(selection));
                if (saved) notifyToast(tr("Sélection exportée en CSV.", "Selection exported.", "הבחירה יוצאה ל־CSV."), "success");
              })
            }
          >
            {w.exportSelected}
          </button>
          <button
            type="button"
            disabled={!rows}
            onClick={() =>
              void run(async () => {
                const saved = await saveBytes(
                  "operations.xlsx",
                  writeXlsx([transactionsSheet(filtered)], language === "he"),
                );
                if (saved) notifyToast(tr("Export Excel enregistré.", "Excel exported.", "קובץ Excel נשמר."), "success");
              })
            }
          >
            Excel
          </button>
          <button
            type="button"
            disabled={!selection.length}
            onClick={() =>
              void run(async () => {
                const saved = await saveBytes(
                  "selection.xlsx",
                  writeXlsx([transactionsSheet(selection)], language === "he"),
                );
                if (saved) notifyToast(tr("Sélection exportée en Excel.", "Selection exported.", "הבחירה יוצאה ל־Excel."), "success");
              })
            }
          >
            Excel · {w.selected}
          </button>
        </div>

        <div className="filters surface">
          {(["category", "paymentMethod"] as const).map((field) => (
            <label key={field}>
              {field === "category" ? t.category : t.paymentMethod}
              <select
                value={filters[field]}
                onChange={(e) => {
                  setFilters({ ...filters, [field]: e.target.value });
                  setPage(0);
                }}
              >
                <option value="">{w.all}</option>
                <option value="null">—</option>
                {Array.from(
                  new Set(
                    (rows ?? [])
                      .filter((r) => !kind || r.kind === kind)
                      .flatMap((r) =>
                        field === "category"
                          ? categoryAllocations(r).map((a) => a.category)
                          : [r.paymentMethod],
                      )
                      .filter((v): v is string => Boolean(v)),
                  ),
                )
                  .sort()
                  .map((v) => (
                    <option key={v} value={JSON.stringify(v)}>
                      {v}
                    </option>
                  ))}
              </select>
            </label>
          ))}
          <label>
            {t.status}
            <select
              value={filters.status}
              onChange={(e) => {
                setFilters({ ...filters, status: e.target.value });
                setPage(0);
              }}
            >
              <option value="">{w.all}</option>
              {(["realized", "planned", "pending"] as const).map((s) => (
                <option key={s} value={s}>
                  {t[s]}
                </option>
              ))}
            </select>
          </label>
        </div>

        <details className="surface column-options">
          <summary>{w.columns}</summary>
          {prefs.order.map((c, i) => (
            <div className="settings" key={c}>
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={!prefs.hidden.includes(c)}
                  onChange={(e) =>
                    setPrefs({
                      ...prefs,
                      hidden: e.target.checked
                        ? prefs.hidden.filter((v) => v !== c)
                        : [...prefs.hidden, c],
                    })
                  }
                />
                {labels[c]}
              </label>
              <input
                aria-label={labels[c]}
                type="number"
                min="80"
                max="500"
                value={prefs.widths[c] ?? 160}
                onChange={(e) =>
                  setPrefs({
                    ...prefs,
                    widths: {
                      ...prefs.widths,
                      [c]: Math.max(80, Math.min(500, Number(e.target.value))),
                    },
                  })
                }
              />
              <button
                type="button"
                disabled={i === 0}
                onClick={() => {
                  const order = [...prefs.order];
                  [order[i - 1], order[i]] = [order[i], order[i - 1]];
                  setPrefs({ ...prefs, order });
                }}
              >
                ↑
              </button>
              <button
                type="button"
                disabled={i === prefs.order.length - 1}
                onClick={() => {
                  const order = [...prefs.order];
                  [order[i + 1], order[i]] = [order[i], order[i + 1]];
                  setPrefs({ ...prefs, order });
                }}
              >
                ↓
              </button>
            </div>
          ))}
        </details>

        <details className="surface paste-panel">
          <summary>{w.paste}</summary>
          <p className="muted-note">{w.pasteHelp}</p>
          <textarea
            aria-label={w.paste}
            rows={5}
            value={paste}
            onChange={(e) => setPaste(e.target.value)}
          />
          <div className="settings">
            {kind !== "income" && (
              <button type="button" onClick={() => preparePaste("expense")}>
                {w.pasteExpense}
              </button>
            )}
            {kind !== "expense" && (
              <button type="button" onClick={() => preparePaste("income")}>
                {w.pasteIncome}
              </button>
            )}
          </div>
        </details>

        {selection.length > 0 && (
          <div className="surface bulk-panel">
            <p>
              {w.selected} : {selection.length}
              {showNetBalance ? (
                <>
                  {" "}
                  · {w.selectionTotal} : {money(selectedSummary.income - selectedSummary.expense)}
                </>
              ) : (
                <>
                  {" "}
                  · {t.income} : {money(selectedSummary.income)} · {t.expense} :{" "}
                  {money(selectedSummary.expense)}
                </>
              )}
            </p>
            <div className="settings">
              <select
                aria-label={t.actions}
                value={bulkField}
                onChange={(e) => setBulkField(e.target.value as typeof bulkField)}
              >
                <option value="category">{w.bulkCategory}</option>
                <option value="paymentMethod">{w.bulkPayment}</option>
              </select>
              <input
                aria-label={bulkField === "category" ? t.category : t.paymentMethod}
                value={bulkValue}
                onChange={(e) => setBulkValue(e.target.value)}
              />
              <button type="button" onClick={bulk}>
                {w.apply}
              </button>
              <button
                type="button"
                onClick={() =>
                  void run(async () => {
                    await navigator.clipboard.writeText(
                      selection
                        .map((r) =>
                          [
                            csvCell(r.occurredOn),
                            csvCell(r.title),
                            decimalAmount(BigInt(r.amountMicros)),
                            csvCell(r.category ?? ""),
                            csvCell(r.paymentMethod ?? ""),
                            csvCell(r.note ?? ""),
                          ].join("\t"),
                        )
                        .join("\r\n"),
                    );
                    setMessage(w.copied);
                    notifyToast(w.copied, "success");
                  })
                }
              >
                {w.copy}
              </button>
              <button
                type="button"
                disabled={dirty}
                onClick={() =>
                  void trashRows(selection.map((r) => ({ id: r.id, revision: r.revision! })))
                }
              >
                {t.remove}
              </button>
            </div>
          </div>
        )}

        <details className="surface">
          <summary>
            {tr("Tri multiple et regroupement", "Multiple sorting and grouping", "מיון מרובה וקיבוץ")}
          </summary>
          <div className="fields">
            <label>
              {tr("Tri principal", "Primary sort", "מיון ראשי")}
              <select
                value={sort.field}
                onChange={(e) => setSort({ ...sort, field: e.target.value as Column })}
              >
                {columns.map((c) => (
                  <option key={c} value={c}>
                    {labels[c]}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              onClick={() => setSort({ ...sort, direction: sort.direction === "asc" ? "desc" : "asc" })}
            >
              {sort.direction === "asc" ? "↑" : "↓"}
            </button>
            <label>
              {tr("Puis par", "Then by", "לאחר מכן")}
              <select
                value={secondary.field}
                onChange={(e) =>
                  setSecondary({ ...secondary, field: e.target.value as Column | "" })
                }
              >
                <option value="">—</option>
                {columns
                  .filter((c) => c !== sort.field)
                  .map((c) => (
                    <option key={c} value={c}>
                      {labels[c]}
                    </option>
                  ))}
              </select>
            </label>
            <button
              type="button"
              onClick={() =>
                setSecondary({
                  ...secondary,
                  direction: secondary.direction === "asc" ? "desc" : "asc",
                })
              }
            >
              {secondary.direction === "asc" ? "↑" : "↓"}
            </button>
            <label>
              {tr("Regrouper", "Group", "קיבוץ")}
              <select value={group} onChange={(e) => setGroup(e.target.value as typeof group)}>
                <option value="">—</option>
                <option value="category">{t.category}</option>
                <option value="payment">{t.paymentMethod}</option>
              </select>
            </label>
          </div>
        </details>
      </fieldset>

      {group && (
        <div className="surface table-scroll">
          <table>
            <thead>
              <tr>
                <th>{group === "category" ? t.category : t.paymentMethod}</th>
                <th>{t.income}</th>
                <th>{t.expense}</th>
                <th>{t.count}</th>
              </tr>
            </thead>
            <tbody>
              {summarize(filtered, group).map((b) => (
                <tr key={b.name}>
                  <th>
                    <button
                      type="button"
                      onClick={() => {
                        setFilters({
                          ...filters,
                          [group === "category" ? "category" : "paymentMethod"]: JSON.stringify(
                            b.name || null,
                          ),
                        });
                        setPage(0);
                      }}
                    >
                      {b.name || "—"}
                    </button>
                  </th>
                  <td className="numeric">{money(b.income)}</td>
                  <td className="numeric">{money(b.expense)}</td>
                  <td>{b.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {dirty && (
        <p role="status" className="muted-note">
          {tr(
            "Les totaux, copies et exports portent sur les opérations enregistrées. Enregistrez les lignes préparées pour les inclure.",
            "Totals, copies and exports include saved transactions. Save prepared rows to include them.",
            "הסיכומים, ההעתקות והייצוא כוללים פעולות שנשמרו. שמרו את השורות כדי לכלול אותן.",
          )}
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {message && <p role="status">{message}</p>}
      {!rows && !error && <p role="status">{w.loading}</p>}

      <div className="surface table-scroll grid-scroll">
        <table>
          <thead>
            <tr>
              <th>
                <input
                  type="checkbox"
                  disabled={disabled || !pageRows.length}
                  aria-label={w.selectPage}
                  checked={pageRows.length > 0 && pageRows.every((r) => selected.includes(r.id))}
                  onChange={(e) =>
                    setSelected(
                      e.target.checked
                        ? Array.from(new Set([...selected, ...pageRows.map((r) => r.id)]))
                        : selected.filter((id) => !pageRows.some((r) => r.id === id)),
                    )
                  }
                />
              </th>
              {shown.map((c) => (
                <th
                  key={c}
                  style={{ minWidth: prefs.widths[c] ?? 160 }}
                  aria-sort={
                    sort.field === c
                      ? sort.direction === "asc"
                        ? "ascending"
                        : "descending"
                      : "none"
                  }
                >
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() =>
                      setSort({
                        field: c,
                        direction: sort.field === c && sort.direction === "asc" ? "desc" : "asc",
                      })
                    }
                  >
                    {labels[c]} {sort.field === c ? (sort.direction === "asc" ? "↑" : "↓") : ""}
                  </button>
                </th>
              ))}
              <th>{t.actions}</th>
            </tr>
          </thead>
          <tbody>
            {pageRows.map((row) => {
              const draft = drafts[`saved-${row.id}`];
              const editable = draft || (editing ? draftFromRow(row) : undefined);
              return (
                <tr
                  key={row.id}
                  tabIndex={0}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    if (!disabled) {
                      setContext({
                        row,
                        x: Math.max(8, Math.min(e.clientX, window.innerWidth - 240)),
                        y: Math.max(8, Math.min(e.clientY, window.innerHeight - 240)),
                      });
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.shiftKey && e.key === "F10") {
                      e.preventDefault();
                      const rect = e.currentTarget.getBoundingClientRect();
                      setContext({
                        row,
                        x: Math.min(rect.left, window.innerWidth - 240),
                        y: Math.min(rect.top, window.innerHeight - 240),
                      });
                    }
                  }}
                  className={draft ? "dirty-row" : ""}
                >
                  <td>
                    <input
                      type="checkbox"
                      disabled={disabled}
                      aria-label={`${w.select} ${row.title}`}
                      checked={selected.includes(row.id)}
                      onChange={(e) =>
                        setSelected(
                          e.target.checked
                            ? [...selected, row.id]
                            : selected.filter((id) => id !== row.id),
                        )
                      }
                    />
                  </td>
                  {shown.map((c) => (
                    <td key={c} className={c === "amountMicros" ? "numeric" : undefined}>
                      {editable ? cell(editable, c) : <bdi>{display(row, c)}</bdi>}
                    </td>
                  ))}
                  <td>
                    <div className="row-actions">
                      <button type="button" disabled={disabled || dirty} onClick={() => onEdit(row)}>
                        {t.edit}
                      </button>
                      <button
                        type="button"
                        disabled={disabled || dirty}
                        onClick={() => onDetails(row)}
                      >
                        {t.details}
                      </button>
                      <button type="button" disabled={disabled} onClick={() => duplicate(row)}>
                        {tr("Dupliquer", "Duplicate", "שכפול")}
                      </button>
                      <button type="button" disabled={disabled} onClick={() => onHistory(row.id)}>
                        {tr("Historique", "History", "היסטוריה")}
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
            {extras.map((draft) => (
              <tr className="dirty-row" key={draft.key}>
                <td>•</td>
                {shown.map((c) => (
                  <td key={c}>{cell(draft, c)}</td>
                ))}
                <td>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() =>
                      setDrafts((previous) => {
                        const next = { ...previous };
                        delete next[draft.key];
                        return next;
                      })
                    }
                  >
                    {w.removeDraft}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <footer className="pager">
        <span>
          {w.page} {current + 1}/{pageCount} · {w.dirty} : {pending.length}
        </span>
        <div>
          <button
            type="button"
            disabled={disabled || current === 0}
            onClick={() => setPage(current - 1)}
          >
            {t.previous}
          </button>
          <button
            type="button"
            disabled={disabled || current + 1 >= pageCount}
            onClick={() => setPage(current + 1)}
          >
            {t.next}
          </button>
        </div>
      </footer>

      {(["income", "expense", "payment"] as const).map((k) => (
        <datalist id={k === "payment" ? "grid-payments" : `grid-${k}-categories`} key={k}>
          {availableItems(catalog, k).map((item) => (
            <option key={item.id} value={item.name} />
          ))}
        </datalist>
      ))}

      {context && (
        <div
          className="surface context-menu"
          role="menu"
          style={{ position: "fixed", left: context.x, top: context.y, zIndex: 1000 }}
        >
          <button
            type="button"
            role="menuitem"
            disabled={disabled || dirty}
            onClick={() => onEdit(context.row)}
          >
            {t.edit}
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={disabled || dirty}
            onClick={() => onDetails(context.row)}
          >
            {t.details}
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={disabled}
            onClick={() => duplicate(context.row)}
          >
            {tr("Dupliquer", "Duplicate", "שכפול")}
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => onHistory(context.row.id)}
          >
            {tr("Historique", "History", "היסטוריה")}
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={disabled || dirty}
            onClick={() =>
              void trashRows([{ id: context.row.id, revision: context.row.revision! }])
            }
          >
            {t.remove}
          </button>
        </div>
      )}
    </section>
  );
}
