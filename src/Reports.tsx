import { Suspense, lazy, useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  categoryAllocations,
  summarize,
  transactionsCsv,
  transactionsSheet,
  type ReportRow,
} from "./domain/reports.ts";
import { analysisRows, averageMicros, periodMetrics, type AnalysisFilter } from "./domain/analysis.ts";
import { percentage } from "./domain/annual.ts";
import { writeXlsx } from "./domain/xlsx.ts";
import { saveBytes, saveText } from "./services/exports.ts";
import { decimalAmount, formatIls } from "./domain/money.ts";
import { locales, translations, type Language } from "./locales.ts";
import type { Feature } from "./domain/features.ts";
import { notifyToast } from "./ui/Feedback.tsx";

const FinancialChart = lazy(() => import("./FinancialChart.tsx"));
const fields = ["month", "category", "payment", "year"] as const;

export function Reports({
  from,
  to,
  search,
  language,
  version,
  features = [],
  showNetBalance = true,
}: {
  from: string;
  to: string;
  search: string;
  language: Language;
  version: number;
  features?: Feature[];
  showNetBalance?: boolean;
}) {
  const t = translations[language];
  const tr = (fr: string, en: string, he: string) =>
    language === "fr" ? fr : language === "he" ? he : en;
  const money = (n: bigint) => formatIls(n, locales[language]);

  const [loaded, setLoaded] = useState<{
    scope: string;
    rows: ReportRow[];
    previous: ReportRow[];
  }>();
  const [error, setError] = useState("");
  const [field, setField] = useState<(typeof fields)[number]>("month");
  const [selected, setSelected] = useState<string | null>(null);
  const [compare, setCompare] = useState(false);
  const [beforeFrom, setBeforeFrom] = useState("2025-01-01");
  const [beforeTo, setBeforeTo] = useState("2025-12-31");
  const [filter, setFilter] = useState<AnalysisFilter>({
    category: "",
    payment: "",
    project: "",
    tag: "",
    nature: "",
    necessity: "",
  });

  const scope = JSON.stringify([from, to, search, version, compare, beforeFrom, beforeTo]);
  const rows = loaded?.scope === scope ? loaded.rows : undefined;

  useEffect(() => {
    let active = true;
    setLoaded(undefined);
    setError("");
    if (
      !from ||
      !to ||
      from > to ||
      (compare && (!beforeFrom || !beforeTo || beforeFrom > beforeTo))
    ) {
      setError(t.filterError);
      return;
    }
    Promise.all([
      invoke<ReportRow[]>("report_rows", { from, to, search }),
      compare
        ? invoke<ReportRow[]>("report_rows", { from: beforeFrom, to: beforeTo, search })
        : Promise.resolve([]),
    ])
      .then(([currentRows, previousRows]) => {
        if (active) setLoaded({ scope, rows: currentRows, previous: previousRows });
      })
      .catch(() => {
        if (active) setError(t.error);
      });
    return () => {
      active = false;
    };
  }, [scope]);

  useEffect(() => setSelected(null), [field, scope, JSON.stringify(filter)]);

  const filtered = useMemo(() => analysisRows(rows ?? [], filter), [rows, filter]);
  const previous = analysisRows(loaded?.scope === scope ? loaded.previous : [], filter);
  const buckets = useMemo(() => summarize(filtered, field), [filtered, field]);
  const metrics = periodMetrics(filtered);
  const old = periodMetrics(previous);

  const choices = {
    category: Array.from(
      new Set((rows ?? []).flatMap((r) => categoryAllocations(r).map((a) => a.category))),
    )
      .filter(Boolean)
      .sort(),
    payment: Array.from(new Set((rows ?? []).map((r) => r.paymentMethod ?? "")))
      .filter(Boolean)
      .sort(),
  };

  const names = {
    month: tr("Par mois", "By month", "לפי חודש"),
    category: tr("Par catégorie", "By category", "לפי קטגוריה"),
    payment: tr("Par paiement", "By payment", "לפי תשלום"),
    year: tr("Par année", "By year", "לפי שנה"),
  };

  const detail =
    selected === null
      ? []
      : filtered.filter(
          (r) =>
            r.status === "realized" &&
            (field === "category"
              ? categoryAllocations(r).some((a) => a.category === selected)
              : field === "payment"
                ? (r.paymentMethod ?? "") === selected
                : field === "month"
                  ? r.occurredOn.slice(0, 7) === selected
                  : r.occurredOn.slice(0, 4) === selected),
        );

  async function exportFile(xlsx: boolean) {
    try {
      const saved = xlsx
        ? await saveBytes(
            `analyse-${from}-${to}.xlsx`,
            writeXlsx(
              [
                transactionsSheet(filtered),
                {
                  name: tr("Synthèse", "Summary", "סיכום"),
                  rows: [
                    showNetBalance
                      ? [names[field], t.income, t.expense, t.balance, t.count]
                      : [names[field], t.income, t.expense, t.count],
                    ...buckets.map((b) =>
                      showNetBalance
                        ? [
                            b.name,
                            { number: decimalAmount(b.income) },
                            { number: decimalAmount(b.expense) },
                            { number: decimalAmount(b.income - b.expense) },
                            b.count,
                          ]
                        : [
                            b.name,
                            { number: decimalAmount(b.income) },
                            { number: decimalAmount(b.expense) },
                            b.count,
                          ],
                    ),
                  ],
                },
              ],
              language === "he",
            ),
          )
        : await saveText(`transactions-${from}-${to}.csv`, transactionsCsv(filtered));
      if (saved) {
        notifyToast(
          xlsx
            ? tr("Analyse exportée en Excel.", "Excel analysis exported.", "הניתוח יוצא ל־Excel.")
            : tr("Export CSV enregistré.", "CSV exported.", "קובץ CSV נשמר."),
          "success",
        );
      }
    } catch {
      setError(t.error);
    }
  }

  const noName = tr("Non renseigné", "Unspecified", "לא צוין");

  return (
    <section className="reports">
      <div className="page-title">
        <h1>{tr("Analyses", "Analysis", "ניתוח")}</h1>
        <div className="row-actions no-print">
          <button type="button" disabled={!rows} onClick={() => void exportFile(false)}>
            CSV
          </button>
          <button type="button" disabled={!rows} onClick={() => void exportFile(true)}>
            Excel
          </button>
          <button type="button" onClick={() => window.print()}>
            {tr("Enregistrer en PDF", "Save as PDF", "שמירה כ־PDF")}
          </button>
        </div>
      </div>

      <p>
        {from} – {to}
        {search && ` · ${search}`}
      </p>
      <p className="muted-note">
        {tr(
          "Les analyses portent sur les opérations réalisées. Les exports incluent tous les statuts filtrés.",
          "Analysis uses actual transactions. Exports include all filtered statuses.",
          "הניתוח כולל פעולות שבוצעו. הייצוא כולל את כל הסטטוסים שסוננו.",
        )}
      </p>

      <details className="surface no-print">
        <summary>
          {tr("Filtres et comparaison", "Filters and comparison", "מסננים והשוואה")}
        </summary>
        <div className="fields">
          {(["category", "payment"] as const).map((k) => (
            <label key={k}>
              {k === "category" ? t.category : t.paymentMethod}
              <select
                value={filter[k]}
                onChange={(e) => setFilter({ ...filter, [k]: e.target.value })}
              >
                <option value="">{tr("Tous", "All", "הכול")}</option>
                {choices[k].map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </label>
          ))}
          {(["project", "tag"] as const).map((k) => (
            <label key={k}>
              {k === "project"
                ? tr("Projet", "Project", "פרויקט")
                : tr("Étiquette", "Tag", "תגית")}
              <select
                value={filter[k]}
                onChange={(e) => setFilter({ ...filter, [k]: e.target.value })}
              >
                <option value="">{tr("Tous", "All", "הכול")}</option>
                {features
                  .filter((f) => f.kind === k)
                  .map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
              </select>
            </label>
          ))}
          <label>
            {tr("Nature", "Nature", "אופי")}
            <select
              value={filter.nature}
              onChange={(e) => setFilter({ ...filter, nature: e.target.value })}
            >
              <option value="">—</option>
              <option value="fixed">{tr("Fixe", "Fixed", "קבועה")}</option>
              <option value="variable">{tr("Variable", "Variable", "משתנה")}</option>
            </select>
          </label>
          <label>
            {tr("Nécessité", "Necessity", "נחיצות")}
            <select
              value={filter.necessity}
              onChange={(e) => setFilter({ ...filter, necessity: e.target.value })}
            >
              <option value="">—</option>
              <option value="essential">{tr("Essentielle", "Essential", "הכרחית")}</option>
              <option value="optional">{tr("Facultative", "Optional", "רשות")}</option>
            </select>
          </label>
        </div>
        <label className="checkbox-label">
          <input
            type="checkbox"
            checked={compare}
            onChange={(e) => setCompare(e.target.checked)}
          />
          {tr("Comparer une autre période", "Compare another period", "השוואת תקופה נוספת")}
        </label>
        {compare && (
          <div className="fields">
            <label>
              {t.from}
              <input
                type="date"
                value={beforeFrom}
                onChange={(e) => setBeforeFrom(e.target.value)}
              />
            </label>
            <label>
              {t.to}
              <input type="date" value={beforeTo} onChange={(e) => setBeforeTo(e.target.value)} />
            </label>
          </div>
        )}
      </details>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {!rows ? (
        <p role="status">{t.working}</p>
      ) : (
        <>
          <section className="totals">
            {[
              [t.income, metrics.income],
              [t.expense, metrics.expense],
              ...(showNetBalance ? [[t.balance, metrics.net]] : []),
            ].map(([name, value]) => (
              <div className="metric surface" key={String(name)}>
                <span>{String(name)}</span>
                <strong>
                  <bdi>{money(value as bigint)}</bdi>
                </strong>
              </div>
            ))}
          </section>
          <p className="muted-note">
            {t.count}: {metrics.count} ·{" "}
            {tr("Moyenne par opération", "Average per transaction", "ממוצע לפעולה")}:{" "}
            {money(averageMicros(metrics.income + metrics.expense, metrics.count))}
          </p>

          {compare && (
            <div className="surface table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>
                      {beforeFrom} – {beforeTo}
                    </th>
                    <th>{tr("Référence", "Reference", "ייחוס")}</th>
                    <th>{tr("Actuel", "Current", "נוכחי")}</th>
                    <th>Δ ILS</th>
                    <th>Δ %</th>
                  </tr>
                </thead>
                <tbody>
                  {(
                    [
                      ["income", t.income],
                      ["expense", t.expense],
                      ...(showNetBalance ? ([["net", t.balance]] as const) : []),
                    ] as const
                  ).map(([key, label]) => (
                    <tr key={key}>
                      <th>{label}</th>
                      <td className="numeric">{money(old[key])}</td>
                      <td className="numeric">{money(metrics[key])}</td>
                      <td className="numeric">{money(metrics[key] - old[key])}</td>
                      <td className="numeric">
                        {percentage(metrics[key] - old[key], old[key] < 0n ? -old[key] : old[key]) ??
                          "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <label className="no-print">
            {tr("Regrouper", "Group", "קיבוץ")}
            <select value={field} onChange={(e) => setField(e.target.value as typeof field)}>
              {fields.map((f) => (
                <option key={f} value={f}>
                  {names[f]}
                </option>
              ))}
            </select>
          </label>

          {buckets.length ? (
            <>
              <Suspense fallback={<p role="status">{t.working}</p>}>
                <FinancialChart
                  id={`analysis-${field}`}
                  title={names[field]}
                  labels={buckets.map((b) => b.name || noName)}
                  series={[
                    { name: t.income, values: buckets.map((b) => b.income), color: "#087f78" },
                    { name: t.expense, values: buckets.map((b) => b.expense), color: "#bf5264" },
                  ]}
                  language={language}
                  stacked
                  temporal={field === "month" || field === "year"}
                  onSelect={(i) => setSelected(buckets[i]?.name ?? null)}
                />
              </Suspense>
              <div className="surface table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>{names[field]}</th>
                      <th>{t.income}</th>
                      <th>{t.expense}</th>
                      {showNetBalance && <th>{t.balance}</th>}
                      <th>{tr("Part des dépenses", "Expense share", "חלק מההוצאות")}</th>
                      <th>{t.count}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {buckets.map((b) => (
                      <tr key={b.name}>
                        <th>
                          <button
                            type="button"
                            aria-pressed={selected === b.name}
                            onClick={() => setSelected(b.name)}
                          >
                            <bdi>{b.name || noName}</bdi>
                          </button>
                        </th>
                        <td className="numeric">{money(b.income)}</td>
                        <td className="numeric">{money(b.expense)}</td>
                        {showNetBalance && (
                          <td className="numeric">{money(b.income - b.expense)}</td>
                        )}
                        <td className="numeric">{percentage(b.expense, metrics.expense) ?? "—"}</td>
                        <td>{b.count}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <p>{tr("Aucune opération réalisée.", "No actual transactions.", "אין פעולות שבוצעו.")}</p>
          )}

          {selected !== null && (
            <section className="surface dashboard-block">
              <div className="page-title">
                <h2>
                  <bdi>{selected || noName}</bdi> · {detail.length}
                </h2>
                <button type="button" onClick={() => setSelected(null)}>
                  ×
                </button>
              </div>
              <p className="muted-note">
                {tr(
                  "Détail des opérations, montants complets avant ventilation.",
                  "Transaction details, whole amounts before allocation.",
                  "פרטי פעולות, סכומים מלאים לפני פיצול.",
                )}
              </p>
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>{t.date}</th>
                      <th>{t.title}</th>
                      <th>{t.amount}</th>
                      <th>{t.category}</th>
                      <th>{t.note}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.map((r) => (
                      <tr key={r.id}>
                        <td>{r.occurredOn}</td>
                        <td>
                          <bdi>{r.title}</bdi>
                        </td>
                        <td className="numeric">{money(BigInt(r.amountMicros))}</td>
                        <td>
                          <bdi>{r.category}</bdi>
                        </td>
                        <td>
                          <bdi>{r.note}</bdi>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}
    </section>
  );
}
