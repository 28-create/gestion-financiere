import { useEffect, useState, type FormEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useUnsavedChanges } from "./useUnsavedChanges.ts";
import { locales, translations, type Language } from "./locales.ts";
import { formatIls } from "./domain/money.ts";
import { evaluateAmount } from "./domain/expression.ts";
import type { CatalogItem } from "./domain/catalog.ts";
import { notifyToast } from "./ui/Feedback.tsx";

type Plan = {
  id: number;
  title: string;
  totalMicros: string;
  count: number;
  paidMicros: string;
  activeMicros: string;
};

type ScheduleRow = {
  id: number;
  revision: number;
  date: string;
  amountMicros: string;
  status: "realized" | "planned" | "pending";
  deleted: boolean;
};

const copy = {
  fr: {
    title: "Paiements en plusieurs fois",
    new: "Nouvel achat fractionné",
    total: "Montant total en ILS",
    count: "Nombre de mensualités",
    first: "Première échéance",
    paid: "Payé",
    remaining: "Restant",
    help: "Seules les mensualités deviennent des opérations. Le montant total de l’achat n’est jamais ajouté une seconde fois aux dépenses. Les mensualités sont créées au statut « Prévue » ; marquez-les réalisées dans le journal au moment du paiement.",
    missing: "Certaines mensualités sont dans la corbeille.",
    invalid: "Vérifiez le montant total, le nombre de mensualités et la date.",
    created: "Échéancier créé.",
    view: "Voir les échéances",
  },
  en: {
    title: "Installment payments",
    new: "New installment purchase",
    total: "Total amount in ILS",
    count: "Installment count",
    first: "First due date",
    paid: "Paid",
    remaining: "Remaining",
    help: "Only installments become transactions. The total purchase is never counted again as an expense. Installments start as Planned; mark them Actual in the journal when paid.",
    missing: "Some installments are in trash.",
    invalid: "Check the total, installment count and start date.",
    created: "Installment plan created.",
    view: "View installments",
  },
  he: {
    title: "תשלומים",
    new: "רכישה חדשה בתשלומים",
    total: "סכום כולל בשקלים",
    count: "מספר תשלומים",
    first: "מועד ראשון",
    paid: "שולם",
    remaining: "נותר",
    help: "רק התשלומים נרשמים כפעולות. סכום הרכישה הכולל אינו נרשם שוב כהוצאה. התשלומים נוצרים כמתוכננים; סמנו אותם כבוצעו ביומן בעת התשלום.",
    missing: "חלק מהתשלומים בסל המחזור.",
    invalid: "בדקו סכום, מספר תשלומים ותאריך.",
    created: "פריסת התשלומים נוצרה.",
    view: "הצגת מועדים",
  },
};

export function Installments({
  language,
  version,
  catalog,
  onChange,
}: {
  language: Language;
  version: number;
  catalog: CatalogItem[];
  onChange: () => void;
}) {
  const t = translations[language];
  const w = copy[language];
  const [plans, setPlans] = useState<Plan[]>();
  const [schedule, setSchedule] = useState<{ plan: number; rows: ScheduleRow[] }>();
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [title, setTitle] = useState("");
  const [amount, setAmount] = useState("");
  const [count, setCount] = useState(3);
  const [start, setStart] = useState("");
  const [category, setCategory] = useState("");
  const [payment, setPayment] = useState("");

  useEffect(() => {
    let active = true;
    setPlans(undefined);
    invoke<Plan[]>("list_installments")
      .then((rows) => {
        if (active) setPlans(rows);
      })
      .catch(() => {
        if (active) setError(t.error);
      });
    return () => {
      active = false;
    };
  }, [version, t.error]);

  useUnsavedChanges(editing, language);

  async function showSchedule(id: number) {
    try {
      const rows = await invoke<ScheduleRow[]>("installment_rows", { id });
      setSchedule({ plan: id, rows });
    } catch {
      setError(t.error);
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await invoke("create_installments", {
        input: {
          title,
          totalMicros: evaluateAmount(amount).toString(),
          count,
          start,
          category: category || null,
          paymentMethod: payment || null,
        },
      });
      setEditing(false);
      setTitle("");
      setAmount("");
      notifyToast(w.created, "success");
      onChange();
    } catch {
      setError(w.invalid);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section>
      <div className="page-title">
        <h1>{w.title}</h1>
        <button type="button" className="primary" disabled={busy} onClick={() => setEditing(true)}>
          {w.new}
        </button>
      </div>
      <p className="muted-note">{w.help}</p>
      {editing && (
        <form className="editor surface" onSubmit={save}>
          <fieldset disabled={busy} className="module-fields">
            <div className="fields">
              <label>
                {t.title}
                <input
                  required
                  maxLength={200}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </label>
              <label>
                {w.total}
                <input required value={amount} onChange={(e) => setAmount(e.target.value)} />
              </label>
              <label>
                {w.count}
                <input
                  type="number"
                  required
                  min="2"
                  max="120"
                  value={count}
                  onChange={(e) => setCount(Number(e.target.value))}
                />
              </label>
              <label>
                {w.first}
                <input
                  required
                  type="date"
                  value={start}
                  onChange={(e) => setStart(e.target.value)}
                />
              </label>
              <label>
                {t.category}
                <input
                  list="plan-categories"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                />
              </label>
              <label>
                {t.paymentMethod}
                <input
                  list="plan-payments"
                  value={payment}
                  onChange={(e) => setPayment(e.target.value)}
                />
              </label>
            </div>
            <div className="form-actions">
              <button className="primary">{t.save}</button>
              <button type="button" onClick={() => setEditing(false)}>
                {t.cancel}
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
      {!plans && !error ? (
        <p>{t.working}</p>
      ) : (
        <div className="feature-cards">
          {plans?.map((plan) => (
            <article className="surface feature-card" key={plan.id}>
              <h2>{plan.title}</h2>
              <p>
                {w.total} : {formatIls(BigInt(plan.totalMicros), locales[language])} · {plan.count}
              </p>
              <p>
                {w.paid} : {formatIls(BigInt(plan.paidMicros), locales[language])} · {w.remaining} :{" "}
                {formatIls(BigInt(plan.totalMicros) - BigInt(plan.paidMicros), locales[language])}
              </p>
              {plan.activeMicros !== plan.totalMicros && <p className="muted-note">{w.missing}</p>}
              <button type="button" onClick={() => void showSchedule(plan.id)}>
                {w.view}
              </button>
              {schedule?.plan === plan.id && (
                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>{t.date}</th>
                        <th>{t.amount}</th>
                        <th>{t.status}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {schedule.rows.map((row) => (
                        <tr key={row.id}>
                          <td>{row.date}</td>
                          <td className="numeric">
                            {formatIls(BigInt(row.amountMicros), locales[language])}
                          </td>
                          <td>{row.deleted ? t.trash : t[row.status]}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </article>
          ))}
        </div>
      )}
      <datalist id="plan-categories">
        {catalog
          .filter((item) => item.kind === "expense")
          .map((item) => (
            <option key={item.id}>{item.name}</option>
          ))}
      </datalist>
      <datalist id="plan-payments">
        {catalog
          .filter((item) => item.kind === "payment")
          .map((item) => (
            <option key={item.id}>{item.name}</option>
          ))}
      </datalist>
    </section>
  );
}
