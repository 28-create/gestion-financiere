import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { formatIls } from "./domain/money.ts";
import { locales, translations, type Language } from "./locales.ts";
import { confirmDialog, notifyToast } from "./ui/Feedback.tsx";

type Revision = {
  revision: number;
  title: string;
  kind: "income" | "expense";
  status: "realized" | "planned" | "pending";
  occurredOn: string;
  amountMicros: string;
  category: string | null;
  paymentMethod: string | null;
  note: string | null;
  deletedAt: string | null;
  recordedAt: string;
};

export function History({
  id,
  language,
  onClose,
  onChange,
}: {
  id: number;
  language: Language;
  onClose: () => void;
  onChange: () => void;
}) {
  const [rows, setRows] = useState<Revision[]>();
  const [busy, setBusy] = useState(false);
  const [restoreError, setRestoreError] = useState("");
  const [error, setError] = useState(false);
  const t = translations[language];
  const tr = (fr: string, en: string, he: string) =>
    language === "fr" ? fr : language === "he" ? he : en;

  const title = tr("Historique des modifications", "Change history", "היסטוריית שינויים");

  useEffect(() => {
    let active = true;
    setRows(undefined);
    setError(false);
    invoke<Revision[]>("transaction_history", { id })
      .then((result) => {
        if (active) setRows(result);
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
    };
  }, [id]);

  async function restore(targetRevision: number) {
    if (!rows?.length) return;
    const confirmed = await confirmDialog({
      language,
      message: tr(
        "Restaurer ces champs dans une nouvelle révision ?",
        "Restore these fields as a new revision?",
        "לשחזר שדות אלה בגרסה חדשה?",
      ),
    });
    if (!confirmed) return;
    setBusy(true);
    setRestoreError("");
    try {
      await invoke("restore_revision", {
        id,
        revision: rows[0].revision,
        targetRevision,
      });
      notifyToast(
        tr("Révision restaurée.", "Revision restored.", "הגרסה שוחזרה."),
        "success",
      );
      onChange();
      onClose();
    } catch {
      setRestoreError(
        tr(
          "Restauration refusée : vérifiez les détails avancés ou actualisez l’opération.",
          "Restore refused: check advanced details or refresh the transaction.",
          "השחזור נדחה: בדקו פרטים מתקדמים או רעננו את הפעולה.",
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="surface history" aria-label={title}>
      <div className="page-title">
        <h2>
          {title} · #{id}
        </h2>
        <button type="button" onClick={onClose}>
          {tr("Fermer", "Close", "סגירה")}
        </button>
      </div>
      {restoreError && (
        <p className="error" role="alert">
          {restoreError}
        </p>
      )}
      {rows && (
        <p className="muted-note">
          {tr(
            "La restauration des champs principaux conserve les détails avancés actuels. Un montant incompatible avec une ventilation, une conversion ou un remboursement est refusé.",
            "Restoring basic fields keeps current advanced details. An amount incompatible with an allocation, conversion or refund is refused.",
            "שחזור שדות ראשיים שומר פרטים מתקדמים קיימים. סכום שאינו תואם לפיצול, המרה או החזר יידחה.",
          )}
        </p>
      )}
      {error ? (
        <p role="alert">{t.error}</p>
      ) : !rows ? (
        <p role="status">{t.working}</p>
      ) : (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>{t.date} (UTC)</th>
                <th>{t.title}</th>
                <th>{t.date}</th>
                <th>{t.amount}</th>
                <th>{t.status}</th>
                <th>{t.details}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.revision}>
                  <td>{row.revision}</td>
                  <td>
                    <bdi>{row.recordedAt}</bdi>
                  </td>
                  <td>
                    <bdi>{row.title}</bdi>
                  </td>
                  <td>{row.occurredOn}</td>
                  <td className="numeric">
                    <bdi>{formatIls(BigInt(row.amountMicros), locales[language])}</bdi>
                  </td>
                  <td>
                    {t[row.status]}
                    {row.deletedAt && ` · ${t.trash}`}
                  </td>
                  <td>
                    <bdi>
                      {[t[row.kind], row.category, row.paymentMethod, row.note]
                        .filter(Boolean)
                        .join(" · ")}
                    </bdi>
                    {!row.deletedAt && row.revision !== rows[0].revision && (
                      <button
                        type="button"
                        disabled={busy || Boolean(rows[0].deletedAt)}
                        onClick={() => void restore(row.revision)}
                      >
                        {tr("Restaurer", "Restore", "שחזור")}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
