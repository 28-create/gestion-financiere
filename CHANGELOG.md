# Historique des versions

## 0.3.3 — Assistant d’import Excel / CSV professionnel en 3 étapes

* Refonte complète de l’import Excel / CSV en un **assistant guidé en 3 étapes** (*Fichier → Colonnes → Vérification et import*) séparé des outils de sauvegarde ([ImportWizard.tsx](src/ImportWizard.tsx)).
* Ajout d’une **zone de glisser-déposer (Drag & Drop)** pour les fichiers `.xlsx` et `.csv`, avec **passage direct à la vérification** pour les classeurs Budget structurés.
* **Détection automatique enrichie** : choix intelligent de la feuille, repérage de la ligne d’en-têtes même précédée d’un titre, reconnaissance élargie des noms de colonnes (`Date d’opération`, `Montant (₪)`, `Moyen de paiement`, etc.), aperçu d’une valeur réelle pour chaque colonne et gestion automatique des dates Excel/ISO/DMY/MDY.
* **Aperçu instantané en direct**, regroupement des paramètres techniques dans **Options avancées**, messages d’anomalies traduits en langage clair, cartes KPI récapitulatives et filtres rapides (`Toutes`, `À importer`, `À vérifier`, `Déjà importées`) avec badges de statut.

## 0.3.2 — Solde net désactivable, évolution mensuelle, barre épurée et installateur habillé

* Ajout d’une option persistante dans **Réglages → Général et apparence** permettant de désactiver l’affichage du **solde net** pour n’afficher que les **revenus** et les **dépenses** (journal, tableau de bord, comparaison annuelle, centre d’analyses et exports).
* Suppression des indicateurs *Revenu moyen / opération* et *Dépense moyenne / opération* du tableau de bord et de la comparaison annuelle.
* Ajout de la granularité **Par mois** dans **Évolution des catégories** (en plus de **Par année**), avec graphique mensuel, tableau sur 12 mois et exports CSV/Excel.
* Épuration de la barre supérieure : les sélecteurs de **langue** et de **thème** sont désormais centralisés dans **Réglages → Général et apparence**.
* Habillage de l’installateur Windows NSIS avec l’icône (`installerIcon`), le bandeau latéral (`installer-sidebar.bmp`) et l’en-tête (`installer-header.bmp`) aux couleurs de l’application.

## 0.3.1 — Publication automatisée des releases Windows

* Ajout et validation du workflow GitHub Actions [release.yml](.github/workflows/release.yml) déclenché automatiquement sur chaque tag `v*` (compilation, tests Node/Rust/Python, génération de l’exécutable autonome, de l’installateur NSIS et des empreintes `SHA256SUMS.txt`).

## 0.3.0 — Finition produit, UX et distribution

* **Identité visuelle Windows** : création d’une véritable icône applicative multi-résolutions (`16` à `256 px` en `.ico`, `32`/`128`/`256`/`512 px` en `.png`, favicon) et remplacement des symboles texte de la barre latérale par des icônes SVG uniformes.
* **Modales et notifications intégrées** : remplacement de tous les `window.confirm()` navigateur par une modale accessible respectant les thèmes clair/sombre et le RTL, ajout des notifications toast non bloquantes (enregistrements, exports, sauvegardes, restaurations).
* **Écrans complétés** :
  * Récurrences : vue **calendrier financier**, modification ponctuelle d’un montant d’échéance et liaison d’une opération existante directement depuis l’interface.
  * Sauvegardes : affichage direct de la **liste des sauvegardes locales** (`list_backups`) avec restauration confirmée en un clic.
  * Tableau de bord : carte d’accueil guidée lorsque le registre est vide (création rapide ou import Excel/CSV).
* **Performances et distribution** : découpage du bundle frontend (`vite.config.ts` + chargement différé d’ECharts), passage de l’installateur NSIS en `downloadBootstrapper` (~6–8 Mo au lieu de ~300 Mo), verrouillage des dépendances (`package-lock.json`, `Cargo.lock`), formatage complet du code frontend et mise à jour de la documentation avec captures d’écran.

## 0.2.0 — Phase 1 complète (release GitHub)

* **Migration SQLite v5 (`005_modules.sql`)** : budgets, récurrences civiles/hébraïques, projets, étiquettes, modèles, règles de classification, multidevise à taux manuel, ventilations, remboursements liés, paiements fractionnés (תשלומים) et métadonnées de sauvegardes.
* **Tableau de bord et analyses interactives (ECharts)** : tableau de bord annuel personnalisable, comparaison 2026–2040, tendances par catégorie, centre d’analyse avec drilldown, comparaisons de périodes et exports CSV/Excel/PNG.
* **Tableaux avancés et catalogue** : édition en ligne par lot, collage Excel, tri multiple, regroupement, totaux généraux et par période, hiérarchie/fusion/traductions des catégories.
* **Import et sauvegardes** : assistant CSV/XLSX avec correspondance manuelle des colonnes, revue des doublons légitimes, annulation de lot, sauvegardes automatiques configurables et miroir cloud facultatif.
* **Validation Windows CI complète** : tests unitaires Node/Rust/Python, tests E2E WebView2 natifs multi-langues/thèmes et validation complète de l’installateur NSIS.

## 0.1.0 — Fondations

* Structure Tauri 2, React, TypeScript et SQLite.
* Journal local en ILS (précision 6 décimales), historique des révisions par triggers et corbeille logique.
* Interface FR, EN et HE (RTL) avec thèmes clair et sombre.
