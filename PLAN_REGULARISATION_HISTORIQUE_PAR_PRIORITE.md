# Régularisation historique du stock : catégories et priorités

**Date :** 04/12/2026
**Classeur associé :** `REGULARISATION_HISTORIQUE_STOCK_PROD_2026-12-04.xlsx`, un onglet par catégorie, avec des colonnes jaunes à remplir par les équipes.

**Ce que ce document fait et ne fait pas :**
- Il prépare le travail à mener avec les équipes.
- **Aucune donnée n'a été modifiée.** L'extraction s'est faite en lecture seule (transaction `READ ONLY`).
- Chaque correction sera validée par GEG avant d'être exécutée.

---

## 1. Périmètre réellement analysé

L'analyse porte sur **tout l'historique**, sans aucun filtre de date.

| | GEG Guinée (`geg_guinee`) | GEG Singapour (`geg_singapore`) |
|---|---|---|
| Base | Production, lecture seule, extraction du 04/12/2026 | Production, lecture seule, extraction du 04/12/2026 |
| Factures | 198, du 08/01/2025 au 02/12/2026 | 3, du 14/09/2026 au 13/11/2026 |
| Lignes de facture | 507 | 4 |
| Devis / lignes | 300 / 926 | 0 / 0 |
| BL / lignes | 81 / 275 | 0 / 0 |
| Mouvements de stock | 414, du 30/06/2026 au 02/12/2026 | 0 |
| Niveaux de stock | 156 | 0 |
| Commandes d'achat / lignes | 71 / 144 | 0 / 0 |
| Fiches produits | 374 | 252 |
| Dépôts | 3 (Lambanyi, Siguiri, Conakry inactif) | 1 |

**Contrôle d'exhaustivité :**
- Les volumes ci-dessus sont des `count(*)` sans filtre (onglet « 0. Volumes »).
- Toutes les lignes concernées ont été extraites : aucune pagination ni troncature, car l'API renvoie chaque requête en entier.
- Aucune erreur d'extraction, sur aucun onglet ni aucune société.
- La première extraction avait échoué sur deux onglets côté Singapour : la colonne `qty_received` y est absente. C'est corrigé ; Singapour n'a de toute façon aucun achat.

**Exclusions :** aucune.

---

## 2. Règle sur les anciens ajustements de sens inconnu

**Les 171 anciens ajustements sans sens enregistré ne sont JAMAIS considérés automatiquement comme des entrées.**

**Ce que fait la version ciblée** (migration `20261204150000`, déjà sur Dev) :
- La fiche de stock montre ces ajustements dans une colonne séparée, « Sens inconnu ».
- Ils ne sont comptés ni en entrée ni en sortie.
- Le CUMP les ignore.
- Le stock actuel des dépôts n'est pas modifié.

**Qui décide :** chaque ligne est tranchée par les équipes dans l'onglet « 15. Ajustements sens inconnu ».

**Ce que l'analyse a trouvé :**
- Le motif enregistré (« Inventaire : X → Y ») permet de *proposer* un sens.
- La proposition reste à confirmer : elle n'est jamais appliquée d'office.

| Sens proposé d'après le motif | Ajustements | Quantité | Références |
|---|---:|---:|---:|
| **Sortie** (inventaire en baisse) | **144** | 4 174 | 91 |
| Entrée (inventaire en hausse) | 26 | 334 | 13 |
| Non déductible | 1 | 5 | 1 |
| **Total** | **171** | | 94 |

Les 171 ajustements datent du 02/07/2026 au 18/11/2026 : 73 en juillet, 57 en août, 1 en septembre, 40 en novembre.

**Pourquoi la règle compte :**
- Compter ces ajustements comme des entrées aurait **ajouté à tort 4 174 unités** au flux de 91 références.
- Cela aurait aussi faussé leur fiche de stock et leur CUMP.

**Le cas non déductible (1) :**
- Il s'agit de la correction du 18/11 sur PRD-00263 (BL/2026/00076).
- C'est une sortie imputée par erreur, avec un niveau inchangé.
- Proposition : la traiter comme une correction neutre. À confirmer.

---

## 3. Catégories et priorités

**Les priorités :**
- **P1** : à traiter avant ou dès la mise en production, car cela bloque les ventes ou fausse le stock visible.
- **P2** : dans les deux semaines qui suivent.
- **P3** : au fil de l'eau.

| # | Catégorie | Onglet | Lignes | Priorité | Pourquoi | Décision attendue des équipes |
|---|---|---|---:|:-:|---|---|
| C1 | Disponibilité commerciale négative (M4) | 1. Produits | **69** sur 626 fiches : 68 Guinée, 1 Singapour | **P1** (14 vendues depuis le 01/11) ; P2 (24) ; P3 (31) | Après déploiement, ces références apparaissent en disponibilité négative (alerte M4) tant que l'historique n'est pas régularisé | Compter le stock physique ; traiter d'abord les lignes C2 liées |
| C2 | Lignes facturées non livrées | 2. Lignes non livrées | **220** : 187 payées, 24 partielles, 9 émises | **P1** | C'est ce qui rend C1 négatif. **Une facture payée ne prouve pas une livraison.** | Pour chaque ligne : marchandise partie (avant ou après inventaire) ou non |
| C3 | Doubles sorties (devis + facture) | 3. Doubles sorties | **13** | **P1** | Le stock est sous-estimé | Quantité réellement partie |
| C4 | BL brouillons | 4. BL brouillons | **29** | **P1** | Un BL confirmé après la mise en production sort du stock maintenant | Confirmer (marchandise qui part maintenant) ou annuler |
| C5 | Dépôts | 14. Dépôts | 4 | **P1** | Kankan n'existe pas en production. Conakry est inactif et vide. | Kankan est créé par PROD_16 au déploiement (voir §5) |
| C6 | **Ajustements de sens inconnu** | 15. Ajustements sens inconnu | **171** | **P2** | Aucun effet sur le stock actuel ; ils faussent seulement l'historique et le CUMP. **Jamais comptés comme entrées.** | Sens réel (proposition en colonne) / correction déjà couverte par un inventaire / inconnu |
| C7 | Stocks anormaux | 8. Stocks anormaux | **20** : 16 stocks à 0 avec plus de sorties que d'entrées, 2 prestations avec stock, 1 écart, 1 mouvement sans dépôt | P2 (prestations avec stock : **P1**) | Incohérences à expliquer | Stock physique compté |
| C8 | Écarts de réception d'achat | 10. Achats | **52** : 51 avec quantité reçue ≠ réceptions, 1 commande annulée avec réception | P2 | Fausse les « achats non reçus » du calcul M4 | Quantité réellement reçue |
| C9 | BL livrés sans sortie de stock | 5. BL sans sortie | **106** | P2 | Historique antérieur au moteur | Marchandise partie avant ou après l'inventaire |
| C10 | Factures brouillons | 6. Factures brouillons | **6** | P2 | Documents en suspens | Émettre, annuler ou revoir |
| C11 | Lignes libres sans fiche (R1) | 7. Lignes libres | **153** : 151 Guinée, 2 Singapour | P2 | Traitées comme prestations, sans effet sur le stock (ANO-001) | Fiche à rattacher |
| C12 | Doublons de factures (AR-11) | 13. Doublons factures | **19** : 1 au critère fort, 18 au critère « même produit, moins de 5 jours » | P2 (critère fort) / P3 | Possible double facturation | Doublon réel ou commande répétée |
| C13 | Doublons de fiches produits | 11. Doublons produits | **26** : 13 + 13 | P3 | Catalogue | Fiche à conserver |
| C14 | Unités différentes de la fiche | 12. Unités | **15** | P3 | Quantités dans une autre unité | Quantité dans l'unité de la fiche |
| — | Mouvements manuels (référence) | 9. Mouvements manuels | 414 | P3 | Tous les mouvements de production sont sans document source : 135 entrées, 107 sorties, 171 ajustements, 1 casse | Justification si besoin |

---

## 4. Ordre de traitement proposé avec les équipes

**1. P1 : préparées avant la mise en production, exécutées le jour J dans la fenêtre gelée, avant la reprise des équipes** (décision GEG du 04/12 ; détail dans `CAMPAGNE_PARCOURS_METIER_CHANTIER_STOCK.md`, partie 4.2).
- Avant J : chaque ligne reçoit sa décision et son validateur dans le classeur. Les lots sont préparés et testés à blanc.
- Jour J : registre PROD_15 (marchandise partie avant le dernier inventaire, sans mouvement), puis lots par les fonctions du moteur. Contrôle de la disponibilité avant de rouvrir les saisies.
- Traiter C4 : 29 BL brouillons.
- Traiter C2 et C3 : 220 + 13 lignes, en commençant par les 14 références C1 vendues depuis le 01/11.
- Traiter les 2 prestations avec stock (C7).
- Résultat attendu : le blocage commercial M4 est limité au réel.

**2. Dans les deux semaines (P2).**
- Traiter C6 : 171 ajustements. Commencer par les 26 « entrées » proposées, puis confirmer les 144 sorties.
- Traiter C7, C8, C9, C10 et C11.
- Traiter le critère fort de C12.

**3. Au fil de l'eau (P3).**
- Traiter C12 (reste), C13 et C14.

**Comment les corrections seront exécutées :**
- Une fois validées par GEG, elles passent par les fonctions du moteur de stock : mouvements typés, inventaire, annulation.
- **Jamais par une écriture directe** dans les tables.
- **Aucun BL, mouvement ou ajustement fictif.**
- Une marchandise partie **avant** un inventaire a déjà été retirée du stock par cet inventaire : elle ne doit pas être « livrée » une seconde fois.

---

## 5. Dépôt de Kankan

**Préparé :**
- Le script `PROD_16_depot_kankan.sql` crée le dépôt « Depot Kankan » :
  - ville : Kankan ;
  - dépôt physique, actif ;
  - **aucun stock initial**.
- Le script est sans effet s'il est rejoué.
- Il a un retour arrière : `PROD_16_depot_kankan_ROLLBACK.sql`. Ce retour arrière refuse de supprimer le dépôt s'il a déjà servi.

**Testé sur Dev :** transfert Lambanyi → Kankan BT/2026/00001, avec son PDF.

**Stock initial de Kankan, deux options à arbitrer par GEG :**
- **(a)** Transferts depuis Lambanyi ou Siguiri : traçables et valorisés.
- **(b)** Inventaire d'ouverture à Kankan, validé par deux administrateurs.

---

*Aucune donnée de production n'a été modifiée. Rien ne sera exécuté sans l'autorisation finale explicite de GEG.*
