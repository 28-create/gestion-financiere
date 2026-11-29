# Gestion financière

Application Windows de gestion financière personnelle **100 % locale et hors ligne**, construite avec **Tauri 2**, **React 19 / TypeScript**, **ECharts** et **SQLite** (calculs exacts en entiers signés au millionième de shekel).

![Tableau de bord — Thème clair (FR)](docs/screenshots/fr-light-1180.png)

<details>
<summary>Voir aussi : thème sombre et mode hébreu RTL</summary>

![Tableau de bord — Thème sombre (FR)](docs/screenshots/fr-dark-1180.png)
![Tableau de bord — Hébreu RTL](docs/screenshots/he-light-1180.png)

</details>

## Fonctionnalités principales (v0.3.0)

* **Journal et tableaux professionnels** : saisie rapide (raccourcis `Ctrl+Shift+E` / `Ctrl+Shift+R` / `Ctrl+F`), évaluateur arithmétique exact (`2*(3+4)`), édition en ligne par lot, collage depuis Excel, tri multiple, regroupement, totaux généraux et par période, historique complet des révisions, restauration et corbeille.
* **Tableau de bord et centre d’analyses (ECharts)** : tableau de bord annuel personnalisable, comparaison pluriannuelle 2026–2040, tendances par catégorie, analyses filtrées avec drilldown, comparaison de périodes et exports CSV, Excel (`.xlsx`), PNG et PDF (impression).
* **Catalogue hiérarchique** : gestion séparée des catégories de revenus/dépenses et des moyens de paiement (couleurs, icônes, traductions FR/HE/EN, renommage atomique, fusion et archivage sans altération de l’historique).
* **Modules métier activables** : budgets simples avec suivi de consommation, transactions récurrentes (calendriers civil et hébraïque, vue calendrier financier, rattrapage, exceptions ponctuelles, liaison d’opérations existantes et rappels), paiements fractionnés (תשלומים), remboursements liés, ventilations multicatégories, multidevise à taux manuel figé, projets, étiquettes, modèles et règles locales de classification.
* **Import / Export & Sauvegardes fiables** : assistant d’import Excel/CSV avec correspondance des colonnes, revue des doublons légitimes et annulation atomique par lot ; sauvegardes locales vérifiées (`VACUUM INTO` + `PRAGMA integrity_check`), sauvegardes automatiques configurables avec rétention, restauration directe depuis la liste locale et miroir vers un dossier cloud facultatif.
* **Multilingue & Accessibilité** : Français, Anglais et Hébreu (RTL complet), thèmes clair et sombre, modales et notifications intégrées, mode compact Windows.

## Installation Windows

Téléchargez la dernière version depuis la page [Releases](https://github.com/28-create/gestion-financiere/releases) :

* **Installateur Windows (`*-setup.exe`)** : installe l’application pour le compte Windows courant (menu Démarrer et raccourci Bureau) et préserve les données lors des mises à jour ou de la désinstallation.
* **Exécutable autonome (`gestion-financiere.exe`)** : utilisable directement sans installation.
  * **Mode standard** : base SQLite stockée dans `%APPDATA%\app.gestion-financiere.desktop\ledger.sqlite3`.
  * **Mode portable** : placez un fichier vide nommé `portable-mode` à côté de `gestion-financiere.exe` pour stocker la base et les sauvegardes dans `./data/`.

## Développement Windows

Prérequis : Node.js 24, Rust stable (cible MSVC), Microsoft C++ Build Tools et Microsoft Edge WebView2.

```powershell
npm ci
npm test
npm run build
cargo test --manifest-path src-tauri/Cargo.toml
npm run tauri -- dev
npm run tauri -- build --bundles nsis
```

Outils locaux en lecture seule pour les classeurs Excel :
* `python -B tools/audit_excel.py chemin/vers/classeur.xlsx`
* `python -B tools/reconcile_budget.py chemin/vers/classeur.xlsx`

## Documentation

* [Cahier des charges](CAHIER_DES_CHARGES.md)
* [Plan de développement et audit](PLAN_DE_DEVELOPPEMENT.md)
* [Suivi Phase 1](SUIVI_PHASE_1.md)
* [Architecture](ARCHITECTURE.md)
* [Schéma SQLite](DATABASE_SCHEMA.md)
* [Règles de calcul financier](REGLES_CALCUL_FINANCIER.md)
* [Design system](DESIGN_SYSTEM.md)
* [Tests et CI Windows](TESTS.md)
* [Historique des versions](CHANGELOG.md)
