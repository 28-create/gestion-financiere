# Tests et validation

## Suites automatisées

1. **Tests domaine et SQLite Node.js (`npm test`)** — 27 tests dans `tests/*.test.mjs` :
   * Précision monétaire exacte (`BigInt`, 6 décimales, arrondi demi-centime), évaluateur arithmétique rationnel.
   * Migrations SQLite 001 à 005 en mémoire, triggers d’historique, catalogue, archivage et corbeille.
   * Tableaux (tri multiple, collage Excel multiligne), analyses filtrées, ventilations sans double comptage, indicateurs annuels et taux d’épargne.
   * Récurrences civiles et hébraïques (Adar I/II), jours ouvrés, rattrapage et règles de classification locale.
   * Import CSV/Excel (bruit flottant, devises, doublons légitimes), protection anti-formules CSV et export OOXML `.xlsx` (vérifié en CI par `openpyxl`).
2. **Tests backend Rust (`cargo test --manifest-path src-tauri/Cargo.toml`)** :
   * Validation d’import, renommage/archivage catalogue avec historique, gestion par lot de la grille et rollback sur conflit de révision.
   * Sommes exactes sur 50 000 transactions dépassant `i64`, conversion multidevise, dates mensuelles sans dérive, idempotence des récurrences et rétention des sauvegardes fermées sur disque.
3. **Tests d’audit Excel Python (`python -B -m unittest discover -s tests -p test_audit_excel.py`)** — 3 tests :
   * Feuilles masquées, formules, validations, tableaux, graphiques, calendriers 1900/1904 et contrôle de précision.
4. **Tests E2E Windows WebView2 (`tests/windows-ui.mjs`, CI Windows)** :
   * Lancement réel de l’exécutable Windows sous WebView2 (`msedgedriver` + stratégie machine `HKLM` en CI).
   * Vérification de bout en bout des commandes natives : détails avancés, multidevise, ventilations, remboursements, mensualités, budgets, récurrences, import/doublons/annulation, historique/restauration, sauvegardes/restauration sur disque et rejet des fichiers corrompus.
   * Parcours interactif dans l’interface, contrôle FR/HE/EN (RTL), thèmes clair/sombre, largeurs `1180 px` et `540 px` (zéro débordement horizontal, zéro erreur console JS) avec captures d’écran archivées en artefact.
5. **Validation de l’installateur NSIS Windows (`tests/windows-installer.ps1`, CI Windows)** :
   * Installation silencieuse, vérification des raccourcis Bureau et Démarrer, création et écriture SQLite, mise à jour `/UPDATE` sans perte de données, désinstallation complète avec préservation de la base utilisateur.
