# Schéma SQLite (version 5)

Le schéma est géré par 5 migrations atomiques dans `src-tauri/migrations/` (`PRAGMA user_version = 5`, tables `STRICT`, clés étrangères activées, journal WAL).

| Table | Migration | Rôle |
| --- | --- | --- |
| `transactions` | 001, 002, 003, 005 | Registre unique toutes années confondues : date, type (`income`/`expense`), titre, statut (`realized`/`planned`/`pending`), montant entier signé en micro-ILS (`amount_micros`), catégorie, paiement, note, coordonnées source Excel/CSV (`source_key`, feuille/tableau/ligne), rattachement import/mensualité, suppression logique (`deleted_at`) et `revision`. |
| `transaction_history` | 001, 002 | Instantané automatique (triggers `AFTER INSERT` / `AFTER UPDATE`) de chaque révision d’une opération, y compris corbeille et restauration. |
| `import_batches` | 003, 005 | Journal des lots d’importation, date d’annulation (`undone_at`) et rapport JSON récapitulatif. |
| `catalog_items` | 004, 005 | Listes distinctes revenus, dépenses et paiements avec hiérarchie (`parent_id`), couleur, icône, traductions JSON, ordre manuel (`sort_order`), archivage et révision. Alimentation automatique par triggers. |
| `feature_items` | 005 | Entités métier versionnées (`budget`, `recurrence`, `project`, `tag`, `template`, `classification`, `settings`) avec payload JSON validé. |
| `feature_history` | 005 | Historique automatique par triggers de chaque révision de `feature_items`. |
| `recurring_occurrences` | 005 | Suivi idempotent des échéances enregistrées ou ignorées (`UNIQUE(rule_id, scheduled_on)`), avec lien unique vers `transactions`. |
| `transaction_details` | 005 | Métadonnées avancées : projet, devise originale, montant original, taux/date/source de conversion, nature (`fixed`/`variable`) et nécessité (`essential`/`optional`). |
| `transaction_tags` | 005 | Association N–N entre transactions et étiquettes (`feature_items`). |
| `transaction_splits` | 005 | Ventilations multicatégories ordonnées d’une transaction (somme vérifiée égale au montant converti). |
| `transaction_links` | 005 | Liens de remboursement (`kind = 'refund'`) vers la dépense d’origine, avec contrainte d’intégrité et de visibilité. |
| `installment_plans` | 005 | Plans de paiements fractionnés (תשלומים) rattachés aux mensualités générées dans `transactions`. |
| `detail_history` | 005 | Historique JSON des détails avancés associés aux révisions d’opérations. |
| `app_metadata` | 005 | Métadonnées techniques internes (date et chemin de la dernière sauvegarde automatique). |

## Garanties d’intégrité

* **Concurrence optimiste** : toute mise à jour exige la `revision` lue au départ et l’incrémente atomiquement.
* **Renommage / fusion du catalogue** : met à jour atomiquement les opérations, ventilations et règles métier, tout en conservant l’historique antérieur intact.
* **Restauration sécurisée** : toute sauvegarde restaurée est d’abord vérifiée (`integrity_check`, `foreign_key_check`, `user_version`), migrée en mémoire sur copie privée, puis copiée après création d’un snapshot de sécurité de la base active.
