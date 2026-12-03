# Tableau de référence du chantier stock

**Document de référence unique jusqu'à la clôture du chantier.** Version 4 du 04/12/2026.
- **Version 4 :** développements terminés sur la branche de travail, 176 tests automatiques, plan de déploiement, retour arrière, points bloquants résiduels et anomalies (parties 10 à 15).
- **Version 3 :** les 19 arbitrages sont validés et le périmètre fonctionnel est arrêté (partie 0). Les anciennes recommandations devenues obsolètes sont retirées ou signalées.
- **Versions 1 et 2 :** état des lieux, correspondance avec les sources (partie 8), décision D-A.

Il remplace, pour le suivi du stock, les tableaux des comptes rendus précédents. Ceux-ci restent les sources détaillées. **Il fait foi en cas de divergence.**

**Développement autorisé sur Dev, sans nouveau cycle d'audit.** Aucun déploiement en production sans votre autorisation finale explicite. Aucune modification, suppression ou régularisation de données historiques de production sans validation.

| Où en est le code | Version | Contenu |
|---|---|---|
| Production (crm.gegoil.com) | `main` @ `80283e6` | Correctif ciblé R4 + ANO-001 (18/11) et conditions du devis REG-09 (26/11). **Aucun moteur de stock** |
| Ancien lot stock ciblé | `hotfix/stock-prioritaire` @ `a493771` | A1–A7, M1–M6, D1–D8, R1, registre historique. 15/15 le 26/11. **Remplacé** par la branche de travail ci-dessous, puisque le chantier reprend les permissions de Dev (AR-9) |
| **Branche de travail du chantier** | `chantier-stock` @ `a3fb1a2`, issue de `tests-coline` + `main` | Tous les travaux de Dev conservés, plus les développements de la partie 0, **terminés** (partie 10). C'est elle qui sera proposée au déploiement. Non publiée |
| Dev (tous les autres travaux, conservés) | `tests-coline` @ `3363f4f` | Comptabilité, trésorerie, devises, paiements, permissions fines, numérotation N1, etc. |

Légende : ✅ fait · 🟡 partiel · ❌ à faire · **S-xx** lacune trouvée dans le code (partie 2) · **REG-xx** anomalie reportée au registre.

---

## 0. Périmètre validé le 03/12/2026 (19 arbitrages)

**Principes impératifs :**
- jamais de stock physique négatif, même par dérogation d'un Super admin ;
- intégrité garantie en cas de validations simultanées ;
- contrôles côté serveur **et** base de données, pas seulement à l'écran ;
- réutilisation des composants, permissions et modèles documentaires existants ;
- aucune régression dans les autres modules, et tous les développements de Dev préservés ;
- en cas de divergence entre le cahier des charges et le comptable, c'est sa **dernière position documentée** qui s'applique, sauf arbitrage contraire ci-dessous.

| N° | Sujet | Décision validée | Remplace |
|---|---|---|---|
| **D-A** | Avoirs | Trois situations distinctes, décrites en partie 6 : avoir commercial, annulation de marchandises non livrées, retour physique. Contrôle des quantités cumulées : pas de double retour, pas de double annulation, pas de retour supérieur au livré | — |
| **D-B** | Régularisation historique | **Exhaustive**, pas seulement les 14 P1. Toutes les références, factures, sociétés, dépôts, BL, mouvements, inventaires, réceptions, doublons, unités. Distinguer les livraisons déjà absorbées par les inventaires de ce qui reste réellement à livrer. **Une facture payée ne prouve pas une livraison.** Aucun BL, mouvement ou ajustement fictif. Tableaux préremplis, décisions des équipes, exécution après validation. Fiabilité démontrée avant la mise en service. Priorité aux blocages commerciaux | Recommandation « P1 seulement avant le déploiement » |
| **D-C** | Multisociété | Toutes les fonctions de stock pour chaque société, indépendamment, sur la société active. Rien de Guinée en dur. Permissions par société, indicateurs filtrés, devises dynamiques. Transferts entre sociétés hors périmètre | S-12 et S-13 « selon D-C » : **ils sont dans le périmètre** |
| **AR-1** | Disponibilité et réservations | M4 conservé (facturer avant réception si stock + achats confirmés le permettent). **Réservation à l'acceptation du devis ou à la confirmation de la commande** ; ni brouillon ni envoyé ne réserve. Distinguer physique, réservé, disponible immédiat, achats à recevoir, transit interne et disponibilité commerciale. Acceptation refusée au-delà de la disponibilité commerciale, de façon atomique. La facture reprend la réservation sans double compte ; la livraison la consomme ; l'annulation la libère. Aucune livraison sans stock dans le dépôt choisi | « Pas de réservation au devis » |
| **AR-2** | Transferts | En deux étapes : départ (le stock d'origine baisse, la marchandise passe « en transit »), puis réception (le destinataire augmente). Réceptions partielles, écarts signalés et validés par un Admin ou Super admin. Bon de transfert, traçabilité complète. Pas de transfert entre sociétés | Transfert instantané |
| **AR-3** | Inventaires | Mensuel obligatoire par dépôt, intermédiaires possibles. Session, comptage **à l'aveugle**, écarts, recomptage et justification. **Validation par un Admin ou Super admin distinct de la personne qui a saisi**, puis ajustement, puis PV. Permissions de Dev | Validation en une étape par la même personne |
| **AR-4** | Consommation interne | Processus dédié : produit, quantité, dépôt, motif, bénéficiaire (véhicule, équipement ou service), responsable. À la validation, sortie de stock et bon de sortie interne, valorisé au CUMP (AR-6). Écritures comptables plus tard | Sortie manuelle avec note libre |
| **AR-5** | Retours et rebut | **Retour client :** lié à la facture et au BL, plafonné au livré, motif et état, validation Admin ou Super admin. Remise en stock disponible si bon état, **isolement** si endommagé. Bon de retour ; lien à l'avoir éventuel, sans avoir automatique. **Retour fournisseur :** lié à la réception, plafonné, dépôt et motif, validation Admin ou Super admin, sortie au départ effectif, bon de retour fournisseur, avoir fournisseur attendu suivi. **Rebut :** motif et justificatifs, validation Admin ou Super admin, sortie définitive, PV de mise au rebut | — |
| **AR-6** | CUMP | **CUMP par produit et par société, dès maintenant** : recalcul à chaque entrée ; coût de chaque réception conservé, avec sa devise et son taux ; frais d'approche intégrés selon les règles comptables, **assurance exclue** (position du comptable). Coûts provisoires et définitifs. Sorties valorisées au CUMP. Valeurs historiques conservées, corrections tracées, valorisation à une date donnée. Valeurs initiales justifiées et validées. Aucun coût historique inventé, aucun recalcul arbitraire du passé. Écritures : chantier distinct | « Coût à chaque entrée seulement » |
| **AR-7** | Jaugeage des cuves | **Exclu.** GEG fait du négoce de carburant, sans cuve de stockage | — |
| **AR-8** | Lots et péremption | **Reporté** (registre des développements futurs, partie 9) | — |
| **AR-9** | Permissions | **Système de permissions personnalisables de Dev**, sans système temporaire. Droits par défaut dans le tableau ci-dessous ; personnalisables par société, sans contourner les validations réservées aux Admins. Restrictions conservées : gestion des utilisateurs, élévation, propres permissions, séparation des sociétés. **Liste nominative des utilisateurs, rôles et permissions validée par Mamadou (clôturé le 03/12)** ; elle sera appliquée en production avec le déploiement, sur votre autorisation. Aucun compte de production modifié arbitrairement | Décision du 25/11 (« tout utilisateur de la société ») |
| **AR-10** | Hors catalogue | **R1 sans exception**, même avec accord du DG ou d'un Super admin. Descriptions et commentaires possibles | — |
| **AR-11** | Doublons commerciaux | **Système commun, deux critères :** même client et même produit à moins de 5 jours (Kevin) ; même client, même montant et même date (comptable). Contrôle à la validation des devis et à l'émission des factures. Documents similaires affichés ; **seconde validation par un Admin ou Super admin** ; alerte et validation tracées. La transformation d'un devis en sa propre facture ne déclenche pas d'alerte | — |
| **AR-12** | BL signé | La sortie physique (et le stock) est validée sans attendre. Le **BL signé** (PDF, scan ou photo) est **obligatoire pour clôturer la livraison**, sans dérogation, et n'entraîne aucun mouvement. Ajout tracé (qui, quand). À J+1 sans justificatif, notification au responsable, aux Admins de la société et aux Super admins, puis **rappel quotidien**. Tableau de suivi filtrable | « Pièce jointe facultative » |
| **AR-13** | Emballages consignés | **Clôturé le 03/12 : GEG ne pratique pas la consigne d'emballages** (confirmé par Mamadou). Aucun développement | « Reporter et clarifier » |
| **AR-14** | Seuil minimum | **Intégré.** Seuil par défaut de 20 unités de la fiche, par référence stockable et par société, modifiable par Manager, Admin et Super admin. Alerte quand le stock physique atteint ou passe sous le seuil (affichage physique, réservé, disponible, achats en cours). Notification aux Managers et Admins de la société ; désactivable par fiche. Prestations, remises et négoce sans stockage exclus. Aucune commande automatique | « Reporter » |
| **AR-15** | Documents | **Système documentaire commun pour 9 documents** : bon de commande fournisseur et BL (modèles existants), bon de réception (un par réception partielle), bon de transfert, PV d'inventaire, bon de sortie interne, bon de retour client, bon de retour fournisseur, PV de mise au rebut. Brouillon sans effet → validation → numéro officiel par société et type → impression → justificatif signé → clôture → archivage. Justificatif signé obligatoire pour tous sauf le bon de commande, avec les alertes J+1 et rappels d'AR-12. Dépôts sur les documents internes uniquement. Aucun document validé modifiable ni supprimable. Charte GEG existante, sans refonte | — |
| **AR-16** | Confidentialité de la valeur | Les commerciaux voient les quantités (physique, par dépôt, réservé, disponible, en achat), **jamais la valeur ni le CUMP**. Managers, Admins et Super admins y ont accès. Correction de Dev reprise, appliquée **aux API et aux exports** | — |
| **AR-17** | Dépôts | Kankan existe : **vérifier sa configuration en base avant toute création**. Tous les dépôts actifs de chaque société ; ajout sans développement. Pas de désactivation d'un dépôt qui a du stock. Choix manuel, jamais de répartition automatique. Aucun dépôt sur les documents clients, aucun nom de dépôt en dur | — |
| S-01 à S-16 | Lacunes | **Toutes traitées** à la lumière des décisions (partie 2). Il n'existe pas de S-10. **STK-11** (fiche de stock par article, dépôt et période, avec solde progressif) est ajoutée | « S-12/S-13 selon D-C » |

### Droits par défaut (AR-9)

| Action | Commercial | Manager | Admin | Super admin |
|---|---|---|---|---|
| Consulter les quantités | Oui | Oui | Oui | Oui |
| Créer ou modifier une fiche produit | Non | Oui | Oui | Oui |
| Réceptionner des marchandises | Non | Oui | Oui | Oui |
| Effectuer une livraison | Oui | Oui | Oui | Oui |
| Effectuer un transfert | Non | Oui | Oui | Oui |
| Effectuer un mouvement manuel | Non | Oui | Oui | Oui |
| Saisir un inventaire | Non | Oui | Oui | Oui |
| Valider un inventaire | Non | Non | Oui | Oui |
| Valider un retour ou une mise au rebut | Non | Non | Oui | Oui |
| Voir la valeur du stock et le CUMP (AR-16) | Non | Oui | Oui | Oui |
| Valider une alerte de doublon (AR-11) ou un écart de transfert (AR-2) | Non | Non | Oui | Oui |

**Point ouvert non bloquant :** configuration effective de Kankan (à vérifier en base).

**Points clôturés le 03/12, sur confirmation de Mamadou :**
- liste nominative des utilisateurs, rôles et permissions validée (AR-9) ;
- pas de consigne d'emballages chez GEG (AR-13).

---

## 1. Tableau consolidé par fonctionnalité

| # | Fonctionnalité | Déjà corrigé (lot) | Déjà testé | Reste à corriger | Reste à tester | Dépendances | Historique à traiter | Bloquant avant déploiement ? |
|---|---|---|---|---|---|---|---|---|
| 1 | **Catalogue** : codes, marques, conditionnements, unités, doublons, types (marchandise, prestation, transport, remise) | ✅ A4/M5 liste fermée de conditionnements, « Autre » validé par un Manager, une fiche = une unité. ✅ A6 anti-doublon serveur. ✅ M6 type « Remise ». ✅ Services jamais stockés. ✅ PROD_13 : 8 reclassements, PRD-00032 fiche unique « Frais de transport » | ✅ Tests manuels 1–3. ✅ Suite automatique (21 tests fiches). ✅ Décisions 24/11 : 14/14 | REG-01/02 (libellés, sans effet sur les blocages) | — | Chantier catalogue complet (lignes « commentaire ») au déploiement général | 362 fiches sans conditionnement ; doublons possibles ; 15 lignes de devis dans une autre unité ; stock de PRD-00032/00074 à expliquer ; 80 Diesel sur une fiche 5 L désactivée | Non |
| 2 | **Devis et commandes clients** | ✅ Unité de la fiche imposée, stock par dépôt affiché. ✅ R1 : plus de ligne libre vendue ; les 51 anciennes se rattachent, prix conservé. ✅ « Ajouter une ligne » par la fiche (a493771). ✅ Livraison depuis le devis par le moteur | ✅ Tests 4, 14, 15 | ❌ **S-02** devis livré puis facturé = double sortie. ❌ S-15 statut « livraison partielle » inconnu de l'écran (ANO-002) ; annulation groupée en panne | Parcours devis → BL → facture → « Livrer » | — | 51 lignes libres sur 13 devis (onglet 4 du classeur des priorités) | **Oui : S-02** |
| 3 | **Commandes d'achat et marchandises en transit** | ✅ M4 compte l'« acheté non réceptionné » des commandes confirmées et en transit | ✅ Tests 6–7 | ❌ **S-04** annulation après réception, statut « reçu » posé à la main, lignes modifiables après réception | Annulations et statuts | Permissions fines (Dev) pour « réceptionner » | `qty_received` des anciennes commandes peu fiable (sans effet sur le stock) | Non, mais S-04 à corriger avec le lot |
| 4 | **Réceptions partielles et complètes** | ✅ Moteur atomique, dépôt obligatoire, plafond au reste à recevoir, services reçus sans stock (T-01) | ✅ Test 7 (partielle). ✅ Réceptions simultanées : une seule passe | — | Réception complète, sur-réception refusée, réception d'un service (prévus dans la checklist générale, non joués) | Numérotation N1 (numéros BR par comptage dans le lot : S-14) | 1 entrée de 100 ATF sans dépôt (30/06) | Non |
| 5 | **Facturation et contrôle de disponibilité (M4)** | ✅ Stock + acheté non reçu − facturé non livré ≥ quantité. ✅ Factures créées en brouillon puis émises. ✅ Registre des anomalies historiques | ✅ Tests 5–6. ✅ M4 3/3, registre 14/14 | ❌ **S-05** contournements de M4 (création « payée », paiement sur brouillon ou annulée, annulée → émise). ❌ **S-03** annulation ou retour en brouillon d'une facture livrée. ❌ **S-06** lignes modifiables après émission | Tentatives de contournement | Validation des lignes du registre (PROD_15) | **69 produits bloqués à l'émission** (14 en P1) ; 172 lignes sur 75 factures à confirmer ; 6 factures brouillons | **Oui** : décision sur l'arriéré M4 (point en attente depuis le 26/11) |
| 6 | **Bons de livraison, livraisons partielles et complètes** | ✅ État de livraison par facture et par ligne, « Livrer », « Factures à livrer ». ✅ Confirmation unique verrouillée. ✅ Dépôt obligatoire, jamais présélectionné. ✅ Plus de dérogation ni de stock négatif. ✅ Aucun dépôt sur le PDF client | ✅ Tests 8–12. ✅ 16 tests automatiques (partielles, multi-dépôts, doubles clics) | ❌ **S-01** annuler un BL **livré** fait ressortir le stock. ❌ **S-07** rattacher une ligne de BL à une fiche différente de la facture. REG-04 (ligne répartie imprimée deux fois) | Annulations de BL ; double clic sur « Confirmer » à l'écran | — | 28 BL brouillons (dont doublons) ; BL/2026/00026 livré sans sortie (D-17) | **Oui : S-01** |
| 7 | **Livraison directe (négoce)** | ✅ Emplacement « Livraison directe » hors stock, alimenté par une réception liée à la ligne de facture du client | ✅ Test 13. ✅ M3 9/9 | — | Retour de l'emplacement à 0 après plusieurs livraisons | — | ~40 produits de négoce vendus sans jamais être en stock : traitement du passé non décidé | Non |
| 8 | **Dépôts, transferts, répartition manuelle** | ✅ Stock par dépôt partout, choix manuel, « Répartir ». ✅ Transferts par le moteur (un seul mouvement, refus si stock insuffisant) | ✅ Tests 9–10 (répartition) | ❌ **S-11** un dépôt contenant du stock peut être désactivé (stock invisible mais compté) | **Transfert** (aucun test documenté) | Droits par dépôt (reportés, décision Q2) | — | Non, mais S-11 à corriger avec le lot |
| 9 | **Entrées et sorties manuelles** | ✅ Moteur : contrôle avant écriture, société active, auteur = l'utilisateur connecté | ✅ 3 sorties simultanées : une seule passe | ❌ **S-09** écriture directe possible dans les tables de stock depuis le navigateur (à confirmer sur la base, existe aussi en production aujourd'hui). S-16 liste des mouvements sans sens ni document | Entrée, sortie, ajustement à l'écran | Modèle de permissions (tout utilisateur de la société peut faire un mouvement : conforme à la décision du 25/11) | — | **Oui si S-09 est confirmé** sur la base |
| 10 | **Inventaires et ajustements** | ✅ Écart calculé sur la base au moment de la validation, tout ou rien, inventaire périmé refusé | ✅ Test automatique (inventaire périmé) | — | **Inventaire complet et partiel à l'écran** (aucun des 15 tests manuels) | — | ~20 stocks à recompter ; 18 écarts et 33 sorties sans stock du 16/11 (ECARTS R4) | Non |
| 11 | **Annulations, avoirs, retours de marchandise** | ✅ Avoirs non bloqués par R1 (copie des lignes) | — | ❌ **S-08** les trois types d'avoirs validés (D-A) sont à développer : commercial, annulation de marchandise non livrée, retour de marchandise. Partiels et protégés contre les doubles retours. ❌ S-01, S-03, S-04. Retours fournisseurs et mise au rebut : à arbitrer (AR-5) | Tout le domaine (0 test à ce jour) | D-A **validée le 03/12** | — | **Oui** (D-A types 2 et 3, S-01, S-03) |
| 12 | **Statuts et quantités** commandées, reçues, facturées, livrées, restant à livrer | ✅ Quantités calculées par le serveur ; lien ligne de BL ↔ ligne de facture ; `qty_received` à jour | ✅ Tests 7–13 | ❌ S-02, S-08, S-15 (causes des écarts de statut restants) | Cohérence après annulation et avoir | Rejouer 20261124 au déploiement général (correspondances historiques) | Anciens BL calculés par produit (signalé à l'écran) ; lignes de texte en type « produit » | Couvert par S-01/S-02/S-08 |
| 13 | **Permissions, séparation des sociétés, sécurité, traçabilité** | ✅ Connexion exigée sur les 10 routes de stock ; société selon les droits, jamais le cookie ; moteur et vues réservés au serveur ; chaque mouvement lié à son document et sa ligne | ✅ 16/16 sur la préversion | ❌ S-09. Auteur pris dans la requête sur le changement de statut d'achat (à corriger) | Écritures directes depuis le navigateur (S-09) | Permissions fines, sécurité P0, AD-02 : déploiement général | — | Voir S-09 |
| 14 | **Indicateurs et affichages du stock** | ✅ Disponibilité par dépôt (hors livraison directe et dépôts inactifs) | ✅ Test 4 | ❌ **S-12** écrans Stock et Produits en Guinée seulement. ❌ **S-13** tableau de bord : additionne tous les emplacements ; valeur affichée « GNF » quelle que soit la devise ; pas de pagination au-delà de 1 000 lignes | Écrans Stock et tableau de bord | Valorisation dans la bonne devise (G1, Dev) | — | Non, sauf si Singapour gère du stock (point D-C) |

---

## 2. Lacunes trouvées dans le code du lot

Ces lacunes portent toutes sur la chaîne stock et n'avaient pas été traitées par le déploiement ciblé. **Le moteur lui-même est sain** : transferts, inventaires, doubles validations, stock jamais négatif, Singapour. Les trous sont **autour** du moteur : annulations, changements de statut, chemin devis → facture, avoirs.

| N° | Lacune | Exemple concret | Gravité | Correction | Déjà sur Dev ? |
|---|---|---|---|---|---|
| **S-01** | Annuler un BL **livré** n'a aucun contrôle (l'écran cache le bouton, mais le serveur l'accepte) | BL livré annulé → la facture redevient « à livrer » → nouveau BL → **le stock sort deux fois** | **Bloquant** | Refuser l'annulation d'un BL livré, dans la route et dans la base | Oui (garde-fou) |
| **S-02** | Les BL faits depuis un **devis** ne sont pas comptés pour la facture issue de ce devis | Devis livré, puis facturé, puis « Livrer » sur la facture → **le stock sort deux fois**. M4 peut aussi refuser à tort | **Bloquant** | Compter les livraisons du devis pour la facture qui en est issue, ou interdire de facturer un devis déjà livré | **Non (trou aussi sur Dev)** |
| S-03 | Une facture **livrée** peut être annulée ou remise en brouillon, puis ses lignes modifiées ou supprimées | Marchandise sortie sans vente ; livraison réaffectée à une autre ligne | Important | Refuser l'annulation ou le retour en brouillon si un BL est livré | Oui (verrou de facture) |
| S-04 | Commande d'achat : annulable après réception ; statut « reçu » posable sans réception ; lignes modifiables après réception | Le reste à recevoir disparaît de M4 ; réceptions rattachées au mauvais produit | Important | Statuts « partielle » et « reçue » posés par le seul moteur ; lignes figées après réception | En partie |
| S-05 | M4 contournable : facture créée directement « payée », paiement enregistré sur un brouillon ou une facture annulée, annulée → émise | Facture livrable sans contrôle de disponibilité | Important | Contrôle M4 sur tout passage vers émise, partielle ou payée ; paiements refusés sur brouillon ou annulée | Non |
| S-06 | Lignes de facture modifiables ou supprimables après émission, sans contrôle | Quantité facturée inférieure au livré ; ligne d'une autre facture supprimée | Important | Lignes verrouillées après émission | Oui |
| S-07 | Une ligne de BL peut être rattachée à une fiche différente de la ligne de facture | Sortir le produit B au titre de la ligne du produit A | Important | Exiger la même fiche que la ligne de facture | Non |
| S-08 | Avoirs : aucun retour de marchandise ; la facture avoirée reste « à livrer » et comptée par M4 | Avoir total, puis « Livrer » quand même ; faux refus M4 | **Bloquant** (D-A validée) | Les trois types d'avoirs de D-A (partie 6) | Non |
| S-09 | Les règles d'accès de la base permettent à tout utilisateur connecté d'écrire directement dans les tables de stock, en contournant le moteur | Écriture sans trace métier ni contrôle | Important, **bloquant si confirmé** | Retirer ces droits d'écriture aux utilisateurs ; seul le serveur écrit | Non |
| S-11 | Un dépôt contenant du stock peut être désactivé | Stock invisible et inutilisable, mais compté par M4 | Important | Refuser tant que le stock n'est pas à 0 | Non |
| S-12 | Écrans Stock et Produits figés sur la Guinée | Singapour : page introuvable | Important si Singapour gère du stock | Utiliser la société active | — |
| S-13 | Tableau de bord du stock : additionne tous les emplacements, valeur « GNF » sans conversion, limite de 1 000 lignes | Chiffres affichés faux | Mineur (affichage) | Filtrer, convertir, paginer | En partie (G1) |
| S-14 | Numéros BL et BR calculés par comptage, sans unicité | Numéro en double en cas de saisies simultanées | Mineur | Numérotation de Dev (N1) | Oui |
| S-15 | Devis : statut « livraison partielle » inconnu de l'écran (boutons masqués, ANO-002) ; annulation groupée en panne | Devis bloqué à l'écran | Mineur à important | Reprendre la gestion des statuts de Dev | En partie |
| S-16 | Liste des mouvements : 500 derniers, sans sens ni document | Lecture difficile | Mineur | Afficher sens, document, motif ; paginer | Non |

**Corrections déjà faites sur Dev, à reporter dans le lot :** S-01, S-03, S-06, une partie de S-04 et de S-15, S-14. Ce sont de petits correctifs, déjà testés.

**À développer :** S-02, S-05, S-07, S-08 (après décision), S-09, S-11, S-12 (selon décision), S-13.

---

## 3. Données historiques : trois catégories distinctes

Aucune correction automatique, suppression, fusion ni mouvement de stock non validé.

| Catégorie | Contenu | Action |
|---|---|---|
| **A. Corrections du fonctionnement** (nouvelles opérations) | Le lot et les lacunes S-01 à S-16 | Développement et tests (partie 2) |
| **B. Historique qui bloque les nouvelles opérations** | **Arriéré M4** : 69 produits dont 14 en P1, 172 lignes sur 75 factures. **28 BL brouillons**. **6 factures brouillons**. **51 lignes libres sur 13 devis**. **Stocks à recompter** (environ 20) | À traiter **avant ou juste après** le déploiement : confirmer les lignes P1 puis inscription au registre (PROD_15) sur votre validation ; confirmer ou annuler les BL brouillons ; rattacher les lignes de devis |
| **C. Régularisations progressives** avec les équipes | Doublons de fiches ; 362 fiches sans conditionnement ; 15 lignes dans une autre unité ; écarts R4 du 16/11 (18 écarts, 33 sorties sans stock) ; ~40 produits de négoce jamais en stock ; BL/2026/00026 (D-17) ; origine du stock de PRD-00032/00074 ; lignes de texte à convertir en « commentaire » | Au fil de l'eau, ligne par ligne, chaque action validée |

**Avant de remettre les listes aux équipes, je les réextrairai sur tout l'historique.** Les chiffres des documents divergent selon la date d'extraction (lignes à confirmer : 122, 172 ou 205 ; stocks à recompter : 16, 19 ou 20 ; groupes de doublons : 6, 8 ou 12). Les classeurs actuels datent du 25/11. La réextraction demande un jeton d'accès Supabase valide.

---

## 4. Campagne unique de validation

Elle se joue sur **la version exacte destinée à la production**, la préversion dédiée branchée sur Dev, une fois les corrections faites.

| Volet | Contenu | État |
|---|---|---|
| Tests automatiques existants | Suite lot (82), décisions (14), simulation sur structure de production (20), retour arrière (7), sécurité de la préversion (16) | ✅ OK au 26/11. À rejouer sur la version finale |
| Tests automatiques à ajouter | Un test par lacune S-01 à S-11. Annulations (BL, facture, commande), avoirs, contournements de M4, doubles validations, incohérences entre documents (devis ↔ facture ↔ BL), dépôt désactivé, écritures directes refusées | ❌ |
| Parcours manuels complets | Les 15 tests du 26/11, plus : transfert ; entrée et sortie manuelles ; inventaire complet et partiel ; réception complète et sur-réception ; parcours devis → BL → facture ; annulations ; avoir avec et sans retour ; erreurs de saisie | ❌ (environ 1 h 30) |
| Critère de passage | Tout ce qui touche le stock, un document client ou une opération courante est OK. Le reste va au registre | — |

---

---

## 5. Véritables points bloquants avant déploiement

| # | Point | Qui | État |
|---|---|---|---|
| 1 | Jetons d'accès Supabase | Vous | ✅ Renouvelés le 03/12 (essai à blanc sur Dev et extraction de production faits) |
| 2 | Développements de la partie 0 et lacunes S-01 à S-16 | Moi | ✅ Terminés (partie 10), 176 tests (partie 11) |
| 3 | Régularisation historique exhaustive (D-B) : tableaux préremplis, décisions des équipes, exécution validée, fiabilité démontrée | Moi, puis les équipes, puis vous | Classeur prérempli livré (`REGULARISATION_HISTORIQUE_STOCK_PROD_2026-12-03.xlsx`) ; décisions attendues |
| 4 | Fusion de `main` (`80283e6`) dans la branche de travail ; point de retour arrière = `80283e6` | Moi | Fait à la création de `chantier-stock` |
| 5 | Campagne unique de validation sur la version exacte destinée à la production | Moi, puis vous pour les parcours à l'écran | Checklist prête (`CHECKLIST_TESTS_MANUELS_CHANTIER_STOCK.md`) ; attend l'étape 1 de la partie 12 |

La liste à jour des points bloquants est en **partie 14**.

---

## 6. Décisions

Toutes les décisions sont prises (partie 0). Le détail de D-A est conservé ci-dessous, complété le 03/12.

### D-A, avoirs : validée le 03/12/2026

| Type d'avoir | Stock | Quantités restant à livrer |
|---|---|---|
| **1. Avoir commercial** (prix, remise, geste commercial) | Aucun mouvement | Inchangées |
| **2. Annulation de marchandises non livrées** | Aucun mouvement physique | Réduites de la quantité avoirée, **et la réservation correspondante est libérée** (AR-1) |
| **3. Retour physique de marchandises** | Réintégration **seulement après retour effectif et validation**, dans le dépôt choisi manuellement, avec un lien vers la facture **et** la livraison d'origine (AR-5 : isolement si endommagé) | Inchangées, sans modification artificielle |

**Exigences :**
- avoirs et retours **partiels** ;
- contrôle des quantités cumulées : pas de double retour, pas de double annulation, jamais plus retourné que livré, jamais plus annulé que restant à livrer ;
- l'avoir financier et le retour physique sont gérés séparément, mais liés.

**Compatibilité comptable :** la feuille d'écritures du cabinet (avoir « sans ligne de stock », schéma n°8) reste compatible, puisque le mouvement de stock vient du bon de retour et non de l'avoir.

---

## 7. Organisation

- **Branche de travail :** `chantier-stock`, issue de `tests-coline` avec `main` fusionnée. **Tous les travaux de Dev sont conservés**, y compris hors stock. Les chantiers comptabilité, trésorerie, devises et paiements ne sont pas repris, mais ne sont pas retirés non plus.
- **Quatre axes en parallèle :**
  - **A**, sécurisation du moteur ;
  - **B**, développements fonctionnels mutualisés ;
  - **C**, régularisation historique, sans modifier la production ;
  - **D**, préparation du déploiement.
- **Tests au fil des développements**, puis une seule campagne consolidée.
- **Sollicitations limitées** aux décisions métier réellement nouvelles, aux contradictions insolubles et aux blocages techniques.
- **Renouvellement du jeton Supabase**, à faire par vous, sans jamais le transmettre dans la conversation :
  ```powershell
  $t = Read-Host "Jeton Supabase"; foreach ($f in "prod","prod-write","dev") { Set-Content -Path "$HOME\.geg-crm\$f.token" -Value $t -NoNewline }
  ```

**Aucune modification ni aucun déploiement en production sans votre autorisation finale explicite.**


---

> **Partie 8 conservée pour la traçabilité** des demandes des sources (version 2). Les décisions qui en découlent figurent en partie 0.

## 8. Correspondance avec les demandes du cabinet Salem, du comptable et de Kevin

### 8.1 Sources relues (lecture seule, intégralement)

| Code | Source | Auteur et date |
|---|---|---|
| **CDC** | *Cahier des charges fonctionnel* « GEG Cahier des charges CRM_guinee », **v2.6 du 23/10/2026** (exigences STK-01 à STK-11, ACH, VEN, TRV, PR, REP, DOC, PIL) | Cabinet-Salem, M. Mamadou Lamarana Yero Barry |
| **XA** | Classeur « GEG Architecture comptable et plan comptable » (feuilles Architecture, Plan comptable, Journaux, Plan analytique, Schémas d'écritures, Reprise 2025) | Cabinet-Salem, « proposition du 20/11/2026 », reçu le 23/11 |
| **XF** | Classeur « GEG CRM annulations doublons failles » (feuilles Annulées et brouillons, Doublons, Failles du système) | Comptable, 23/11/2026 |
| **CH** | « GEG_CRM_Changements_Consolides_Sources » (origine notée [Vous], [Cabinet], [Les deux]) | 27/10/2026 |
| **CI** | « CRM improvements » | 26/10/2026, auteur non indiqué |
| **DV** | Décisions validées, Instructions consolidées, Réponses Q1–Q8 | GEG, 04/11/2026 |
| **SOP / PL** | SOP Transactions financières ; Proposition Lisibilité Finances | 21/08 et 18/08/2026, « préparés pour Benjamin » |
| **KV** | Demande de Kevin du 19/11 : alerte « même client et même produit à moins de 5 jours », avec double validation | **Aucun écrit de Kevin retrouvé** : connue uniquement par votre message du 23/11 |

**Limites :**
- Le manuel des procédures (v1.4, cité par le CDC ; v2.0, cité par XF) n'est pas dans les sources. Les formulaires F20, F22 et F23 (stocks) non plus : leur contenu n'a pas pu être vérifié.
- XF cite un « cahier des charges **v2.7** » que je n'ai pas. La correspondance porte donc sur la v2.6.

**Légende de couverture :**
- ✅ entièrement couverte ;
- 🟡 partiellement ;
- ❌ non couverte ;
- ↔ **divergente** : nous avons retenu autre chose, en connaissance de cause ou non.

**Légende de recommandation :**
- **Intégrer** au chantier stock prioritaire ;
- **Arbitrer** : votre décision est nécessaire (référence AR-x) ;
- **Reporter** : hors chantier stock, ou chantier suspendu ;
- **Écarter**.

### 8.2 Sujets signalés

#### Facturation avant réception et réservation des marchandises

| Réf. | Source exacte | Demande initiale | Fonctionnement retenu | Couverture | Développé / testé | Complément ou décision | Recommandation |
|---|---|---|---|---|---|---|---|
| STK-06 (stock négatif) | CDC §8 STK-06 (P1, lot L1) | Aucune sortie, livraison **ni facture** au-delà du stock disponible **du dépôt** | Stock jamais négatif à la sortie (moteur, Q1 sans dérogation). **Facture possible avant réception** si stock + acheté non reçu − facturé non livré suffit, **tous dépôts confondus** (M4, décision du 24/11) | ↔ pour la facture, ✅ pour les sorties | Lot, tests 5–7 et 10 | Vous avez retenu la facturation avant réception, contraire au CDC | **Arbitrer AR-1** : garder M4 (recommandé) |
| STK-06 (réservation) | CDC §8 STK-06 | « Réservation automatique des quantités des commandes validées » | Pas de réservation au stade du devis. La facture émise « réserve » de fait : son reste à livrer est déduit du disponible par M4 | 🟡 | M4 testé | Deux devis peuvent promettre le même stock ; la facture bloque ensuite | **Arbitrer AR-1** : pas de réservation au devis (recommandé) |
| VEN-07 / PR-01 | CDC §4.1 PR-01 ; §7 VEN-07 (P1) | Commande → stock vérifié → validée DG → facturée → **livrée, BL déchargé (photo) joint** ; BL à J+1 | Facture et livraison indépendantes ; état de livraison par facture (A1) ; pas de pièce jointe sur le BL ; pas de validation DG de la commande | 🟡 | A1 testé (tests 8–12) | Photo ou scan du BL signé | **Arbitrer AR-12** |
| Failles n°16 ; schémas n°1 | XF « Failles », ligne 16 (C20/E20, critique) ; XA « Schémas », lignes 5 et 8 | Chiffre d'affaires compté sans BL ; facture comptabilisée seulement **après livraison avec BL signé** (sinon facture d'acompte) | Facturation avant livraison permise ; « facturé non livré » visible par facture et par ligne | ↔ (sur le plan comptable) | A1 | Question de reconnaissance du chiffre d'affaires, donc comptable | **Reporter** au chantier comptabilité. Le stock fournit déjà l'information « facturé non livré » |
| Points non validés | CH « Points à discuter » | Facturation conditionnée au stock ? Stock négatif : blocage absolu ou exceptions ? | Tranchés : M4 (24/11) et Q1, sans dérogation | ✅ (tranché) | — | — | — |

#### Valorisation au CUMP et frais d'approche

| Réf. | Source exacte | Demande initiale | Fonctionnement retenu | Couverture | Développé / testé | Complément ou décision | Recommandation |
|---|---|---|---|---|---|---|---|
| STK-05 | CDC §8 STK-05 (P1, L1) ; XA « Architecture » A29 ; « Schémas » n°14 | CUMP recalculé à chaque entrée, frais d'approche compris ; méthode unique ; valorisation à toute date | **Aucun CUMP**. À la réception, le coût d'approche de la commande **remplace** le prix d'achat de la fiche (dernier coût). Valeur du stock = quantité × dernier prix | ❌ / ↔ | — | Sans coût mémorisé à chaque entrée, le CUMP ne pourra pas être reconstitué plus tard | **Arbitrer AR-6** : intégrer **seulement** l'enregistrement du coût unitaire sur chaque entrée en stock (recommandé). Calcul du CUMP et écritures : chantier comptabilité |
| ACH-20 / ANA-06 | CDC ACH-20 (P2, lot L5) ; ANA-06 (P2, hors lots) | Dossier import : fret, assurance, douane, transit, répartis au prorata de la valeur | Coût d'approche **existant** par commande d'achat (FOB + fret, assurance et autres frais répartis), utilisé à la réception | 🟡 | Existant, non retesté dans ce chantier | **Divergence entre sources** : XA exclut l'assurance du coût (compte 625500), le CDC l'inclut | **Arbitrer AR-6** avec le cabinet (assurance) ; dossier import : **Reporter** |
| VEN-23 / VEN-24 | CDC VEN-23 (P1), VEN-24 (P2) | Marge minimale sur le CUMP du jour ; vente à perte soumise au DG | Non traité | ❌ | — | Dépend du CUMP | **Reporter** |
| Coûts provisoires | CI l.9–13 ; CH §5.5, §6.4 | Refacturer tout de suite avec des coûts estimés ; séparer coûts provisoires et définitifs | Non traité | ❌ | — | Dépend du CUMP | **Reporter** |

#### Transferts entre dépôts avec marchandises en transit

| Réf. | Source exacte | Demande initiale | Fonctionnement retenu | Couverture | Développé / testé | Complément ou décision | Recommandation |
|---|---|---|---|---|---|---|---|
| STK-07 | CDC §8 STK-07 (P1, L1) ; scénario de recette §19 | Bon de transfert émis par le dépôt d'origine, quantité « **en transit** », réception confirmée par le dépôt d'arrivée, écart signalé et soumis au DG | Transfert **instantané** en un seul mouvement (moteur, atomique, tracé). Pas d'état « en transit », pas de confirmation d'arrivée, pas de bon de transfert | 🟡 | Moteur ; **aucun test de transfert** documenté | Si l'acheminement Lambanyi → Siguiri prend plusieurs jours, la marchandise apparaît aujourd'hui à Siguiri dès l'envoi | **Arbitrer AR-2** : intégrer un transfert en deux temps (recommandé) |
| Sites | XA « Architecture » A8 ; « Plan analytique » A11–A15 | 3 sites : Lambanyi, Siguiri, **Kankan** | Dépôts paramétrables ; Kankan n'est cité dans aucun document du chantier | 🟡 | — | Kankan existe-t-il comme dépôt ? | Question simple (AR-17) |
| Transit interne | CH §5.2 [Vous] ; DV §5 | Distinguer propriétaire légal, emplacement, disponible, réservé, en transit ; transferts entre sociétés | Disponible par dépôt ✅ ; acheté non reçu compté par M4 ✅ ; réservé ❌ ; propriétaire et transfert Singapour → Guinée ❌ | 🟡 | — | Relève des flux entre sociétés | **Reporter** (sauf « en transit » entre dépôts, AR-2) |

#### Consommation interne

| Réf. | Source exacte | Demande initiale | Fonctionnement retenu | Couverture | Développé / testé | Complément ou décision | Recommandation |
|---|---|---|---|---|---|---|---|
| STK-03 | CDC §8 STK-03 (P1, **absent des lots du §19**) ; DOC-01 ; IMM-02 | Bon de sortie interne (carburant, lubrifiant, pièces pour les véhicules GEG), valorisé au coût, imputé au véhicule, sans vente | Sortie manuelle possible (types sortie, casse, perte, destruction) avec une note libre. Pas de motif « consommation interne », pas d'imputation, pas de bon imprimé | 🟡 | Moteur testé (sorties) | Motif et imputation obligatoires | **Arbitrer AR-4** : intégrer motif et imputation (recommandé) ; valorisation : avec AR-6 |

#### Inventaires, recomptages et validations

| Réf. | Source exacte | Demande initiale | Fonctionnement retenu | Couverture | Développé / testé | Complément ou décision | Recommandation |
|---|---|---|---|---|---|---|---|
| STK-04 / PR-08 | CDC §8 STK-04 (P2, hors lots) ; §4.1 PR-08 | Comptage **à l'aveugle**, **recomptage**, écarts valorisés, **validation DG avant ajustement** ; état hebdomadaire ; inventaire à J+3 | Inventaire validé en une seule étape, par la personne qui le saisit. Écart calculé sur la base au moment de la validation ; tout ou rien ; inventaire périmé refusé. Pas de comptage à l'aveugle, de recomptage ni de seconde validation | 🟡 | Moteur testé (inventaire périmé) ; **pas de test manuel** | Validateur : **DG** (CDC) ou **RAF** (XA, journal STK). Fréquence : hebdomadaire et J+3 (CDC) ou mensuelle par site (XA) | **Arbitrer AR-3** : intégrer un inventaire en deux temps (recommandé) |
| Inventaire comptable | XA « Architecture » A30, A39 ; « Schémas » n°23 | Inventaire mensuel par site ; PV signé ; clôture à J+5 (J+10 dans le CDC, PR-11) | Pas de PV ni de clôture | ❌ | — | Divergence J+5 / J+10 entre le cabinet et son cahier | PV d'inventaire imprimable avec AR-3 ; clôture : **Reporter** |

#### Retours clients et fournisseurs, avoirs, mise au rebut

| Réf. | Source exacte | Demande initiale | Fonctionnement retenu | Couverture | Développé / testé | Complément ou décision | Recommandation |
|---|---|---|---|---|---|---|---|
| STK-08 (clients) | CDC §8 STK-08 (P1, L1) | Retour client lié à la facture : contrôle, **remise en stock ou mise au rebut**, avoir automatique | **D-A validée** : 3 types d'avoirs ; entrée au retour physique validé ; partiels ; protection contre les doubles retours | 🟡 (décidé, à développer) | — | Choix « rebut » au retour ; avoir automatique ou manuel | **Intégrer** (D-A) ; rebut : **AR-5** |
| STK-08 (fournisseurs) | CDC §8 STK-08 | Retour fournisseur lié à la réception : sortie de stock, avoir fournisseur attendu | Non traité ; absent de D-A | ❌ | — | Omission de notre périmètre | **Arbitrer AR-5** : intégrer (recommandé), plafonné au reçu, en lien avec la réception |
| Mise au rebut | CDC STK-08 ; XA « Plan comptable » A60 (391000) | Rebut, produits périmés, fûts endommagés | Sorties « casse », « perte », « destruction » existantes (manuelles, non validées) | 🟡 | Moteur | Validation par un responsable ? | **AR-5** |
| Annulations | XF « Annulées » colonne N ; « Failles » lignes 5–6 | Si des produits sont sortis : retour ou refacturation. Annulation interdite si un paiement existe, avec motif et validation DG | Lacunes **S-01** et **S-03** (refus d'annuler un BL ou une facture livrés) ; motif et validation DG non traités | 🟡 | Garde-fous sur Dev | Motif obligatoire et validation | **Intégrer** S-01/S-03 ; motif et validation : **Reporter** (chantier comptabilité) |
| Avoir sans stock | XA « Schémas » n°8 et n°9 | Avoir lié, motif choisi dans une liste, non annulable, **sans ligne de stock** ; contre-passation interdite si encaissement | Compatible avec D-A : le mouvement de stock porte sur le bon de retour, pas sur l'avoir | ✅ (principe) | — | — | — |
| Pièces non supprimables | CDC VEN-05, TRV-10, INT-04 | Correction par avoir seulement ; aucune suppression d'une pièce validée | Lignes de facture modifiables après émission (**S-06**) | 🟡 | Verrou sur Dev | — | **Intégrer** S-06 |

#### Lots et dates de péremption

| Réf. | Source exacte | Demande initiale | Fonctionnement retenu | Couverture | Développé / testé | Complément ou décision | Recommandation |
|---|---|---|---|---|---|---|---|
| STK-10 | CDC §8 STK-10 (**P2**, L2) ; CH synthèse §4, §5.3 | Suivi par lot et date de péremption (lubrifiants, batteries) ; sortie du lot le plus ancien proposée en premier ; alerte avant péremption | Non traité, ni dans le lot ni sur Dev | ❌ | — | Changerait la saisie de toutes les réceptions et sorties | **Arbitrer AR-8** : reporter (recommandé, P2 dans le CDC lui-même) |

#### Jaugeage des cuves

| Réf. | Source exacte | Demande initiale | Fonctionnement retenu | Couverture | Développé / testé | Complément ou décision | Recommandation |
|---|---|---|---|---|---|---|---|
| STK-09 | CDC §8 STK-09 (P1, L2) ; « Points à arbitrer » du CDC | Jaugeage **quotidien** de chaque cuve (hauteur convertie en litres par barème) ; stock théorique comparé au stock jaugé ; seuil de perte paramétrable ; alerte RAF et DG, note d'écart | Non traité. **XA ne prévoit aucun compte ni site de carburant** | ❌ | — | GEG stocke-t-elle du carburant en cuve dans les dépôts gérés par le CRM ? | **Arbitrer AR-7** |

#### Traçabilité et rapprochement des stocks

| Réf. | Source exacte | Demande initiale | Fonctionnement retenu | Couverture | Développé / testé | Complément ou décision | Recommandation |
|---|---|---|---|---|---|---|---|
| STK-11 (fiche de stock) | CDC §8 STK-11 (P1, L1) | Fiche de stock par article, dépôt et période, avec la pièce d'origine | Chaque mouvement est lié à son document et à sa ligne (M2) ✅. **Pas d'écran « fiche de stock »** avec solde progressif ; liste des mouvements limitée (S-16) | 🟡 | M2 testé | — | **Intégrer** une fiche de stock par article et dépôt (recommandé : c'est l'outil de rapprochement des équipes) |
| STK-11 (concordance) | CDC STK-11 ; XA « Journaux » l.21 | Concordance automatique valeur du stock / compte 31 à chaque clôture | Non traité | ❌ | — | Dépend de la comptabilité et du CUMP | **Reporter** |
| Journal d'audit | CDC TRV-07, TRV-09 ; DV Q8 ; XF « Failles » C23–C24 | Journal non modifiable, couvrant le stock et les effets en cascade, avec lien vers l'opération d'origine ; numérotation continue | Mouvements liés à l'origine ✅ ; auteur = l'utilisateur connecté ✅ ; numéros BL/BR par comptage (**S-14**) | 🟡 | M2, D4 testés | — | **Intégrer** S-14 ; journal d'audit général : **Reporter** |
| Lien achat → vente | CH §5.3 ; CI l.24–30 ; DV | Relier achats, conteneurs, réceptions et sorties (« 500 restent en stock avec leur coût traçable ») ; un achat pour plusieurs ventes | M4 étape 1 (agrégée), décision Q4 du 24/11 ; pas d'affectation explicite | ↔ (décidé) | M4 testé | — | **Reporter** (étape 2 de M4) |

#### Demande de Kevin (même client et même produit à moins de 5 jours)

| Réf. | Source exacte | Demande initiale | Fonctionnement retenu | Couverture | Développé / testé | Complément ou décision | Recommandation |
|---|---|---|---|---|---|---|---|
| KV | Votre message du 23/11, relayant la demande du 19/11 (aucun écrit de Kevin retrouvé) | Alerte lorsqu'une opération porte sur le même client et le même produit à moins de 5 jours d'intervalle, avec **double validation** | Rien, ni dans le lot ni sur Dev | ❌ | — | Quels documents (devis, facture, BL) ? Qui valide la seconde fois ? Alerte ou blocage ? | **Arbitrer AR-11** |
| Proche | XF « Failles », ligne 12 (gravité Élevé) | « Création multiple de la même vente (HTL ×3, ABDOURAHAMANE ×3, KCP ×3, IBS ×4) sans alerte » ; alerte « facture similaire » (**même client, montant, date**) avant validation | Rien | ❌ | — | Critère différent de celui de Kevin (montant et date, sans produit ni délai) | Fusionner avec KV dans **AR-11** |
| Proche | CDC ACH-03 (P2) | Fractionnement sur **7 jours** (même demandeur, bénéficiaire, nature), dépenses seulement | Hors stock | — | — | — | Écarter du chantier stock |

### 8.3 Autres demandes liées au stock

| Réf. | Source exacte | Demande initiale | Couverture et fonctionnement retenu | Recommandation |
|---|---|---|---|---|
| STK-01 | CDC §8 (P1, L1) | Référence unique, famille et sous-famille, **unité contrôlée**, conditionnement, **seuil minimum**, comptes de stock et de vente | 🟡 Référence, unité unique, conditionnement fermé et types ✅ (A4, A6, M5, M6). **Aucun seuil minimum.** Familles : catégories existantes, non obligatoires. Comptes : comptabilité | Seuil et alerte de réapprovisionnement : **Arbitrer AR-14** ; reste : **Reporter** |
| STK-02 ; constat n°6 | CDC §8, §2 | Reprise des fiches ; « les frais de transport sortent du stock » | ✅ PROD_13 ; fiche unique PRD-00032 ; services jamais stockés | — |
| INT-05 / INT-03 | CDC | Unicité des références ; historique des versions des fiches | Unicité ✅ (A6) ; historique ❌ | Historique : **Reporter** |
| VEN-04 | CDC | Unité et famille obligatoires sur chaque ligne de vente | Unité de la fiche imposée ✅ (M5) ; lignes rattachées à une fiche ✅ (R1) | — |
| Hors catalogue | XF « Failles », ligne 21 ; XA analytique MPU ; compte 311800 | Ventes hors catalogue (rations) **permises avec autorisation du DG** | ↔ R1 refuse **toute** ligne libre, sans exception | **Arbitrer AR-10** : garder R1 et créer les fiches (recommandé) |
| Emballages consignés | XA « Plan comptable » A56 (335000), A20 (165000) | Stock d'emballages (fûts, bidons) et consignations facturées | ❌ Absent du CDC et du chantier | **Arbitrer AR-13** (omission) |
| Droits sur le catalogue | DV D4 (04/11) ; Q6 | Création et modification des fiches réservées aux Managers et au-dessus | ↔ Dans le lot, tout utilisateur crée une fiche ; seul « Autre » est réservé aux Managers (modèle actuel gardé le 25/11) | **Arbitrer AR-9** |
| Ajustements manuels | DV §1, §3 ; CDC PR-08, STK-04 | Commercial **sans** ajustements manuels de stock ; ajustements validés par le DG | ↔ Tout utilisateur de la société fait un mouvement ou un inventaire (modèle actuel gardé le 25/11) | **Arbitrer AR-9** |
| ACH-10 / ACH-11 / PR-04 | CDC | Circuit d'achat validé DG ; réception avec réserves et photo du BL ; écart BC / réception / facture bloquant | Réception plafonnée et tracée ✅ ; pas de réserves, de photo, de rapprochement ni de validation DG | Rapprochement et validation : **Reporter** (achats et comptabilité) |
| Achat « Réceptionné » | XF « Failles », ligne 19 | Un achat passe « Réceptionné » sans validation ni facture | Lacune **S-04** (statut posé à la main) | **Intégrer** S-04 |
| PR-05 / ACH-20 / ANA-07 | CDC | Dossier import (dédouanement, mainlevée, coût de revient) ; rattachement obligatoire des achats | Non traité ; « acheté non réceptionné » visible par M4 | **Reporter** |
| Transit import | XA A30, A58 (381000), schéma n°11 | Marchandises importées non encore reçues | Comptable ; côté stock, la commande en transit est suivie ✅ | **Reporter** |
| Livraison directe | Toutes sources | **Aucune exigence explicite** | Ajoutée par vous (M3) : emplacement « Livraison directe » | Omission des sources, couverte par M3 ✅ |
| Rôle Logistique | CDC §3.1 ; PR-08 | Logistique : stock, réceptions, livraisons ; validations RAF / DG | Rôles actuels : admin, manager, commercial ; pas de rôle Logistique ni RAF | Avec le modèle de permissions (Dev) ; à rapprocher d'**AR-9** |
| Sociétés | CDC TRV-06 ; CI l.21 ; CH §1.1 | Stocks propres à chaque société | ✅ Moteur dans chaque société ; écrans stock en Guinée seulement (**S-12**) | Selon **D-C** |
| PIL-01 / PIL-03 / PIL-05 | CDC | Stock en GNF par entité et famille ; alerte sous le seuil ; vue logistique | 🟡 Disponibilité par dépôt ✅ ; indicateurs à corriger (**S-13**) ; pas de seuil | S-13 : **Intégrer** ; seuil : **AR-14** |
| Valeur du stock aux commerciaux | DV D3 ; CH §9.2 | Tableau de bord commercial **sans** valeur financière du stock, filtrée par le serveur | ↔ Visible dans le lot ; masquée sur Dev seulement (S1-02) | **Arbitrer AR-16** : reprendre la correction de Dev (recommandé) |
| REP-05 / REP-01 / REP-08 | CDC (P1, lot LR) ; XA A43–A44 | Stock initial issu d'un **inventaire physique** à la date de démarrage, par dépôt, au CUMP validé, PV signé | 🟡 45 inventaires de départ ; aucune régularisation automatique (décision du 16/11) ; liste « stocks à recompter » | Recomptage des stocks prioritaires : déjà prévu (partie 3) ; date et valorisation : **Reporter** |
| DOC-01 ; impressions | CDC DOC-01 à DOC-04 ; XA (bon de réception signé, PV d'inventaire signé) | Modèles BL, bon de commande, **bon de sortie interne** ; bon de réception, PV d'inventaire | BL ✅ ; bon de commande ✅ ; **bon de réception, bon de transfert, PV d'inventaire, bon de sortie interne : absents** | **Arbitrer AR-15** |

### 8.4 Arbitrages : rendus le 03/12/2026

Les 17 arbitrages AR-1 à AR-17 ont été rendus. **Les recommandations de la version 2 sont remplacées par les décisions de la partie 0.** Les colonnes « Recommandation » des tableaux 8.2 et 8.3 sont historiques : en cas d’écart, la partie 0 fait foi.

### 8.5 Divergences internes aux sources, à faire préciser par le cabinet Salem

Elles n'empêchent pas le chantier stock, mais doivent être levées avant le chantier comptabilité.

1. **Ordre facture / livraison.**
   - CDC PR-01 et VEN-07 : facturée, puis livrée.
   - XA schéma n°1 et XF « Failles » ligne 16 : facture comptabilisée seulement après BL signé.
   - SOP §5.1 : livraison avant la facture.
2. **Inventaire.**
   - CDC : validation DG, état hebdomadaire et J+3.
   - XA : validation RAF, mensuelle par site, clôture à J+5.
   - Le CDC fixe lui-même la clôture à J+10 (PR-11).
3. **Assurance** dans le coût de revient : incluse (CDC ANA-06, ACH-20) ou exclue (XA, compte 625500).
4. **Mécanique comptable du stock (XA).**
   - L'inventaire est annoncé permanent (A29), mais la réception crédite 603100, défini comme variation d'inventaire mensuel.
   - Les achats locaux passent aussi en 601x : risque de double comptage.
5. **Carburant** : présent dans le CDC (famille PET, jaugeage, prix d'État), absent du XA.
6. **Sites et axes analytiques** : 2 dépôts et 4 axes (CDC), contre 3 sites dont Kankan et 3 axes (XA).
7. **Reprise** : inventaire physique à la date de démarrage (CDC REP-05), contre ouverture au 01/01/2026 sur la balance 2025 (XA).
8. **Annulation et stock** : la contre-passation (XA schéma n°9) ne prévoit pas de retour en stock, alors que la feuille « Annulées » l'exige. D-A règle ce point de notre côté.
9. **Cohérence interne du CDC.**
   - STK-03 (P1), STK-04 et ANA-06 ne figurent dans aucun lot du planning §19.
   - STK-05 (lot L1) dépend d'ACH-20 (lot L5).
   - DOC-01 omet le bon de réception et le bon de transfert.
10. **Versions** : XF cite un CDC v2.7 et un manuel v2.0 que nous n'avons pas.


---

## 9. Registre des développements futurs (hors chantier actuel)

Aucun point précédemment identifié n'est supprimé.

| Sujet | Origine | Remarque |
|---|---|---|
| Lots, dates de péremption, sortie des lots les plus anciens, FIFO physique, alertes de péremption | AR-8 ; CDC STK-10 | Reporté |
| Revue globale de tous les documents générés par le CRM, existants et nouveaux | AR-15 | Aucune refonte graphique dans ce chantier |
| Transferts entre sociétés (Singapour → Guinée) ; propriétaire légal | D-C, AR-2 ; CH §5.2 | Hors périmètre |
| Affectation détaillée des achats aux ventes (M4 étape 2), hors livraison directe | CH §5.3 ; CI | Reporté |
| Intégration comptable des opérations de stock ; concordance avec le compte 31 ; écritures CUMP | AR-6 ; CDC STK-11 ; XA | Chantier comptabilité |
| Reconnaissance comptable du chiffre d'affaires (facture et BL signé) | AR-12 ; XF « Failles » ligne 16 | Chantier comptabilité |
| ~~Emballages consignés~~ | AR-13 ; XA 335000 et 165000 | **Sans objet** : GEG ne pratique pas la consigne (Mamadou, 03/12). À signaler au cabinet, dont le plan comptable prévoit ces comptes |
| Jaugeage des cuves | AR-7 | Exclu (aucune cuve de stockage) |
| Dossier import : dédouanement, mainlevée, répartition | CDC PR-05, ACH-20, ANA-07 | Reporté |
| Marge minimale et vente à perte au CUMP | CDC VEN-23, VEN-24 | Possible une fois le CUMP en place |
| Journal d'audit général non modifiable | CDC TRV-07 ; DV Q8 ; XF | Reporté (les mouvements de stock sont déjà tracés) |
| Validations DG du circuit d'achat ; rapprochement commande / réception / facture fournisseur | CDC ACH-10, ACH-11, PR-04 | Chantier achats et comptabilité |
| Motif obligatoire et validation DG des annulations de factures ; interdiction si paiement | XF « Annulées », « Failles » lignes 5–6 | Chantier comptabilité (les garde-fous stock S-01/S-03 sont dans ce chantier) |
| Historique des versions des fiches produit | CDC INT-03 | Reporté |
| Clôture mensuelle et dates J+5 / J+10 | XA ; CDC PR-11 | Chantier comptabilité |
| Familles et sous-familles obligatoires, comptes de stock et de vente par fiche | CDC STK-01 | Chantier comptabilité |
| Divergences internes aux sources du cabinet (partie 8.5) | Partie 8.5 | À faire préciser avant le chantier comptabilité |

---

## 10. État des développements (livrable 2) — au 04/12/2026

Branche `chantier-stock`, **non publiée sur GitHub** (D-22 : toute autre branche que `tests-coline`/`dev` recevrait les paramètres de production). Rien n'est encore appliqué sur Dev ni en production : la base de Dev n'a reçu qu'un **essai à blanc** (transaction annulée).

| Commit | Contenu |
|---|---|
| `9cad90d` | Moteur : réservations (AR-1), transferts en deux étapes (AR-2), avoirs typés (structure D-A), S-02/S-04/S-05/S-07/S-09/S-11/S-14 dans la base, alignement Singapour (D-C) |
| `fff0ddd` | Opérations : inventaires en sessions (AR-3), consommation interne (AR-4), retours et rebut (AR-5), avoirs plafonnés (D-A), CUMP (AR-6), registre documentaire (AR-12/AR-15) |
| `09596e1` | Alertes : doublons (AR-11), seuils (AR-14), relances J+1 (AR-12/AR-15), fiche de stock (STK-11), AR-16 |
| `979f723` | Couche serveur : route unique des opérations, justificatifs signés en espace privé, relances quotidiennes (tâche planifiée), avoirs typés, lien facture → ligne de devis, S-15, S-14 |
| `efa5349` | CUMP initialisé sur le stock détenu (non valorisé) ; seuils en récapitulatif quotidien, négoce pur exclu ; essai à blanc sur Dev réussi |
| `699219d` | Écran d'inventaire en sessions ; ancien inventaire direct fermé (route et base) ; mouvement manuel limité aux entrées et sorties |
| `c1bde01` | Écrans : opérations, registre des documents, alertes de seuil, fiche produit (seuil, fiche de stock, CUMP), fenêtre « doublon possible » |
| `bd3bff6`, `ba0d725`, `4feb25d`, `fefbd1d`, `a3fb1a2` | Pertes (AR-16, devise), liste des mouvements paginée (S-16), modèles PDF (AR-15), société active (S-12), tableau de bord complet (S-13) |

### 10.1 Par décision

| Réf. | Ce qui est fait | Où | Existant / repris / corrigé / créé | État |
|---|---|---|---|---|
| **AR-1** | Réservation à l'acceptation du devis, refus atomique au-delà de la disponibilité commerciale. La facture reprend la réservation, la livraison la consomme, l'annulation la libère. Six notions distinguées : physique, réservé, disponible immédiat, achats à recevoir, transit, disponibilité commerciale | Base (verrous), serveur | M4 repris, réservations créées | ✅ |
| **AR-2** | Transfert : brouillon, départ (le stock d'origine baisse, la marchandise passe « en transit »), réceptions partielles, écart motivé, validation de l'écart par un Admin. Bon BT numéroté au départ | Base, serveur, écran **Opérations > Transferts** | Ancien transfert instantané fermé | ✅ |
| **AR-3** | Session par dépôt (mensuelle ou intermédiaire, complète ou partielle). Comptage **à l'aveugle** : le stock théorique n'est jamais envoyé au navigateur pendant le comptage. Écarts, recomptage, justification obligatoire. Validation par un Admin **distinct** de toute personne ayant compté ; refus si le stock a bougé depuis le comptage. Ajustement, PV numéroté. Alerte des dépôts sans inventaire mensuel validé | Base, serveur, écran **Inventaires** | Ancien écran remplacé, ancienne fonction fermée dans la base | ✅ |
| **AR-4** | Consommation interne : dépôt, motif, bénéficiaire (véhicule, équipement, service), responsable. Sortie au CUMP, bon BSI | Base, serveur, écran **Opérations > Consommation** | Créé | ✅ |
| **AR-5** | **Retour client**, préparé depuis la facture émise (chaque ligne avec le BL qui l'a livrée) : plafonné au livré et au BL ; bon état (remis en stock) ou endommagé (isolé, non vendable) ; validation Admin ; bon BRC ; lien à un avoir, sans création automatique. **Retour fournisseur**, préparé depuis la commande (lignes reçues) : plafonné, validation Admin, bon BRF, suivi de l'avoir fournisseur. **Rebut** avec justification, validation Admin, PV | Base, serveur, écran **Opérations** (3 onglets) | Créé | ✅ |
| **AR-6** | CUMP par produit et par société. Coût de chaque réception conservé avec sa devise et son taux. Frais d'approche répartis au prorata du FOB, **assurance exclue**. Coûts provisoires puis définitifs, correction tracée. Stock existant repris **non valorisé**, puis valorisation initiale **justifiée et validée par un Admin**. Aucun coût inventé : un taux manquant entraîne un refus | Base, écran fiche produit (détenteurs de `stock.valeur`) | Créé | ✅ |
| **AR-9** | 7 nouvelles permissions dans les modules existants (Stock 532 à 538, Ventes 224), droits par défaut du tableau de la partie 0 | Base | Système de Dev repris | ✅ La liste nominative de Mamadou sera appliquée au déploiement |
| **AR-10** | R1 conservé sans exception | — | Repris | ✅ |
| **AR-11** | Deux critères (Kevin, comptable), contrôlés par la base à la confirmation du devis et à l'émission de la facture. Documents semblables affichés, demande aux Admins, seconde validation motivée et tracée. Un devis transformé en sa facture et les avoirs ne déclenchent rien | Base, serveur, fenêtre sur les écrans devis et facture | Créé | ✅ |
| **AR-12 / AR-15** | Registre des 9 documents, cycle commun : validé, à signer, justificatif déposé en espace privé, clôturé. Relance à J+1 puis chaque jour (responsable, Admins, Super admins). Documents validés non modifiables ni supprimables. **Modèles PDF** BT, BR, PV d'inventaire, BSI, BRC, BRF et PV de rebut (quantités seules, zone de signatures) ; le BL et le bon de commande gardent leurs modèles | Base, tâche quotidienne, écran **Documents de stock** | BL repris, autres créés | ✅ |
| **AR-14** | Seuil par défaut de 20, modifiable sur la fiche produit, désactivable. Un seul récapitulatif quotidien par personne (5 premières références). Liste complète sur le tableau de bord. Services et négoce pur exclus | Base, tâche quotidienne, écrans | Créé | ✅ |
| **AR-16** | Valeur et CUMP jamais accordés à un Commercial, même par exception individuelle. La valeur n'est envoyée au navigateur que pour `stock.valeur` (fiche produit, pertes). PDF de stock sans valeur | Base, serveur | Correction de Dev reprise et étendue | ✅ |
| **AR-17** | Choix manuel du dépôt partout ; un dépôt avec du stock ne peut pas être désactivé (S-11) ; aucun nom de dépôt en dur | Base, écrans | Repris | ✅ **Kankan absent en production** (partie 14) |
| **D-A** | Avoir typé obligatoire. Commercial : aucun stock. Annulation : au plus le reste à livrer, libère la réservation. Retour : au plus le livré moins les retours déjà avoirés. Choix du type sur l'écran facture | Base, serveur, écran | Créé | ✅ |
| **D-B** | Extraction exhaustive de la production (lecture seule) et classeur prérempli | Classeur | Créé | ✅ Préparé ; exécution après vos décisions |
| **D-C** | Mêmes fonctions pour chaque société, sur la société active. Singapour testé (entrée, disponibilité, inventaire) ; écrans Stock et fiche produit ouverts à Singapour | Base, écrans | Corrigé | ✅ |
| **STK-11** | Fiche de stock par article, dépôt et période : solde progressif, report d'ouverture, pièce d'origine | Base, fiche produit | Créé | ✅ |

### 10.2 Lacunes S-01 à S-16

| N° | État | Comment |
|---|---|---|
| S-01 | ✅ | Annulation d'un BL livré refusée par la base |
| S-02 | ✅ | Livraisons du devis comptées pour sa facture ; aucune seconde livraison |
| S-03 | ✅ | Facture émise : retour en brouillon refusé |
| S-04 | ✅ | Refusés : statut « reçue » posé à la main, annulation ou retour à « confirmée » après réception, suppression ou réduction d'une ligne reçue |
| S-05 | ✅ | Refusés : facture créée « payée », passage de brouillon à payée sans disponibilité, paiement sur un brouillon |
| S-06 | ✅ | Repris de Dev (lignes verrouillées après émission) |
| S-07 | ✅ | Ligne de BL sur une autre fiche que la ligne de facture refusée |
| S-08 | ✅ | Voir D-A |
| S-09 | ✅ | Écritures directes dans `stock_levels` et `stock_moves` retirées aux utilisateurs. Règles et droits sauvegardés pour le retour arrière |
| S-11 | ✅ | Désactivation d'un dépôt avec du stock refusée |
| S-12 | ✅ | Écrans Stock, fiche produit et documents produit sur la société active |
| S-13 | ✅ | Total limité aux dépôts physiques actifs (déjà sur Dev) ; lecture complète au-delà de 1 000 lignes |
| S-14 | ✅ | Numérotation par la base, par société, type et année (`BL/2026/00042`), sans doublon, reprise après le plus grand numéro existant |
| S-15 | ✅ | Le statut du devis n'est plus modifié par une livraison |
| S-16 | ✅ | Tout l'historique consultable : paginé, filtré par type côté base, total réel, pièce affichée |

### 10.3 Contrôles de non-régression du code

- `tsc` : aucune erreur. `next build` (version de production) : réussi.
- Lint : aucune nouvelle erreur. Les 4 erreurs restantes existaient déjà (`FactureDetailClient`, `RattachementsClient`, `PertesClient` ; REG-05).

---

## 11. Résultats des tests automatiques (livrable 3)

Les tests tournent sur une base PostgreSQL locale (PGlite) chargée avec **la structure et les données de Dev**, puis avec les 3 migrations du chantier. Chaque suite repart d'une copie neuve. Rejoués le 04/12, après les derniers changements.

| Suite | Résultat | Couvre |
|---|---|---|
| Moteur | **53/53** | S-09 ; mouvements manuels réservés ; AR-1 (réservations, acceptations simultanées) ; S-05, S-01, S-07, S-02 ; annulation D-A ; AR-2 complet ; S-14, S-11, S-04 ; Singapour |
| Opérations | **72/72** | AR-6 (coût d'approche, assurance exclue, initialisation, coûts définitifs) ; AR-4 ; AR-3 complet (aveugle, valideur distinct, inventaire périmé) ; AR-12 ; AR-5 ; D-A (retours cumulés, double retour, avoir commercial) ; AR-15 (documents figés) ; Singapour |
| Alertes | **35/35** | AR-11 (2 critères, notifications, validation motivée, exclusions) ; AR-14 (défaut 20, négoce, récapitulatif quotidien) ; AR-12 (J+1, quotidien) ; STK-11 ; AR-16 ; AR-9 |
| Retour arrière | **13/13** | Règles, droits, déclencheurs, vues, fonctions, contraintes et permissions **identiques à l'état d'avant** ; données validées conservées ; refus tant qu'un transfert est en route ; redéploiement possible |
| Reprise | **3/3** | CUMP démarré sur le stock existant non valorisé, puis valorisation initiale validée |
| **Total** | **176/176** | |

**Essai à blanc sur la base Dev (03/12)**, dans une transaction annulée : les 3 migrations passent sur la vraie base.
- Quantité suivie par le CUMP = stock détenu : 1 580, sur 149 produits.
- 36 règles d'accès sauvegardées ; 291 engagements repris.
- 32 alertes de seuil (350 avant l'exclusion du négoce pur).
- **58 produits en disponibilité commerciale négative** : leurs engagements dépassent le stock et les achats. Les nouvelles acceptations seront refusées pour ces produits tant que la régularisation D-B n'est pas faite.

**Non couvert par les tests automatiques :**
- l'affichage et les parcours à l'écran (partie 4 et checklist) ;
- le dépôt réel d'un fichier dans l'espace privé ;
- l'envoi des notifications push ;
- le rendu des PDF.

---

## 12. Plan de déploiement (livrable 7)

### Étape 1 : Dev et site de test (`tests-coline`, branché sur Dev). **Votre feu vert est demandé**

Les deux doivent être faits ensemble : l'ancien code du site de test ne fonctionne plus avec la nouvelle base (inventaire direct, écritures directes, numérotation).

1. Sauvegarder la base Dev (structure et données des tables touchées).
2. Appliquer les 3 migrations sur Dev, dans l'ordre `20261204120000`, `20261204130000`, `20261204140000`, chacune dans sa transaction.
3. Fusionner `chantier-stock` dans `tests-coline`, puis publier `tests-coline` (seule branche qui a les paramètres de Dev).
4. Contrôler : pages du stock, inventaire, opérations, documents, doublons ; journaux Vercel.
5. Mener la campagne manuelle avec les équipes (checklist du chantier).

### Étape 2 : production. **Uniquement sur votre autorisation finale explicite**

1. Prérequis :
   - campagne validée ;
   - AD-02 réglé (FF-2026-08-0006) ;
   - décisions D-B rendues sur le classeur ;
   - liste nominative AR-9.
2. Fenêtre annoncée aux équipes ; aucune saisie pendant l'opération.
3. Sauvegarde complète de la production : export en lecture seule des 112 tables et sauvegarde Supabase du jour.
4. Code : avancer `main` (`80283e6`) sur la version validée.
5. Base, dans l'ordre :
   - les 15 migrations de `PREPARATION_DEPLOIEMENT_B2_B4.md` ;
   - `20261124120000`, puis `20261125120000` ;
   - les 3 migrations du chantier ;
   - les scripts de données validés (PROD_01 à PROD_03, PROD_13).
6. Contrôles en production, en lecture : volumes, égalité entre le stock et la valorisation suivie, règles d'accès, permissions.
7. Ensuite seulement, et ligne par ligne sur validation : régularisations D-B, valorisations initiales (AR-6), création éventuelle de Kankan.
8. Nettoyage : variables d'aperçu de `hotfix/stock-prioritaire` et lien de partage associé.

---

## 13. Sauvegarde et retour arrière (livrable 8)

| Niveau | Comment | Limite |
|---|---|---|
| Code | Vercel « Instant Rollback » sur le déploiement précédent (`80283e6` en production) | Immédiat |
| Base, chantier | Scripts `supabase/rollback/20261204140000`, puis `20261204130000`, puis `20261204120000` (ordre inverse) | Refusé tant qu'un transfert est en route : le terminer ou l'annuler d'abord |
| Base, lot antérieur | Scripts de retour arrière des 17 migrations précédentes, déjà testés en chaîne sur Dev | — |
| Données | Sauvegarde de l'étape 2.3 | Restaurer fait perdre les saisies faites depuis : dernier recours |

**Principes :**
- **Aucune donnée métier n'est supprimée.** Sont conservés les documents validés (inventaires, bons, retours, PV, registre, historique des coûts) et leurs mouvements ; seules les tables vides sont supprimées.
- Les règles d'accès et droits retirés par S-09 sont restitués **à l'identique** depuis leur sauvegarde (vérifié par empreinte, 13/13).
- Sont conservés volontairement : les colonnes ajoutées (coûts de réception, seuils) et le type de frais « assurance » (correctif d'un refus préexistant).

---

## 14. Points bloquants résiduels (livrable 9)

| # | Point | Qui | Bloque |
|---|---|---|---|
| 1 | **Feu vert pour l'étape 1** (Dev et site de test, ensemble) | Vous | La campagne manuelle |
| 2 | **Campagne manuelle** sur le site de test (checklist du chantier) | Les équipes, vous | La production |
| 3 | **Décisions D-B** sur le classeur prérempli, puis exécution validée ligne par ligne. Les 58 produits en disponibilité commerciale négative bloqueront les acceptations tant qu'ils ne sont pas régularisés | Les équipes, vous | La mise en service commerciale |
| 4 | **Kankan n'existe pas en production.** Dépôts trouvés : Lambanyi, Siguiri, Conakry (inactif), Entrepôt Singapore. Le créer modifie la production | Vous | Non (à décider) |
| 5 | **AD-02** (FF-2026-08-0006 en USD), prérequis de la migration 15 du lot antérieur | Comptabilité, vous | La production |
| 6 | Autorisation finale de mise en production | Vous | La production |

**Points ouverts non bloquants, à confirmer :**
- la TVA avancée est exclue du coût, comme l'assurance : à confirmer avec le comptable ;
- la numérotation repart à zéro chaque année (`TYPE/AAAA/NNNNN`) : convient-elle ?
- les anciens ajustements sans sens enregistré sont traités comme des entrées dans la fiche de stock : à vérifier pendant D-B ;
- les avoirs brouillons existants devront recevoir un type avant leur émission ;
- la fenêtre « doublon possible » est sur les écrans devis et facture ; une émission par un autre chemin affiche le message de refus brut (le contrôle de la base reste le même).

---

## 15. Anomalies trouvées pendant le chantier (complément du registre, livrable 6)

| Réf. | Constat | Traitement |
|---|---|---|
| REG-10 | La base refusait les frais « assurance » des commandes CIF (contrainte trop stricte), alors que l'écran les propose | Corrigé dans le chantier : type accepté, exclu du coût |
| REG-11 | La tâche planifiée de relance des factures (`invoice-reminders`) n'est pas déclarée dans `vercel.json` : elle ne s'exécute jamais automatiquement | Reporté (hors stock) |
| REG-12 | Les numéros de BL et de BR sont attribués avant l'enregistrement : un enregistrement refusé peut laisser un trou dans la suite | Reporté (aucun doublon possible) |
| REG-13 | Liste des factures sans pagination (REG-06) : même famille que S-13 et S-16, corrigés pour le stock | Reporté |
