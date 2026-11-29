import { Suspense, lazy, useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  annualSummary,
  categoryMatrix,
  categoryMonthlyMatrix,
  comparison,
  monthRange,
  percentage,
  yearRange,
} from "./domain/annual.ts";
import { csvCell, summarize, type ReportRow } from "./domain/reports.ts";
import { decimalAmount, formatIls } from "./domain/money.ts";
import type { CatalogItem } from "./domain/catalog.ts";
import { locales, translations, type Language } from "./locales.ts";
import { financeCopy } from "./financeCopy.ts";
import { saveBytes, saveText } from "./services/exports.ts";
import { writeXlsx, type ExcelCell } from "./domain/xlsx.ts";
import { budgetUsage, type Feature } from "./domain/features.ts";
import { occurrences } from "./domain/recurrence.ts";
import { notifyToast } from "./ui/Feedback.tsx";

const FinancialChart = lazy(() => import("./FinancialChart.tsx"));

export type OverviewMode = "dashboard" | "comparison" | "trends";
export type QuickAction = "expense" | "income" | "import";

type Layout = { order: number[]; hidden: number[]; blocks: string[] };

const defaultBlocks = ["months", "net", "expense", "income", "recent", "previous", "budget", "due"];

function dashboardLayout(): Layout {
  try {
    const parsed = JSON.parse(localStorage.getItem("dashboard.layout") ?? "null");
    return {
      order: Array.from(
        new Set<number>([...(parsed?.order ?? []), ...Array.from({ length: 8 }, (_, i) => i)]),
      ).filter((i) => i >= 0 && i < 8),
      hidden: (parsed?.hidden ?? []).filter((i: number) => i >= 0 && i < 8),
      blocks: parsed?.blocks ?? defaultBlocks,
    };
  } catch {
    return {
      order: Array.from({ length: 8 }, (_, i) => i),
      hidden: [],
      blocks: defaultBlocks,
    };
  }
}

export function TrendChart({
  labels,
  series,
  language,
  title,
}: {
  labels: string[];
  series: { name: string; values: bigint[]; color: string }[];
  language: Language;
  title: string;
}) {
  return (
    <Suspense fallback={<p role="status">{translations[language].working}</p>}>
      <FinancialChart
        id={title}
        title={title}
        labels={labels}
        series={series}
        language={language}
        temporal
      />
    </Suspense>
  );
}

export function FinanceOverview({
  mode,
  language,
  version,
  catalog,
  features = [],
  modules = {},
  showNetBalance = true,
  onQuickAction,
}: {
  mode: OverviewMode;
  language: Language;
  version: number;
  catalog: CatalogItem[];
  features?: Feature[];
  modules?: Record<string, boolean>;
  showNetBalance?: boolean;
  onQuickAction?: (action: QuickAction) => void;
}) {
  const t = translations[language];
  const w = financeCopy[language];
  const tr = (fr: string, en: string, he: string) =>
    language === "fr" ? fr : language === "he" ? he : en;

  const [layout, setLayout] = useState(dashboardLayout);
  useEffect(() => localStorage.setItem("dashboard.layout", JSON.stringify(layout)), [layout]);

  const [year, setYear] = useState(new Date().getFullYear());
  const [start, setStart] = useState(2026);
  const [end, setEnd] = useState(2040);
  const [granularity, setGranularity] = useState<"month" | "year">("month");
  const [kind, setKind] = useState<"income" | "expense">("expense");
  const [category, setCategory] = useState("");
  const [savingsCategory, setSavingsCategory] = useState(
    localStorage.getItem("savings.category") ?? "Epargne / Livret A",
  );
  const [loaded, setLoaded] = useState<{ scope: string; rows: ReportRow[] }>();
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [recorded, setRecorded] = useState<{ ruleId: number; scheduledOn: string }[]>();

  useEffect(() => {
    if (!modules.recurrence) return;
    let active = true;
    invoke<{ ruleId: number; scheduledOn: string }[]>("list_occurrences")
      .then((result) => {
        if (active) setRecorded(result);
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
    };
  }, [modules.recurrence, version]);

  const singleYearMode = mode === "dashboard" || (mode === "trends" && granularity === "month");
  const first = singleYearMode ? year : start;
  const last = singleYearMode ? year : end;
  const budgets = features.filter(
    (f) =>
      f.kind === "budget" &&
      !f.archived &&
      String(f.payload.from).slice(0, 4) <= String(year).padStart(4, "0") &&
      String(f.payload.to).slice(0, 4) >= String(year).padStart(4, "0"),
  );
  const dataFrom =
    mode === "dashboard"
      ? [
          `${String(Math.max(1, year - 1)).padStart(4, "0")}-01-01`,
          ...(modules.budget ? budgets.map((f) => String(f.payload.from)) : []),
        ].sort()[0]
      : `${String(first).padStart(4, "0")}-01-01`;
  const dataTo =
    mode === "dashboard"
      ? [
          `${String(Math.min(9999, year + 1)).padStart(4, "0")}-12-31`,
          ...(modules.budget ? budgets.map((f) => String(f.payload.to)) : []),
        ]
          .sort()
          .at(-1)!
      : `${String(last).padStart(4, "0")}-12-31`;

  const scope = JSON.stringify([first, last, dataFrom, dataTo, version, retry]);
  const rows = loaded?.scope === scope ? loaded.rows : undefined;

  let valid = true;
  try {
    yearRange(first, last);
  } catch {
    valid = false;
  }

  useEffect(() => {
    let active = true;
    setLoaded(undefined);
    setError(false);
    if (!valid) return;
    invoke<ReportRow[]>("report_rows", { from: dataFrom, to: dataTo, search: "" })
      .then((result) => {
        if (active) setLoaded({ scope, rows: result });
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
    };
  }, [first, last, valid, scope]);

  const annual = useMemo(() => annualSummary(rows ?? [], year, savingsCategory), [
    rows,
    year,
    savingsCategory,
  ]);
  const years = valid ? yearRange(first, last) : [];
  const trendPeriods = valid
    ? granularity === "month"
      ? monthRange(first, last)
      : years.map(String)
    : [];
  const summaries = useMemo(
    () => (valid ? comparison(rows ?? [], first, last, savingsCategory) : []),
    [rows, first, last, valid, savingsCategory],
  );
  const knownCategories = catalog.filter((c) => c.kind === kind).map((c) => c.name);
  const matrix = useMemo(
    () =>
      valid
        ? granularity === "month"
          ? categoryMonthlyMatrix(rows ?? [], first, last, kind, knownCategories)
          : categoryMatrix(rows ?? [], first, last, kind, knownCategories)
        : [],
    [rows, first, last, kind, catalog, valid, granularity],
  );
  const selected = matrix.find((c) => c.name === category) ?? matrix[0];
  const money = (v: bigint) => formatIls(v, locales[language]);

  const metrics = [
    {
      name: t.income,
      get: (a: typeof annual) => money(a.income),
      raw: (a: typeof annual) => decimalAmount(a.income),
    },
    {
      name: t.expense,
      get: (a: typeof annual) => money(a.expense),
      raw: (a: typeof annual) => decimalAmount(a.expense),
    },
    {
      name: t.balance,
      get: (a: typeof annual) => money(a.net),
      raw: (a: typeof annual) => decimalAmount(a.net),
    },
    {
      name: w.current,
      get: (a: typeof annual) => money(a.currentExpense),
      raw: (a: typeof annual) => decimalAmount(a.currentExpense),
    },
    {
      name: w.savings,
      get: (a: typeof annual) => money(a.savings),
      raw: (a: typeof annual) => decimalAmount(a.savings),
    },
    {
      name: w.rate,
      get: (a: typeof annual) => percentage(a.savings, a.income) ?? "—",
      raw: (a: typeof annual) => percentage(a.savings, a.income) ?? "",
    },
    {
      name: w.incomeCount,
      get: (a: typeof annual) => String(a.incomeCount),
      raw: (a: typeof annual) => String(a.incomeCount),
    },
    {
      name: w.expenseCount,
      get: (a: typeof annual) => String(a.expenseCount),
      raw: (a: typeof annual) => String(a.expenseCount),
    },
  ];

  const savingsNames = Array.from(
    new Set([savingsCategory, ...catalog.filter((c) => c.kind === "expense").map((c) => c.name)]),
  );
  const blockLabels: Record<string, string> = {
    months: w.months,
    ...(showNetBalance ? { net: t.balance } : {}),
    expense: t.expense,
    income: t.income,
    recent: tr("Opérations récentes", "Recent transactions", "פעולות אחרונות"),
    previous: tr(
      "Comparaison avec l’année précédente",
      "Previous year comparison",
      "השוואה לשנה הקודמת",
    ),
    ...(modules.budget ? { budget: tr("État des budgets", "Budget status", "מצב תקציבים") } : {}),
    ...(modules.recurrence || modules.installments
      ? { due: tr("Échéances connues", "Known due dates", "מועדים ידועים") }
      : {}),
  };

  const annualRows = (rows ?? []).filter(
    (r) => r.occurredOn.slice(0, 4) === String(year).padStart(4, "0"),
  );
  const previous = annualSummary(rows ?? [], year - 1, savingsCategory);
  const localToday = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  const knownOccurrences = new Set((recorded ?? []).map((r) => `${r.ruleId}:${r.scheduledOn}`));
  const dueRows = (rows ?? [])
    .filter((r) => r.status !== "realized" && r.occurredOn >= localToday())
    .map((r) => ({ key: `t-${r.id}`, name: r.title, date: r.occurredOn, amount: r.amountMicros }));
  if (modules.recurrence && recorded) {
    const horizon = new Date(localToday() + "T00:00:00Z");
    horizon.setUTCMonth(horizon.getUTCMonth() + 3);
    for (const rule of features.filter((f) => f.kind === "recurrence")) {
      for (const due of occurrences(rule, horizon.toISOString().slice(0, 10), 10000, knownOccurrences)) {
        if (due.occurredOn >= localToday()) {
          dueRows.push({
            key: `r-${due.ruleId}-${due.scheduledOn}`,
            name: due.name,
            date: due.occurredOn,
            amount: due.amountMicros ?? "",
          });
        }
      }
    }
  }
  dueRows.sort((a, b) => a.date.localeCompare(b.date));

  async function exportCsv(lines: string[][], name: string) {
    const saved = await saveText(
      name,
      "\uFEFF" + lines.map((line) => line.map(csvCell).join(";")).join("\r\n"),
    );
    if (saved) notifyToast(tr("Export CSV enregistré.", "CSV exported.", "קובץ CSV נשמר."), "success");
  }

  async function exportOverview() {
    try {
      const lines: ExcelCell[][] =
        mode === "trends"
          ? [
              [w.category, ...trendPeriods, w.total],
              ...matrix.map((c) => [
                c.name || w.none,
                ...c.values.map((v) => ({ number: decimalAmount(v) })),
                { number: decimalAmount(c.total) },
              ]),
            ]
          : mode === "comparison"
            ? [
                ["ILS", ...years.map(String)],
                ...metrics
                  .map((m, i) => ({ m, i }))
                  .filter(({ i }) => showNetBalance || i !== 2)
                  .map(({ m, i }) => [
                    m.name,
                    ...summaries.map((a) =>
                      i === 5
                        ? m.raw(a)
                        : i === 6 || i === 7
                          ? Number(m.raw(a))
                          : { number: m.raw(a) },
                    ),
                  ]),
              ]
            : [
                showNetBalance ? [t.date, t.income, t.expense, t.balance] : [t.date, t.income, t.expense],
                ...annual.months.map((m) =>
                  showNetBalance
                    ? [
                        m.name,
                        { number: decimalAmount(m.income) },
                        { number: decimalAmount(m.expense) },
                        { number: decimalAmount(m.income - m.expense) },
                      ]
                    : [
                        m.name,
                        { number: decimalAmount(m.income) },
                        { number: decimalAmount(m.expense) },
                      ],
                ),
              ];
      const saved = await saveBytes(
        `${mode}-${first}-${last}.xlsx`,
        writeXlsx([{ name: w[mode], rows: lines }], language === "he"),
      );
      if (saved) notifyToast(tr("Export Excel enregistré.", "Excel exported.", "קובץ Excel נשמר."), "success");
    } catch {
      setError(true);
    }
  }

  return (
    <section className="overview">
      <div className="page-title">
        <h1>{w[mode]}</h1>
        <div className="row-actions no-print">
          <button type="button" disabled={!rows} onClick={() => void exportOverview()}>
            Excel
          </button>
          <button type="button" onClick={() => window.print()}>
            {w.print}
          </button>
        </div>
      </div>

      <div className="filters surface no-print">
        {mode === "trends" && (
          <label>
            {tr("Périodicité", "Granularity", "חלוקה")}
            <select
              value={granularity}
              onChange={(e) => setGranularity(e.target.value as "month" | "year")}
            >
              <option value="month">{tr("Par mois", "By month", "לפי חודש")}</option>
              <option value="year">{tr("Par année", "By year", "לפי שנה")}</option>
            </select>
          </label>
        )}
        {singleYearMode ? (
          <label>
            {w.year}
            <input
              type="number"
              min="1"
              max="9999"
              value={year}
              onChange={(e) => setYear(Number(e.target.value))}
            />
          </label>
        ) : (
          <>
            <label>
              {w.start}
              <input
                type="number"
                min="1"
                max="9999"
                value={start}
                onChange={(e) => setStart(Number(e.target.value))}
              />
            </label>
            <label>
              {w.end}
              <input
                type="number"
                min="1"
                max="9999"
                value={end}
                onChange={(e) => setEnd(Number(e.target.value))}
              />
            </label>
            <button
              type="button"
              onClick={() => {
                setStart(2026);
                setEnd(2040);
              }}
            >
              2026–2040
            </button>
          </>
        )}
        {mode !== "trends" && (
          <label>
            {w.savingsCategory}
            <select
              value={savingsCategory}
              onChange={(e) => {
                setSavingsCategory(e.target.value);
                localStorage.setItem("savings.category", e.target.value);
              }}
            >
              {savingsNames.map((name) => (
                <option key={name} value={name}>
                  {name || w.none}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      <p className="muted-note">
        {w.annualHelp}
        {showNetBalance ? ` ${w.flow}` : ""}
      </p>

      {!valid ? (
        <p role="alert" className="error">
          {w.badYears}
        </p>
      ) : error ? (
        <p role="alert" className="error">
          {t.error}{" "}
          <button type="button" onClick={() => setRetry((n) => n + 1)}>
            {w.retry}
          </button>
        </p>
      ) : !rows ? (
        <p role="status">{t.working}</p>
      ) : mode === "dashboard" ? (
        <>
          {rows.length === 0 && onQuickAction && (
            <section className="surface onboarding-card no-print">
              <h2>
                {tr(
                  "Bienvenue dans Gestion financière",
                  "Welcome to Gestion financière",
                  "ברוכים הבאים לניהול פיננסי",
                )}
              </h2>
              <p className="muted-note">
                {tr(
                  "Votre registre local est prêt. Commencez par importer votre classeur Excel/CSV ou saisir votre première opération.",
                  "Your local ledger is ready. Start by importing your Excel/CSV workbook or recording your first transaction.",
                  "היומן המקומי מוכן. התחילו בייבוא קובץ Excel/CSV או בהזנת הפעולה הראשונה.",
                )}
              </p>
              <div className="row-actions">
                <button
                  type="button"
                  className="primary"
                  onClick={() => onQuickAction("expense")}
                >
                  {t.addExpense}
                </button>
                <button type="button" onClick={() => onQuickAction("income")}>
                  {t.addIncome}
                </button>
                <button type="button" onClick={() => onQuickAction("import")}>
                  {tr("Importer Excel / CSV", "Import Excel / CSV", "ייבוא Excel / CSV")}
                </button>
              </div>
            </section>
          )}

          <p>
            {w.year} {year} · {w.rateHelp}
          </p>
          {annual.count === 0 && <p className="muted-note">{w.emptyYear}</p>}

          <details className="surface no-print">
            <summary>
              {tr("Personnaliser le tableau de bord", "Customize dashboard", "התאמת לוח הבקרה")}
            </summary>
            {layout.order
              .filter((i) => showNetBalance || i !== 2)
              .map((i, position, visibleOrder) => (
                <div className="settings" key={i}>
                  <label className="checkbox-label">
                    <input
                      type="checkbox"
                      checked={!layout.hidden.includes(i)}
                      onChange={(e) =>
                        setLayout({
                          ...layout,
                          hidden: e.target.checked
                            ? layout.hidden.filter((n) => n !== i)
                            : [...layout.hidden, i],
                        })
                      }
                    />
                    {metrics[i].name}
                  </label>
                  <button
                    type="button"
                    disabled={!position}
                    onClick={() => {
                      const order = [...layout.order];
                      const a = order.indexOf(visibleOrder[position - 1]);
                      const b = order.indexOf(i);
                      [order[a], order[b]] = [order[b], order[a]];
                      setLayout({ ...layout, order });
                    }}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    disabled={position === visibleOrder.length - 1}
                    onClick={() => {
                      const order = [...layout.order];
                      const a = order.indexOf(visibleOrder[position + 1]);
                      const b = order.indexOf(i);
                      [order[a], order[b]] = [order[b], order[a]];
                      setLayout({ ...layout, order });
                    }}
                  >
                    ↓
                  </button>
                </div>
              ))}
            {Object.entries(blockLabels).map(([key, label]) => (
              <div className="settings" key={key}>
                <label className="checkbox-label">
                  <input
                    type="checkbox"
                    checked={layout.blocks.includes(key)}
                    onChange={(e) =>
                      setLayout({
                        ...layout,
                        blocks: e.target.checked
                          ? [...layout.blocks, key]
                          : layout.blocks.filter((b) => b !== key),
                      })
                    }
                  />
                  {label}
                </label>
                <button
                  type="button"
                  disabled={layout.blocks.indexOf(key) < 1}
                  onClick={() => {
                    const blocks = [...layout.blocks];
                    const i = blocks.indexOf(key);
                    [blocks[i - 1], blocks[i]] = [blocks[i], blocks[i - 1]];
                    setLayout({ ...layout, blocks });
                  }}
                >
                  ↑
                </button>
              </div>
            ))}
            <button
              type="button"
              onClick={() =>
                setLayout({
                  order: Array.from({ length: 8 }, (_, i) => i),
                  hidden: [],
                  blocks: defaultBlocks,
                })
              }
            >
              {tr("Rétablir la disposition", "Reset layout", "איפוס פריסה")}
            </button>
          </details>

          <div className="annual-metrics">
            {layout.order
              .filter((i) => !layout.hidden.includes(i) && (showNetBalance || i !== 2))
              .map((i) => (
                <div className="metric surface" key={i}>
                  <span>{metrics[i].name}</span>
                  <strong>
                    <bdi>{metrics[i].get(annual)}</bdi>
                  </strong>
                </div>
              ))}
          </div>

          {layout.blocks.map((block) =>
            block === "months" ? (
              <TrendChart
                key={block}
                title={w.months}
                language={language}
                labels={annual.months.map((m) => m.name.slice(5))}
                series={[
                  { name: t.income, color: "#087f78", values: annual.months.map((m) => m.income) },
                  { name: t.expense, color: "#bf5264", values: annual.months.map((m) => m.expense) },
                ]}
              />
            ) : block === "net" && showNetBalance ? (
              <TrendChart
                key={block}
                title={t.balance}
                language={language}
                labels={annual.months.map((m) => m.name.slice(5))}
                series={[
                  {
                    name: t.balance,
                    color: "#7960b2",
                    values: annual.months.map((m) => m.income - m.expense),
                  },
                ]}
              />
            ) : block === "expense" || block === "income" ? (
              (() => {
                const b = summarize(
                  annualRows.filter((r) => r.kind === block),
                  "category",
                );
                return (
                  <Suspense key={block} fallback={<p role="status">{t.working}</p>}>
                    <FinancialChart
                      id={`dashboard-${block}`}
                      title={blockLabels[block]}
                      labels={b.map((item) => item.name || w.none)}
                      series={[
                        {
                          name: blockLabels[block],
                          values: b.map((item) => (block === "expense" ? item.expense : item.income)),
                        },
                      ]}
                      language={language}
                    />
                  </Suspense>
                );
              })()
            ) : block === "recent" ? (
              <section key={block} className="surface dashboard-block">
                <h2>{blockLabels[block]}</h2>
                <div className="table-scroll">
                  <table>
                    <tbody>
                      {[...annualRows]
                        .sort((a, b) => b.occurredOn.localeCompare(a.occurredOn) || b.id - a.id)
                        .slice(0, 10)
                        .map((r) => (
                          <tr key={r.id}>
                            <td>{r.occurredOn}</td>
                            <td>
                              <bdi>{r.title}</bdi>
                            </td>
                            <td className="numeric">{money(BigInt(r.amountMicros))}</td>
                            <td>{t[r.kind as "income" | "expense"]}</td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              </section>
            ) : block === "previous" ? (
              <section className="surface dashboard-block" key={block}>
                <h2>{blockLabels[block]}</h2>
                <p>
                  {year - 1} → {year}
                </p>
                {(
                  [
                    [t.income, previous.income, annual.income],
                    [t.expense, previous.expense, annual.expense],
                    ...(showNetBalance ? ([[t.balance, previous.net, annual.net]] as [string, bigint, bigint][]) : []),
                  ] as [string, bigint, bigint][]
                ).map(([name, before, now]) => (
                  <p key={name}>
                    {name}: {money(before)} → {money(now)} · Δ {money(now - before)} ·{" "}
                    {percentage(now - before, before < 0n ? -before : before) ?? "—"}
                  </p>
                ))}
              </section>
            ) : block === "budget" && modules.budget ? (
              <section className="surface dashboard-block" key={block}>
                <h2>{blockLabels[block]}</h2>
                {budgets.map((b) => {
                  const usage = budgetUsage(b, rows ?? []);
                  return (
                    <div key={b.id}>
                      <h3>
                        <bdi>{b.name}</bdi>
                      </h3>
                      <p>
                        {String(b.payload.from)} – {String(b.payload.to)} · {money(usage.consumed)}{" "}
                        / {money(usage.amount)} · {percentage(usage.consumed, usage.amount)}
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
                      <p className={usage.over ? "error" : ""}>
                        {tr("Restant", "Remaining", "נותר")}: {money(usage.remaining)}
                      </p>
                    </div>
                  );
                })}
              </section>
            ) : block === "due" && (modules.recurrence || modules.installments) ? (
              <section className="surface dashboard-block" key={block}>
                <h2>{blockLabels[block]}</h2>
                <p className="muted-note">
                  {tr(
                    "Uniquement les opérations et dates explicitement programmées.",
                    "Only explicitly scheduled transactions and dates.",
                    "רק פעולות ומועדים שתוכננו במפורש.",
                  )}
                </p>
                {dueRows.slice(0, 15).map((d) => (
                  <p key={d.key}>
                    {d.date} · <bdi>{d.name}</bdi> · {d.amount ? money(BigInt(d.amount)) : "—"}
                  </p>
                ))}
              </section>
            ) : null,
          )}

          <h2>{w.months}</h2>
          <div className="surface table-scroll">
            <table>
              <thead>
                <tr>
                  <th>{t.date}</th>
                  <th>{t.income}</th>
                  <th>{t.expense}</th>
                  {showNetBalance && <th>{t.balance}</th>}
                </tr>
              </thead>
              <tbody>
                {annual.months.map((m) => (
                  <tr key={m.name}>
                    <td>{m.name}</td>
                    <td className="numeric">{money(m.income)}</td>
                    <td className="numeric">{money(m.expense)}</td>
                    {showNetBalance && (
                      <td className="numeric">{money(m.income - m.expense)}</td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : mode === "comparison" ? (
        <>
          <p>
            {first}–{last} · {w.rateHelp}
          </p>
          <button
            type="button"
            className="no-print"
            onClick={() =>
              void exportCsv(
                [
                  ["ILS", ...years.map(String)],
                  ...metrics
                    .filter((_, i) => showNetBalance || i !== 2)
                    .map((m) => [m.name, ...summaries.map(m.raw)]),
                ],
                `comparison-${first}-${last}.csv`,
              )
            }
          >
            {w.export}
          </button>
          <TrendChart
            title={w.comparison}
            language={language}
            labels={years.map(String)}
            series={[
              { name: t.income, color: "#087f78", values: summaries.map((a) => a.income) },
              { name: t.expense, color: "#bf5264", values: summaries.map((a) => a.expense) },
              ...(showNetBalance
                ? [{ name: t.balance, color: "#7960b2", values: summaries.map((a) => a.net) }]
                : []),
            ]}
          />
          <div className="surface comparison-scroll">
            <table className="comparison-table">
              <thead>
                <tr>
                  <th>{w.year}</th>
                  {years.map((y) => (
                    <th key={y}>{y}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {metrics
                  .filter((_, i) => showNetBalance || i !== 2)
                  .map((metric) => (
                  <tr key={metric.name}>
                    <th scope="row">{metric.name}</th>
                    {summaries.map((a) => (
                      <td key={a.year}>
                        <bdi>{metric.get(a)}</bdi>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted-note">{w.emptyYear}</p>
        </>
      ) : (
        <>
          <div className="filters surface no-print">
            <label>
              {t.kind}
              <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
                <option value="expense">{t.expense}</option>
                <option value="income">{t.income}</option>
              </select>
            </label>
            <label>
              {w.selected}
              <select value={selected?.name ?? ""} onChange={(e) => setCategory(e.target.value)}>
                {matrix.map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name || w.none}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              disabled={!matrix.length}
              onClick={() =>
                void exportCsv(
                  [
                    [w.category, ...trendPeriods, w.total],
                    ...matrix.map((c) => [
                      c.name || w.none,
                      ...c.values.map(decimalAmount),
                      decimalAmount(c.total),
                    ]),
                  ],
                  `categories-${granularity}-${kind}-${first}-${last}.csv`,
                )
              }
            >
              {w.export}
            </button>
          </div>
          {selected ? (
            <TrendChart
              title={w.trends}
              language={language}
              labels={trendPeriods}
              series={[
                {
                  name: selected.name || w.none,
                  color: kind === "expense" ? "#bf5264" : "#087f78",
                  values: selected.values,
                },
              ]}
            />
          ) : (
            <p>{w.noData}</p>
          )}
          <div className="surface comparison-scroll">
            <table className="comparison-table">
              <thead>
                <tr>
                  <th>{w.category}</th>
                  {trendPeriods.map((period) => (
                    <th key={period}>{period}</th>
                  ))}
                  <th>{w.total}</th>
                </tr>
              </thead>
              <tbody>
                {matrix.map((c) => (
                  <tr key={c.name}>
                    <th scope="row">
                      <button
                        type="button"
                        onClick={() => setCategory(c.name)}
                        aria-pressed={selected?.name === c.name}
                      >
                        {c.name || w.none}
                      </button>
                    </th>
                    {c.values.map((v, i) => (
                      <td key={i}>
                        <bdi>{money(v)}</bdi>
                      </td>
                    ))}
                    <td>
                      <bdi>{money(c.total)}</bdi>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
