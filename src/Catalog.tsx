import { useEffect, useState, type FormEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useUnsavedChanges } from "./useUnsavedChanges.ts";
import { translations, type Language } from "./locales.ts";
import type { CatalogItem, CatalogKind } from "./domain/catalog.ts";
import { confirmDialog, notifyToast } from "./ui/Feedback.tsx";

type Metadata = {
  parentId: number | null;
  color: string;
  icon: string;
  translations: Record<string, string>;
  sortOrder: number | null;
};

const emptyMeta: Metadata = {
  parentId: null,
  color: "#087f78",
  icon: "",
  translations: {},
  sortOrder: null,
};

const copy = {
  fr: {
    title: "Catégories et moyens de paiement",
    add: "Créer",
    name: "Nom",
    archive: "Archiver",
    reactivate: "Réactiver",
    archived: "Archivé",
    showArchived: "Afficher les éléments archivés",
    uses: "Opérations actives",
    rename: "Renommer",
    renameWarning:
      "Le nouveau nom sera appliqué à toutes les opérations concernées, y compris dans la corbeille. Les anciens noms resteront dans l’historique.",
    confirm: "Appliquer ce nouveau nom à toutes les opérations concernées ?",
    duplicate: "Ce nom existe déjà dans cette liste.",
    conflict: "Cet élément a changé. Actualisez la liste avant de réessayer.",
    empty: "Aucun élément dans cette liste.",
    search: "Rechercher un nom",
    help: "Une valeur saisie dans une opération est ajoutée à sa liste. L’archivage la retire des suggestions et conserve les opérations existantes.",
    refresh: "Actualiser",
    saved: "Catalogue mis à jour.",
    merged: "Fusion effectuée.",
    parent: "Catégorie parente",
    none: "Aucune",
    color: "Couleur",
    icon: "Icône (symbole)",
    translations: "Noms traduits facultatifs",
    manual: "Position manuelle",
    sort: "Classement",
    chronological: "Première apparition",
    alphabetical: "Alphabétique",
    frequency: "Fréquence",
    manualSort: "Manuel",
    merge: "Fusionner",
    mergeHelp:
      "Les opérations et répartitions seront rattachées à la cible. La source sera archivée ; l’historique sera conservé.",
    mergeConfirm: "Confirmer cette fusion ?",
    target: "Cible",
  },
  en: {
    title: "Categories and payment methods",
    add: "Create",
    name: "Name",
    archive: "Archive",
    reactivate: "Reactivate",
    archived: "Archived",
    showArchived: "Show archived items",
    uses: "Active transactions",
    rename: "Rename",
    renameWarning:
      "The new name will apply to all matching transactions, including trash. Previous names remain in the history.",
    confirm: "Apply this name to all matching transactions?",
    duplicate: "This name already exists in this list.",
    conflict: "This item changed. Refresh the list and try again.",
    empty: "No items in this list.",
    search: "Search names",
    help: "Values entered in a transaction are added to their list. Archiving removes suggestions and preserves existing transactions.",
    refresh: "Refresh",
    saved: "Catalog updated.",
    merged: "Merge completed.",
    parent: "Parent category",
    none: "None",
    color: "Color",
    icon: "Icon (symbol)",
    translations: "Optional translated names",
    manual: "Manual position",
    sort: "Order",
    chronological: "First appearance",
    alphabetical: "Alphabetical",
    frequency: "Frequency",
    manualSort: "Manual",
    merge: "Merge",
    mergeHelp:
      "Transactions and allocations will move to the target. The source is archived and history is preserved.",
    mergeConfirm: "Confirm merge?",
    target: "Target",
  },
  he: {
    title: "קטגוריות ואמצעי תשלום",
    add: "יצירה",
    name: "שם",
    archive: "ארכוב",
    reactivate: "הפעלה מחדש",
    archived: "בארכיון",
    showArchived: "הצגת פריטים בארכיון",
    uses: "פעולות פעילות",
    rename: "שינוי שם",
    renameWarning:
      "השם החדש יחול על כל הפעולות המתאימות, כולל בסל המחזור. השמות הקודמים יישארו בהיסטוריה.",
    confirm: "להחיל את השם החדש על כל הפעולות המתאימות?",
    duplicate: "שם זה כבר קיים ברשימה.",
    conflict: "הפריט השתנה. רעננו את הרשימה ונסו שוב.",
    empty: "אין פריטים ברשימה.",
    search: "חיפוש שם",
    help: "ערכים שמוזנים בפעולה נוספים לרשימה. ארכוב מסיר אותם מההצעות ושומר על הפעולות הקיימות.",
    refresh: "רענון",
    saved: "הקטלוג עודכן.",
    merged: "המיזוג הושלם.",
    parent: "קטגוריית אב",
    none: "ללא",
    color: "צבע",
    icon: "סמל",
    translations: "שמות מתורגמים אופציונליים",
    manual: "מיקום ידני",
    sort: "מיון",
    chronological: "הופעה ראשונה",
    alphabetical: "לפי שם",
    frequency: "תדירות",
    manualSort: "ידני",
    merge: "מיזוג",
    mergeHelp: "הפעולות והפיצולים ישויכו ליעד. המקור יעבור לארכיון וההיסטוריה תישמר.",
    mergeConfirm: "לאשר מיזוג?",
    target: "יעד",
  },
};

export function Catalog({
  language,
  version,
  onChange,
}: {
  language: Language;
  version: number;
  onChange: () => void;
}) {
  const t = translations[language];
  const w = copy[language];
  const [kind, setKind] = useState<CatalogKind>("expense");
  const [items, setItems] = useState<CatalogItem[]>();
  const [editing, setEditing] = useState<CatalogItem>();
  const [name, setName] = useState("");
  const [archived, setArchived] = useState(false);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [metadata, setMetadata] = useState<Metadata>(emptyMeta);
  const [order, setOrder] = useState(localStorage.getItem("catalog.order") ?? "chronological");
  const [mergeSource, setMergeSource] = useState<CatalogItem>();
  const [mergeTarget, setMergeTarget] = useState("");

  useEffect(() => {
    let active = true;
    setItems(undefined);
    setError("");
    invoke<CatalogItem[]>("list_catalog")
      .then((rows) => {
        if (active) setItems(rows);
      })
      .catch(() => {
        if (active) setError(t.error);
      });
    return () => {
      active = false;
    };
  }, [version, reload, t.error]);

  useUnsavedChanges(Boolean(name.trim() || editing), language);

  function resetForm() {
    setEditing(undefined);
    setName("");
    setMetadata(emptyMeta);
  }

  async function write(input: {
    id: number | null;
    revision: number | null;
    kind: CatalogKind;
    name: string;
    archived: boolean;
    metadata?: Metadata;
  }) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await invoke("save_catalog_item", { input });
      resetForm();
      notifyToast(w.saved, "success");
      onChange();
    } catch (err) {
      setError(err === "duplicate" ? w.duplicate : err === "conflict" ? w.conflict : t.error);
    } finally {
      setBusy(false);
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (editing && name.trim() !== editing.name) {
      const ok = await confirmDialog({ language, message: w.confirm });
      if (!ok) return;
    }
    await write({
      id: editing?.id ?? null,
      revision: editing?.revision ?? null,
      kind,
      name,
      archived: editing?.archived ?? false,
      metadata,
    });
  }

  async function runMerge() {
    if (!mergeSource || !mergeTarget) return;
    const target = items?.find((item) => item.id === Number(mergeTarget));
    if (!target) return;
    const ok = await confirmDialog({ language, message: w.mergeConfirm, danger: true });
    if (!ok) return;
    setBusy(true);
    setError("");
    try {
      await invoke("merge_catalog", {
        id: mergeSource.id,
        revision: mergeSource.revision,
        targetId: target.id,
        targetRevision: target.revision,
      });
      setMergeSource(undefined);
      notifyToast(w.merged, "success");
      onChange();
    } catch (err) {
      setError(err === "conflict" ? w.conflict : t.error);
    } finally {
      setBusy(false);
    }
  }

  function edit(item: CatalogItem) {
    setEditing(item);
    setName(item.name);
    setMetadata({
      parentId: item.parentId ?? null,
      color: item.color ?? "#087f78",
      icon: item.icon ?? "",
      translations: item.translations ?? {},
      sortOrder: item.sortOrder ?? null,
    });
  }

  const visible = items
    ?.filter(
      (item) =>
        item.kind === kind &&
        (archived || !item.archived) &&
        item.name.toLocaleLowerCase().includes(query.toLocaleLowerCase()),
    )
    .sort((a, b) =>
      order === "alphabetical"
        ? a.name.localeCompare(b.name)
        : order === "frequency"
          ? b.uses - a.uses || a.id - b.id
          : order === "manual"
            ? (a.sortOrder ?? a.id) - (b.sortOrder ?? b.id)
            : a.id - b.id,
    );

  return (
    <section>
      <div className="page-title">
        <h1>{w.title}</h1>
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            resetForm();
            setReload((n) => n + 1);
          }}
        >
          {w.refresh}
        </button>
      </div>
      <p className="muted-note">{w.help}</p>
      <div className="settings">
        {(["expense", "income", "payment"] as const).map((k) => (
          <button
            type="button"
            disabled={busy}
            className={kind === k ? "primary" : ""}
            key={k}
            aria-pressed={kind === k}
            onClick={() => {
              setKind(k);
              resetForm();
              setError("");
            }}
          >
            {k === "payment" ? t.paymentMethod : t[k]}
          </button>
        ))}
      </div>
      <form className="editor surface catalog-form" onSubmit={(e) => void save(e)}>
        <label>
          {w.name}
          <input
            required
            maxLength={200}
            disabled={busy}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <button className="primary" disabled={busy || !name.trim()}>
          {editing ? t.save : w.add}
        </button>
        {editing && (
          <button type="button" disabled={busy} onClick={resetForm}>
            {t.cancel}
          </button>
        )}
        {editing && <p className="catalog-rename-warning">{w.renameWarning}</p>}
        <details className="catalog-appearance">
          <summary>{t.details}</summary>
          <fieldset className="module-fields fields" disabled={busy}>
            {kind !== "payment" && (
              <label>
                {w.parent}
                <select
                  value={metadata.parentId ?? ""}
                  onChange={(e) =>
                    setMetadata({
                      ...metadata,
                      parentId: e.target.value ? Number(e.target.value) : null,
                    })
                  }
                >
                  <option value="">{w.none}</option>
                  {items
                    ?.filter((item) => item.kind === kind && item.id !== editing?.id)
                    .map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                </select>
              </label>
            )}
            <label>
              {w.color}
              <input
                type="color"
                value={metadata.color}
                onChange={(e) => setMetadata({ ...metadata, color: e.target.value })}
              />
            </label>
            <label>
              {w.icon}
              <input
                maxLength={40}
                value={metadata.icon}
                onChange={(e) => setMetadata({ ...metadata, icon: e.target.value })}
              />
            </label>
            <label>
              {w.manual}
              <input
                type="number"
                value={metadata.sortOrder ?? ""}
                onChange={(e) =>
                  setMetadata({
                    ...metadata,
                    sortOrder: e.target.value ? Number(e.target.value) : null,
                  })
                }
              />
            </label>
            {(["fr", "he", "en"] as const).map((lang) => (
              <label key={lang}>
                {w.translations} · {lang.toUpperCase()}
                <input
                  value={metadata.translations[lang] ?? ""}
                  onChange={(e) =>
                    setMetadata({
                      ...metadata,
                      translations: { ...metadata.translations, [lang]: e.target.value },
                    })
                  }
                />
              </label>
            ))}
          </fieldset>
        </details>
      </form>
      <div className="filters surface">
        <label>
          {w.search}
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        <label>
          {w.sort}
          <select
            value={order}
            onChange={(e) => {
              setOrder(e.target.value);
              localStorage.setItem("catalog.order", e.target.value);
            }}
          >
            <option value="chronological">{w.chronological}</option>
            <option value="alphabetical">{w.alphabetical}</option>
            <option value="frequency">{w.frequency}</option>
            <option value="manual">{w.manualSort}</option>
          </select>
        </label>
        <label className="checkbox-label">
          <input
            type="checkbox"
            checked={archived}
            onChange={(e) => setArchived(e.target.checked)}
          />
          {w.showArchived}
        </label>
      </div>
      {mergeSource && (
        <section className="surface settings-section">
          <h2>
            {w.merge} · {mergeSource.name}
          </h2>
          <p className="muted-note">{w.mergeHelp}</p>
          <div className="fields">
            <label>
              {w.target}
              <select value={mergeTarget} onChange={(e) => setMergeTarget(e.target.value)}>
                <option value="">—</option>
                {items
                  ?.filter(
                    (item) =>
                      item.kind === mergeSource.kind &&
                      item.id !== mergeSource.id &&
                      !item.archived,
                  )
                  .map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
              </select>
            </label>
          </div>
          <div className="form-actions">
            <button
              type="button"
              className="primary"
              disabled={busy || !mergeTarget}
              onClick={() => void runMerge()}
            >
              {w.merge}
            </button>
            <button type="button" disabled={busy} onClick={() => setMergeSource(undefined)}>
              {t.cancel}
            </button>
          </div>
        </section>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {!items && !error ? (
        <p role="status">{t.working}</p>
      ) : visible?.length === 0 ? (
        <p>{w.empty}</p>
      ) : (
        visible && (
          <div className="surface table-scroll">
            <table>
              <thead>
                <tr>
                  <th>{w.name}</th>
                  <th>{w.uses}</th>
                  <th>{t.actions}</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <span className="category-dot" style={{ background: item.color }} />
                      {item.icon} <bdi>{item.name}</bdi>
                      {item.parentId && (
                        <small> · {items?.find((x) => x.id === item.parentId)?.name}</small>
                      )}
                      {item.translations?.[language] && (
                        <small> · {item.translations[language]}</small>
                      )}
                      {item.archived && <small> · {w.archived}</small>}
                    </td>
                    <td>{item.uses}</td>
                    <td>
                      <div className="row-actions">
                        <button type="button" disabled={busy} onClick={() => edit(item)}>
                          {w.rename}
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            setMergeSource(item);
                            setMergeTarget("");
                          }}
                        >
                          {w.merge}
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void write({
                              id: item.id,
                              revision: item.revision,
                              kind: item.kind,
                              name: item.name,
                              archived: !item.archived,
                            })
                          }
                        >
                          {item.archived ? w.reactivate : w.archive}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}
    </section>
  );
}
