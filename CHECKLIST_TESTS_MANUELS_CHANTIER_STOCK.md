# Checklist des tests manuels : chantier stock (livrable 4)

04/12/2026. **Environ 1 h 30.** Ces tests couvrent ce que les 176 tests automatiques ne voient pas : l'affichage, les messages, les PDF, le dépôt de fichiers et le parcours réel.

## Avant de commencer

**Où tester :** le site de test `tests-coline`, branché sur Dev, **une fois l'étape 1 du plan de déploiement faite** (migrations sur Dev et nouveau code publiés ensemble).

**Comptes à utiliser :**

| Compte | Rôle | Sert à |
|---|---|---|
| A1 | Admin | Validations |
| A2 | Admin (un second) | Validation d'un inventaire compté par A1, doublons |
| M | Manager | Transferts, comptages, consommations |
| C | Commercial | Contrôle de ce qu'un commercial ne voit pas |

**Données :**
- des produits de test avec du stock à Lambanyi et à Siguiri, préparés sur Dev à l'étape 1 ;
- un client de test.

Le détail sera ajouté ici à ce moment-là.

**Notation :** « OK » ou « KO » ; en cas de KO, une capture d'écran.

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
| 22 | A1 | Sur la facture, créer un avoir de type « Retour » au-delà du livré | Refusé | |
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

**Critère de passage :** tout ce qui touche le stock, un document client ou une opération courante est OK. Le reste va au registre des anomalies.
