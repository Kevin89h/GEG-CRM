# Standards d'interface du CRM GEG (décisions des 30 et 31/12/2026)

À respecter pour toute page créée ou modifiée, dans tous les modules.

1. **Retour** : la flèche de retour vient de `src/components/layout/PageBar.tsx`, présente sur toutes les pages sauf l'accueil. Ne pas en ajouter une autre dans la page. Une nouvelle page de détail s'ajoute à la liste `LISTS` de ce fichier.
2. **Filtres conservés** : recherche, filtres, tri et onglets d'une liste utilisent `DataTable` ou `useSticky` (`src/lib/use-sticky.ts`), jamais un simple `useState`.
3. **Tirets courts** (-) seulement dans les écrans, messages et documents générés, y compris les textes écrits par la base.
4. **Libellés** : première lettre en majuscule, accents présents, un seul mot par notion. « Dépôt », jamais « Entrepôt ». Mouvements = ce qui a été réalisé. Opérations = ce qui reste à faire. Inventaires = comptages, écarts et ajustements.
5. **Rien ne disparaît** : aucun raccourci, bouton ou fonction existante n'est retiré sans l'accord de GEG.
6. **Ordinateur et mobile** : chaque page modifiée est vérifiée à 1400 px et à 375 px. Aucun texte, bouton ou menu coupé. Un tableau large défile horizontalement, en-tête et première colonne visibles.
7. **Permissions** : vérifiées dans l'interface, dans l'API et dans la base. Un masquage à l'écran ne suffit pas.
8. **Stock** : aucune quantité modifiable directement. Toute correction passe par un inventaire ou un ajustement justifié, validé par une autre personne.
9. **Avant livraison** : règles métier, mise en page, boutons, listes déroulantes, libellés, droits de chaque rôle, ordinateur et mobile, régressions. La réussite des tests automatisés ne vaut pas validation de l'interface.
10. **Livraison** : augmenter `VERSION` dans `src/lib/version.ts`, ajouter une ligne à `VERSIONS.md`, poser le tag `recette-x.y`.

## Simplicité et cohérence (décision du 31/12/2026, tout le CRM)

11. **L'essentiel d'abord** : les informations essentielles sont visibles immédiatement, sans défiler ni ouvrir un onglet.
12. **Le secondaire à portée** : il reste facilement accessible (onglet, menu « Actions » de `ActionMenu`, section repliable, infobulle `InfoTip`). Pas de texte explicatif permanent si une infobulle suffit.
13. **Pas de redondance** : une information ou un tableau n'est pas répété dans plusieurs onglets sans utilité.
14. **Formulaires et fiches cohérents** : création, modification et fiche enregistrée montrent les mêmes champs, dans le même ordre. Un ancien champ qui contient une donnée passe dans « Informations historiques » : il n'est ni effacé, ni renvoyé par le formulaire.
15. **Pas de nouveau champ** sans besoin métier identifié et validé par GEG.
16. **Navigation** : conserver les boutons de navigation ergonomiques et les flèches de retour.
17. **Pas de grand tableau vide** : une phrase simple lorsqu'il n'y a aucune donnée.
18. **Simplifier n'est pas supprimer** : aucune fonctionnalité, donnée historique ni contrôle métier ne disparaît.
19. **Textes sous les titres** (décision du 31/12/2026) : aucune phrase qui répète le titre ou explique une évidence.
    - Visible sous le titre : seulement ce qu'il faut pour lire les données (société, période, nombre) et les restrictions (« Soumis à la validation d'un autre Admin »), en quelques mots, sans point final.
    - Explication utile mais secondaire : icône d'information (`InfoTip`, ou `info` de `StockTitle`) à côté du titre concerné.
    - Alertes, refus et conséquences irréversibles : toujours visibles, jamais dans une infobulle.
    - Libellés courts, naturels et professionnels. La règle vaut pour tout nouvel écran.
