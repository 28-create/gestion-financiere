import { useMemo, useRef, useState, type DragEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { readWorkbook, readWorkbookTables, type Preview } from "./domain/workbook.ts";
import {
  blankMapping,
  detectBestSheetIndex,
  detectHeaderRow,
  formatImportIssue,
  mapRows,
  sampleColumnValue,
  suggestMapping,
  type Mapping,
  type RawSheet,
} from "./domain/mapping.ts";
import { detectDelimiter, parseDelimited } from "./domain/importing.ts";
import { formatIls } from "./domain/money.ts";
import { locales, type Language } from "./locales.ts";
import { notifyToast } from "./ui/Feedback.tsx";

type Check = {
  stamp: string;
  matches: { index: number; sourceId: number | null; possibleIds: number[] }[];
};

type Step = 1 | 2 | 3;
type RowFilter = "all" | "selected" | "possible" | "duplicate";

export function ImportWizard({
  language = "fr",
  disabled = false,
  onImported,
}: {
  language?: Language;
  disabled?: boolean;
  onImported: () => void | Promise<void>;
}) {
  const t = (fr: string, en: string, he: string) =>
    language === "fr" ? fr : language === "he" ? he : en;
  const money = (n: bigint) => formatIls(n, locales[language]);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState<Step>(1);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [successSummary, setSuccessSummary] = useState<{
    filename: string;
    imported: number;
    duplicates: number;
  } | null>(null);

  const [filename, setFilename] = useState("");
  const [isBudgetWorkbook, setIsBudgetWorkbook] = useState(false);
  const [sheets, setSheets] = useState<RawSheet[]>([]);
  const [sheetIndex, setSheetIndex] = useState(0);
  const [mapping, setMapping] = useState<Mapping>(blankMapping);
  const [header, setHeader] = useState(1);
  const [first, setFirst] = useState(2);
  const [last, setLast] = useState(100000);
  const [kind, setKind] = useState<"expense" | "income">("expense");
  const [dateFormat, setDateFormat] = useState<"auto" | "iso" | "dmy" | "mdy" | "excel">("auto");
  const [decimal, setDecimal] = useState<"auto" | "." | ",">("auto");
  const [currency, setCurrency] = useState("ILS");
  const [rate, setRate] = useState("");
  const [fingerprint, setFingerprint] = useState("");
  const [since1904, setSince1904] = useState(false);
  const [csv, setCsv] = useState("");
  const [delimiter, setDelimiter] = useState(";");

  const [budgetPreview, setBudgetPreview] = useState<Preview | null>(null);
  const [reviewPreview, setReviewPreview] = useState<Preview | null>(null);
  const [check, setCheck] = useState<Check | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [rowFilter, setRowFilter] = useState<RowFilter>("all");

  const sheet = sheets[sheetIndex];
  const headers = sheet?.rows.find((r) => r.number === header)?.cells ?? [];
  const columnCount = sheet
    ? Math.max(headers.length, ...sheet.rows.slice(0, 100).map((r) => r.cells.length))
    : 0;

  const labels: Record<keyof Mapping, string> = {
    date: t("Date", "Date", "תאריך"),
    title: t("Titre / Description", "Title / Description", "תיאור"),
    amount: t("Montant", "Amount", "סכום"),
    kind: t("Type (Revenu / Dépense)", "Type (Income / Expense)", "סוג"),
    category: t("Catégorie", "Category", "קטגוריה"),
    paymentMethod: t("Moyen de paiement", "Payment method", "אמצעי תשלום"),
    note: t("Note", "Note", "הערה"),
    currency: t("Devise", "Currency", "מטבע"),
    rate: t("Taux de change", "Exchange rate", "שער"),
  };

  const liveManualPreview = useMemo<Preview | null>(() => {
    if (!sheet || first > last) return null;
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
    return { ...result, catalog: [], catalogIssues: [] };
  }, [sheet, mapping, first, last, kind, dateFormat, decimal, currency, rate, fingerprint, since1904]);

  const missingRequired = mapping.date < 0 || mapping.title < 0 || mapping.amount < 0;

  function resetAll() {
    setStep(1);
    setError("");
    setSuccessSummary(null);
    setFilename("");
    setIsBudgetWorkbook(false);
    setSheets([]);
    setSheetIndex(0);
    setMapping(blankMapping);
    setCsv("");
    setBudgetPreview(null);
    setReviewPreview(null);
    setCheck(null);
    setSelected(new Set());
    setRowFilter("all");
  }

  function initSheet(s: RawSheet) {
    const detectedHeader = detectHeaderRow(s);
    const headerCells = s.rows.find((r) => r.number === detectedHeader)?.cells ?? [];
    setHeader(detectedHeader);
    setFirst(detectedHeader + 1);
    setLast(s.rows.at(-1)?.number ?? detectedHeader);
    setMapping(suggestMapping(headerCells));
  }

  function csvSheet(text: string, sep: string): RawSheet {
    return {
      name: "CSV",
      rows: parseDelimited(text, sep).map((cells, i) => ({ number: i + 1, cells, errors: [] })),
    };
  }

  async function runDuplicateCheck(target: Preview) {
    const result = await invoke<Check>("preview_import_rows", { rows: target.rows });
    setReviewPreview(target);
    setCheck(result);
    setSelected(
      new Set(
        target.rows
          .map((_, i) => i)
          .filter((i) => !result.matches.some((m) => m.index === i)),
      ),
    );
    setRowFilter("all");
    setStep(3);
  }

  async function handleFile(file: File) {
    if (file.size > 30_000_000) {
      setError(t("Le fichier dépasse la limite de 30 Mo.", "File exceeds the 30 MB limit.", "הקובץ חורג ממגבלת 30 מ״ב."));
      return;
    }
    setBusy(true);
    setError("");
    setSuccessSummary(null);
    setFilename(file.name);
    setBudgetPreview(null);
    setReviewPreview(null);
    setCheck(null);
    setSelected(new Set());
    setIsBudgetWorkbook(false);
    setCsv("");
    try {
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
        setSheetIndex(0);
        initSheet(s);
        setSince1904(false);
        setDateFormat("auto");
        setStep(2);
      } else if (/\.xlsx$/i.test(file.name)) {
        const book = await readWorkbookTables(file);
        const bestIdx = detectBestSheetIndex(book.sheets);
        setSheets(book.sheets);
        setSheetIndex(bestIdx);
        setFingerprint(book.fingerprint);
        setSince1904(book.since1904);
        if (book.sheets[bestIdx]) initSheet(book.sheets[bestIdx]);
        setDateFormat("auto");

        const budget = await readWorkbook(file);
        if (budget.rows.length > 0 && budget.issues.length === 0 && budget.catalogIssues.length === 0) {
          setIsBudgetWorkbook(true);
          setBudgetPreview(budget);
          await runDuplicateCheck(budget);
        } else if (budget.rows.length > 0) {
          setIsBudgetWorkbook(true);
          setBudgetPreview(budget);
          setReviewPreview(budget);
          setStep(3);
        } else {
          setStep(2);
        }
      } else {
        throw Error(
          t(
            "Format non pris en charge. Choisissez un fichier Excel (.xlsx) ou CSV (.csv).",
            "Unsupported format. Choose an Excel (.xlsx) or CSV (.csv) file.",
            "פורמט לא נתמך. יש לבחור קובץ Excel (.xlsx) או CSV (.csv).",
          ),
        );
      }
    } catch (err) {
      setError(String(err));
      setStep(1);
    } finally {
      setBusy(false);
    }
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    if (disabled || busy) return;
    const file = event.dataTransfer.files?.[0];
    if (file) void handleFile(file);
  }

  async function proceedFromMapping() {
    if (!liveManualPreview || !liveManualPreview.rows.length) return;
    setBusy(true);
    setError("");
    try {
      await runDuplicateCheck(liveManualPreview);
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  }

  async function confirmImport() {
    if (!reviewPreview || !check || !selected.size) return;
    setBusy(true);
    setError("");
    try {
      const result = await invoke<{ imported: number; duplicates: number }>("import_rows", {
        filename,
        rows: reviewPreview.rows.filter((_, i) => selected.has(i)),
        catalog: reviewPreview.catalog,
        keepPossibleDuplicates: true,
        expectedStamp: check.stamp,
      });
      const summary = {
        filename,
        imported: result.imported,
        duplicates: result.duplicates,
      };
      setSuccessSummary(summary);
      setStep(1);
      setReviewPreview(null);
      setCheck(null);
      setSelected(new Set());
      notifyToast(
        t(
          `Import terminé : ${result.imported} opération(s) importée(s).`,
          `Import completed: ${result.imported} transaction(s) imported.`,
          `הייבוא הושלם: ${result.imported} פעולות יובאו.`,
        ),
        "success",
      );
      await onImported();
    } catch (err) {
      setError(
        String(err) === "conflict"
          ? t(
              "Le registre a changé entre-temps. Relancez la vérification des doublons.",
              "The ledger changed in the meantime. Re-run duplicate check.",
              "הנתונים השתנו בינתיים. יש להריץ שוב בדיקת כפילויות.",
            )
          : String(err),
      );
    } finally {
      setBusy(false);
    }
  }

  async function importCatalogOnly() {
    if (!reviewPreview || !reviewPreview.catalog.length) return;
    setBusy(true);
    setError("");
    try {
      await invoke("import_catalog", { items: reviewPreview.catalog });
      notifyToast(
        t("Listes importées avec succès.", "Lists imported successfully.", "הרשימות יובאו בהצלחה."),
        "success",
      );
      await onImported();
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  }

  const matches = useMemo(
    () => new Map((check?.matches ?? []).map((m) => [m.index, m])),
    [check],
  );

  const reviewStats = useMemo(() => {
    const rows = reviewPreview?.rows ?? [];
    let selectedIncome = 0n;
    let selectedExpense = 0n;
    let alreadyCount = 0;
    let possibleCount = 0;
    rows.forEach((r, i) => {
      const m = matches.get(i);
      if (m?.sourceId) alreadyCount++;
      else if (m) possibleCount++;
      if (selected.has(i)) {
        if (r.kind === "income") selectedIncome += BigInt(r.amountMicros);
        else selectedExpense += BigInt(r.amountMicros);
      }
    });
    return { total: rows.length, selectedIncome, selectedExpense, alreadyCount, possibleCount };
  }, [reviewPreview, matches, selected]);

  const filteredReviewRows = useMemo(() => {
    const rows = reviewPreview?.rows ?? [];
    const indexed = rows.map((row, index) => ({ row, index, match: matches.get(index) }));
    if (rowFilter === "selected") return indexed.filter((item) => selected.has(item.index));
    if (rowFilter === "possible")
      return indexed.filter((item) => Boolean(item.match) && !item.match?.sourceId);
    if (rowFilter === "duplicate") return indexed.filter((item) => Boolean(item.match?.sourceId));
    return indexed;
  }, [reviewPreview, matches, rowFilter, selected]);

  const liveSums = useMemo(() => {
    const rows = liveManualPreview?.rows ?? [];
    let income = 0n;
    let expense = 0n;
    for (const r of rows) {
      if (r.kind === "income") income += BigInt(r.amountMicros);
      else expense += BigInt(r.amountMicros);
    }
    return { income, expense };
  }, [liveManualPreview]);

  function renderColumnSelect(key: keyof Mapping, required = false) {
    const current = mapping[key];
    const sample = sampleColumnValue(sheet, current, header);
    return (
      <label key={key} className={required && current < 0 ? "mapping-field missing" : "mapping-field"}>
        <span className="mapping-label">
          {labels[key]}
          {required && <span className="required-mark"> *</span>}
        </span>
        <select
          value={current}
          onChange={(e) => setMapping({ ...mapping, [key]: Number(e.target.value) })}
        >
          <option value="-1">
            {required
              ? t("— Choisir une colonne —", "— Choose a column —", "— בחירת עמודה —")
              : t("— Ignorer —", "— Skip —", "— ללא —")}
          </option>
          {Array.from({ length: columnCount }, (_, c) => {
            const ex = sampleColumnValue(sheet, c, header);
            const title = headers[c]?.trim() || `${t("Colonne", "Column", "עמודה")} ${c + 1}`;
            return (
              <option key={c} value={c}>
                {c + 1} · {title}
                {ex ? ` (${t("ex.", "e.g.", "לדוגמה")} ${ex})` : ""}
              </option>
            );
          })}
        </select>
        {sample && (
          <span className="mapping-sample">
            {t("Aperçu", "Sample", "דוגמה")} : <bdi>{sample}</bdi>
          </span>
        )}
      </label>
    );
  }

  return (
    <section className="surface settings-section import-wizard">
      <div className="wizard-header">
        <div>
          <h3>{t("Importer depuis Excel ou CSV", "Import from Excel or CSV", "ייבוא מ-Excel או CSV")}</h3>
          <p className="muted-note">
            {t(
              "Détection automatique des colonnes et des doublons. Votre fichier original n’est jamais modifié.",
              "Automatic column and duplicate detection. Your original file is never modified.",
              "זיהוי אוטומטי של עמודות וכפילויות. קובץ המקור אינו משתנה.",
            )}
          </p>
        </div>
        {step > 1 && (
          <button type="button" onClick={resetAll} disabled={disabled || busy}>
            {t("Nouveau fichier", "New file", "קובץ חדש")}
          </button>
        )}
      </div>

      <ol className="wizard-steps" aria-label={t("Étapes de l’import", "Import steps", "שלבי הייבוא")}>
        <li className={`wizard-step ${step === 1 ? "active" : "done"}`}>
          <span className="step-num">{step > 1 ? "✓" : "1"}</span>
          <span>{t("Fichier", "File", "קובץ")}</span>
        </li>
        <li className={`wizard-step ${step === 2 ? "active" : step > 2 ? "done" : ""}`}>
          <span className="step-num">{step > 2 ? "✓" : "2"}</span>
          <span>{t("Colonnes", "Columns", "עמודות")}</span>
        </li>
        <li className={`wizard-step ${step === 3 ? "active" : ""}`}>
          <span className="step-num">3</span>
          <span>{t("Vérification et import", "Review & import", "בדיקה וייבוא")}</span>
        </li>
      </ol>

      {error && (
        <div role="alert" className="error import-alert">
          <bdi>{error}</bdi>
        </div>
      )}

      {successSummary && step === 1 && (
        <div role="status" className="import-success">
          <strong>
            {t("Import terminé avec succès", "Import completed successfully", "הייבוא הושלם בהצלחה")}
          </strong>
          <p>
            <bdi>{successSummary.filename}</bdi> ·{" "}
            {t(
              `${successSummary.imported} opération(s) ajoutée(s)`,
              `${successSummary.imported} transaction(s) added`,
              `${successSummary.imported} פעולות נוספו`,
            )}
            {successSummary.duplicates > 0 &&
              ` · ${t(
                `${successSummary.duplicates} doublon(s) ignoré(s)`,
                `${successSummary.duplicates} duplicate(s) skipped`,
                `${successSummary.duplicates} כפילויות דולגו`,
              )}`}
          </p>
        </div>
      )}

      {step === 1 && (
        <div
          className={`dropzone ${dragging ? "dragover" : ""}`}
          role="button"
          tabIndex={0}
          onClick={() => !disabled && !busy && fileInputRef.current?.click()}
          onKeyDown={(e) => {
            if ((e.key === "Enter" || e.key === " ") && !disabled && !busy) {
              e.preventDefault();
              fileInputRef.current?.click();
            }
          }}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.csv"
            className="sr-only"
            disabled={disabled || busy}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleFile(f);
              e.target.value = "";
            }}
          />
          <div className="dropzone-icon" aria-hidden="true">
            <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
              <polyline points="14 2 14 8 20 8" />
              <path d="M12 18v-6" />
              <path d="m9 15 3-3 3 3" />
            </svg>
          </div>
          <p className="dropzone-title">
            {busy
              ? t("Analyse du fichier en cours…", "Analyzing file…", "מנתח את הקובץ…")
              : t(
                  "Glissez-déposez un fichier Excel (.xlsx) ou CSV ici",
                  "Drag and drop an Excel (.xlsx) or CSV file here",
                  "גררו לכאן קובץ Excel (.xlsx) או CSV",
                )}
          </p>
          <p className="muted-note">
            {t("ou cliquez pour sélectionner un fichier sur votre ordinateur", "or click to browse your computer", "או לחצו לבחירת קובץ מהמחשב")}
          </p>
          <div className="dropzone-badges">
            <span className="pill-badge">Excel .xlsx</span>
            <span className="pill-badge">CSV</span>
            <span className="pill-badge">
              {t("Classeur Budget auto-détecté", "Budget workbook auto-detected", "זיהוי אוטומטי של קובץ תקציב")}
            </span>
          </div>
        </div>
      )}

      {step === 2 && sheet && (
        <div className="wizard-body">
          <div className="file-pill">
            <strong>
              <bdi>{filename}</bdi>
            </strong>
            <span className="muted-note">
              {t(
                `${sheet.rows.length} ligne(s) dans « ${sheet.name} »`,
                `${sheet.rows.length} row(s) in "${sheet.name}"`,
                `${sheet.rows.length} שורות בגיליון "${sheet.name}"`,
              )}
            </span>
          </div>

          <div className="fields wizard-top-selectors">
            {sheets.length > 1 && (
              <label>
                {t("Feuille Excel", "Excel sheet", "גיליון Excel")}
                <select
                  value={sheetIndex}
                  onChange={(e) => {
                    const i = Number(e.target.value);
                    setSheetIndex(i);
                    initSheet(sheets[i]);
                  }}
                >
                  {sheets.map((s, i) => (
                    <option key={i} value={i}>
                      {s.name} ({s.rows.length})
                    </option>
                  ))}
                </select>
              </label>
            )}
            {mapping.kind < 0 && (
              <label>
                {t("Type des opérations de cette feuille", "Transaction type for this sheet", "סוג הפעולות בגיליון זה")}
                <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
                  <option value="expense">{t("Dépenses", "Expenses", "הוצאות")}</option>
                  <option value="income">{t("Revenus", "Income", "הכנסות")}</option>
                </select>
              </label>
            )}
          </div>

          <div className="mapping-group">
            <h4>{t("1. Colonnes indispensables", "1. Required columns", "1. עמודות חובה")}</h4>
            <div className="mapping-grid">
              {renderColumnSelect("date", true)}
              {renderColumnSelect("title", true)}
              {renderColumnSelect("amount", true)}
            </div>
          </div>

          <div className="mapping-group">
            <h4>{t("2. Colonnes facultatives", "2. Optional columns", "2. עמודות רשות")}</h4>
            <div className="mapping-grid">
              {renderColumnSelect("category")}
              {renderColumnSelect("paymentMethod")}
              {renderColumnSelect("kind")}
              {renderColumnSelect("note")}
            </div>
          </div>

          <details className="advanced-mapping">
            <summary>{t("Options avancées (plage de lignes, format, devise)", "Advanced options (row range, format, currency)", "אפשרויות מתקדמות (טווח שורות, תבנית, מטבע)")}</summary>
            <div className="fields">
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
                        setSheetIndex(0);
                        initSheet(s);
                        setError("");
                      } catch (err) {
                        setError(String(err));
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
                {t("Première ligne de données", "First data row", "שורת נתונים ראשונה")}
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
              <label>
                {t("Format de date", "Date format", "תבנית תאריך")}
                <select
                  value={dateFormat}
                  onChange={(e) => setDateFormat(e.target.value as typeof dateFormat)}
                >
                  <option value="auto">{t("Automatique (recommandé)", "Automatic (recommended)", "אוטומטי (מומלץ)")}</option>
                  <option value="dmy">JJ/MM/AAAA</option>
                  <option value="mdy">MM/JJ/AAAA</option>
                  <option value="iso">AAAA-MM-JJ</option>
                  <option value="excel">{t("Numéro Excel", "Excel serial", "מספר Excel")}</option>
                </select>
              </label>
              <label>
                {t("Séparateur décimal", "Decimal separator", "מפריד עשרוני")}
                <select value={decimal} onChange={(e) => setDecimal(e.target.value as typeof decimal)}>
                  <option value="auto">{t("Automatique", "Automatic", "אוטומטי")}</option>
                  <option value=",">, (1 234,50)</option>
                  <option value=".">. (1,234.50)</option>
                </select>
              </label>
              {renderColumnSelect("currency")}
              {renderColumnSelect("rate")}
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
                <input value={rate} onChange={(e) => setRate(e.target.value)} placeholder="ex. 3.65" />
              </label>
            </div>
          </details>

          {liveManualPreview && (
            <div className="live-preview-box">
              <div className="live-preview-head">
                <strong>
                  {t(
                    `Aperçu instantané : ${liveManualPreview.rows.length} opération(s) reconnue(s)`,
                    `Live preview: ${liveManualPreview.rows.length} transaction(s) recognized`,
                    `תצוגה מקדימה: ${liveManualPreview.rows.length} פעולות זוהו`,
                  )}
                </strong>
                {liveManualPreview.rows.length > 0 && (
                  <span className="muted-note">
                    {t("Revenus", "Income", "הכנסות")} : {money(liveSums.income)} ·{" "}
                    {t("Dépenses", "Expenses", "הוצאות")} : {money(liveSums.expense)}
                  </span>
                )}
              </div>

              {liveManualPreview.rows.length > 0 && (
                <div className="table-scroll compact-preview">
                  <table>
                    <thead>
                      <tr>
                        <th>{labels.date}</th>
                        <th>{labels.title}</th>
                        <th>{t("Type", "Type", "סוג")}</th>
                        <th>{labels.amount}</th>
                        <th>{labels.category}</th>
                        <th>{labels.paymentMethod}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {liveManualPreview.rows.slice(0, 5).map((r, i) => (
                        <tr key={i}>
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
                            <bdi>{r.category ?? "—"}</bdi>
                          </td>
                          <td>
                            <bdi>{r.paymentMethod ?? "—"}</bdi>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {liveManualPreview.issues.length > 0 && (
                <div role="alert" className="error import-alert">
                  <p>
                    {t(
                      `${liveManualPreview.issues.length} ligne(s) non reconnue(s)`,
                      `${liveManualPreview.issues.length} unrecognized row(s)`,
                      `${liveManualPreview.issues.length} שורות לא זוהו`,
                    )}
                  </p>
                  <ul>
                    {liveManualPreview.issues.slice(0, 8).map((issue, idx) => (
                      <li key={idx}>
                        <bdi>{formatImportIssue(issue, language)}</bdi>
                      </li>
                    ))}
                  </ul>
                  {liveManualPreview.issues.length > 8 && (
                    <p className="muted-note">
                      {t(
                        `… et ${liveManualPreview.issues.length - 8} autre(s). Vérifiez la ligne d’en-têtes ou le format de date dans « Options avancées ».`,
                        `… and ${liveManualPreview.issues.length - 8} more. Check header row or date format under "Advanced options".`,
                        `… ועוד ${liveManualPreview.issues.length - 8}. בדקו את שורת הכותרות או תבנית התאריך באפשרויות מתקדמות.`,
                      )}
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="row-actions wizard-footer">
            <button type="button" onClick={resetAll} disabled={disabled || busy}>
              {t("← Changer de fichier", "← Change file", "← החלפת קובץ")}
            </button>
            <button
              type="button"
              className="primary"
              disabled={
                disabled ||
                busy ||
                missingRequired ||
                !liveManualPreview?.rows.length
              }
              onClick={() => void proceedFromMapping()}
            >
              {busy
                ? t("Vérification…", "Checking…", "בודק…")
                : liveManualPreview?.issues.length
                  ? t(
                      `Continuer avec les ${liveManualPreview.rows.length} lignes valides →`,
                      `Continue with ${liveManualPreview.rows.length} valid rows →`,
                      `המשך עם ${liveManualPreview.rows.length} שורות תקינות ←`,
                    )
                  : t("Vérifier les doublons et continuer →", "Check duplicates & continue →", "בדיקת כפילויות והמשך ←")}
            </button>
          </div>
        </div>
      )}

      {step === 3 && reviewPreview && (
        <div className="wizard-body">
          <div className="file-pill">
            <strong>
              <bdi>{filename}</bdi>
            </strong>
            <span className="pill-badge accent">
              {isBudgetWorkbook
                ? t("Classeur Budget reconnu automatiquement", "Budget workbook auto-detected", "קובץ תקציב זוהה אוטומטית")
                : t(`Feuille « ${sheet?.name ?? "CSV"} »`, `Sheet "${sheet?.name ?? "CSV"}"`, `גיליון "${sheet?.name ?? "CSV"}"`)}
            </span>
          </div>

          <div className="import-kpis">
            <article className="import-kpi primary-kpi">
              <span className="kpi-label">{t("Prêtes à importer", "Ready to import", "מוכנות לייבוא")}</span>
              <strong>
                {selected.size} <small>/ {reviewStats.total}</small>
              </strong>
            </article>
            <article className="import-kpi">
              <span className="kpi-label">{t("Revenus sélectionnés", "Selected income", "הכנסות שנבחרו")}</span>
              <strong className="numeric">{money(reviewStats.selectedIncome)}</strong>
            </article>
            <article className="import-kpi">
              <span className="kpi-label">{t("Dépenses sélectionnées", "Selected expenses", "הוצאות שנבחרו")}</span>
              <strong className="numeric">{money(reviewStats.selectedExpense)}</strong>
            </article>
            <article className="import-kpi">
              <span className="kpi-label">{t("Contrôle doublons", "Duplicate check", "בדיקת כפילויות")}</span>
              <strong>
                {reviewStats.alreadyCount === 0 && reviewStats.possibleCount === 0
                  ? t("Aucun doublon", "No duplicates", "ללא כפילויות")
                  : `${reviewStats.alreadyCount} ${t("déjà importés", "already imported", "כבר יובאו")}${reviewStats.possibleCount ? ` · ${reviewStats.possibleCount} ${t("à vérifier", "to review", "לבדיקה")}` : ""}`}
              </strong>
            </article>
          </div>

          {reviewPreview.catalog.length > 0 && (
            <details className="advanced-mapping">
              <summary>
                {t(
                  `Listes de référence incluses (${reviewPreview.catalog.length} éléments)`,
                  `Reference lists included (${reviewPreview.catalog.length} items)`,
                  `רשימות עזר כלולות (${reviewPreview.catalog.length} פריטים)`,
                )}
              </summary>
              {(["expense", "income", "payment"] as const).map((k) => {
                const items = reviewPreview.catalog.filter((c) => c.kind === k);
                if (!items.length) return null;
                const heading =
                  k === "expense"
                    ? t("Catégories dépenses", "Expense categories", "קטגוריות הוצאה")
                    : k === "income"
                      ? t("Catégories revenus", "Income categories", "קטגוריות הכנסה")
                      : t("Moyens de paiement", "Payment methods", "אמצעי תשלום");
                return (
                  <p key={k} className="muted-note">
                    <strong>{heading} ({items.length}) :</strong>{" "}
                    {items.map((c) => c.name).join(" · ")}
                  </p>
                );
              })}
              <button
                type="button"
                disabled={disabled || busy || Boolean(reviewPreview.catalogIssues.length)}
                onClick={() => void importCatalogOnly()}
              >
                {t("Importer uniquement les listes", "Import lists only", "ייבוא רשימות בלבד")}
              </button>
            </details>
          )}

          {reviewPreview.issues.length + reviewPreview.catalogIssues.length > 0 && (
            <div role="alert" className="error import-alert">
              <p>{t("Anomalies détectées dans le fichier", "Issues detected in file", "שגיאות שזוהו בקובץ")}</p>
              <ul>
                {[...reviewPreview.issues, ...reviewPreview.catalogIssues].slice(0, 50).map((s, i) => (
                  <li key={i}>
                    <bdi>{formatImportIssue(s, language)}</bdi>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {!check && reviewPreview.rows.length > 0 && (
            <div className="row-actions">
              <button
                type="button"
                className="primary"
                disabled={
                  disabled ||
                  busy ||
                  Boolean(reviewPreview.issues.length) ||
                  Boolean(reviewPreview.catalogIssues.length)
                }
                onClick={() => void runDuplicateCheck(reviewPreview)}
              >
                {t("Vérifier les doublons", "Check duplicates", "בדיקת כפילויות")}
              </button>
            </div>
          )}

          {check && (
            <div className="import-filter-bar">
              <div className="filter-pills" role="group" aria-label={t("Filtrer l’aperçu", "Filter preview", "סינון תצוגה")}>
                <button
                  type="button"
                  className={rowFilter === "all" ? "pill-btn active" : "pill-btn"}
                  onClick={() => setRowFilter("all")}
                >
                  {t("Toutes", "All", "הכול")} ({reviewStats.total})
                </button>
                <button
                  type="button"
                  className={rowFilter === "selected" ? "pill-btn active" : "pill-btn"}
                  onClick={() => setRowFilter("selected")}
                >
                  {t("À importer", "To import", "לייבוא")} ({selected.size})
                </button>
                {reviewStats.possibleCount > 0 && (
                  <button
                    type="button"
                    className={rowFilter === "possible" ? "pill-btn active" : "pill-btn"}
                    onClick={() => setRowFilter("possible")}
                  >
                    {t("À vérifier", "Review", "לבדיקה")} ({reviewStats.possibleCount})
                  </button>
                )}
                {reviewStats.alreadyCount > 0 && (
                  <button
                    type="button"
                    className={rowFilter === "duplicate" ? "pill-btn active" : "pill-btn"}
                    onClick={() => setRowFilter("duplicate")}
                  >
                    {t("Déjà importées", "Already imported", "כבר יובאו")} ({reviewStats.alreadyCount})
                  </button>
                )}
              </div>

              {reviewStats.possibleCount > 0 && (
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
                    "Inclure les doublons possibles légitimes",
                    "Include legitimate possible duplicates",
                    "כלול כפילויות אפשריות לגיטימיות",
                  )}
                </label>
              )}
            </div>
          )}

          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  {check && <th>✓</th>}
                  <th>{labels.date}</th>
                  <th>{labels.title}</th>
                  <th>{t("Type", "Type", "סוג")}</th>
                  <th>{labels.amount}</th>
                  <th>{labels.category}</th>
                  <th>{labels.paymentMethod}</th>
                  <th>{labels.note}</th>
                  {check && <th>{t("Statut", "Status", "סטטוס")}</th>}
                </tr>
              </thead>
              <tbody>
                {filteredReviewRows.slice(0, 200).map(({ row: r, index: i, match }) => (
                  <tr key={i} className={match?.sourceId ? "row-muted" : ""}>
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
                      <bdi>{r.category ?? "—"}</bdi>
                    </td>
                    <td>
                      <bdi>{r.paymentMethod ?? "—"}</bdi>
                    </td>
                    <td>
                      <bdi>{r.note ?? ""}</bdi>
                    </td>
                    {check && (
                      <td>
                        {match?.sourceId ? (
                          <span className="import-badge duplicate">
                            {t("Déjà importée", "Already imported", "כבר יובאה")}
                          </span>
                        ) : match ? (
                          <span className="import-badge warn">
                            {t("À vérifier", "Review", "לבדיקה")}
                          </span>
                        ) : (
                          <span className="import-badge fresh">
                            {t("Nouvelle", "New", "חדשה")}
                          </span>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {filteredReviewRows.length > 200 && (
            <p className="muted-note">
              {t(
                `Affichage des 200 premières lignes sur ${filteredReviewRows.length}. Toutes les lignes sélectionnées seront importées.`,
                `Showing first 200 of ${filteredReviewRows.length} rows. All selected rows will be imported.`,
                `מוצגות 200 שורות ראשונות מתוך ${filteredReviewRows.length}. כל השורות שנבחרו ייובאו.`,
              )}
            </p>
          )}

          <div className="row-actions wizard-footer">
            {sheets.length > 0 && (
              <button
                type="button"
                disabled={disabled || busy}
                onClick={() => {
                  setIsBudgetWorkbook(false);
                  setStep(2);
                }}
              >
                {t("← Ajuster les colonnes", "← Adjust columns", "← התאמת עמודות")}
              </button>
            )}
            <button type="button" onClick={resetAll} disabled={disabled || busy}>
              {t("Annuler", "Cancel", "ביטול")}
            </button>
            {check && (
              <button
                type="button"
                className="primary"
                disabled={disabled || busy || !selected.size}
                onClick={() => void confirmImport()}
              >
                {busy
                  ? t("Import en cours…", "Importing…", "מייבא…")
                  : selected.size > 0
                    ? t(
                        `Importer ${selected.size} opération(s)`,
                        `Import ${selected.size} transaction(s)`,
                        `ייבוא ${selected.size} פעולות`,
                      )
                    : t("Tout est déjà importé", "Everything is already imported", "הכול כבר יובא")}
              </button>
            )}
          </div>
        </div>
      )}

      {budgetPreview && step === 2 && (
        <p className="muted-note">
          <button
            type="button"
            onClick={() => {
              setIsBudgetWorkbook(true);
              void runDuplicateCheck(budgetPreview);
            }}
          >
            {t("Revenir au mode Classeur Budget automatique", "Return to automatic Budget workbook mode", "חזרה לזיהוי אוטומטי")}
          </button>
        </p>
      )}
    </section>
  );
}
