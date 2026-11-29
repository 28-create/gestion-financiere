# Livraison de la phase 1

Périmètre utilisateur : phase 1 complète, publication GitHub et EXE Windows. Justificatifs et sécurité applicative (mot de passe / chiffrement) reportés en phase 2. Aucune donnée financière réelle dans le dépôt.

## Portes de validation

- [x] Compilation TypeScript complète et génération des ressources locales (`npm run build` avec découpage Vite).
- [x] Tests Rust, migrations 001–005, restauration sur disque et écritures atomiques (`cargo test` + `tests/windows-ui.mjs`).
- [x] Import Excel/CSV complet, doublons et contrôles de rapprochement.
- [x] Transactions : saisie, tableaux avancés, modèles, classification et annulation.
- [x] Catégories : hiérarchie, présentation, fusion et traductions.
- [x] Étiquettes, projets, devises, ventilations, remboursements et mensualités.
- [x] Récurrences, exceptions, calendrier civil/hébraïque, vue calendrier financier, liaison d’opérations et rattrapage.
- [x] Budgets simples et historique, sans options avancées reportées.
- [x] Tableau de bord personnalisable, analyses interactives (ECharts) et comparaisons.
- [x] Réglages, sauvegardes configurables, liste locale des sauvegardes, restauration et exports.
- [x] Interface FR/HE/EN, RTL, clair/sombre, tailles d’écran (1180 px / 540 px), clavier, icônes SVG et modales intégrées.
- [x] Installateur Windows testé et EXE rattaché à la release GitHub.
- [x] Rapport final exact des critères couverts et limites éventuelles (phase 2 : justificatifs et chiffrement).
