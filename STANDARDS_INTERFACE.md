# Standards d'interface du CRM GEG (décision du 30/12/2026)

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
