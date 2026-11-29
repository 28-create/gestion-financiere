import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import { decimalAmount, formatIls } from "./domain/money.ts";
import { locales, translations, type Language } from "./locales.ts";
import "./styles.css";
import { Reports } from "./Reports.tsx";
import { History } from "./History.tsx";
import { evaluateAmount } from "./domain/expression.ts";
import { Catalog } from "./Catalog.tsx";
import { availableItems, type CatalogItem } from "./domain/catalog.ts";
import { FinanceOverview, type QuickAction } from "./FinanceOverview.tsx";
import { LedgerTable } from "./LedgerTable.tsx";
import { financeCopy } from "./financeCopy.ts";
import { gridCopy } from "./gridCopy.ts";
import { FeatureWorkspace } from "./FeatureWorkspace.tsx";
import { moduleCopy } from "./moduleCopy.ts";
import { classificationSuggestions, type Feature } from "./domain/features.ts";
import { DetailsEditor } from "./DetailsEditor.tsx";
import { RecurrenceEngine, RecurrencePanel, RecurrenceReminders } from "./RecurrencePanel.tsx";
import { Installments } from "./Installments.tsx";
import { readSettings, Settings } from "./Settings.tsx";
import type { ReportRow } from "./domain/reports.ts";
import { confirmUnsavedNavigation } from "./useUnsavedChanges.ts";
import { confirmDialog, FeedbackHost, notifyToast } from "./ui/Feedback.tsx";
import { NavIcon } from "./ui/Icons.tsx";

type Kind = "income" | "expense";
type Status = "realized" | "planned" | "pending";
type View =
  | "journal"
  | Kind
  | "trash"
  | "analysis"
  | "catalog"
  | "dashboard"
  | "comparison"
  | "trends"
  | "budget"
  | "recurrence"
  | "project"
  | "tag"
  | "template"
  | "classification"
  | "settings"
  | "installments";

type Details = { category: string | null; paymentMethod: string | null; note: string | null };
type Input = Details & {
  title: string;
  kind: Kind;
  status: Status;
  occurredOn: string;
  amountMicros: string;
};
type Entry = Input & { id: number; revision: number };
type Page = {
  entries: Entry[];
  count: number;
  incomeMicros: string;
  expenseMicros: string;
  pageSize: number;
};
type Editor = Omit<Input, "amountMicros"> & { amount: string; saved?: Entry };

function day(offset = 0): string {
  const value = new Date();
  value.setDate(value.getDate() + offset);
  return [value.getFullYear(), value.getMonth() + 1, value.getDate()]
    .map((part) => String(part).padStart(2, "0"))
    .join("-");
}

const localLanguage = localStorage.getItem("language");
const defaultLanguage: Language =
  localLanguage === "en" || localLanguage === "he" ? localLanguage : "fr";

function App() {
  const [language, setLanguage] = useState<Language>(defaultLanguage);
  const [theme, setTheme] = useState(localStorage.getItem("theme") === "dark" ? "dark" : "light");
  const [view, setView] = useState<View>("dashboard");
  const [from, setFrom] = useState(() => day().slice(0, 4) + "-01-01");
  const [to, setTo] = useState(() => day().slice(0, 4) + "-12-31");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [version, setVersion] = useState(0);
  const [data, setData] = useState<Page>();
  const [loading, setLoading] = useState(true);
  const [readError, setReadError] = useState<"filterError" | "error">();
  const [writeError, setWriteError] = useState<"amountError" | "error" | "conflict">();
  const [editor, setEditor] = useState<Editor>();
  const [saving, setSaving] = useState(false);
  const [habit, setHabit] = useState<{ category: string | null; paymentMethod: string | null }>();
  const [historyId, setHistoryId] = useState<number>();
  const [catalog, setCatalog] = useState<CatalogItem[]>([]);
  const [titles, setTitles] = useState<string[]>([]);
  const [suggestionError, setSuggestionError] = useState(false);
  const [gridDirty, setGridDirty] = useState(false);
  const [features, setFeatures] = useState<Feature[]>([]);
  const [featureError, setFeatureError] = useState(false);
  const [detailRow, setDetailRow] = useState<ReportRow>();
  const [automationError, setAutomationError] = useState("");
  const [backupInfo, setBackupInfo] = useState<{
    date?: string | null;
    error?: string | null;
    path?: string | null;
  }>();
  const [collapsed, setCollapsed] = useState(localStorage.getItem("sidebar.collapsed") === "true");

  const tr = (fr: string, en: string, he: string) =>
    language === "fr" ? fr : language === "he" ? he : en;

  const settings = readSettings(features);
  const t = {
    ...moduleCopy[language],
    ...translations[language],
    dashboard: financeCopy[language].dashboard,
    comparison: financeCopy[language].comparison,
    trends: financeCopy[language].trends,
    analysis: tr("Analyses", "Analysis", "ניתוח"),
    catalog: tr("Catégories et paiements", "Categories and payments", "קטגוריות ותשלומים"),
    installments: tr("Paiements fractionnés", "Installments", "תשלומים"),
  };

  useEffect(() => {
    let active = true;
    invoke<Feature[]>("list_features", { kind: null })
      .then((items) => {
        if (active) {
          setFeatures(items);
          setFeatureError(false);
        }
      })
      .catch(() => {
        if (active) setFeatureError(true);
      });
    return () => {
      active = false;
    };
  }, [version]);

  const settingsRevision = features.find(
    (f) => f.kind === "settings" && f.name === "general",
  )?.revision;

  useEffect(() => {
    let active = true;
    const backup = () => {
      void invoke<{ date: string | null; error: string | null; path: string | null }>(
        "automatic_backup",
        { force: false },
      )
        .then((info) => {
          if (active) setBackupInfo(info);
        })
        .catch(() => {
          if (active) setBackupInfo({ error: "backup" });
        });
    };
    backup();
    const timer = setInterval(backup, 3600000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [settingsRevision]);

  useEffect(() => {
    let active = true;
    setSuggestionError(false);
    Promise.all([invoke<CatalogItem[]>("list_catalog"), invoke<string[]>("list_titles")])
      .then(([items, names]) => {
        if (active) {
          setCatalog(items);
          setTitles(names);
        }
      })
      .catch(() => {
        if (active) {
          setSuggestionError(true);
          setCatalog([]);
          setTitles([]);
        }
      });
    return () => {
      active = false;
    };
  }, [version]);

  useEffect(() => {
    document.documentElement.lang = language;
    document.documentElement.dir = language === "he" ? "rtl" : "ltr";
    document.documentElement.dataset.theme = theme;
    document.title = translations[language].app;
    localStorage.setItem("language", language);
    localStorage.setItem("theme", theme);
  }, [language, theme]);

  useEffect(() => {
    let current = true;
    if (view !== "trash") return;
    if (!from || !to || from > to) {
      setData(undefined);
      setLoading(false);
      setReadError("filterError");
      return;
    }
    setLoading(true);
    setReadError(undefined);
    invoke<Page>("read_ledger", { from, to, search, page, trash: true, kind: null })
      .then((result) => {
        if (!current) return;
        const lastPage = Math.max(0, Math.ceil(result.count / result.pageSize) - 1);
        if (page > lastPage) {
          setPage(lastPage);
          return;
        }
        setData(result);
        setLoading(false);
      })
      .catch(() => {
        if (!current) return;
        setData(undefined);
        setLoading(false);
        setReadError("error");
      });
    return () => {
      current = false;
    };
  }, [from, to, search, page, view, version]);

  function openEditor(entry?: Entry, kind: Kind = view === "income" ? "income" : "expense") {
    setWriteError(undefined);
    setEditor(
      entry
        ? {
            title: entry.title,
            kind: entry.kind,
            status: entry.status,
            occurredOn: entry.occurredOn,
            amount: decimalAmount(BigInt(entry.amountMicros)),
            saved: entry,
            category: entry.category,
            paymentMethod: entry.paymentMethod,
            note: entry.note,
          }
        : {
            title: "",
            amount: "",
            kind,
            status: "realized",
            occurredOn: day(),
            category: null,
            paymentMethod: null,
            note: null,
          },
    );
  }

  async function navigateTo(target: View, after?: () => void) {
    if (target === view && !after) return;
    const canLeaveModules = await confirmUnsavedNavigation(language);
    if (!canLeaveModules) return;
    if (gridDirty || editor || detailRow) {
      const ok = await confirmDialog({
        language,
        message: gridCopy[language].discardConfirm,
        danger: true,
      });
      if (!ok) return;
    }
    setGridDirty(false);
    setHistoryId(undefined);
    setDetailRow(undefined);
    setView(target);
    setPage(0);
    setEditor(undefined);
    setWriteError(undefined);
    after?.();
  }

  async function useTemplate(feature: Feature) {
    if (editor?.title || editor?.amount) {
      const ok = await confirmDialog({ language, message: `${t.edit} ?` });
      if (!ok) return;
    }
    const p = feature.payload;
    const kind: Kind = p.kind === "income" ? "income" : "expense";
    setView(kind);
    setEditor({
      title: String(p.title || feature.name),
      kind,
      status: (p.status as Status) || "realized",
      occurredOn: day(),
      amount: p.amountMicros ? decimalAmount(BigInt(String(p.amountMicros))) : "",
      category: String(p.category ?? "") || null,
      paymentMethod: String(p.paymentMethod ?? "") || null,
      note: String(p.note ?? "") || null,
    });
  }

  function handleQuickAction(action: QuickAction) {
    if (action === "import") {
      void navigateTo("settings");
    } else {
      void navigateTo(action, () => openEditor(undefined, action));
    }
  }

  useEffect(() => {
    let active = true;
    setHabit(undefined);
    if (!editor?.title || !settings.modules.classification) return;
    const timer = setTimeout(() => {
      invoke<{ category: string | null; paymentMethod: string | null } | null>("title_habit", {
        title: editor.title,
        kind: editor.kind,
      })
        .then((h) => {
          if (active && h) setHabit(h);
        })
        .catch(() => {});
    }, 200);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [editor?.title, editor?.kind, settings.modules.classification, version]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (saving || gridDirty) return;
      if (e.ctrlKey && e.shiftKey && (e.code === "KeyE" || e.code === "KeyR")) {
        e.preventDefault();
        const kind: Kind = e.code === "KeyR" ? "income" : "expense";
        void navigateTo(kind, () => openEditor(undefined, kind));
      }
      if (e.ctrlKey && e.code === "KeyF") {
        e.preventDefault();
        document.getElementById("global-search")?.focus();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [saving, gridDirty, editor, detailRow, language, view]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const detailed =
      (event.nativeEvent as SubmitEvent).submitter?.getAttribute("data-details") === "true";
    const continuing =
      (event.nativeEvent as SubmitEvent).submitter?.getAttribute("data-continue") === "true";
    if (!editor || saving) return;
    let amountMicros: string;
    try {
      amountMicros = evaluateAmount(editor.amount).toString();
    } catch {
      setWriteError("amountError");
      return;
    }
    setSaving(true);
    setWriteError(undefined);
    try {
      const input: Input = {
        title: editor.title,
        kind: editor.kind,
        status: editor.status,
        occurredOn: editor.occurredOn,
        amountMicros,
        category: editor.category || null,
        paymentMethod: editor.paymentMethod || null,
        note: editor.note || null,
      };
      const savedId = await invoke<number>("save_transaction", {
        input,
        id: editor.saved?.id ?? null,
        revision: editor.saved?.revision ?? null,
      });
      if (detailed) {
        setDetailRow({ ...input, id: savedId, revision: (editor.saved?.revision ?? 0) + 1 });
      }
      setEditor(
        continuing ? { ...editor, title: "", amount: "", note: null, saved: undefined } : undefined,
      );
      notifyToast(
        tr("Opération enregistrée.", "Transaction saved.", "הפעולה נשמרה."),
        "success",
      );
      setVersion((previous) => previous + 1);
    } catch (error) {
      setWriteError(error === "conflict" ? "conflict" : "error");
    } finally {
      setSaving(false);
    }
  }

  async function toggleDeleted(entry: Entry) {
    setSaving(true);
    setWriteError(undefined);
    try {
      await invoke("set_deleted", {
        id: entry.id,
        revision: entry.revision,
        deleted: view !== "trash",
      });
      notifyToast(
        view === "trash"
          ? tr("Opération restaurée.", "Transaction restored.", "הפעולה שוחזרה.")
          : tr("Opération déplacée vers la corbeille.", "Moved to trash.", "הועבר לסל המחזור."),
        "info",
      );
    } catch (error) {
      setWriteError(error === "conflict" ? "conflict" : "error");
    } finally {
      setVersion((previous) => previous + 1);
      setSaving(false);
    }
  }

  async function purgeEntry(entry: Entry) {
    const confirmed = await confirmDialog({
      language,
      danger: true,
      message: tr(
        "Supprimer définitivement cette opération et son historique ? Une sauvegarde sera conservée.",
        "Permanently delete this transaction and its history? A backup will be retained.",
        "למחוק לצמיתות פעולה זו וההיסטוריה שלה? יישמר גיבוי.",
      ),
    });
    if (!confirmed) return;
    setSaving(true);
    try {
      await invoke("purge_transactions", { rows: [{ id: entry.id, revision: entry.revision }] });
      notifyToast(
        tr("Opération supprimée définitivement.", "Transaction permanently deleted.", "הפעולה נמחקה לצמיתות."),
        "info",
      );
      setVersion((v) => v + 1);
    } catch {
      setWriteError("error");
    } finally {
      setSaving(false);
    }
  }

  const currency = (value: bigint) => formatIls(value, locales[language]);
  const visible = loading ? undefined : data;

  const navTargets: View[] = [
    "dashboard",
    "journal",
    "income",
    "expense",
    "comparison",
    "trends",
    "analysis",
    "catalog",
    ...(
      [
        "budget",
        "recurrence",
        "project",
        "tag",
        "template",
        "classification",
        "installments",
      ] as const
    ).filter((key) => settings.modules[key]),
    "trash",
    "settings",
  ];

  return (
    <div className={"app" + (collapsed ? " nav-collapsed" : "")}>
      <FeedbackHost />
      <RecurrenceEngine
        features={features}
        enabled={Boolean(settings.modules.recurrence)}
        paused={settings.automationPaused}
        version={version}
        onChange={() => setVersion((v) => v + 1)}
        onError={setAutomationError}
      />

      <header className="topbar">
        <span className="brand">
          <img src="/favicon.png" alt="" width={24} height={24} className="brand-icon" />
          <strong>{t.app}</strong>
        </span>
        <label className="global-search">
          {t.search}
          <input
            id="global-search"
            type="search"
            maxLength={200}
            disabled={saving || gridDirty || Boolean(editor) || Boolean(detailRow)}
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setFrom("0001-01-01");
              setTo("9999-12-31");
              setView("journal");
            }}
          />
        </label>
        <div className="settings">
          <span className="backup-indicator" title={backupInfo?.path ?? ""}>
            {backupInfo?.error
              ? tr("Sauvegarde à vérifier", "Check backups", "בדקו את הגיבוי")
              : backupInfo?.date
                ? `${tr("Sauvegarde : ", "Backup: ", "גיבוי: ")}${backupInfo.date}`
                : ""}
          </span>
          <select
            aria-label={t.language}
            value={language}
            onChange={(event) => setLanguage(event.target.value as Language)}
          >
            <option value="fr">Français</option>
            <option value="en">English</option>
            <option value="he">עברית</option>
          </select>
          <select
            aria-label={t.theme}
            value={theme}
            onChange={(event) => setTheme(event.target.value)}
          >
            <option value="light">{t.light}</option>
            <option value="dark">{t.dark}</option>
          </select>
        </div>
      </header>

      <RecurrenceReminders
        features={features}
        enabled={Boolean(settings.modules.recurrence)}
        language={language}
        version={version}
        onOpen={() => void navigateTo("recurrence")}
      />

      <main>
        <nav className="side-nav" aria-label={t.journal}>
          <button
            type="button"
            className="nav-toggle"
            aria-expanded={!collapsed}
            onClick={() => {
              setCollapsed(!collapsed);
              localStorage.setItem("sidebar.collapsed", String(!collapsed));
            }}
          >
            <span className="nav-symbol" aria-hidden="true">
              <NavIcon name="menu" />
            </span>
            <span className="nav-text">
              {tr("Réduire le menu", "Collapse menu", "צמצום תפריט")}
            </span>
          </button>
          {navTargets.map((target) => (
            <button
              type="button"
              key={target}
              aria-current={view === target ? "page" : undefined}
              onClick={() => void navigateTo(target)}
              disabled={saving}
              title={t[target]}
              aria-label={t[target]}
            >
              <span className="nav-symbol" aria-hidden="true">
                <NavIcon name={target} />
              </span>
              <span className="nav-text">{t[target]}</span>
            </button>
          ))}
        </nav>

        {featureError && (
          <p className="error" role="alert">
            {t.error}
          </p>
        )}

        {view === "settings" ? (
          <Settings
            features={features}
            language={language}
            theme={theme}
            onLanguage={setLanguage}
            onTheme={setTheme}
            onChange={() => setVersion((n) => n + 1)}
            automationError={automationError}
          />
        ) : view === "installments" ? (
          <Installments
            language={language}
            version={version}
            catalog={catalog}
            onChange={() => setVersion((n) => n + 1)}
          />
        ) : view === "budget" ||
          view === "recurrence" ||
          view === "project" ||
          view === "tag" ||
          view === "template" ||
          view === "classification" ? (
          <>
            <FeatureWorkspace
              key={view}
              kind={view}
              language={language}
              features={features}
              catalog={catalog}
              version={version}
              onChange={() => setVersion((n) => n + 1)}
              onUseTemplate={(f) => void useTemplate(f)}
            />
            {view === "recurrence" && (
              <RecurrencePanel
                features={features}
                language={language}
                version={version}
                onChange={() => setVersion((n) => n + 1)}
              />
            )}
          </>
        ) : view === "dashboard" || view === "comparison" || view === "trends" ? (
          <FinanceOverview
            features={features}
            modules={settings.modules}
            key={view}
            mode={view}
            language={language}
            version={version}
            catalog={catalog}
            onQuickAction={handleQuickAction}
          />
        ) : view === "catalog" ? (
          <Catalog
            language={language}
            version={version}
            onChange={() => setVersion((n) => n + 1)}
          />
        ) : view === "analysis" ? (
          <>
            <div className="filters surface">
              <label>
                {t.from}
                <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
              </label>
              <label>
                {t.to}
                <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
              </label>
              <label>
                {t.search}
                <input
                  type="search"
                  value={search}
                  maxLength={200}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </label>
            </div>
            <Reports
              features={features}
              from={from}
              to={to}
              search={search}
              version={version}
              language={language}
            />
          </>
        ) : (
          <>
            <div className="page-title">
              <h1>{t[view]}</h1>
              {view !== "trash" && !editor && (
                <div className="row-actions">
                  {view !== "income" && (
                    <button
                      type="button"
                      disabled={saving || gridDirty}
                      className="primary"
                      onClick={() => openEditor(undefined, "expense")}
                    >
                      {t.addExpense}
                    </button>
                  )}
                  {view !== "expense" && (
                    <button
                      type="button"
                      disabled={saving || gridDirty}
                      className="primary"
                      onClick={() => openEditor(undefined, "income")}
                    >
                      {t.addIncome}
                    </button>
                  )}
                </div>
              )}
            </div>

            {editor && (
              <form
                className="editor surface"
                onSubmit={(e) => void save(e)}
                onKeyDown={(e) => {
                  if (e.ctrlKey && e.key === "Enter") {
                    e.preventDefault();
                    e.currentTarget.requestSubmit();
                  }
                }}
              >
                <h2>
                  {editor.saved ? t.edit : editor.kind === "income" ? t.addIncome : t.addExpense}
                </h2>
                {!editor.saved &&
                  settings.modules.template &&
                  features.some(
                    (f) => f.kind === "template" && !f.archived && f.payload.kind === editor.kind,
                  ) && (
                    <label>
                      {t.template}
                      <select
                        value=""
                        onChange={(e) => {
                          const feature = features.find((f) => f.id === Number(e.target.value));
                          if (feature) void useTemplate(feature);
                        }}
                      >
                        <option value="">—</option>
                        {features
                          .filter(
                            (f) =>
                              f.kind === "template" &&
                              !f.archived &&
                              f.payload.kind === editor.kind,
                          )
                          .map((f) => (
                            <option key={f.id} value={f.id}>
                              {f.name}
                            </option>
                          ))}
                      </select>
                    </label>
                  )}
                {habit && (
                  <div className="classification-suggestions">
                    <span>
                      {tr("Habitude pour ce titre", "Habit for this title", "הרגל עבור תיאור זה")}:{" "}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setEditor({
                          ...editor,
                          category: habit.category,
                          paymentMethod: habit.paymentMethod,
                        })
                      }
                    >
                      <bdi>{[habit.category, habit.paymentMethod].filter(Boolean).join(" · ")}</bdi>
                    </button>
                  </div>
                )}
                <div className="fields">
                  <label>
                    {t.title}
                    <input
                      autoFocus
                      required
                      list="transaction-titles"
                      maxLength={200}
                      value={editor.title}
                      onChange={(e) => setEditor({ ...editor, title: e.target.value })}
                    />
                  </label>
                  <datalist id="transaction-titles">
                    {titles.map((title) => (
                      <option value={title} key={title} />
                    ))}
                  </datalist>
                  <label>
                    {t.amount}
                    <input
                      dir="ltr"
                      required
                      inputMode="decimal"
                      value={editor.amount}
                      onChange={(e) => setEditor({ ...editor, amount: e.target.value })}
                    />
                  </label>
                  <label>
                    {t.date}
                    <input
                      required
                      type="date"
                      value={editor.occurredOn}
                      onChange={(e) => setEditor({ ...editor, occurredOn: e.target.value })}
                    />
                  </label>
                  {editor.saved && (
                    <label>
                      {t.kind}
                      <select
                        value={editor.kind}
                        onChange={(e) => setEditor({ ...editor, kind: e.target.value as Kind })}
                      >
                        <option value="income">{t.income}</option>
                        <option value="expense">{t.expense}</option>
                      </select>
                    </label>
                  )}
                </div>
                <div className="classification-fields">
                  <label>
                    {t.category}
                    <input
                      list="transaction-categories"
                      value={editor.category ?? ""}
                      onChange={(e) => setEditor({ ...editor, category: e.target.value })}
                    />
                  </label>
                  <label>
                    {t.paymentMethod}
                    <input
                      list="transaction-payments"
                      value={editor.paymentMethod ?? ""}
                      onChange={(e) => setEditor({ ...editor, paymentMethod: e.target.value })}
                    />
                  </label>
                </div>
                {settings.modules.classification &&
                  classificationSuggestions(editor.title, editor.kind, features)
                    .slice(0, 3)
                    .map((rule) => (
                      <button
                        type="button"
                        className="suggestion"
                        key={rule.id}
                        onClick={() =>
                          setEditor({
                            ...editor,
                            category:
                              String(rule.payload.category || editor.category || "") || null,
                            paymentMethod:
                              String(rule.payload.paymentMethod || editor.paymentMethod || "") ||
                              null,
                          })
                        }
                      >
                        {rule.name} ·{" "}
                        {String(rule.payload.category || rule.payload.paymentMethod || "")}
                      </button>
                    ))}
                <datalist id="transaction-categories">
                  {availableItems(catalog, editor.kind).map((item) => (
                    <option key={item.id} value={item.name} />
                  ))}
                </datalist>
                <datalist id="transaction-payments">
                  {availableItems(catalog, "payment").map((item) => (
                    <option key={item.id} value={item.name} />
                  ))}
                </datalist>
                {suggestionError && (
                  <p role="status">
                    {tr(
                      "Les suggestions sont indisponibles. La saisie manuelle reste possible.",
                      "Suggestions are unavailable. You can still enter values manually.",
                      "ההצעות אינן זמינות. ניתן להזין ערכים ידנית.",
                    )}
                  </p>
                )}
                <details open={Boolean(editor.note || editor.status !== "realized")}>
                  <summary>{t.details}</summary>
                  <div className="fields">
                    <label>
                      {t.status}
                      <select
                        value={editor.status}
                        onChange={(e) => setEditor({ ...editor, status: e.target.value as Status })}
                      >
                        <option value="realized">{t.realized}</option>
                        <option value="planned">{t.planned}</option>
                        <option value="pending">{t.pending}</option>
                      </select>
                    </label>
                    <label>
                      {t.note}
                      <input
                        value={editor.note ?? ""}
                        onChange={(e) => setEditor({ ...editor, note: e.target.value })}
                      />
                    </label>
                  </div>
                </details>
                <div className="form-actions">
                  <button
                    type="button"
                    onClick={() => setEditor({ ...editor, occurredOn: day() })}
                  >
                    {t.today}
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditor({ ...editor, occurredOn: day(-1) })}
                  >
                    {t.yesterday}
                  </button>
                  <span className="spacer" />
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => {
                      setEditor(undefined);
                      setWriteError(undefined);
                    }}
                  >
                    {t.cancel}
                  </button>
                  <button className="primary" disabled={saving}>
                    {t.save}
                  </button>
                  <button data-details="true" disabled={saving}>
                    {tr(
                      "Enregistrer et ouvrir les détails",
                      "Save and open details",
                      "שמירה ופתיחת פרטים",
                    )}
                  </button>
                  <button data-continue="true" disabled={saving}>
                    {tr("Enregistrer et continuer", "Save and continue", "שמירה והמשך")}
                  </button>
                </div>
              </form>
            )}

            {writeError && (
              <p className="error" role="alert">
                {t[writeError]}
              </p>
            )}
            {historyId !== undefined && (
              <History
                onChange={() => setVersion((v) => v + 1)}
                id={historyId}
                language={language}
                onClose={() => setHistoryId(undefined)}
              />
            )}
            {detailRow && (
              <DetailsEditor
                row={detailRow}
                language={language}
                features={features}
                catalog={catalog}
                onClose={() => setDetailRow(undefined)}
                onChange={() => setVersion((n) => n + 1)}
              />
            )}

            <div className="filters surface">
              <label>
                {t.from}
                <input
                  type="date"
                  value={from}
                  onChange={(e) => {
                    setFrom(e.target.value);
                    setPage(0);
                  }}
                />
              </label>
              <label>
                {t.to}
                <input
                  type="date"
                  value={to}
                  onChange={(e) => {
                    setTo(e.target.value);
                    setPage(0);
                  }}
                />
              </label>
              <label>
                {t.search}
                <input
                  type="search"
                  maxLength={200}
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(0);
                  }}
                />
              </label>
            </div>

            {view !== "trash" && (
              <LedgerTable
                key={view}
                from={from}
                to={to}
                search={search}
                kind={view === "income" || view === "expense" ? view : undefined}
                language={language}
                version={version}
                catalog={catalog}
                disabled={saving || Boolean(editor) || Boolean(detailRow)}
                onChange={() => setVersion((n) => n + 1)}
                onDirty={setGridDirty}
                onBusy={setSaving}
                onHistory={setHistoryId}
                onDetails={setDetailRow}
                onEdit={(row) =>
                  openEditor({
                    ...row,
                    revision: row.revision!,
                    kind: row.kind as Kind,
                    status: row.status as Status,
                  })
                }
              />
            )}

            {view === "trash" && readError && (
              <p className="error" role="alert">
                {t[readError]}
              </p>
            )}
            {view === "trash" && loading && <p role="status">{t.working}</p>}
            {view === "trash" && visible && (
              <section className="surface ledger">
                {visible.entries.length === 0 ? (
                  <p className="empty">{t.empty}</p>
                ) : (
                  <div className="table-scroll">
                    <table>
                      <thead>
                        <tr>
                          {(["date", "title", "kind", "status", "amount", "actions"] as const).map(
                            (name) => (
                              <th key={name} scope="col">
                                {t[name]}
                              </th>
                            ),
                          )}
                        </tr>
                      </thead>
                      <tbody>
                        {visible.entries.map((entry) => (
                          <tr key={entry.id}>
                            <td>
                              <bdi>{entry.occurredOn}</bdi>
                            </td>
                            <td>
                              <bdi>{entry.title}</bdi>
                              {(entry.category || entry.paymentMethod) && (
                                <small className="transaction-details">
                                  <br />
                                  <bdi>
                                    {[entry.category, entry.paymentMethod]
                                      .filter(Boolean)
                                      .join(" · ")}
                                  </bdi>
                                </small>
                              )}
                            </td>
                            <td>{t[entry.kind]}</td>
                            <td>
                              <span className={"status " + entry.status}>{t[entry.status]}</span>
                            </td>
                            <td className="numeric">
                              <bdi>{currency(BigInt(entry.amountMicros))}</bdi>
                            </td>
                            <td>
                              <div className="row-actions">
                                <button type="button" onClick={() => setHistoryId(entry.id)}>
                                  {tr("Historique", "History", "היסטוריה")}
                                </button>
                                <button
                                  type="button"
                                  disabled={saving || Boolean(editor)}
                                  onClick={() => void toggleDeleted(entry)}
                                >
                                  {t.restore}
                                </button>
                                <button
                                  type="button"
                                  className="danger"
                                  disabled={saving || Boolean(editor)}
                                  onClick={() => void purgeEntry(entry)}
                                >
                                  {tr(
                                    "Supprimer définitivement",
                                    "Delete permanently",
                                    "מחיקה לצמיתות",
                                  )}
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                <footer className="pager">
                  <span>
                    {t.count} · {visible.count}
                  </span>
                  <div>
                    <button
                      type="button"
                      disabled={page === 0}
                      onClick={() => setPage(page - 1)}
                    >
                      {t.previous}
                    </button>
                    <button
                      type="button"
                      disabled={(page + 1) * visible.pageSize >= visible.count}
                      onClick={() => setPage(page + 1)}
                    >
                      {t.next}
                    </button>
                  </div>
                </footer>
              </section>
            )}
          </>
        )}
      </main>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
