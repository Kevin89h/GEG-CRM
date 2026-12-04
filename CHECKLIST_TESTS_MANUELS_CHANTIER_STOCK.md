# Checklist consolidée des tests manuels : chantier stock (version ciblée)

> **04/12/2026 — Organisation de la campagne :** cette liste de 75 points reste le **référentiel**. Elle n'est plus déroulée point par point. Chaque point est rattaché :
> - soit à l'un des **8 parcours métier** faits ensemble ;
> - soit aux **tests autonomes** de Claude (refus, variantes, droits, non-régression).
>
> La correspondance point par point et les résultats sont dans `CAMPAGNE_PARCOURS_METIER_CHANTIER_STOCK.md`, partie 3.

**Version :** v2 du 04/12/2026.
- Remplace la v1 du même jour, qui avait 37 tests.
- Les tests 1 à 37 sont **conservés à l'identique** et gardent leur numéro.
- Les tests 38 à 75 sont ajoutés.

**Durée :** environ 3 h, à faire ensemble, étape par étape.

**Ce que ces tests couvrent :** ce que les 179 tests automatiques ne voient pas :
- l'affichage et les messages ;
- les PDF et les documents signés ;
- les notifications ;
- le parcours réel dans le navigateur.

## Avant de commencer

**Où tester :**
- Sur le site de test de la **version ciblée**, celle qui partira en production : branche `hotfix/stock-prioritaire`.
- Ce site est branché **uniquement sur la base Dev**.
- Le lien d'accès est dans le fichier `LIEN_SITE_TEST_LOT_STOCK_CONFIDENTIEL.txt` (dossier Téléchargements). Il n'est pas recopié ici, car il contient un jeton d'accès.

**Comptes à utiliser :**
- Ce sont les comptes de test de Dev.
- Les mots de passe sont transmis à part : ils ne figurent dans aucun document.

| Code | Compte | Rôle | Sert à |
|---|---|---|---|
| A1 | test-admin@example.com | Admin | Validations, avoirs, réceptions |
| A2 | test-admin-guinee@example.com | Admin (second) | Valider un inventaire compté par A1 ; doublons |
| M | test-manager@example.com | Manager | Transferts, comptages, consommations, livraisons |
| C | test-guinee@example.com | Commercial | Contrôler ce qu'un commercial ne voit pas |

**Données de test préparées sur Dev (GEG Guinée).**
- Elles portent le préfixe « TEST CHANTIER » et le suffixe `040722`.
- État relevé le 04/12.

| Code | Fiche | Stock au départ | Sert aux tests |
|---|---|---|---|
| P1 | PRD-00461 TEST CHANTIER HUILE 15W40 20 L | 20 Lambanyi + 6 Siguiri. Valorisé : CUMP 200 000 GNF, issu d'une réception | 7-11 (transfert), 52-57 (livraisons partielle et multi-dépôts), 62-64 (avoirs) |
| P2 | PRD-00462 TEST CHANTIER GRAISSE EP2 4 L | Aucun | 43-50 (seuil, réceptions, CUMP) |
| P3 | PRD-00463 TEST CHANTIER FILTRE A HUILE | 5 Lambanyi + 4 Siguiri + 1 Kankan. Non valorisé (entrée manuelle) | 1-6 (réservations), 12-25 (inventaire, consommation, retours), 32 (valorisation initiale), 66 (Kankan) |
| P4 | PRD-00464 TEST CHANTIER LUBRIFIANT DIRECT 208 L | Aucun | 58-61 (livraison directe) |

| Élément | Référence | État |
|---|---|---|
| Client | TEST CHANTIER Client 040722 | À utiliser pour tous les devis et factures de test |
| Commande d'achat P2 | PO-TEST-CH-2-040722 | Confirmée : 10 à 250 000 GNF |
| Commande d'achat P2 | PO-TEST-CH-3-040722 | Confirmée : 10 à 310 000 GNF |
| Commande d'achat P4 | PO-TEST-CH-4-040722 | En transit : 3 à 3 000 000 GNF |
| Facture client P4 | FAC-TEST-CH-D-040722 | Émise : 3, à livrer en direct |
| Dépôt | Depot Kankan | Créé sur Dev, actif. 1 P3 reçu par le transfert de contrôle BT/2026/00001 |
| Anciens ajustements | PRD-00014 GEG COMPRESSOR PAO ISO VG46 | 6 ajustements sans sens enregistré (test 67) |

Les tests se suivent sur les mêmes fiches. C'est pourquoi les quantités attendues sont indiquées en écart (« −4 », « +3 »).

**Notation :**
- Noter « OK » ou « KO ».
- En cas de KO, joindre une capture d'écran.
- Les statuts ne changent que sur retour de GEG.

## A. Réservations et doublons (AR-1, AR-11)

| # | Compte | Étapes | Résultat attendu | OK / KO |
|---|---|---|---|---|
| 1 | M | Devis de 5 unités d'un produit qui en a 10 disponibles, puis « Confirmer » | Confirmé. Sur la fiche produit, 5 réservés | |
| 2 | M | Second devis du même produit pour plus que la disponibilité restante, puis « Confirmer » | Refusé avec un message précis : produit, disponible, demandé | |
| 3 | M | Nouveau devis pour le **même client et le même produit**, puis « Confirmer » | Fenêtre « Doublon possible » avec le devis semblable et le critère « même client et même produit à moins de 5 jours » | |
| 4 | M | Dans cette fenêtre, « Demander la validation d'un Admin » | Message de confirmation ; A1 et A2 reçoivent une notification | |
| 5 | A1 | Ouvrir le devis, « Confirmer », saisir un motif, puis « Ce n'est pas un doublon : continuer » | Devis confirmé | |
| 6 | M | Transformer le devis du test 1 en facture, puis l'émettre | Aucune alerte de doublon ; la réservation n'est pas comptée deux fois | |

## B. Transferts (AR-2)

| # | Compte | Étapes | Résultat attendu | OK / KO |
|---|---|---|---|---|
| 7 | M | Stock › Opérations › Transferts › Nouveau : Lambanyi → Siguiri, 4 unités, enregistrer, puis « Expédier » | Statut « En transit ». Lambanyi −4 ; Siguiri inchangé | |
| 8 | M | Ouvrir le transfert, « Reçu maintenant » = 3, motif « 1 carton abîmé », puis « Réceptionner et clôturer (écart) » | Statut « Écart à valider ». Siguiri +3 | |
| 9 | M | Tenter de valider l'écart | Pas de bouton (réservé aux Admins) | |
| 10 | A1 | Saisir une justification, puis « Valider l'écart » | Statut « Clôturé (écart validé) » | |
| 11 | A1 | Stock › Documents : imprimer le bon de transfert | PDF avec départ, arrivée, quantités prévue, expédiée et reçue, motif d'écart, 3 zones de signature, **aucune valeur** | |

## C. Inventaire (AR-3)

| # | Compte | Étapes | Résultat attendu | OK / KO |
|---|---|---|---|---|
| 12 | A1 | Stock › Inventaire : ouvrir un inventaire **partiel** de Lambanyi sur 2 produits | Session ouverte ; **le stock du CRM n'est pas affiché** | |
| 13 | A1 | Saisir des quantités, dont un écart, puis « Soumettre le comptage » | Statut « À valider » ; le stock du CRM et l'écart s'affichent | |
| 14 | A1 | Tenter de valider | Refusé : la personne qui a compté ne peut pas valider | |
| 15 | A2 | Ouvrir la session et tenter de valider sans justifier l'écart | Bouton inactif ; la justification est demandée | |
| 16 | A2 | Justifier, puis « Valider et ajuster le stock » | Validé ; stock ajusté ; PV au registre des documents ; PDF du PV correct | |

## D. Consommation interne, retours, rebut (AR-4, AR-5, D-A)

| # | Compte | Étapes | Résultat attendu | OK / KO |
|---|---|---|---|---|
| 17 | M | Opérations › Consommation interne : 2 unités pour un véhicule, puis « Valider » | Bon BSI numéroté ; stock −2 | |
| 18 | M | Consommation supérieure au stock du dépôt | Refusée : produit, dépôt, demandé, disponible | |
| 19 | M | Livrer la facture du test 6, puis Opérations › Retours clients › Nouveau : saisir son numéro, « Rechercher » | Les lignes livrées apparaissent avec leur BL et la quantité maximale | |
| 20 | M | Retourner 1 en bon état et 1 endommagé, choisir le dépôt, enregistrer ; tenter de valider | Brouillon créé ; pas de bouton « Valider » pour un Manager | |
| 21 | A1 | Valider le retour | Bon état : remis en stock. Endommagé : isolé, non vendable. **Aucun avoir créé** | |
| 22 | A1 | Sur la facture, créer un avoir de type « Retour » | Il reprend exactement les quantités revenues (bons de retour validés), aucun mouvement de stock ; au-delà : refusé | |
| 23 | A1 | Avoir de type « Commercial » | Émis ; aucun mouvement de stock | |
| 24 | M | Opérations › Retours fournisseurs : à partir d'une commande reçue, retourner une quantité ; A1 valide ; puis « Avoir reçu » avec une référence | Bon BRF ; stock diminué ; suivi de l'avoir enregistré | |
| 25 | M puis A1 | Opérations › Mise au rebut avec justification ; A1 valide | PV de rebut ; sortie définitive | |

## E. Documents signés, seuils, fiche produit, confidentialité (AR-12 à AR-16, STK-11)

| # | Compte | Étapes | Résultat attendu | OK / KO |
|---|---|---|---|---|
| 26 | M | Stock › Documents : « Déposer le signé » sur un BL (PDF ou photo) | Document « Clôturé » ; le fichier s'ouvre par un lien temporaire | |
| 27 | M | Déposer un fichier de plus de 15 Mo, ou un format non accepté | Refusé avec un message clair | |
| 28 | M | Tableau de bord du stock | Bandeau « références sous le seuil minimum » ; la liste s'ouvre | |
| 29 | M | Fiche produit : seuil à 5, enregistrer | Le produit sort de la liste des alertes s'il a plus de 5 en stock | |
| 30 | M | Fiche produit : fiche de stock de Lambanyi, sans dates, puis sur une période | Solde progressif ; ligne de report d'ouverture sur une période ; pièce d'origine sur chaque ligne | |
| 31 | C | Fiche produit, tableau de bord, Stock › Opérations | Quantités visibles ; **aucune valeur ni CUMP** ; pas de boutons de création ni de validation | |
| 32 | A1 | Fiche produit d'un produit en stock repris : bloc « Valorisation (CUMP) » | « Non valorisé » ; formulaire de valorisation initiale avec justification obligatoire | |

## F. Garde-fous et autres sociétés (S-xx, D-C)

| # | Compte | Étapes | Résultat attendu | OK / KO |
|---|---|---|---|---|
| 33 | A1 | Annuler un BL livré | Refusé | |
| 34 | A1 | Stock › Mouvements › Nouveau | Seulement « Entrée » et « Sortie », plus des liens vers transferts, inventaire, rebut et consommation | |
| 35 | A1 | Stock › Mouvements : filtrer un type, changer de page | Total réel affiché ; pages « plus récents / plus anciens » | |
| 36 | A1 | Désactiver un dépôt qui contient du stock | Refusé | |
| 37 | A1 | Passer sur GEG Singapour, puis menu Stock | Le tableau de bord du stock de Singapour s'ouvre (et non le catalogue) | |

## G. Catalogue (dans le périmètre du lot stock)

| # | Compte | Étapes | Résultat attendu | OK / KO |
|---|---|---|---|---|
| 38 | A1 | Produits › Nouveau : produit stockable avec conditionnement « 20 L », enregistrer | Fiche créée avec un code PRD ; elle apparaît dans Stock › Produits | |
| 39 | A1 | Créer une prestation (type service) | Absente des listes de stock et du tableau de bord du stock | |
| 40 | C | Ouvrir la fiche P1 | Prix d'achat, SKU et notes internes **masqués** ; pas de bouton Modifier ni Supprimer | |
| 41 | M | Ouvrir la fiche P1 | Prix de vente visible. Prix d'achat visible ou masqué selon la permission « produits.prix_achat » du rôle | |
| 42 | A1 | Sur GEG Singapour, rechercher « TEST CHANTIER » dans les produits | Aucun résultat : les fiches de Guinée n'apparaissent pas | |
| 43 | A1 | Seuil minimum de P2 à 3 | Enregistré ; P2 apparaît dans les alertes (stock 0 < 3) | |

## H. Réceptions d'achat et CUMP sur réceptions successives

| # | Compte | Étapes | Résultat attendu | OK / KO |
|---|---|---|---|---|
| 44 | A1 | Achats › nouvelle commande de 10 P2 à 200 000 + frais d'approche (prix de revient 250 000) › Réceptionner : 10, à Lambanyi | **Réception complète** : bon BR numéroté, commande « Reçue ». P2 Lambanyi +10. CUMP **250 000** | |
| 45 | A1 | Réceptionner de nouveau PO-TEST-CH-2 | Impossible : plus rien à recevoir | |
| 46 | A1 | PO-TEST-CH-3-040722 › Réceptionner **4** à Lambanyi, à 310 000 | **Réception partielle** : commande « Partielle », reste 6. P2 Lambanyi +4. CUMP **267 142,86** (3 740 000 / 14) | |
| 47 | A1 | PO-TEST-CH-3 › Réceptionner **7** (le reste est de 6) | **Réception excessive refusée** : « Quantité supérieure au reste à recevoir… (commandé 10, déjà reçu 4, reste 6, saisi 7). Rien n'a été enregistré. » Stock inchangé | |
| 48 | A1 | PO-TEST-CH-3 › Réceptionner les **6** restants, à Siguiri | Commande « Reçue ». P2 : 14 Lambanyi + 6 Siguiri. CUMP **280 000** (5 600 000 / 20) | |
| 49 | A1 | Fiche P2 › Fiche de stock | 3 entrées, chacune avec son BR. Solde 20. Valorisation 20 × 280 000 | |
| 50 | C | Fiche P2 | Quantités visibles ; **aucun CUMP ni aucune valeur** | |
| 51 | A1 | Stock › Documents : imprimer un bon de réception | PDF avec fournisseur, commande, quantités, dépôt, zones de signature | |

*Les CUMP ci-dessus supposent qu'aucun frais d'approche n'est saisi sur ces commandes.*

## I. Livraisons : partielle, multi-dépôts, directe

| # | Compte | Étapes | Résultat attendu | OK / KO |
|---|---|---|---|---|
| 52 | M | Devis de 12 P1 au client test, confirmer, transformer en facture, émettre | Facture émise ; 12 réservés sur P1 | |
| 53 | M | Facture › « Livrer » : **5** depuis Lambanyi, confirmer le BL | **Livraison partielle** : BL numéroté ; P1 Lambanyi −5 ; reste à livrer 7 ; facture partiellement livrée | |
| 54 | M | « Livrer » le reste en **deux dépôts** : 4 depuis Lambanyi + 3 depuis Siguiri, sur le même BL | **Multi-dépôts** : un seul BL, deux lignes de dépôt ; Lambanyi −4, Siguiri −3 ; reste 0 | |
| 55 | M | Tenter de livrer 1 de plus | Refusé : rien à livrer | |
| 56 | M | Sur une autre facture, livrer depuis un dépôt qui n'a pas assez de stock | Refusé avec un message précis (produit, dépôt, disponible, demandé). Rien n'est sorti | |
| 57 | M | Imprimer le BL du test 54 | PDF avec quantités et zones de signature ; **aucune valeur, aucun dépôt** (information interne) | |
| 58 | A1 | PO-TEST-CH-4-040722 › Réceptionner 3, emplacement « **Livraison directe** », **sans** choisir de ligne de facture | Refusé : « indiquez la ligne de facture du client » | |
| 59 | A1 | Même réception, avec la ligne de FAC-TEST-CH-D-040722 | Réception enregistrée ; **aucun stock** ajouté à Lambanyi, Siguiri ou Kankan | |
| 60 | M | FAC-TEST-CH-D › « Livrer » depuis « Livraison directe » : 3 | **Livraison directe** : BL confirmé ; facture livrée ; stocks physiques inchangés | |
| 61 | A1 | Nouvelle réception directe de 1 sur cette même ligne de facture | Refusé : plus que le reste à livrer | |

## J. Avoirs d'annulation

| # | Compte | Étapes | Résultat attendu | OK / KO |
|---|---|---|---|---|
| 62 | M puis A1 | Facture de 5 P1, émise, rien livré. A1 : avoir de type « **Annulation** » | Avoir émis sur le **reste à livrer** (5). La réservation de P1 est libérée. **Aucun mouvement de stock** | |
| 63 | A1 | Facture de 4 P1 émise, livrée de 1, puis avoir « Annulation » | Avoir de 3 seulement (le reste) ; le livré n'est pas repris | |
| 64 | A1 | Avoir « Annulation » sur la facture du test 52, entièrement livrée | Refusé : « Rien à annuler : toute la marchandise de cette facture a été livrée. » | |
| 65 | A1 | Imprimer un avoir | PDF avec un numéro AVR et la référence de la facture d'origine | |

## K. Dépôt de Kankan et anciens ajustements

| # | Compte | Étapes | Résultat attendu | OK / KO |
|---|---|---|---|---|
| 66 | M | Transfert Siguiri → **Depot Kankan** de 2 P3, expédier, réceptionner 2 | Clôturé ; P3 Kankan +2. Kankan proposé dans les listes de dépôts | |
| 67 | A1 | Fiche PRD-00014 › Fiche de stock | Colonne « **Sens inconnu** » avec 6 lignes. Avertissement « ancien(s) ajustement(s) sans sens enregistré… non comptés dans le solde ». **Ni entrée, ni sortie** | |
| 68 | A1 | Fiche PRD-00014 › Valorisation | CUMP inchangé par ces ajustements | |

## L. Notifications, signatures, exports, permissions, séparation des sociétés

| # | Compte | Étapes | Résultat attendu | OK / KO |
|---|---|---|---|---|
| 69 | A1 | Cloche des notifications, après le test 4 | Notification de demande de validation du doublon, avec un lien vers le devis | |
| 70 | A1 | Cloche des notifications | Notification « référence(s) sous le seuil minimum » (alerte quotidienne, déjà vérifiée sur Dev : 33 références) | |
| 71 | M | Après le test 60 : « Déposer le signé » sur le BL de livraison directe (photo de téléphone) | Accepté ; document « Clôturé » ; le lien temporaire s'ouvre | |
| 72 | A1 | Comptabilité › Factures fournisseurs › Exporter, et Trésorerie › Exporter | Fichiers téléchargés comme avant (non-régression). *La version ciblée n'ajoute aucun export de stock.* | |
| 73 | C | Ouvrir directement l'adresse d'une page réservée (Stock › Inventaire › Nouveau) | Accès refusé, ou retour à l'accueil | |
| 74 | M | Administration › Utilisateurs | Inaccessible (réservé aux administrateurs) | |
| 75 | A1 | Sur GEG Singapour : Stock › tableau de bord, mouvements, documents | Seuls les dépôts et les documents de Singapour apparaissent ; aucune donnée de Guinée | |

## Matrice de couverture

Ce tableau répond au point 4 : vérifier que les tests couvrent aussi les notifications réelles, les signatures, les PDF, les exports, les permissions et la séparation des sociétés.

**Les trois niveaux de test :**
- **Auto** : les 179 tests automatiques, sur la structure de production et sur la structure de Dev.
- **Fumée** : le contrôle du 04/12 sur la version ciblée compilée, branchée sur Dev, avec les vrais comptes. 61 contrôles sur 63 sont OK ; les 2 restants sont des refus valides, renvoyés avec un autre code HTTP que prévu.
- **Manuel** : les tests de cette checklist.

| Domaine | Auto | Fumée | Manuel |
|---|---|---|---|
| Moteur de stock (entrées, sorties, transferts, inventaire, CUMP) | 53 + 72 tests | Transfert vers Kankan, stock négatif refusé | 7-25, 44-49, 52-61, 66 |
| Réceptions complète, partielle, excessive ; CUMP successifs | Oui (moteur) | — | 44-49 |
| Livraisons directe, partielle, multi-dépôts | Oui (moteur) | — | 52-61 |
| Avoirs (commercial, retour, annulation) | Oui (opérations) | — | 22-23, 62-65 |
| Anciens ajustements de sens inconnu (D-B) | 3 tests | — | 67-68 |
| **Notifications réelles** | Alertes : 38 tests | Tâche quotidienne exécutée sur Dev : notification réelle « 33 référence(s) sous le seuil », 6 envois push | 4, 69, 70 |
| **Signatures et dépôt du signé** | — | — | 26, 27, 71 |
| **PDF** | — | PDF du bon de transfert : 200 | 11, 16, 25, 51, 57, 65 |
| **Exports** | — | — | 72. Pas d'export de stock dans le lot ; non-régression des exports existants |
| **Permissions** (rôles A, M, C ; AR-16) | Refus testés | 14 écrans × 3 rôles ; valeurs masquées pour C ; Commercial refusé à l'inventaire | 9, 14, 20, 31, 40-41, 50, 73-74 |
| **Séparation des sociétés** | — | Tableau de bord de Singapour : 200 ; un produit de Guinée est introuvable depuis Singapour | 37, 42, 75 |
| Retour arrière de la base | 13 tests + chaîne complète | — | — |

**Critère de passage :**
- Tout ce qui touche le stock, un document client ou une opération courante doit être OK.
- Le reste va au registre des anomalies.
- Aucun déploiement en production n'a lieu sans l'autorisation finale explicite de GEG.
