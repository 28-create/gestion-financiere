# Architecture

## Vue d’ensemble Windows

**Tauri 2** héberge l’interface **React 19 / TypeScript** dans **Microsoft Edge WebView2** et expose **41 commandes Rust typées** sur une base **SQLite** locale (mode WAL, clés étrangères activées, délai d’attente de 5 s pour la concurrence entre processus). L’application fonctionne entièrement hors ligne, sans télémétrie ni dépendance réseau.

* **Stockage** : `%APPDATA%\app.gestion-financiere.desktop\ledger.sqlite3` en mode installé, ou `./data/ledger.sqlite3` en présence d’un fichier marqueur `portable-mode` à côté de l’exécutable.
* **Migrations atomiques** : 5 migrations SQLite (`001_ledger.sql` à `005_modules.sql`) exécutées en transaction `IMMEDIATE` avec sauvegarde automatique préalable en cas de montée de version.
* **Sécurité** : CSP stricte définie dans [tauri.conf.json](src-tauri/tauri.conf.json), requêtes SQL entièrement paramétrées (`rusqlite`), protection contre l’injection de formules CSV/XLSX et contrôle d’intégrité des sauvegardes (`PRAGMA integrity_check` + `PRAGMA foreign_key_check`).

## Backend Rust (`src-tauri/src/`)

| Module | Responsabilité |
| --- | --- |
| `main.rs` | Initialisation Tauri, résolution du dossier de données (standard/portable), migrations et enregistrement des commandes. |
| `ledger.rs` | Lecture paginée, création/édition avec concurrence optimiste (`revision`), corbeille logique et validation des invariants. |
| `reporting.rs` | Lecture consolidée pour tableaux/analyses (`report_rows`), totaux `i128` (`ledger_totals`), historique et restauration de révision. |
| `table_tools.rs` | Sauvegarde par lot de la grille, mise en corbeille groupée et suppression définitive sécurisée (`purge_transactions`). |
| `catalog.rs` | Catégories revenus/dépenses et moyens de paiement : hiérarchie, couleurs, icônes, traductions, renommage global et fusion atomique. |
| `features.rs` | Stockage unifié et versionné des modules métier (`budget`, `recurrence`, `project`, `tag`, `template`, `classification`, `settings`). |
| `details.rs` | Détails avancés des transactions : multidevise à taux figé, ventilations, projets, étiquettes, nature et nécessité. |
| `complex.rs` | Remboursements liés (dépenses négatives avec contrôle de net et de visibilité) et plans de paiements fractionnés. |
| `recurrence.rs` | Enregistrement idempotent des échéances, liaison d’opérations existantes et découpage de séries récurrentes. |
| `data_tools.rs` | Snapshots `VACUUM INTO`, aperçu/import par lot avec détection de doublons, annulation de lot et restauration vérifiée. |
| `backups.rs` | Sauvegardes automatiques configurables (quotidiennes/hebdomadaires), rétention et miroir vers un dossier synchronisé facultatif. |
| `files.rs` | Boîtes de dialogue système natives (`rfd`) pour exports CSV/XLSX/PNG, export complet SQLite et sélection de sauvegarde externe. |

## Frontend React / TypeScript (`src/`)

* **Domaine pur (`src/domain/`)** : calculs exacts en `BigInt` (`money.ts`, `expression.ts`, `annual.ts`, `analysis.ts`, `reports.ts`), calendrier civil/hébraïque (`recurrence.ts`), lecture/écriture OOXML (`workbook.ts`, `xlsx.ts`), parsing CSV/mapping (`importing.ts`, `mapping.ts`), tri/collage grille (`grid.ts`).
* **Composants UI (`src/*.tsx`, `src/ui/`)** :
  * Navigation par barre latérale avec icônes SVG locales (`src/ui/Icons.tsx`).
  * Modale de confirmation accessible et notifications toast globales (`src/ui/Feedback.tsx`).
  * Chargement différé (`React.lazy` + `vite.config.ts`) d’**ECharts** (`FinancialChart.tsx`) pour accélérer le démarrage.
