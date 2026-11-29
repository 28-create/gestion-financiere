import { useEffect, useState, type FormEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useUnsavedChanges } from "./useUnsavedChanges.ts";
import { DataTools } from "./DataTools.tsx";
import { moduleCopy } from "./moduleCopy.ts";
import { translations, type Language } from "./locales.ts";
import type { Feature } from "./domain/features.ts";
import { notifyToast } from "./ui/Feedback.tsx";

export type SettingsData = {
  modules: Record<string, boolean>;
  automationPaused: boolean;
  backupFrequency: string;
  backupFolder: string;
  backupRetention: number;
  cloudFolder: string;
  sidebarCollapsed: boolean;
  showNetBalance: boolean;
};

export const defaultSettings: SettingsData = {
  modules: {
    budget: false,
    recurrence: false,
    project: false,
    tag: false,
    template: true,
    classification: true,
    installments: false,
  },
  automationPaused: false,
  backupFrequency: "daily",
  backupFolder: "",
  backupRetention: 30,
  cloudFolder: "",
  sidebarCollapsed: false,
  showNetBalance: true,
};

export function readSettings(features: Feature[]): SettingsData {
  const saved = features.find(
    (feature) => feature.kind === "settings" && feature.name === "general" && !feature.archived,
  )?.payload;
  return {
    ...defaultSettings,
    ...saved,
    modules: {
      ...defaultSettings.modules,
      ...((saved?.modules as Record<string, boolean>) ?? {}),
    },
  };
}

const settingsCopy = {
  fr: {
    modules: "Modules facultatifs",
    general: "Général et apparence",
    automations: "Automatisations",
    pause: "Suspendre les enregistrements automatiques des récurrences",
    backup: "Sauvegardes automatiques",
    frequency: "Fréquence",
    daily: "À chaque journée d’utilisation",
    weekly: "Hebdomadaire",
    off: "Désactivées",
    folder: "Dossier local (vide = dossier par défaut)",
    retention: "Nombre de sauvegardes automatiques conservées",
    cloud: "Dossier de sauvegarde cloud facultatif",
    cloudHelp:
      "Renseigner ce dossier autorise la copie de snapshots fermés vers un dossier synchronisé par votre fournisseur. Le logiciel ne synchronise jamais la base ouverte et ne fusionne pas plusieurs registres.",
    scope: "Les justificatifs, le mot de passe et le chiffrement sont reportés en phase 2.",
    installed: "Version 0.3.2 · Données locales · Fonctionnement hors ligne",
    installments: "Paiements fractionnés",
    saved: "Réglages enregistrés.",
    error: "Une automatisation n’a pas pu être exécutée. Consultez les récurrences.",
    manual: "Sauvegarde, restauration et import/export",
    showNetBalance: "Afficher le solde net (revenus − dépenses)",
  },
  en: {
    modules: "Optional modules",
    general: "General and appearance",
    automations: "Automations",
    pause: "Pause automatic recurring entries",
    backup: "Automatic backups",
    frequency: "Frequency",
    daily: "Each day of use",
    weekly: "Weekly",
    off: "Disabled",
    folder: "Local folder (empty = default)",
    retention: "Automatic backups to retain",
    cloud: "Optional cloud backup folder",
    cloudHelp:
      "Entering a folder authorizes copying closed snapshots to a folder synchronized by your provider. The open database is never synchronized and separate ledgers are never merged.",
    scope: "Attachments, passwords and encryption are deferred to phase 2.",
    installed: "Version 0.3.2 · Local data · Offline operation",
    installments: "Installments",
    saved: "Settings saved.",
    error: "An automation could not run. Check recurrences.",
    manual: "Backup, restore and import/export",
    showNetBalance: "Show net balance (income − expenses)",
  },
  he: {
    modules: "מודולים אופציונליים",
    general: "כללי ומראה",
    automations: "אוטומציות",
    pause: "השהיית רישום אוטומטי של פעולות חוזרות",
    backup: "גיבויים אוטומטיים",
    frequency: "תדירות",
    daily: "בכל יום שימוש",
    weekly: "שבועי",
    off: "כבוי",
    folder: "תיקייה מקומית (ריק = ברירת מחדל)",
    retention: "מספר גיבויים אוטומטיים לשמירה",
    cloud: "תיקיית גיבוי ענן אופציונלית",
    cloudHelp:
      "הזנת תיקייה מתירה העתקת תמונות מצב סגורות לתיקייה המסונכרנת בידי הספק שלכם. מסד נתונים פתוח אינו מסונכרן ואין מיזוג בין יומנים.",
    scope: "מסמכים, סיסמה והצפנה נדחו לשלב 2.",
    installed: "גרסה 0.3.2 · נתונים מקומיים · עבודה ללא רשת",
    installments: "תשלומים",
    saved: "ההגדרות נשמרו.",
    error: "לא ניתן היה לבצע אוטומציה. בדקו פעולות חוזרות.",
    manual: "גיבוי, שחזור וייבוא/ייצוא",
    showNetBalance: "הצגת יתרה נטו (הכנסות פחות הוצאות)",
  },
};

export function Settings({
  features,
  language,
  theme,
  onLanguage,
  onTheme,
  onChange,
  automationError,
}: {
  features: Feature[];
  language: Language;
  theme: string;
  onLanguage: (language: Language) => void;
  onTheme: (theme: string) => void;
  onChange: () => void;
  automationError: string;
}) {
  const t = translations[language];
  const w = moduleCopy[language];
  const copy = settingsCopy[language];
  const existing = features.find(
    (feature) => feature.kind === "settings" && feature.name === "general" && !feature.archived,
  );
  const [settings, setSettings] = useState(() => readSettings(features));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    setSettings(readSettings(features));
  }, [existing?.id, existing?.revision]);

  useUnsavedChanges(JSON.stringify(settings) !== JSON.stringify(readSettings(features)), language);

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setSaved(false);
    try {
      await invoke("save_feature", {
        input: {
          id: existing?.id ?? null,
          revision: existing?.revision ?? null,
          kind: "settings",
          name: "general",
          payload: settings,
          archived: false,
        },
      });
      setSaved(true);
      notifyToast(copy.saved, "success");
      onChange();
    } catch (err) {
      setError(err === "conflict" ? t.conflict : t.error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section>
      <div className="page-title">
        <h1>{w.settings}</h1>
        <span className="version-badge">{copy.installed}</span>
      </div>
      <form onSubmit={save}>
        <fieldset disabled={busy} className="module-fields">
          <section className="surface settings-section">
            <h2>{copy.general}</h2>
            <div className="fields">
              <label>
                {t.language}
                <select
                  id="settings-language"
                  value={language}
                  onChange={(e) => onLanguage(e.target.value as Language)}
                >
                  <option value="fr">Français</option>
                  <option value="en">English</option>
                  <option value="he">עברית</option>
                </select>
              </label>
              <label>
                {t.theme}
                <select
                  id="settings-theme"
                  value={theme}
                  onChange={(e) => onTheme(e.target.value)}
                >
                  <option value="light">{t.light}</option>
                  <option value="dark">{t.dark}</option>
                </select>
              </label>
            </div>
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={settings.showNetBalance}
                onChange={(e) =>
                  setSettings({ ...settings, showNetBalance: e.target.checked })
                }
              />
              {copy.showNetBalance}
            </label>
          </section>

          <section className="surface settings-section">
            <h2>{copy.modules}</h2>
            <div className="module-grid">
              {Object.keys(defaultSettings.modules).map((key) => (
                <label key={key} className="checkbox-label">
                  <input
                    type="checkbox"
                    checked={settings.modules[key]}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        modules: { ...settings.modules, [key]: e.target.checked },
                      })
                    }
                  />
                  {key === "installments" ? copy.installments : w[key as "budget"]}
                </label>
              ))}
            </div>
          </section>

          <section className="surface settings-section">
            <h2>{copy.automations}</h2>
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={settings.automationPaused}
                onChange={(e) =>
                  setSettings({ ...settings, automationPaused: e.target.checked })
                }
              />
              {copy.pause}
            </label>
            {automationError && <p className="error">{copy.error}</p>}
          </section>

          <section className="surface settings-section">
            <h2>{copy.backup}</h2>
            <div className="fields">
              <label>
                {copy.frequency}
                <select
                  value={settings.backupFrequency}
                  onChange={(e) =>
                    setSettings({ ...settings, backupFrequency: e.target.value })
                  }
                >
                  <option value="daily">{copy.daily}</option>
                  <option value="weekly">{copy.weekly}</option>
                  <option value="off">{copy.off}</option>
                </select>
              </label>
              <label>
                {copy.folder}
                <input
                  value={settings.backupFolder}
                  onChange={(e) => setSettings({ ...settings, backupFolder: e.target.value })}
                />
              </label>
              <label>
                {copy.retention}
                <input
                  required
                  type="number"
                  min="1"
                  max="365"
                  value={settings.backupRetention}
                  onChange={(e) =>
                    setSettings({ ...settings, backupRetention: Number(e.target.value) })
                  }
                />
              </label>
              <label>
                {copy.cloud}
                <input
                  value={settings.cloudFolder}
                  onChange={(e) => setSettings({ ...settings, cloudFolder: e.target.value })}
                />
              </label>
            </div>
            <p className="muted-note">{copy.cloudHelp}</p>
          </section>

          <button className="primary">{t.save}</button>
        </fieldset>
      </form>
      {saved && <p role="status">{copy.saved}</p>}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <h2>{copy.manual}</h2>
      <DataTools language={language} onChange={onChange} defaultOpen />
      <p className="muted-note">{copy.scope}</p>
    </section>
  );
}
