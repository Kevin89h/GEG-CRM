# Campagne de validation du chantier stock — parcours métier communs et tests autonomes

*04/12/2026 — version ciblée `hotfix/stock-prioritaire` (base Dev). Aucune modification de la production.*

## 1. Principe

- **Ensemble (GEG + Claude)** : un parcours de bout en bout par concept métier, dans les conditions réelles d'utilisation du CRM. On y juge la logique métier, l'enchaînement des opérations, la lisibilité des écrans, les conséquences sur le stock et les autres modules, les documents et les notifications.
- **Claude seul** : les contrôles techniques, les refus, les cas limites, les variantes, les droits par profil et la non-régression. Ils sont exécutés sur le serveur compilé de la version ciblée, avec les vrais comptes de test, sur des données séparées (« TEST AUTO »). Les données des parcours communs (« TEST CHANTIER … 040722 ») n'y sont pas touchées.
- Les **75 points de contrôle** de la checklist v2 restent le référentiel. Chacun est rattaché soit à un parcours commun (**E**), soit aux tests autonomes (**C**). Certains sont dans les deux : la variante est testée par Claude, le cas nominal est revu ensemble.
- Le nombre de parcours découle des concepts métier, sans redondance : **8 parcours**.

## 2. Les parcours métier à valider ensemble

Site de test du lot stock (lien dans `Téléchargements\LIEN_SITE_TEST_LOT_STOCK_CONFIDENTIEL.txt`), base Dev.
Profils : **A1** = Admin, **A2** = second Admin, **M** = Manager, **C** = Commercial.
Données : PRD-00461 (P1, huile, 20 Lambanyi + 6 Siguiri, valorisée), PRD-00462 (P2, graisse, aucun stock, 2 commandes à recevoir), PRD-00463 (P3, filtre, non valorisé), PRD-00464 (P4, livraison directe).

| # | Parcours | Concept métier validé | Profils | Durée indicative | Points de contrôle couverts ensemble | Variantes testées par Claude |
|---|---|---|---|---|---|---|
| 1 | **Commande d'achat → frais d'approche → réceptions → coût moyen** | Une commande avec ses frais donne un prix de revient (assurance exclue) ; ses réceptions (complète, partielle, sur plusieurs dépôts) font entrer le stock, produisent un BR et recalculent le coût moyen pondéré | A1, C | 30 min | 44, 46, 48, 49, 51, 50 | 45, 47 |
| 2 | **Vente stockée de bout en bout** | Devis → réservation → contrôle de doublon → facture → livraison partielle puis multi-dépôts → BL signé → fiche de stock | M, A1 | 35 min | 52, 53, 54, 57, 3, 4, 5, 69, 26, 30 | 1, 2, 6, 27, 33, 55, 56 |
| 3 | **Livraison directe (négoce)** | La marchandise va du fournisseur au client sans passer par un dépôt : aucune variation des stocks physiques | A1, M | 15 min | 59, 60, 71 | 58, 61 |
| 4 | **Après-vente client** | Annulation du reste à livrer, retour physique (bon état / endommagé), **avoir « Retour » lié au retour physique sans second mouvement de stock**, avoir commercial sans stock | M, A1 | 30 min | 63, 19, 20, 21, 22, 23, 65 | 22, 62, 64 |
| 5 | **Sorties hors vente** | Consommation interne, retour fournisseur, mise au rebut : chaque sortie a son bon, son motif, son validateur | M, A1 | 20 min | 17, 24, 25 | 18 |
| 6 | **Transfert vers Kankan avec écart** | Expédition → transit → réception partielle → écart validé par un Admin → bon de transfert signé | M, A1 | 20 min | 7, 8, 10, 11, 66 | 9, 36 |
| 7 | **Inventaire en session** | Comptage à l'aveugle, double contrôle (un autre Admin valide), ajustement justifié, PV | A1, A2 | 20 min | 12, 13, 15, 16 | 14 |
| 8 | **Pilotage du stock et GEG Singapour** | Seuils et alertes, valorisation (non valorisé ≠ valeur nulle), anciens ajustements de sens inconnu, création d'une fiche, séparation des sociétés | A1, M | 25 min | 28, 29, 32, 38, 67, 68, 70, 37, 75 | 31, 34, 35, 39, 40, 41, 42, 43, 72, 73, 74 |

Total ensemble : environ 3 heures, réparties en plusieurs séances si besoin. Chaque parcours se juge sur 5 questions :
1. **Logique métier** : le résultat est-il celui attendu par GEG ?
2. **Enchaînement** : les étapes sont-elles dans l'ordre naturel du travail ?
3. **Ergonomie** : chaque écran est-il compréhensible sans explication ?
4. **Conséquences** : stock, disponibilité commerciale, coût moyen, facture, sont-ils justes ?
5. **Documents et notifications** : le bon document est-il produit, numéroté, imprimable, signable ? La bonne personne est-elle prévenue ?

### Parcours 1 — Commande d'achat → frais d'approche → réceptions → coût moyen (détail)

**Point de départ**
- P2 (PRD-00462, TEST CHANTIER GRAISSE EP2 4 L) n'a **aucun stock**.
- Une commande d'achat existante, PO-TEST-CH-3-040722, est confirmée : 10 unités à 310 000 GNF, sans frais.
- Vous créez vous-même la première commande, avec ses frais d'approche.

**Chiffres à saisir à l'étape 1.1** : 10 × 200 000 GNF FOB, fret 300 000, assurance 100 000, droits de douane 150 000, transport vers l'entrepôt 50 000.

**Calcul attendu** :
- Frais comptés dans le prix de revient : fret + douane + transport = 500 000, soit **+ 50 000 par unité**.
- L'assurance (100 000) est payée mais **exclue** du prix de revient, selon la position du comptable (AR-6).
- **Prix de revient attendu : 250 000 GNF par unité.**

| Étape | Profil | Action | Résultat attendu | Ce qu'on juge ensemble |
|---|---|---|---|---|
| 1.1 | A1 | Achats › Nouveau : fournisseur « TEST CHANTIER Fournisseur » (ou en créer un), devise GNF, incoterm **CIF**, 1 ligne P2 × 10 à 200 000, fret 300 000, assurance 100 000. Enregistrer | Commande créée en brouillon. Les frais apparaissent dans « Frais annexes » | Le formulaire est-il clair ? |
| 1.2 | A1 | Sur la commande : ajouter « Droits de douane » 150 000 et « Transport → entrepôt » 50 000 | « Prix de revient par produit » : FOB 200 000 + frais 50 000 = **250 000 / u**. Mention « Assurance … exclue du prix de revient » | Le calcul du prix de revient est-il lisible et juste ? |
| 1.3 | A1 | « Confirmer », puis « Commander », puis « En transit » | Statuts successifs. La commande compte dans les achats à recevoir de P2 | L'enchaînement des statuts correspond-il à la réalité ? |
| 1.4 | A1 | « Réceptionner » : 10 à Lambanyi | **Réception complète** : BR numéroté, commande « Reçue ». P2 Lambanyi = 10. **Coût moyen 250 000** (= le prix de revient de 1.2) | Le coût moyen de la fiche correspond-il au prix de revient de la commande ? (n° 44) |
| 1.5 | A1 | PO-TEST-CH-3 : « Commander », « En transit », puis « Réceptionner » **4** à Lambanyi | **Réception partielle** : commande « Partielle », reste 6. P2 Lambanyi = 14. Coût moyen (10 × 250 000 + 4 × 310 000) / 14 = **267 143** | Le reste à recevoir est-il visible ? (n° 46) |
| 1.6 | A1 | PO-TEST-CH-3 : réceptionner les **6** restants à **Siguiri** | Commande « Reçue ». P2 = 14 Lambanyi + 6 Siguiri. Coût moyen (2 500 000 + 3 100 000) / 20 = **280 000** | (n° 48) |
| 1.7 | A1 | Fiche P2 › fiche de stock de Lambanyi, puis de Siguiri ; bloc « Valorisation » | 3 entrées, chacune avec son BR ; soldes 14 et 6. Valeur 20 × 280 000 = 5 600 000 | La fiche de stock se lit-elle comme un registre ? (n° 49) |
| 1.8 | A1 | Stock › Documents : imprimer un BR | PDF : fournisseur, commande, quantités, dépôt, zones de signature | Le document est-il utilisable au dépôt ? (n° 51) |
| 1.9 | C | Ouvrir la fiche P2 avec le compte Commercial | Quantités visibles ; aucun coût moyen, aucune valeur, aucun prix d'achat | (n° 50) |

**Variantes déjà testées par Claude** (rien à refaire ensemble) :
- n° 45 : une commande déjà soldée ne peut pas être réceptionnée une seconde fois ;
- n° 47 : une réception au-delà du reste est refusée, avec un message chiffré.

PO-TEST-CH-2 (ancienne commande à 250 000) a été annulée sur Dev : votre commande la remplace.

### Parcours 2 à 8 — étapes principales

**2. Vente stockée** (P1) : M crée un devis de 12 P1 au client test et le confirme (réservation 12) → nouveau devis même client / même produit : fenêtre « Doublon possible » → « Demander la validation d'un Admin » → A1 reçoit la notification, confirme avec un motif → M transforme le premier devis en facture et l'émet (pas de double réservation) → « Livrer » 5 depuis Lambanyi (BL, reste à livrer 7) → livrer le reste en 4 Lambanyi + 3 Siguiri sur un même BL → imprimer le BL (aucune valeur, **aucun dépôt**) → « Déposer le signé » → fiche de stock de P1 avec les pièces.

**3. Livraison directe** (P4) : A1 réceptionne PO-TEST-CH-4 en « Livraison directe » en choisissant la ligne de FAC-TEST-CH-D → M livre depuis « Livraison directe » → stocks physiques inchangés → M dépose la photo du BL signé.

**4. Après-vente client** :
- facture de 4 P1 livrée de 1 → avoir « Annulation » de 3 (le reste) ; la réservation est libérée ;
- retour client sur la facture du parcours 2 : 1 en bon état + 1 endommagé. M prépare le brouillon, A1 le valide. Le bon état est remis en stock, l'endommagé est isolé, aucun avoir n'est créé automatiquement ; le bon de retour client imprimé ne montre **pas le dépôt** ;
- sur la facture, avoir **« Retour »** : il reprend **exactement les 2 unités revenues**, et non tout le livré. À son émission, **aucun mouvement de stock** : la fiche de stock montre une seule entrée, celle du bon de retour. Un second avoir « Retour » est refusé (« Rien à avoirer… ») ;
- avoir « Commercial » sans mouvement de stock ;
- impression de l'avoir.

**5. Sorties hors vente** : consommation interne de 2 (BSI) → retour fournisseur sur une commande reçue (validé par A1, puis « Avoir reçu » avec référence) → mise au rebut justifiée avec photo (PV de rebut).

**6. Transfert vers Kankan** : M transfère 4 P1 Lambanyi → Kankan, expédie (en transit), réceptionne 3 avec motif → A1 valide l'écart avec justification → bon de transfert imprimé (3 zones de signature) → Kankan apparaît dans les listes de dépôts.

**7. Inventaire** : A1 ouvre un inventaire partiel de Lambanyi sur 2 produits (stock du CRM masqué) → saisit les comptages dont un écart, soumet → A2 ouvre la session, justifie, valide → stock ajusté, PV au registre, PDF.

**8. Pilotage et Singapour** : tableau de bord (bandeau des références sous le seuil) → seuil d'un produit → cloche des notifications → fiche d'un produit repris « Non valorisé » + valorisation initiale justifiée → fiche PRD-00014 : colonne « Sens inconnu », coût moyen inchangé → création d'une fiche stockable « 20 L » → bascule GEG Singapour : stock de Singapour seul.


## 3. Les tests faits par Claude seul

### 3.1 Conditions

**Version testée**
- `hotfix/stock-prioritaire` @ cda9131, compilée (`next build`) et lancée en local.
- Le site de test du lot stock a été mis à jour avec ce même commit.

**Base et comptes**
- Base : Dev.
- Comptes : les comptes de test réels (Admin, second Admin, Manager, Commercial, Manager multi-sociétés). Les mots de passe ne sont jamais affichés.

**Données**
- Données « TEST AUTO », recréées à chaque passage et séparées de celles des parcours communs.
- Les stocks de départ sont posés par les fonctions du moteur, jamais par écriture directe.

**Méthode**
- Chaque opération passe par les mêmes adresses que les écrans (API de l'application) ou par l'affichage réel des pages.
- On vérifie ensuite son effet dans la base : stock, réservations, coût moyen, documents, notifications.

### 3.2 Résultat : 99 contrôles sur 99 réussis

**Couverture des 75 points**

| | Nombre |
|---|---|
| Points vérifiés par au moins un contrôle autonome | 74 |
| Point vérifié uniquement en parcours commun (n° 71 : photo du BL signé prise au téléphone) | 1 |
| Points à revoir ensemble en parcours (logique, ergonomie, documents) | 47 |
| Points couverts par Claude seul (refus, variantes, droits, non-régression) | 28 |

**Contrôles par famille**

| Famille | Contrôles | Réussis |
|---|---|---|
| Refus et cas limites (dépassements, doubles opérations, annulations, réceptions et livraisons impossibles) | 26 | 26 |
| Droits par profil (Commercial, Manager, Admin, second Admin) | 11 | 11 |
| Séparation des sociétés (GEG Singapour) | 4 | 4 |
| Non-régression (exports, rendu de tous les écrans de stock pour 4 rôles, tâche quotidienne, pagination) | 6 | 6 |
| Opérations nominales du moteur (réceptions, ventes, livraisons, transferts, inventaire, retours, rebut, documents, PDF) | 52 | 52 |

### 3.3 Ce que les tests autonomes ont trouvé

| Constat | Nature | Traitement |
|---|---|---|
| Un justificatif de plus de 15 Mo provoquait une erreur technique 500 au lieu d'un refus clair (n° 27) | **Défaut réel** | Corrigé (cda9131) : refus clair, et contrôle à l'écran avant l'envoi. Retesté |
| Fiche produit et pertes : stock non valorisé confondu avec une valeur (voir 4.4) | **Défaut réel** | Corrigé (264eac4). Retesté |
| Désactiver un dépôt qui a du stock : le refus est correct et le message est clair (« videz-le par un transfert… »), mais le code technique est 500 | Cosmétique | Aucun effet pour l'utilisateur (l'écran affiche le message). Laissé en l'état |
| Sur Dev, les comptes de test Admin n'ont accès qu'à la Guinée | Donnée de test | Les contrôles Singapour sont faits avec le compte « Manager multi-sociétés ». **Pour le parcours 8, utiliser un compte qui a accès aux deux sociétés** |
| Avoirs : un avoir est d'abord créé en brouillon, et les plafonds (reste à livrer, livré) sont contrôlés à son **émission** | Conforme à D-A | Vérifié : deux avoirs d'annulation ou de retour préparés en parallèle, le second est refusé à l'émission avec un message chiffré |

Les autres écarts des premiers passages venaient du script de test, pas du CRM : données trop justes, mauvais nom de colonne, page testée à une mauvaise adresse, ou contrôle qui ne vérifiait rien. Ils ont été corrigés, puis rejoués.

### 3.4 Référentiel des 75 points

Colonne **Qui** : **E** = revu ensemble dans un parcours ; **C** = vérifié par Claude seul ; **E + C** = cas nominal revu ensemble et vérifié aussi par Claude. Les statuts officiels de la checklist ne changent que sur votre retour.

| N° | Point de contrôle (checklist v2) | Qui | Parcours | Test autonome |
|---|---|---|---|---|
| 1 | Devis de 5 unités d'un produit qui en a 10 disponibles, puis « Confirmer » | C | — | ✅ 1/1 |
| 2 | Second devis du même produit pour plus que la disponibilité restante, puis « Confirmer » | C | — | ✅ 1/1 |
| 3 | Nouveau devis pour le même client et le même produit, puis « Confirmer » | E + C | P2 | ✅ 1/1 |
| 4 | Dans cette fenêtre, « Demander la validation d'un Admin » | E + C | P2 | ✅ 1/1 |
| 5 | Ouvrir le devis, « Confirmer », saisir un motif, puis « Ce n'est pas un doublon : continuer » | E + C | P2 | ✅ 1/1 |
| 6 | Transformer le devis du test 1 en facture, puis l'émettre | C | — | ✅ 1/1 |
| 7 | Stock › Opérations › Transferts › Nouveau : Lambanyi → Siguiri, 4 unités, enregistrer, puis « E | E + C | P6 | ✅ 2/2 |
| 8 | Ouvrir le transfert, « Reçu maintenant » = 3, motif « 1 carton abîmé », puis « Réceptionner et  | E + C | P6 | ✅ 2/2 |
| 9 | Tenter de valider l'écart | C | — | ✅ 1/1 |
| 10 | Saisir une justification, puis « Valider l'écart » | E + C | P6 | ✅ 1/1 |
| 11 | Stock › Documents : imprimer le bon de transfert | E + C | P6 | ✅ 1/1 |
| 12 | Stock › Inventaire : ouvrir un inventaire partiel de Lambanyi sur 2 produits | E + C | P7 | ✅ 2/2 |
| 13 | Saisir des quantités, dont un écart, puis « Soumettre le comptage » | E + C | P7 | ✅ 1/1 |
| 14 | Tenter de valider | C | — | ✅ 1/1 |
| 15 | Ouvrir la session et tenter de valider sans justifier l'écart | E + C | P7 | ✅ 1/1 |
| 16 | Justifier, puis « Valider et ajuster le stock » | E + C | P7 | ✅ 3/3 |
| 17 | Opérations › Consommation interne : 2 unités pour un véhicule, puis « Valider » | E + C | P5 | ✅ 1/1 |
| 18 | Consommation supérieure au stock du dépôt | C | — | ✅ 1/1 |
| 19 | Livrer la facture du test 6, puis Opérations › Retours clients › Nouveau : saisir son numéro, « | E + C | P4 | ✅ 1/1 |
| 20 | Retourner 1 en bon état et 1 endommagé, choisir le dépôt, enregistrer ; tenter de valider | E + C | P4 | ✅ 1/1 |
| 21 | Valider le retour | E + C | P4 | ✅ 1/1 |
| 22 | Sur la facture, créer un avoir de type « Retour » | E + C | P4 | ✅ 4/4 |
| 23 | Avoir de type « Commercial » | E + C | P4 | ✅ 1/1 |
| 24 | Opérations › Retours fournisseurs : à partir d'une commande reçue, retourner une quantité ; A1  | E + C | P5 | ✅ 1/1 |
| 25 | Opérations › Mise au rebut avec justification ; A1 valide | E + C | P5 | ✅ 2/2 |
| 26 | Stock › Documents : « Déposer le signé » sur un BL (PDF ou photo) | E + C | P2 | ✅ 2/2 |
| 27 | Déposer un fichier de plus de 15 Mo, ou un format non accepté | C | — | ✅ 1/1 |
| 28 | Tableau de bord du stock | E + C | P8 | ✅ 1/1 |
| 29 | Fiche produit : seuil à 5, enregistrer | E + C | P8 | ✅ 1/1 |
| 30 | Fiche produit : fiche de stock de Lambanyi, sans dates, puis sur une période | E + C | P2 | ✅ 1/1 |
| 31 | Fiche produit, tableau de bord, Stock › Opérations | C | — | ✅ 1/1 |
| 32 | Fiche produit d'un produit en stock repris : bloc « Valorisation (CUMP) » | E + C | P8 | ✅ 4/4 |
| 33 | Annuler un BL livré | C | — | ✅ 1/1 |
| 34 | Stock › Mouvements › Nouveau | C | — | ✅ 2/2 |
| 35 | Stock › Mouvements : filtrer un type, changer de page | C | — | ✅ 1/1 |
| 36 | Désactiver un dépôt qui contient du stock | C | — | ✅ 1/1 |
| 37 | Passer sur GEG Singapour, puis menu Stock | E + C | P8 | ✅ 1/1 |
| 38 | Produits › Nouveau : produit stockable avec conditionnement « 20 L », enregistrer | E + C | P8 | ✅ 1/1 |
| 39 | Créer une prestation (type service) | C | — | ✅ 1/1 |
| 40 | Ouvrir la fiche P1 | C | — | ✅ 1/1 |
| 41 | Ouvrir la fiche P1 | C | — | ✅ 1/1 |
| 42 | Sur GEG Singapour, rechercher « TEST CHANTIER » dans les produits | C | — | ✅ 1/1 |
| 43 | Seuil minimum de P2 à 3 | C | — | ✅ 1/1 |
| 44 | Achats › nouvelle commande de 10 P2 à 200 000 + frais d'approche (prix de revient 250 000) › Ré | E + C | P1 | ✅ 1/1 |
| 45 | Réceptionner de nouveau PO-TEST-CH-2 | C | — | ✅ 1/1 |
| 46 | PO-TEST-CH-3-040722 › Réceptionner 4 à Lambanyi, à 310 000 | E + C | P1 | ✅ 1/1 |
| 47 | PO-TEST-CH-3 › Réceptionner 7 (le reste est de 6) | C | — | ✅ 2/2 |
| 48 | PO-TEST-CH-3 › Réceptionner les 6 restants, à Siguiri | E + C | P1 | ✅ 1/1 |
| 49 | Fiche P2 › Fiche de stock | E + C | P1 | ✅ 1/1 |
| 50 | Fiche P2 | E + C | P1 | ✅ 1/1 |
| 51 | Stock › Documents : imprimer un bon de réception | E + C | P1 | ✅ 1/1 |
| 52 | Devis de 12 P1 au client test, confirmer, transformer en facture, émettre | E + C | P2 | ✅ 1/1 |
| 53 | Facture › « Livrer » : 5 depuis Lambanyi, confirmer le BL | E + C | P2 | ✅ 1/1 |
| 54 | « Livrer » le reste en deux dépôts : 4 depuis Lambanyi + 3 depuis Siguiri, sur le même BL | E + C | P2 | ✅ 1/1 |
| 55 | Tenter de livrer 1 de plus | C | — | ✅ 1/1 |
| 56 | Sur une autre facture, livrer depuis un dépôt qui n'a pas assez de stock | C | — | ✅ 1/1 |
| 57 | Imprimer le BL du test 54 | E + C | P2 | ✅ 1/1 |
| 58 | PO-TEST-CH-4-040722 › Réceptionner 3, emplacement « Livraison directe », sans choisir de ligne  | C | — | ✅ 1/1 |
| 59 | Même réception, avec la ligne de FAC-TEST-CH-D-040722 | E + C | P3 | ✅ 1/1 |
| 60 | FAC-TEST-CH-D › « Livrer » depuis « Livraison directe » : 3 | E + C | P3 | ✅ 1/1 |
| 61 | Nouvelle réception directe de 1 sur cette même ligne de facture | C | — | ✅ 1/1 |
| 62 | Facture de 5 P1, émise, rien livré. A1 : avoir de type « Annulation » | C | — | ✅ 3/3 |
| 63 | Facture de 4 P1 émise, livrée de 1, puis avoir « Annulation » | E + C | P4 | ✅ 1/1 |
| 64 | Avoir « Annulation » sur la facture du test 52, entièrement livrée | C | — | ✅ 2/2 |
| 65 | Imprimer un avoir | E + C | P4 | ✅ 1/1 |
| 66 | Transfert Siguiri → Depot Kankan de 2 P3, expédier, réceptionner 2 | E + C | P6 | ✅ 2/2 |
| 67 | Fiche PRD-00014 › Fiche de stock | E + C | P8 | ✅ 3/3 |
| 68 | Fiche PRD-00014 › Valorisation | E + C | P8 | ✅ 1/1 |
| 69 | Cloche des notifications, après le test 4 | E + C | P2 | ✅ 1/1 |
| 70 | Cloche des notifications | E + C | P8 | ✅ 2/2 |
| 71 | Après le test 60 : « Déposer le signé » sur le BL de livraison directe (photo de téléphone) | E | P3 | — |
| 72 | Comptabilité › Factures fournisseurs › Exporter, et Trésorerie › Exporter | C | — | ✅ 2/2 |
| 73 | Ouvrir directement l'adresse d'une page réservée (Stock › Inventaire › Nouveau) | C | — | ✅ 1/1 |
| 74 | Administration › Utilisateurs | C | — | ✅ 1/1 |
| 75 | Sur GEG Singapour : Stock › tableau de bord, mouvements, documents | E + C | P8 | ✅ 2/2 |


## 4. Les points demandés

### 4.1 Les deux écarts du contrôle de fumée (n° 61 et 63 du contrôle de fumée) — confirmés, sans défaut

| Contrôle | Attendu par le script | Obtenu | Conclusion |
|---|---|---|---|
| Consommation interne supérieure au stock | code 409 | **422** « Stock insuffisant : rien n'est sorti » (produit, dépôt, demandé, disponible) | Refus métier correct ; seul le code technique différait de l'hypothèse du script |
| Commercial qui ouvre un inventaire | code 403 | **409** avec un message de permission | Refus correct ; rien n'est créé |

Les deux refus sont reconfirmés dans la campagne autonome (n° 18 et contrôle d'accès de l'inventaire).

### 4.2 Séquencement des régularisations historiques (révisé le 04/12 : P1 avant la reprise des équipes)

Production analysée en lecture seule, sur tout l'historique (classeur `REGULARISATION_HISTORIQUE_STOCK_PROD_2026-12-04.xlsx`).

**Principe retenu :**
- Les **P1** qui affectent la disponibilité commerciale sont régularisées **le jour J, dans la fenêtre où les saisies sont gelées**, après les contrôles du déploiement et **avant la reprise des équipes**.
- Le retour arrière reste possible :
  - le registre des anomalies historiques et les documents de régularisation sont **conservés** par le retour arrière (aucune donnée métier supprimée) ;
  - ce sont des corrections réelles, qui restent acquises même si le code revient en arrière.

| Moment | Ce qui est fait | Qui | Comment |
|---|---|---|---|
| **Avant J** (sans écriture en production) | Classer chaque ligne P1 dans le classeur :<br>• **C2/C1** (220 lignes facturées non livrées, dont celles des 14 références vendues depuis le 01/11) : marchandise partie avant le dernier inventaire ⇒ **registre** ; partie depuis ⇒ **livraison régularisée** ; non partie ⇒ reste à livrer, ou **avoir d'annulation** ;<br>• **C3** (13 doubles sorties) : quantité réellement partie ;<br>• **C4** (29 BL brouillons) : confirmer ou annuler ;<br>• **C7** (2 prestations avec stock) : sortie justifiée | GEG et les équipes | Dans le classeur. Chaque ligne a sa décision et son validateur. Je prépare les lots d'exécution et les fais tourner « à blanc » sur une copie |
| **Jour J, fenêtre gelée, étape 12** | 1. **Registre** (PROD_15) : les lignes « parties avant l'inventaire » sortent du calcul « facturé non livré », sans mouvement de stock.<br>2. BL brouillons confirmés ou annulés.<br>3. Livraisons régularisées, avoirs d'annulation, corrections des doubles sorties et des prestations. | Claude, lot par lot, sur votre feu vert | Par les fonctions du moteur, jamais par écriture directe. Chaque lot : pièce, motif, validateur |
| **Jour J, avant la réouverture** | Contrôle : plus aucune référence vendue en disponibilité négative non expliquée ; contrôle préalable R0 propre (aucun transfert en route, aucune session ni brouillon de régularisation ouvert) | Claude, puis GEG | Compte rendu. **Les équipes ne reprennent qu'après ce contrôle** |
| **J à go / no-go** | Fenêtre de stabilisation : Kankan sans stock, aucun transfert en transit le soir | — | Partie 4.6 |
| **J+2 à J+15** | **P2**, dont les 52 écarts de réception d'achat et le sens des 171 anciens ajustements | Claude, sur autorisation écrite de GEG | Fonctions du moteur |
| **Ensuite** | **P3**, puis inventaires tournants | Équipes et Admins | Inventaire en session |

**Durée de la fenêtre gelée :**
- environ 30 min de déploiement, plus 1 h à 2 h de régularisation P1 (lots préparés et testés à l'avance) ;
- à placer sur une demi-journée sans activité.

### 4.3 Écarts de réception d'achat et disponibilité commerciale — aucun P1

Production, toutes les commandes d'achat : 71 commandes (67 reçues, 4 annulées, **0 ouverte**). 52 écarts : 51 commandes reçues dont la quantité « reçue » de la ligne est restée à 0 alors que les réceptions sont complètes, et 1 commande annulée qui a une réception.

- La disponibilité commerciale (M4) compte « à recevoir » uniquement sur les commandes **ouvertes** (confirmée, commandée, en transit, partielle), et prend le **maximum** entre la quantité reçue de la ligne et les réceptions réelles.
- Aucune des 52 commandes n'est ouverte, et le maximum neutralise le 0 : **aucun écart ne modifie la disponibilité d'un produit**.
- Ils restent donc **P2** (cohérence de l'historique), comme prévu. Si une commande ouverte présentait ce cas à l'avenir, elle passerait en P1 : le contrôle est inclus dans le script d'extraction.

### 4.4 Stock non valorisé ≠ stock de valeur nulle — vérifié, deux écrans corrigés

- **Données** : la base distinguait déjà les deux cas (coût moyen absent = non valorisé ; 0 = valeur réellement nulle).
- **Défauts trouvés et corrigés** (commit 264eac4, sur la version ciblée et sur la version complète) :
  - fiche produit : la valeur du stock était calculée avec le **prix d'achat du catalogue**. Elle utilise maintenant le coût moyen de la part valorisée. Si rien n'est valorisé, elle affiche « Non valorisé » en orange ; si c'est en partie valorisé, elle affiche « (N non valorisés) » ;
  - pertes : une perte non valorisée comptait pour 0, et une perte réellement à 0 s'affichait « — ». Désormais, une perte non valorisée s'affiche « Non valorisé » et est comptée à part (« + N perte(s) non valorisée(s), non comptée(s) »), et une perte à 0 s'affiche 0.
- **Bloc de valorisation de la fiche produit** : « Non valorisé », ou le coût moyen avec la part « dont valorisée ».
- **Tableau de bord** : il n'affiche aucune valeur, donc rien à corriger.
- Contrôlé dans la campagne autonome (n° 32, pertes).

### 4.5 Permissions — conformes, une seule remarque

- PROD_03 correspond **compte par compte** à la liste validée par Mamadou le 03/12 (onglet « Utilisateurs » de `AUDIT_UTILISATEURS_PERMISSIONS.xlsx`, rôles cibles des décisions Q1 à Q8). Les 11 comptes du contrôle préalable sont toujours dans l'état attendu en production.
- **Une divergence mineure** : un compte créé en production après la liste (`mamadoulamaranad152@…`, Commercial Guinée, dernière connexion 17/11) n'y figure pas. PROD_03 ne le modifie pas ; il garde le profil le plus restreint (Commercial Guinée). **À confirmer par GEG** : garder ce profil, en changer, ou bloquer le compte.
- Un script de retour arrière de PROD_03 a été ajouté (rôles, sociétés et blocages remis à l'état d'avant).

### 4.6 Retour arrière sécurisé (transferts et Kankan)

**Problème** : l'ancienne version ne connaît ni le transit ni les écarts de transfert. Un retour arrière avec un transfert en route perdrait la marchandise « en camion ». De plus, Kankan ne peut pas être supprimé s'il a servi.

**Ce qui est en place** (commit 283d0a2, testé 7/7 dans un scénario complet) :
1. `PROD_RETOUR_00_controle_prealable.sql` (lecture seule) : il liste les transferts en route, dit si Kankan a servi, et compte les documents et les mouvements créés par la nouvelle version.
2. `PROD_16_depot_kankan_ROLLBACK.sql` devient le **premier** script de la chaîne de retour arrière :
   - il **refuse tout**, avant la moindre modification, s'il reste un transfert en route ;
   - il ne supprime Kankan que s'il n'a jamais servi ; sinon il le conserve actif, avec son stock et son historique (l'ancienne version sait l'afficher).
3. Ordre complet du retour arrière : contrôle préalable → PROD_16 → migrations du chantier (150000 à 120000) → PROD_13 → 20261125 / 20261124 → PROD_14 → PROD_03 → migrations des permissions (1107 à 1104) ; et, dans la même fenêtre, retour instantané du code sur Vercel.

**Règles d'exploitation proposées pour la fenêtre de stabilisation** (du jour J jusqu'au go / no-go, J+1 ou J+2) :
- Kankan est créé mais **pas approvisionné** ;
- **aucun transfert laissé en transit le soir** ; contrôle quotidien avec PROD_RETOUR_00 ;
- aucune régularisation historique ;
- après le go / no-go, on ne revient plus en arrière : on corrige en avant.


### 4.7 Dépôts absents des documents remis aux clients et aux fournisseurs

- **BL client** : le dépôt n'est **jamais** chargé ni imprimé (règle du 23/11, vérifiée dans le code). Le libellé du test 57 de la checklist était erroné (« dépôts ») : il est corrigé en « aucun dépôt, aucune valeur ».
- **Défaut trouvé et corrigé (CH-04)** : le **bon de retour client** (signé par le client) imprimait « Dépôt de retour », et le **bon de retour fournisseur** « Dépôt de sortie ». Ces deux mentions sont retirées.
- Les documents internes gardent le dépôt : bon de transfert, PV d'inventaire, bon de sortie interne, PV de rebut, bon de réception.

### 4.8 Avoir « Retour » lié au retour physique (CH-05, corrigé)

**Constat :** l'avoir « Retour » était plafonné au **livré**, et non à ce qui était **réellement revenu**. On pouvait donc avoirer une marchandise jamais rapportée.

**Désormais (migration 20261204160000, avec son retour arrière, appliquée sur Dev) :**
- l'avoir « Retour » reprend **seulement** les quantités des bons de retour client **validés**, non encore avoirées ;
- à l'émission, la base refuse tout dépassement, même pour un avoir préparé avant, avec un message chiffré ;
- l'avoir ne crée **aucun mouvement de stock** : la remise en stock est faite une seule fois, par le bon de retour (D-A).

**Tests :** 181 sur 181 sur les deux bases. Le scénario du test : 3 unités revenues ; avoir de 4 refusé ; avoir de 3 émis sans mouvement ; avoir supplémentaire de 1 refusé.

### 4.9 Relances des justificatifs signés manquants (vérifiées)

Fonction testée sur Dev dans une transaction annulée (aucune trace) :

| Cas | Attendu | Obtenu |
|---|---|---|
| Document créé le jour même | Pas de relance | ✅ |
| J+1, jamais relancé | Relance du responsable et des Admins | ✅ (notification « Bon de livraison BL/… : document signé non joint depuis 1 jour(s) ») |
| Relancé il y a 2 h | Pas de doublon | ✅ |
| Relancé la veille (21 h) | Nouvelle relance quotidienne | ✅ (« … depuis 3 jour(s) ») |
| Second passage le même jour | Rien | ✅ |

- **Planification :** la tâche quotidienne « stock-alertes » (06:00 UTC, soit 06:00 à Conakry) est déclarée dans « vercel.json » de la version ciblée. Elle traite les deux sociétés et envoie aussi les notifications push.
- **Sécurité :** sans le secret, la tâche refuse tout appel (401, vérifié).
- **Sur le site de test :** les tâches planifiées ne s'exécutent pas sur un site d'aperçu Vercel. Elles ne tourneront automatiquement qu'en production.

### 4.10 Prix de revient de l'écran d'achat aligné sur le coût moyen (CH-06, corrigé)

**Constat :** l'écran de la commande d'achat calculait le « prix de revient par produit » avec **tous** les frais, assurance et avance de TVA comprises. Le moteur, lui, exclut ces deux frais du coût moyen (AR-6). Le parcours 1 aurait donc montré deux prix différents.

**Correction :**
- l'écran applique maintenant la même règle que le moteur ;
- il indique le montant d'assurance et d'avance de TVA « payé, mais exclu du prix de revient et du coût moyen ».

## 5. Prochaine étape

Parcours 1, étape 1.1 (création de la commande d'achat avec ses frais), sur le site de test du lot stock, avec le compte Admin. Vous faites les opérations vous-même. Dites-moi ce que vous voyez et ce que vous en pensez : je note vos remarques et nous passons à l’étape suivante.

*Rien n’a été modifié en production. Tous les tests ont tourné sur Dev.*
