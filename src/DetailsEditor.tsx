import { useEffect, useState, type FormEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { locales, translations, type Language } from "./locales.ts";
import { decimalAmount, formatIls } from "./domain/money.ts";
import { evaluateAmount } from "./domain/expression.ts";
import type { Feature } from "./domain/features.ts";
import type { ReportRow } from "./domain/reports.ts";
import type { CatalogItem } from "./domain/catalog.ts";
import { notifyToast } from "./ui/Feedback.tsx";

type Detail = {
  projectId: number | null;
  tags: number[];
  currency: string;
  originalMicros: string;
  rateMicros: string | null;
  rateDate: string | null;
  rateSource: string | null;
  nature: string | null;
  necessity: string | null;
  splits: { category: string; amountMicros: string }[];
};

type RefundSummary = {
  originalId: number;
  originalMicros: string;
  refundedMicros: string;
  netMicros: string;
  rows: { id: number; date: string; amountMicros: string; deleted: boolean }[];
};

const words = {
  fr: {
    title: "Détails avancés",
    currency: "Devise originale",
    original: "Montant original",
    rate: "Taux vers ILS",
    rateDate: "Date du taux",
    source: "Source du taux",
    project: "Projet",
    tags: "Étiquettes",
    none: "Aucun",
    nature: "Nature de dépense",
    fixed: "Fixe",
    variable: "Variable",
    necessity: "Nécessité",
    essential: "Essentielle",
    optional: "Non essentielle",
    split: "Ventilation en ILS",
    add: "Ajouter une répartition",
    remove: "Retirer",
    splitHelp:
      "La somme des répartitions doit correspondre exactement au montant converti. Sans répartition, la catégorie principale est utilisée.",
    rateHelp:
      "Le taux est saisi manuellement et conservé pour cette opération. Une actualisation ultérieure ne modifie pas les montants historiques.",
    invalid: "Vérifiez les montants, le taux et la somme des répartitions.",
    refund: "Remboursement lié à cette dépense",
    refundAmount: "Montant remboursé en ILS",
    recordRefund: "Enregistrer le remboursement",
    refundHelp:
      "Le remboursement est enregistré comme une dépense négative liée à l’original, sans créer de revenu ordinaire.",
    date: "Date du remboursement",
    saved: "Détails enregistrés.",
    refundSaved: "Remboursement enregistré.",
    summaryLabel: "Montant initial / remboursé / coût net",
  },
  en: {
    title: "Advanced details",
    currency: "Original currency",
    original: "Original amount",
    rate: "Rate to ILS",
    rateDate: "Rate date",
    source: "Rate source",
    project: "Project",
    tags: "Tags",
    none: "None",
    nature: "Expense type",
    fixed: "Fixed",
    variable: "Variable",
    necessity: "Necessity",
    essential: "Essential",
    optional: "Nonessential",
    split: "Allocation in ILS",
    add: "Add allocation",
    remove: "Remove",
    splitHelp:
      "Allocation amounts must exactly equal the converted amount. Without allocations the main category is used.",
    rateHelp:
      "The rate is entered manually and stored for this transaction. Later rate changes never rewrite history.",
    invalid: "Check amounts, exchange rate and allocation total.",
    refund: "Refund linked to this expense",
    refundAmount: "Refund amount in ILS",
    recordRefund: "Record refund",
    refundHelp: "A refund is a negative expense linked to the original, not ordinary income.",
    date: "Refund date",
    saved: "Details saved.",
    refundSaved: "Refund recorded.",
    summaryLabel: "Original / refunded / net cost",
  },
  he: {
    title: "פרטים מתקדמים",
    currency: "מטבע מקורי",
    original: "סכום מקורי",
    rate: "שער המרה לשקל",
    rateDate: "תאריך השער",
    source: "מקור השער",
    project: "פרויקט",
    tags: "תגיות",
    none: "ללא",
    nature: "סוג הוצאה",
    fixed: "קבועה",
    variable: "משתנה",
    necessity: "נחיצות",
    essential: "חיונית",
    optional: "לא חיונית",
    split: "פיצול בשקלים",
    add: "הוספת פיצול",
    remove: "הסרה",
    splitHelp: "סכום הפיצולים חייב להיות שווה בדיוק לסכום המומר. ללא פיצול נעשה שימוש בקטגוריה הראשית.",
    rateHelp: "השער מוזן ידנית ונשמר עבור הפעולה. שינוי שער בעתיד אינו משנה נתונים היסטוריים.",
    invalid: "בדקו סכומים, שער המרה וסכום הפיצולים.",
    refund: "החזר המשויך להוצאה זו",
    refundAmount: "סכום ההחזר בשקלים",
    recordRefund: "רישום החזר",
    refundHelp: "החזר נרשם כהוצאה שלילית המקושרת למקור ולא כהכנסה רגילה.",
    date: "תאריך ההחזר",
    saved: "הפרטים נשמרו.",
    refundSaved: "ההחזר נרשם.",
    summaryLabel: "סכום מקורי / החזר / עלות נטו",
  },
};

export function DetailsEditor({
  row,
  language,
  features,
  catalog,
  onClose,
  onChange,
}: {
  row: ReportRow;
  language: Language;
  features: Feature[];
  catalog: CatalogItem[];
  onClose: () => void;
  onChange: () => void;
}) {
  const t = translations[language];
  const w = words[language];
  const [summary, setSummary] = useState<RefundSummary>();
  const [data, setData] = useState<Detail>();
  const [original, setOriginal] = useState("");
  const [rate, setRate] = useState("");
  const [splits, setSplits] = useState<{ category: string; amount: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [refund, setRefund] = useState("");
  const [date, setDate] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  });

  useEffect(() => {
    let active = true;
    if (row.kind === "expense") {
      invoke<RefundSummary>("refund_summary", { id: row.id })
        .then((result) => {
          if (active) setSummary(result);
        })
        .catch(() => {});
    }
    return () => {
      active = false;
    };
  }, [row.id, row.revision]);

  useEffect(() => {
    let active = true;
    invoke<Detail>("get_details", { id: row.id })
      .then((detail) => {
        if (!active) return;
        setData(detail);
        setOriginal(decimalAmount(BigInt(detail.originalMicros)));
        setRate(detail.rateMicros ? decimalAmount(BigInt(detail.rateMicros)) : "");
        setSplits(
          detail.splits.map((s) => ({
            category: s.category,
            amount: decimalAmount(BigInt(s.amountMicros)),
          })),
        );
      })
      .catch(() => {
        if (active) setError(t.error);
      });
    return () => {
      active = false;
    };
  }, [row.id, t.error]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!data || busy) return;
    setBusy(true);
    setError("");
    try {
      const input = {
        ...data,
        originalMicros: evaluateAmount(original).toString(),
        rateMicros: data.currency === "ILS" ? "1000000" : evaluateAmount(rate).toString(),
        splits: splits.map((s) => ({
          category: s.category,
          amountMicros: evaluateAmount(s.amount).toString(),
        })),
      };
      await invoke("save_details", { id: row.id, revision: row.revision, input });
      notifyToast(w.saved, "success");
      onChange();
      onClose();
    } catch (err) {
      setError(err === "conflict" ? t.conflict : w.invalid);
    } finally {
      setBusy(false);
    }
  }

  async function saveRefund() {
    setBusy(true);
    setError("");
    try {
      await invoke("create_refund", {
        id: row.id,
        revision: row.revision,
        amountMicros: evaluateAmount(refund).toString(),
        occurredOn: date,
      });
      notifyToast(w.refundSaved, "success");
      onChange();
      onClose();
    } catch (err) {
      setError(err === "conflict" ? t.conflict : w.invalid);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="surface advanced-details">
      <div className="page-title">
        <h2>
          {w.title} · <bdi>{row.title}</bdi>
        </h2>
        <button type="button" disabled={busy} onClick={onClose}>
          {t.cancel}
        </button>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {!data ? (
        <p>{t.working}</p>
      ) : (
        <form onSubmit={(e) => void save(e)}>
          <fieldset disabled={busy} className="module-fields">
            <div className="fields">
              <label>
                {w.original}
                <input required value={original} onChange={(e) => setOriginal(e.target.value)} />
              </label>
              <label>
                {w.currency}
                <input
                  required
                  minLength={3}
                  maxLength={3}
                  list="currencies"
                  value={data.currency}
                  onChange={(e) =>
                    setData({ ...data, currency: e.target.value.toUpperCase() })
                  }
                />
              </label>
              <datalist id="currencies">
                {["ILS", "EUR", "USD", "GBP", "CHF", "CAD"].map((code) => (
                  <option key={code}>{code}</option>
                ))}
              </datalist>
              {data.currency !== "ILS" && (
                <>
                  <label>
                    {w.rate}
                    <input required value={rate} onChange={(e) => setRate(e.target.value)} />
                  </label>
                  <label>
                    {w.rateDate}
                    <input
                      required
                      type="date"
                      value={data.rateDate ?? ""}
                      onChange={(e) => setData({ ...data, rateDate: e.target.value })}
                    />
                  </label>
                  <label>
                    {w.source}
                    <input
                      value={data.rateSource ?? ""}
                      onChange={(e) => setData({ ...data, rateSource: e.target.value })}
                    />
                  </label>
                </>
              )}
              <label>
                {w.project}
                <select
                  value={data.projectId ?? ""}
                  onChange={(e) =>
                    setData({ ...data, projectId: e.target.value ? Number(e.target.value) : null })
                  }
                >
                  <option value="">{w.none}</option>
                  {features
                    .filter((f) => f.kind === "project")
                    .map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                {w.nature}
                <select
                  value={data.nature ?? ""}
                  onChange={(e) => setData({ ...data, nature: e.target.value || null })}
                >
                  <option value="">{w.none}</option>
                  <option value="fixed">{w.fixed}</option>
                  <option value="variable">{w.variable}</option>
                </select>
              </label>
              <label>
                {w.necessity}
                <select
                  value={data.necessity ?? ""}
                  onChange={(e) => setData({ ...data, necessity: e.target.value || null })}
                >
                  <option value="">{w.none}</option>
                  <option value="essential">{w.essential}</option>
                  <option value="optional">{w.optional}</option>
                </select>
              </label>
            </div>
            <p className="muted-note">{w.rateHelp}</p>
            <fieldset>
              <legend>{w.tags}</legend>
              <div className="settings">
                {features
                  .filter((f) => f.kind === "tag" && (!f.archived || data.tags.includes(f.id)))
                  .map((f) => (
                    <label className="checkbox-label" key={f.id}>
                      <input
                        type="checkbox"
                        checked={data.tags.includes(f.id)}
                        onChange={(e) =>
                          setData({
                            ...data,
                            tags: e.target.checked
                              ? [...data.tags, f.id]
                              : data.tags.filter((id) => id !== f.id),
                          })
                        }
                      />
                      {f.name}
                    </label>
                  ))}
              </div>
            </fieldset>
            <h3>{w.split}</h3>
            <p className="muted-note">{w.splitHelp}</p>
            {splits.map((split, index) => (
              <div className="fields split-line" key={index}>
                <label>
                  {t.category}
                  <input
                    list="split-categories"
                    required
                    value={split.category}
                    onChange={(e) =>
                      setSplits(
                        splits.map((s, i) => (i === index ? { ...s, category: e.target.value } : s)),
                      )
                    }
                  />
                </label>
                <label>
                  {t.amount}
                  <input
                    required
                    value={split.amount}
                    onChange={(e) =>
                      setSplits(
                        splits.map((s, i) => (i === index ? { ...s, amount: e.target.value } : s)),
                      )
                    }
                  />
                </label>
                <button
                  type="button"
                  onClick={() => setSplits(splits.filter((_, i) => i !== index))}
                >
                  {w.remove}
                </button>
              </div>
            ))}
            <button
              type="button"
              onClick={() => setSplits([...splits, { category: "", amount: "" }])}
            >
              {w.add}
            </button>
            <datalist id="split-categories">
              {catalog
                .filter((item) => item.kind === row.kind)
                .map((item) => (
                  <option key={item.id}>{item.name}</option>
                ))}
            </datalist>
            <div className="form-actions">
              <button className="primary">{t.save}</button>
            </div>
          </fieldset>
        </form>
      )}
      {row.kind === "expense" && row.status === "realized" && BigInt(row.amountMicros) > 0n && (
        <details className="refund-form">
          <summary>{w.refund}</summary>
          <p className="muted-note">{w.refundHelp}</p>
          {summary && (
            <section>
              <p>
                #{summary.originalId} · {w.summaryLabel}:{" "}
                {formatIls(BigInt(summary.originalMicros), locales[language])} /{" "}
                {formatIls(BigInt(summary.refundedMicros), locales[language])} /{" "}
                {formatIls(BigInt(summary.netMicros), locales[language])}
              </p>
              {summary.rows.map((r) => (
                <p key={r.id}>
                  #{r.id} · {r.date} · {formatIls(BigInt(r.amountMicros), locales[language])}{" "}
                  {r.deleted ? t.trash : ""}
                </p>
              ))}
            </section>
          )}
          <p>
            {t.amount} : {formatIls(BigInt(row.amountMicros), locales[language])}
          </p>
          <div className="fields">
            <label>
              {w.refundAmount}
              <input value={refund} disabled={busy} onChange={(e) => setRefund(e.target.value)} />
            </label>
            <label>
              {w.date}
              <input
                type="date"
                value={date}
                disabled={busy}
                onChange={(e) => setDate(e.target.value)}
              />
            </label>
            <button type="button" disabled={busy} onClick={() => void saveRefund()}>
              {w.recordRefund}
            </button>
          </div>
        </details>
      )}
    </section>
  );
}
