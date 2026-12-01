import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ImportWizard } from "./ImportWizard.tsx";
import { formatIls } from "./domain/money.ts";
import { locales, type Language } from "./locales.ts";
import { confirmDialog, notifyToast } from "./ui/Feedback.tsx";

type Batch = {
  id: number;
  filename: string;
  createdAt: string;
  undoneAt: string | null;
  report: {
    sourceRows: number;
    imported: number;
    duplicates: number;
    incomeMicros: string;
    expenseMicros: string;
    catalogImported: number;
  } | null;
};

type BackupPreview = {
  name: string;
  filename: string;
  version: number;
  count: number;
  from: string | null;
  to: string | null;
};

function formatBackupLabel(name: string, language: Language): string {
  const auto = name.startsWith("ledger-auto-");
  const match = name.match(/(\d{10,})/);
  const kind = auto
    ? language === "fr"
      ? "Automatique"
      : language === "he"
        ? "אוטומטי"
        : "Automatic"
    : language === "fr"
      ? "Manuelle"
      : language === "he"
        ? "ידני"
        : "Manual";
  if (!match) return `${kind} · ${name}`;
  const raw = BigInt(match[1]);
  const ms = Number(raw / 1_000_000n);
  const date = Number.isFinite(ms) ? new Date(ms) : null;
  if (!date || Number.isNaN(date.getTime())) return `${kind} · ${name}`;
  return `${kind} · ${date.toLocaleString(locales[language])} · ${name}`;
}

export function DataTools({
  onChange,
  disabled = false,
  language = "fr",
}: {
  onChange: () => void;
  disabled?: boolean;
  language?: Language;
  defaultOpen?: boolean;
}) {
  const t = (fr: string, en: string, he: string) =>
    language === "fr" ? fr : language === "he" ? he : en;
  const money = (n: bigint) => formatIls(n, locales[language]);

  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [backupPreview, setBackupPreview] = useState<BackupPreview>();
  const [localBackups, setLocalBackups] = useState<string[]>([]);
  const [batches, setBatches] = useState<Batch[]>([]);

  async function refreshBackups() {
    try {
      setLocalBackups(await invoke<string[]>("list_backups"));
    } catch {
      setLocalBackups([]);
    }
  }

  async function refreshBatches() {
    try {
      setBatches(await invoke<Batch[]>("list_imports"));
    } catch {
      setBatches([]);
    }
  }

  useEffect(() => {
    void refreshBackups();
    void refreshBatches();
  }, []);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setMessage("");
    try {
      await action();
    } catch (err) {
      setMessage(String(err));
    } finally {
      setBusy(false);
    }
  }

  async function restoreNamedBackup(name: string) {
    const confirmed = await confirmDialog({
      language,
      danger: true,
      message: t(
        "Confirmer le remplacement du registre ? Une copie de sécurité sera conservée.",
        "Confirm replacing the ledger? A safety copy will be retained.",
        "לאשר החלפת הנתונים? יישמר עותק בטיחות.",
      ),
    });
    if (!confirmed) return;
    await run(async () => {
      await invoke("restore_backup", { name });
      setBackupPreview(undefined);
      const done = t("Restauration terminée.", "Restore completed.", "השחזור הושלם.");
      setMessage(done);
      notifyToast(done, "success");
      await refreshBackups();
      await refreshBatches();
      onChange();
    });
  }

  async function undoBatch(batchId: number) {
    const confirmed = await confirmDialog({
      language,
      danger: true,
      message: t(
        "Mettre les opérations non modifiées de ce lot à la corbeille ? Les listes restent disponibles.",
        "Move unchanged transactions of this batch to trash? Lists will be retained.",
        "להעביר לסל את הפעולות שלא השתנו באצווה? הרשימות יישמרו.",
      ),
    });
    if (!confirmed) return;
    await run(async () => {
      await invoke("undo_import", { batchId });
      await refreshBatches();
      notifyToast(t("Lot annulé.", "Batch undone.", "האצווה בוטלה."), "success");
      onChange();
    });
  }

  return (
    <fieldset disabled={disabled || busy} className="data-tools-lock">
      <ImportWizard
        language={language}
        disabled={disabled || busy}
        onImported={async () => {
          await refreshBatches();
          await refreshBackups();
          onChange();
        }}
      />

      <section className="surface settings-section data-tools">
        <h3>{t("Sauvegardes, export et restauration", "Backups, export & restore", "גיבויים, ייצוא ושחזור")}</h3>
        <div className="row-actions">
          <button
            type="button"
            onClick={() =>
              void run(async () => {
                const r = await invoke<{ path: string; error: string | null }>("automatic_backup", {
                  force: true,
                });
                setMessage(`${r.path}${r.error ? " · " + r.error : ""}`);
                notifyToast(
                  t("Sauvegarde créée.", "Backup created.", "הגיבוי נוצר."),
                  "success",
                );
                await refreshBackups();
              })
            }
          >
            {t("Créer une sauvegarde", "Create backup", "יצירת גיבוי")}
          </button>
          <button
            type="button"
            onClick={() =>
              void run(async () => {
                const path = await invoke<string | null>("export_database");
                if (path) {
                  setMessage(path);
                  notifyToast(
                    t("Base exportée.", "Database exported.", "מסד הנתונים יוצא."),
                    "success",
                  );
                }
              })
            }
          >
            {t("Exporter toutes les données", "Export all data", "ייצוא כל הנתונים")}
          </button>
          <button
            type="button"
            onClick={() =>
              void run(async () => {
                const picked = await invoke<BackupPreview | null>("import_backup");
                setBackupPreview(picked ?? undefined);
              })
            }
          >
            {t(
              "Choisir une sauvegarde externe",
              "Choose external backup",
              "בחירת גיבוי חיצוני",
            )}
          </button>
        </div>

        {backupPreview && (
          <section className="surface settings-section">
            <h4>
              <bdi>{backupPreview.filename}</bdi>
            </h4>
            <p>
              SQLite v{backupPreview.version} · {backupPreview.count} · {backupPreview.from} –{" "}
              {backupPreview.to}
            </p>
            <p className="muted-note">
              {t(
                "La restauration remplace les données actuelles. Une copie de sécurité sera conservée.",
                "Restoring replaces current data. A safety copy will be retained.",
                "השחזור מחליף את הנתונים הנוכחיים. יישמר עותק בטיחות.",
              )}
            </p>
            <div className="row-actions">
              <button
                type="button"
                className="danger-solid"
                onClick={() => void restoreNamedBackup(backupPreview.name)}
              >
                {t("Restaurer cette sauvegarde", "Restore this backup", "שחזור גיבוי זה")}
              </button>
              <button type="button" onClick={() => setBackupPreview(undefined)}>
                {t("Annuler", "Cancel", "ביטול")}
              </button>
            </div>
          </section>
        )}

        <details className="advanced-mapping">
          <summary>
            {t("Sauvegardes locales", "Local backups", "גיבויים מקומיים")} ({localBackups.length})
          </summary>
          <div className="row-actions">
            <button type="button" onClick={() => void run(refreshBackups)}>
              {t("Actualiser", "Refresh", "רענון")}
            </button>
          </div>
          {localBackups.length === 0 ? (
            <p className="muted-note">
              {t("Aucune sauvegarde locale.", "No local backups yet.", "אין גיבויים מקומיים.")}
            </p>
          ) : (
            <div className="table-scroll">
              <table>
                <tbody>
                  {localBackups.slice(0, 30).map((name) => (
                    <tr key={name}>
                      <td>
                        <bdi>{formatBackupLabel(name, language)}</bdi>
                      </td>
                      <td>
                        <button
                          type="button"
                          onClick={() => void restoreNamedBackup(name)}
                        >
                          {t("Restaurer", "Restore", "שחזור")}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </details>

        <details className="advanced-mapping">
          <summary>
            {t("Historique des imports", "Import history", "היסטוריית ייבוא")} ({batches.length})
          </summary>
          <div className="row-actions">
            <button type="button" onClick={() => void run(refreshBatches)}>
              {t("Actualiser", "Refresh", "רענון")}
            </button>
          </div>
          {batches.length === 0 ? (
            <p className="muted-note">
              {t("Aucun import enregistré.", "No imports recorded yet.", "אין ייבואים שמורים.")}
            </p>
          ) : (
            <div className="import-history-list">
              {batches.map((b) => (
                <article key={b.id} className="import-history-item">
                  <div>
                    <strong>
                      <bdi>{b.filename}</bdi>
                    </strong>{" "}
                    <span className="muted-note">
                      · {b.createdAt}
                      {b.undoneAt ? ` · ${t("Annulé", "Undone", "בוטל")}` : ""}
                    </span>
                    {b.report && (
                      <p className="muted-note">
                        {b.report.imported} / {b.report.sourceRows} ·{" "}
                        {t("Ignoré", "Skipped", "דולגו")} : {b.report.duplicates} ·{" "}
                        {t("Revenus", "Income", "הכנסות")} : {money(BigInt(b.report.incomeMicros))} ·{" "}
                        {t("Dépenses", "Expenses", "הוצאות")} : {money(BigInt(b.report.expenseMicros))}
                      </p>
                    )}
                  </div>
                  {!b.undoneAt && (
                    <button type="button" onClick={() => void undoBatch(b.id)}>
                      {t("Annuler ce lot", "Undo batch", "ביטול אצווה")}
                    </button>
                  )}
                </article>
              ))}
            </div>
          )}
        </details>

        {busy && <p role="status">{t("Traitement en cours…", "Working…", "מעבד…")}</p>}
        {message && (
          <p role="status" className="muted-note">
            <bdi>{message}</bdi>
          </p>
        )}
      </section>
    </fieldset>
  );
}
