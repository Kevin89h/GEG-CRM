# Versions du site de test

Une ligne par livraison sur la branche `tests-coline`. Le numéro affiché dans le CRM de test est dans `src/lib/version.ts` ;
le détail technique est dans l'historique Git (`git log`). Rien n'est affiché en production.

| Version | Date | Contenu | Code |
|---|---|---|---|
| 1.6 | 31/12/2026 | Parcours 1 : consommable hors stock dans toutes les opérations (achat, réception, vente, livraison, retour, coûts), changement de type bloqué tant que l'article a du stock, des réservations ou des opérations en cours, phrases grises sous les titres supprimées, raccourcies ou placées en infobulle dans tout le CRM. Migration `20270105120000` | tag `recette-1.6` |
| 1.5.1 | 31/12/2026 | Parcours 1 : le type Consommable s'affiche comme un article non suivi en stock (fiche, formulaires, tableau de bord du stock, dépôts, choix des ajustements et des inventaires). Le moteur de stock n'est pas modifié | tag `recette-1.5.1` |
| 1.5 | 31/12/2026 | Fiche produit simplifiée : quatre indicateurs, onglets Aperçu, Prix et valorisation, Disponibilité, Fiche de stock et Documents, menu Actions, formulaire de modification identique à la création, anciennes données dans « Informations historiques », valeur du stock à 0 sans stock | tag `recette-1.5` |
| 1.4.2 | 31/12/2026 | Formulaire produit : description indiquée comme facultative, avec un exemple grisé, à la création et à la modification | tag `recette-1.4.2`. Le tag `recette-1.4.1`, posé par erreur sur le code de la 1.4, n'est pas une livraison |
| 1.4 | 31/12/2026 | Parcours 1, lot 3, finalisation : grade obligatoire lorsqu'il s'applique, catégorie « Remises » sans stock, fusion demandée par un Admin et validée par un autre, contrôles de compatibilité et d'identification renforcés, photos et documents rangés par société, nouveau devis corrigé sur téléphone | tag `recette-1.4` |
| 1.3 | 30/12/2026 | Parcours 1, lot 3 : formulaire produit réorganisé, listes du catalogue gérées par les Admins et préremplies avec le fichier GEG, grades selon la famille, conditionnements en champs séparés, fusion des fiches en double réservée aux Admins, type unique « Ajustement de stock » avec son origine | tag `recette-1.3` |
| 1.2.1 | 30/12/2026 | Message d'accès refusé : il nomme la page, plus le module entier | tag `recette-1.2.1` |
| 1.2 | 30/12/2026 | Parcours 1, lot 2 : barre de retour commune, filtres conservés, navigation Stock avec icônes, dépôts en cartes et fiche de dépôt, ajustements de stock réservés aux Admins et validés par un autre Admin, opérations à traiter, tableau du catalogue, TVA de la fiche, tirets courts, version affichée | tag `recette-1.2` |
| 1.1 | 30/12/2026 | Site de test unique : parcours 1, parcours 2 et référentiels du catalogue réunis | `5c22a94` |
