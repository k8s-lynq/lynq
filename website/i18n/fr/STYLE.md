# French style (`fr`)

## Voice

- **Who we sound like**: the French docs of Scaleway and Clever Cloud, and OCTO's engineering blog. A senior platform
  engineer explaining to a peer: calm, concrete, a little dry.
- **Address**: vous. Imperative for instructions ("Modifiez le template"), never "veuillez" or "il convient de". Drop
  "vous pouvez" when the imperative says the same.
- **Tense**: present. No future for what Lynq does ("Lynq crée", not "Lynq créera").
- **Subject**: name who acts ("Lynq supprime…", "le hub lit…"). Prefer an active verb to "est effectué par".
- Split long sentences. ":" and "donc" link cause and effect better than "ce qui permet de" or a present participle.

## Headings and buttons

- Headings: noun or infinitive, sentence case, no final period: "Installation", "Corriger la dérive". Questions are fine.
  Landing titles follow the same rule: one plain phrase, no slogan ("Déployer les changements de template par étapes").
- Buttons and menus: infinitive: "Essayer le Playground", "Copier". Table headers: one noun ("Signification", "Rôle").
- "Quick Start" is "Démarrage rapide", everywhere.

## Typography

- U+202F before `;` `!` `?`. U+00A0 before `:` and inside « ». None of this inside code, YAML (`maxSkew: 3`) or URLs.
- Apostrophe ’ in prose; ' only in code. Accents on capitals (État, À paraître).
- Numbers: decimal comma, U+202F for thousands, U+00A0 before a unit ("30 s", "50 %"). Versions and code unchanged.
- Quotes « ». No em-dash the English lacks; use a comma, colon or parentheses.
- Lists: capital and period for sentences, neither for fragments. No comma before "et" in a list.

## Stays in English

- LynqHub, LynqForm, LynqNode (masculine, plural in -s: "les LynqNodes"); "hub" alone is fine. Kubernetes kinds with their
  capital: un Deployment, un Service, une ConfigMap, un Secret, un Job. `pod`, `cluster`, `namespace` in lower case.
- Condition values as states, no article: "le LynqNode est Ready", "passe en Degraded".
- Infrastructure as Data, Server-Side Apply, Playground, Lynq Dashboard (and Problem Mode: "mode Problem").
- commit, pull request, webhook, label, tag, workload, release, chart, log, build, job, worker, CLI (la).
- Acronyms take no plural s: les CRD, les ID, les HPA.

## Terms

| English | French | Never |
|---|---|---|
| row / active row | ligne / ligne active | rangée, enregistrement |
| stack | une stack | pile |
| template | un template | modèle, gabarit |
| resource / resource set | ressource / ensemble de ressources | jeu de ressources |
| render (a template) | générer (the result), le rendu (the step) | « rend » with no object |
| sync | synchronisation, se synchroniser | synchro in docs |
| reconcile, reconciliation | réconcilier, réconciliation | rapprochement |
| apply (verb / noun) | appliquer / un apply | « application » for the act: it reads as "app" |
| spec (the field) | le spec (masculine, like le status) | la spec |
| re-apply, force-reapply | réappliquer, réapplication forcée | re-application |
| rollout | déploiement progressif in general prose; un rollout for a LynqForm's `status.rollout` | déroulement |
| drift | dérive | écart, drift |
| orphan | ressource orpheline | orphelin alone |
| re-adopt, re-adoption | reprendre en charge, reprise en charge | réadopter, réadoption |
| retain | conserver, garder | retenir |
| owner | propriétaire; "appartient à" | |
| field manager | field manager | gestionnaire de champs |
| conflict | conflit | |
| datasource | source de données | datasource |
| database | base de données, in full in a title, `seoTitle` or `description` | « base » alone (in Kustomize, a base is a directory) |
| the Playground runs a SQLite table | le Playground réunit le moteur et une table SQLite | faire tourner une table |
| customer / tenant | client / tenant (multi-tenant context only) | locataire |
| node | LynqNode for Lynq's; nœud only for a Kubernetes machine | nœud for a LynqNode |
| (lifecycle) hook | hook (de cycle de vie) | crochet |
| policy | politique | stratégie (that is "strategy") |
| dependency / dependent | dépendance / ressource dépendante, "qui en dépend" | dépendant (noun) |
| readiness, ready | "être prêt", état; readiness in technical prose; Ready as a status | disponibilité, préparation |
| degraded | dégradé; `Degraded` as a condition | |
| recovering | en cours de rétablissement | récupération |
| fail / failed | échouer / en échec | échoué (as an adjective) |
| skip | ignorer (a resource), sauter (a step) | passer outre |
| retry | retenter, relancer (a hook) | réessayer + object |
| timeout | délai (maximal); "dépasser son délai" | expiration for a duration |
| finalizer, garbage collector | finalizer, garbage collector | ramasse-miettes |
| snapshot, capture | capture | cliché |
| runbook, alert, metric | runbook, alerte, métrique | |
| monitoring / operate | supervision / exploitation | opérer, monitorer |
| dashboard | tableau de bord; Lynq Dashboard for ours | |
| operator, controller | opérateur, contrôleur | |
| cluster, namespace | cluster, namespace | grappe, espace de noms |
| upgrade / update | montée de version / mise à jour | mise à niveau |
| provision | créer, déployer | approvisionner |
| sign up | s'inscrire, inscription | souscription |
| workspace | espace de travail | |
| throttle, limit, pace | limiter, régler le rythme | throttler |
| maxSkew slot | place | créneau, emplacement |
| cleanup | nettoyage | |
| mapping | correspondance, mapper une colonne | |
| deprecated, breaking | déprécié, changement incompatible | obsolète in headings, cassant |
| custom (operator) | opérateur maison | personnalisé |

## Before → after

| English | Translated | Written |
|---|---|---|
| New customer? Just add a row. | Nouveau client ? Ajoutez simplement une ligne. | Un client de plus ? Une ligne de plus. |
| removes the stack when the row goes away | retire la pile lorsque la ligne s'en va | supprime la stack quand la ligne disparaît |
| Try Lynq on your own data | Essayez Lynq sur vos propres données | Essayez Lynq avec vos propres données |
| does not land on the cluster all at the same moment | n'atterrit pas sur le cluster au même moment | n'arrive pas d'un bloc sur le cluster |
| Lynq is not the right tool for everything. | Lynq n'est pas le bon outil pour tout. | Lynq ne convient pas à tout. |
| The Dashboard marks the ones that need attention | marque ceux qui nécessitent de l'attention | signale ceux qui demandent votre attention |
| Sound familiar? | Cela vous semble familier ? | Ça vous dit quelque chose ? |
| Is it a fit? | Est-ce un bon ajustement ? | Lynq est-il fait pour vous ? |
| ConfigMaps defines ConfigMap resources to create | Définit les ressources ConfigMap à créer | ConfigMaps à créer |
| Number of desired LynqNodes | Nombre de LynqNodes désirés | Nombre de LynqNodes voulus |
| Degraded=True now means something needs an operator | quelque chose nécessite un opérateur | une intervention est nécessaire |
| is resolved within one reconcile of the fix | dans une réconciliation de la correction | à la première réconciliation qui suit la correction |
| Lynq handles updates for you | Lynq adresse les mises à jour, en charge de… | Lynq s'occupe des mises à jour |
| Lynq supports PostgreSQL | Lynq supporte PostgreSQL | Lynq lit aussi PostgreSQL / prend en charge |
| allowing you to redeploy, causing… | permettant de redéployer, causant… | Vous pouvez ainsi redéployer ; résultat : … |
| in order to limit | afin de limiter | pour limiter |
