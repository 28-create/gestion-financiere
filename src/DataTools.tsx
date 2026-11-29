import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { readWorkbook, readWorkbookTables, type Preview } from "./domain/workbook.ts";
import {
  blankMapping,
  mapRows,
  suggestMapping,
  type Mapping,
  type RawSheet,
} from "./domain/mapping.ts";
import { detectDelimiter, parseDelimited } from "./domain/importing.ts";
import { formatIls } from "./domain/money.ts";
import { locales, type Language } from "./locales.ts";
import { confirmDialog, notifyToast } from "./ui/Feedback.tsx";

type Check = {
  stamp: string;
  matches: { index: number; sourceId: number | null; possibleIds: number[] }[];
};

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
  defaultOpen = false,
}: {
  onChange: () => void;
  disabled?: boolean;
  language?: Language;
  defaultOpen?: boolean;
}) {
  const t = (fr: string, en: string, he: string) =>
    language === "fr" ? fr : language === "he" ? he : en;
  const money = (n: bigint) => formatIls(n, locales[language]);

  const [preview, setPreview] = useState<Preview>();
  const [filename, setFilename] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [sheets, setSheets] = useState<RawSheet[]>([]);
  const [sheetIndex, setSheetIndex] = useState(0);
  const [mapping, setMapping] = useState<Mapping>(blankMapping);
  const [header, setHeader] = useState(1);
  const [first, setFirst] = useState(2);
  const [last, setLast] = useState(100000);
  const [kind, setKind] = useState<"expense" | "income">("expense");
  const [dateFormat, setDateFormat] = useState<"auto" | "iso" | "dmy" | "mdy" | "excel">("dmy");
  const [decimal, setDecimal] = useState<"auto" | "." | ",">("auto");
  const [currency, setCurrency] = useState("ILS");
  const [rate, setRate] = useState("");
  const [fingerprint, setFingerprint] = useState("");
  const [since1904, setSince1904] = useState(false);
  const [manual, setManual] = useState(false);
  const [csv, setCsv] = useState("");
  const [delimiter, setDelimiter] = useState(";");
  const [backupPreview, setBackupPreview] = useState<BackupPreview>();
  const [localBackups, setLocalBackups] = useState<string[]>([]);
  const [check, setCheck] = useState<Check>();
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [batches, setBatches] = useState<Batch[]>([]);

  const sheet = sheets[sheetIndex];
  const headers = sheet?.rows.find((r) => r.number === header)?.cells ?? [];
  const labels: Record<keyof Mapping, string> = {
    date: t("Date", "Date", "תאריך"),
    title: t("Titre", "Title", "תיאור"),
    amount: t("Montant", "Amount", "סכום"),
    kind: t("Type", "Type", "סוג"),
    category: t("Catégorie", "Category", "קטגוריה"),
    paymentMethod: t("Paiement", "Payment", "תשלום"),
    note: t("Note", "Note", "הערה"),
    currency: t("Devise", "Currency", "מטבע"),
    rate: t("Taux", "Rate", "שער"),
  };

  async function refreshBackups() {
    try {
      const list = await invoke<string[]>("list_backups");
      setLocalBackups(list);
    } catch {
      setLocalBackups([]);
    }
  }

  useEffect(() => {
    void refreshBackups();
  }, []);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setMessage("");
    try {
      await action();
    } catch (err) {
      setMessage(
        String(err) === "conflict"
          ? t(
              "Le registre a changé. Vérifiez de nouveau les doublons.",
              "The ledger changed. Check duplicates again.",
              "הנתונים השתנו. יש לבדוק שוב כפילויות.",
            )
          : String(err),
      );
    } finally {
      setBusy(false);
    }
  }

  function resetCheck() {
    setCheck(undefined);
    setSelected(new Set());
  }

  function initSheet(s: RawSheet) {
    const number = s.rows.find((r) => r.cells.some((c) => c.trim()))?.number ?? 1;
    setHeader(number);
    setFirst(number + 1);
    setLast(s.rows.at(-1)?.number ?? number);
    setMapping(suggestMapping(s.rows.find((r) => r.number === number)?.cells ?? []));
  }

  function csvSheet(text: string, sep: string): RawSheet {
    return {
      name: "CSV",
      rows: parseDelimited(text, sep).map((cells, i) => ({ number: i + 1, cells, errors: [] })),
    };
  }

  async function choose(file: File) {
    if (file.size > 30000000) throw Error("30 MB");
    setFilename(file.name);
    setPreview(undefined);
    resetCheck();
    setManual(false);
    setCsv("");
    setSheetIndex(0);
    if (/\.csv$/i.test(file.name)) {
      const text = await file.text();
      const sep = detectDelimiter(text);
      const s = csvSheet(text, sep);
      const hash = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
      setFingerprint(
        Array.from(new Uint8Array(hash))
          .map((v) => v.toString(16).padStart(2, "0"))
          .join(""),
      );
      setCsv(text);
      setDelimiter(sep);
      setSheets([s]);
      initSheet(s);
      setSince1904(false);
      setManual(true);
      setDateFormat("dmy");
    } else {
      const book = await readWorkbookTables(file);
      setSheets(book.sheets);
      setFingerprint(book.fingerprint);
      setSince1904(book.since1904);
      if (book.sheets[0]) initSheet(book.sheets[0]);
      const budget = await readWorkbook(file);
      if (budget.rows.length) setPreview(budget);
      else setManual(true);
      setDateFormat("excel");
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
      setPreview(undefined);
      resetCheck();
      setBatches([]);
      const done = t("Restauration terminée.", "Restore completed.", "השחזור הושלם.");
      setMessage(done);
      notifyToast(done, "success");
      await refreshBackups();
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
      setBatches(await invoke<Batch[]>("list_imports"));
      resetCheck();
      notifyToast(t("Lot annulé.", "Batch undone.", "האצווה בוטלה."), "success");
      onChange();
    });
  }

  const sums = (k: string) =>
    (preview?.rows ?? [])
      .filter((r) => r.kind === k)
      .reduce((n, r) => n + BigInt(r.amountMicros), 0n);
  const matches = new Map(check?.matches.map((m) => [m.index, m]));

  return (
    <fieldset disabled={disabled || busy} className="data-tools-lock">
      <details className="surface data-tools" open={defaultOpen}>
        <summary>{t("Import et sauvegardes", "Import and backups", "ייבוא וגיבויים")}</summary>
        <p className="muted-note">
          {t(
            "La source reste inchangée. Aucun import avant confirmation.",
            "The source is unchanged. No import until confirmation.",
            "קובץ המקור אינו משתנה. הייבוא יבוצע רק לאחר אישור.",
          )}
        </p>

        <label>
          {t("Choisir Excel ou CSV", "Choose Excel or CSV", "בחירת Excel או CSV")}
          <input
            type="file"
            accept=".xlsx,.csv"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void run(() => choose(f));
              e.target.value = "";
            }}
          />
        </label>

        {sheets.length > 0 && (
          <details open={manual} onToggle={(e) => setManual(e.currentTarget.open)}>
            <summary>{t("Correspondance des colonnes", "Column mapping", "התאמת עמודות")}</summary>
            {csv && (
              <label>
                {t("Délimiteur CSV", "CSV delimiter", "מפריד CSV")}
                <select
                  value={delimiter}
                  onChange={(e) => {
                    const sep = e.target.value;
                    setDelimiter(sep);
                    try {
                      const s = csvSheet(csv, sep);
                      setSheets([s]);
                      initSheet(s);
                      setPreview(undefined);
                      resetCheck();
                    } catch (err) {
                      setMessage(String(err));
                    }
                  }}
                >
                  {[";", ",", "\t"].map((d) => (
                    <option key={d} value={d}>
                      {d === "\t" ? "Tab" : d}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <div className="fields">
              <label>
                {t("Feuille", "Sheet", "גיליון")}
                <select
                  value={sheetIndex}
                  onChange={(e) => {
                    const i = Number(e.target.value);
                    setSheetIndex(i);
                    initSheet(sheets[i]);
                    setPreview(undefined);
                    resetCheck();
                  }}
                >
                  {sheets.map((s, i) => (
                    <option key={i} value={i}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {t("Ligne des en-têtes", "Header row", "שורת כותרות")}
                <input
                  type="number"
                  min="1"
                  max="1048576"
                  value={header}
                  onChange={(e) => {
                    const n = Number(e.target.value);
                    setHeader(n);
                    setFirst(n + 1);
                    setMapping(suggestMapping(sheet.rows.find((r) => r.number === n)?.cells ?? []));
                  }}
                />
              </label>
              <label>
                {t("Première ligne", "First row", "שורה ראשונה")}
                <input
                  type="number"
                  min="1"
                  max="1048576"
                  value={first}
                  onChange={(e) => setFirst(Number(e.target.value))}
                />
              </label>
              <label>
                {t("Dernière ligne", "Last row", "שורה אחרונה")}
                <input
                  type="number"
                  min={first}
                  max="1048576"
                  value={last}
                  onChange={(e) => setLast(Number(e.target.value))}
                />
              </label>
              {(Object.keys(mapping) as (keyof Mapping)[]).map((key) => (
                <label key={key}>
                  {labels[key]}
                  <select
                    value={mapping[key]}
                    onChange={(e) => setMapping({ ...mapping, [key]: Number(e.target.value) })}
                  >
                    <option value="-1">—</option>
                    {Array.from(
                      {
                        length: Math.max(
                          headers.length,
                          ...sheet.rows.slice(0, 100).map((r) => r.cells.length),
                        ),
                      },
                      (_, c) => (
                        <option key={c} value={c}>
                          {c + 1} · {headers[c] || "—"}
                        </option>
                      ),
                    )}
                  </select>
                </label>
              ))}
              <label>
                {t("Type par défaut", "Default type", "סוג ברירת מחדל")}
                <select
                  value={kind}
                  onChange={(e) => setKind(e.target.value as typeof kind)}
                >
                  <option value="expense">{t("Dépense", "Expense", "הוצאה")}</option>
                  <option value="income">{t("Revenu", "Income", "הכנסה")}</option>
                </select>
              </label>
              <label>
                {t("Format de date", "Date format", "תבנית תאריך")}
                <select
                  value={dateFormat}
                  onChange={(e) => setDateFormat(e.target.value as typeof dateFormat)}
                >
                  {["auto", "iso", "dmy", "mdy", "excel"].map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              </label>
              <label>
                {t("Séparateur décimal", "Decimal separator", "מפריד עשרוני")}
                <select
                  value={decimal}
                  onChange={(e) => setDecimal(e.target.value as typeof decimal)}
                >
                  {["auto", ".", ","].map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              </label>
              <label>
                {t("Devise par défaut", "Default currency", "מטבע ברירת מחדל")}
                <input
                  maxLength={3}
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                />
              </label>
              <label>
                {t("Taux manuel vers ILS", "Manual rate to ILS", "שער ידני לשקל")}
                <input value={rate} onChange={(e) => setRate(e.target.value)} />
              </label>
            </div>
            <button
              type="button"
              onClick={() => {
                if (!sheet || first > last) return;
                const result = mapRows(sheet, mapping, {
                  first,
                  last,
                  kind,
                  dateFormat,
                  decimal,
                  currency,
                  rate,
                  fingerprint,
                  since1904,
                });
                setPreview({ ...result, catalog: [], catalogIssues: [] });
                resetCheck();
              }}
            >
              {t("Préparer l’aperçu", "Prepare preview", "הכנת תצוגה מקדימה")}
            </button>
          </details>
        )}

        {preview && (
          <>
            <p>
              <bdi>{filename}</bdi> · {preview.rows.length} ·{" "}
              {t("Revenus", "Income", "הכנסות")}: {money(sums("income"))} ·{" "}
              {t("Dépenses", "Expenses", "הוצאות")}: {money(sums("expense"))}
            </p>
            {preview.catalog.length > 0 && (
              <details>
                <summary>
                  {t("Listes complètes", "Complete lists", "רשימות מלאות")} ({preview.catalog.length})
                </summary>
                {(["income", "expense", "payment"] as const).map((k) => (
                  <p key={k}>
                    {k}:{" "}
                    {preview.catalog
                      .filter((c) => c.kind === k)
                      .map((c) => c.name)
                      .join(" · ")}
                  </p>
                ))}
                <button
                  type="button"
                  disabled={Boolean(preview.catalogIssues.length)}
                  onClick={() =>
                    void run(async () => {
                      await invoke("import_catalog", { items: preview.catalog });
                      const done = t(
                        "Listes importées.",
                        "Lists imported.",
                        "הרשימות יובאו.",
                      );
                      setMessage(done);
                      notifyToast(done, "success");
                      resetCheck();
                      onChange();
                    })
                  }
                >
                  {t("Importer uniquement les listes", "Import lists only", "ייבוא רשימות בלבד")}
                </button>
              </details>
            )}
            {preview.issues.length + preview.catalogIssues.length > 0 && (
              <div role="alert" className="error">
                <p>{t("Anomalies à corriger", "Issues to correct", "שגיאות לתיקון")}</p>
                <ul>
                  {[...preview.issues, ...preview.catalogIssues].slice(0, 100).map((s, i) => (
                    <li key={i}>
                      <bdi>{s}</bdi>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <button
              type="button"
              disabled={
                Boolean(preview.issues.length) ||
                Boolean(preview.catalogIssues.length) ||
                !preview.rows.length
              }
              onClick={() =>
                void run(async () => {
                  const result = await invoke<Check>("preview_import_rows", {
                    rows: preview.rows,
                  });
                  setCheck(result);
                  setSelected(
                    new Set(
                      preview.rows
                        .map((_, i) => i)
                        .filter((i) => !result.matches.some((m) => m.index === i)),
                    ),
                  );
                })
              }
            >
              {t("Vérifier les doublons", "Check duplicates", "בדיקת כפילויות")}
            </button>
            {check && (
              <>
                <label className="checkbox-label">
                  <input
                    type="checkbox"
                    checked={check.matches
                      .filter((m) => !m.sourceId)
                      .every((m) => selected.has(m.index))}
                    onChange={(e) => {
                      const s = new Set(selected);
                      for (const m of check.matches) {
                        if (!m.sourceId) {
                          if (e.target.checked) s.add(m.index);
                          else s.delete(m.index);
                        }
                      }
                      setSelected(s);
                    }}
                  />
                  {t(
                    "Conserver toutes les opérations légitimes identiques",
                    "Retain all legitimate identical transactions",
                    "שמירת כל הפעולות הזהות הלגיטימיות",
                  )}
                </label>
                <p>
                  {selected.size} / {preview.rows.length}
                </p>
              </>
            )}
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    {check && <th>✓</th>}
                    {(
                      [
                        "date",
                        "title",
                        "kind",
                        "amount",
                        "category",
                        "paymentMethod",
                        "note",
                      ] as const
                    ).map((k) => (
                      <th key={k}>{labels[k]}</th>
                    ))}
                    {check && <th>{t("Contrôle", "Review", "בדיקה")}</th>}
                  </tr>
                </thead>
                <tbody>
                  {preview.rows.slice(0, 200).map((r, i) => {
                    const match = matches.get(i);
                    return (
                      <tr key={i}>
                        {check && (
                          <td>
                            <input
                              aria-label={`${i + 1}`}
                              type="checkbox"
                              disabled={Boolean(match?.sourceId)}
                              checked={selected.has(i)}
                              onChange={(e) => {
                                const s = new Set(selected);
                                if (e.target.checked) s.add(i);
                                else s.delete(i);
                                setSelected(s);
                              }}
                            />
                          </td>
                        )}
                        <td>{r.occurredOn}</td>
                        <td>
                          <bdi>{r.title}</bdi>
                        </td>
                        <td>
                          {r.kind === "income"
                            ? t("Revenu", "Income", "הכנסה")
                            : t("Dépense", "Expense", "הוצאה")}
                        </td>
                        <td className="numeric">
                          <bdi>{money(BigInt(r.amountMicros))}</bdi>
                        </td>
                        <td>
                          <bdi>{r.category}</bdi>
                        </td>
                        <td>
                          <bdi>{r.paymentMethod}</bdi>
                        </td>
                        <td>
                          <bdi>{r.note}</bdi>
                        </td>
                        {check && (
                          <td>
                            {match?.sourceId
                              ? t("Déjà importé", "Already imported", "כבר יובא")
                              : match
                                ? t(
                                    "Doublon possible : vérifier",
                                    "Possible duplicate: review",
                                    "כפילות אפשרית: לבדוק",
                                  )
                                : ""}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="muted-note">
              {t(
                "Aperçu : 200 premières lignes. Toutes les lignes sélectionnées seront traitées.",
                "Preview: first 200 rows. All selected rows will be processed.",
                "תצוגה: 200 שורות ראשונות. כל השורות שנבחרו יעובדו.",
              )}
            </p>
            {check && (
              <button
                type="button"
                className="primary"
                disabled={!selected.size}
                onClick={() =>
                  void run(async () => {
                    const result = await invoke<{ imported: number; duplicates: number }>(
                      "import_rows",
                      {
                        filename,
                        rows: preview.rows.filter((_, i) => selected.has(i)),
                        catalog: preview.catalog,
                        keepPossibleDuplicates: true,
                        expectedStamp: check.stamp,
                      },
                    );
                    const done = `${t("Import terminé", "Import completed", "הייבוא הושלם")}: ${result.imported} · ${t("Ignoré", "Skipped", "דולגו")}: ${result.duplicates}`;
                    setMessage(done);
                    notifyToast(done, "success");
                    setPreview(undefined);
                    resetCheck();
                    setBatches(await invoke<Batch[]>("list_imports"));
                    await refreshBackups();
                    onChange();
                  })
                }
              >
                {t("Confirmer l’import", "Confirm import", "אישור ייבוא")}
              </button>
            )}
          </>
        )}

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
            <h3>
              <bdi>{backupPreview.filename}</bdi>
            </h3>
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

        <details>
          <summary>
            {t("Sauvegardes locales", "Local backups", "גיבויים מקומיים")} ({localBackups.length})
          </summary>
          <button type="button" onClick={() => void run(refreshBackups)}>
            {t("Actualiser", "Refresh", "רענון")}
          </button>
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

        <details>
          <summary>{t("Historique des imports", "Import history", "היסטוריית ייבוא")}</summary>
          <button
            type="button"
            onClick={() => void run(async () => setBatches(await invoke<Batch[]>("list_imports")))}
          >
            {t("Actualiser", "Refresh", "רענון")}
          </button>
          {batches.map((b) => (
            <article key={b.id}>
              <p>
                <bdi>{b.filename}</bdi> · {b.createdAt} · {b.undoneAt ? "↶" : ""}
              </p>
              {b.report && (
                <p>
                  {b.report.imported} / {b.report.sourceRows} ·{" "}
                  {t("Ignoré", "Skipped", "דולגו")}: {b.report.duplicates} ·{" "}
                  {t("Revenus", "Income", "הכנסות")}: {money(BigInt(b.report.incomeMicros))} ·{" "}
                  {t("Dépenses", "Expenses", "הוצאות")}: {money(BigInt(b.report.expenseMicros))}
                </p>
              )}
              {!b.undoneAt && (
                <button type="button" onClick={() => void undoBatch(b.id)}>
                  {t("Annuler ce lot", "Undo batch", "ביטול אצווה")}
                </button>
              )}
            </article>
          ))}
        </details>

        {busy && <p role="status">{t("Traitement en cours…", "Working…", "מעבד…")}</p>}
        {message && (
          <p role="status">
            <bdi>{message}</bdi>
          </p>
        )}
      </details>
    </fieldset>
  );
}
