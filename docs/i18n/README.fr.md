<!-- source: 5666fefb4093 -->
<div align="center">

<img src="../../website/public/logo.png" alt="Lynq" width="160">

# Lynq

### Créer des ressources Kubernetes à partir des lignes d’une base de données

Lynq est un opérateur Kubernetes. Pour chaque ligne active, il crée une stack à partir de votre template
et la met à jour quand la ligne ou le template change. Si la ligne est désactivée ou supprimée, il supprime la stack.

[![License](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](https://opensource.org/licenses/Apache-2.0)
[![Artifact Hub](https://img.shields.io/endpoint?url=https://artifacthub.io/badge/repository/lynq)](https://artifacthub.io/packages/search?repo=lynq)
[![Build Status](https://github.com/k8s-lynq/lynq/actions/workflows/build-push.yml/badge.svg)](https://github.com/k8s-lynq/lynq/actions/workflows/build-push.yml)
[![Go Version](https://img.shields.io/github/go-mod/go-version/k8s-lynq/lynq)](../../go.mod)

[Démarrage rapide](https://lynq.sh/docs/quickstart) · [Playground](https://lynq.sh/playground) · [Docs](https://lynq.sh/docs/why) · [Exemples](https://lynq.sh/examples)

[English](../../README.md) · [한국어](README.ko.md) · [日本語](README.ja.md) · [简体中文](README.zh.md) · [Español](README.es.md) · [Deutsch](README.de.md) · [Français](README.fr.md) · [Português](README.pt.md)

</div>

<a href="https://lynq.sh/playground">
  <picture>
    <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme:dark)" srcset="../images/readme-still-dark.webp">
    <source media="(prefers-reduced-motion: reduce)" srcset="../images/readme-still-light.webp">
    <source media="(prefers-color-scheme: dark)" srcset="../images/readme-loop-dark.webp">
    <img src="../images/readme-loop-light.webp" width="100%" alt="À gauche, la table customers ; à droite, Kubernetes. Tant que la ligne omega est active, Lynq maintient un LynqNode, un Deployment et un Service nommés omega-web. Quand la ligne est désactivée, Lynq les supprime.">
  </picture>
</a>

## Ce qui change avec Lynq

| Aujourd’hui | Avec Lynq |
|---|---|
| L’inscription lance un script. Il plante à mi-chemin, alors vous ajoutez des relances et une file d’attente. | Insérez une ligne. Lynq crée la stack à la synchronisation suivante et retente ce qui échoue. |
| Un nouveau tag d’image, et il faut boucler sur tous les clients. | Modifiez un seul template. [maxSkew](https://lynq.sh/docs/reference/lynqform) limite le nombre de stacks mises à jour en même temps. |
| Un client est parti il y a des mois. Ses pods tournent toujours. | Désactivez la ligne. Lynq [supprime la stack](https://lynq.sh/docs/concepts/policies). |

Le principe est le même pour les environnements de preview, les sandboxes de développement et tout ce qui
correspond à une ligne dans une table.

## Exemple

Au départ, une table qui liste vos clients :

| id | active | image | plan |
|---|---|---|---|
| acme | true | nginx:1.27 | pro |
| beta | false | nginx:1.27 | basic |
| gamma | true | nginx:1.27 | basic |

Écrivez un template qui décrit ce que reçoit chaque client :

```yaml
apiVersion: operator.lynq.sh/v1
kind: LynqForm
metadata:
  name: web
spec:
  hubId: customers            # the LynqHub that reads the table
  deployments:
    - id: app
      nameTemplate: "{{ .uid }}-web"
      spec:
        apiVersion: apps/v1
        kind: Deployment
        # … image: "{{ .image }}"
  services:
    - id: svc
      nameTemplate: "{{ .uid }}-web"
      dependIds: [app]        # applied after the Deployment
      # …
```

Lynq crée un Deployment et un Service pour `acme` et pour `gamma`. `beta` est inactif : rien n’est
créé. Les fichiers complets sont dans [`examples/customer-web/`](../../examples/customer-web).

## Comment ça marche

| Ressource | Rôle |
|---|---|
| **LynqHub** | Lit les lignes de votre base de données, toutes les 30 secondes par défaut. |
| **LynqForm** | Définit les ressources créées pour chaque ligne, sous forme de templates Go. |
| **LynqNode** | Applique un LynqForm pour une ligne et indique si les ressources sont Ready. Lynq le crée pour vous. |

Vous pouvez aussi choisir ce que deviennent les ressources quand une ligne est supprimée
([politiques](https://lynq.sh/docs/concepts/policies)), et limiter le nombre de LynqNodes mis à jour en même temps
par un changement de template ([maxSkew](https://lynq.sh/docs/reference/lynqform)).

## Installation

```bash
helm repo add lynq https://k8s-lynq.github.io/lynq
helm install lynq lynq/lynq --namespace lynq-system --create-namespace
```

Suivez ensuite le [démarrage rapide](https://lynq.sh/docs/quickstart), ou
[essayez Lynq dans votre navigateur](https://lynq.sh/docs/try), sans rien installer.

## Lynq est-il fait pour vous ?

Lynq convient si une table liste déjà ce qui doit tourner, et si chaque ligne a besoin du même type de
stack avec des valeurs différentes. Avant de le choisir, sachez que :

- Il lit **MySQL, PostgreSQL et SQLite** ([sources de données](https://lynq.sh/docs/guides/datasource)).
- Il **interroge la base à intervalle régulier** : un changement de ligne est appliqué à la synchronisation suivante.
- Il ne gère **que des ressources Kubernetes**. Pour les ressources cloud, associez-le à [Crossplane](https://lynq.sh/docs/integrations/crossplane).
- Il n’a **pas d’étape de validation**. Si chaque changement doit être relu, préférez un workflow basé sur Git.

## Trouver ce qu’il vous faut

| Je veux… | Voir |
|---|---|
| Comprendre l’idée | [Pourquoi Lynq](https://lynq.sh/docs/why), [Architecture](https://lynq.sh/docs/concepts/how-it-works) |
| Voir le résultat d’un template sans cluster | [Playground](https://lynq.sh/playground), [`lynq render`](https://lynq.sh/docs/reference/cli) |
| Partir d’une configuration qui marche | [Exemples](https://lynq.sh/examples) |
| Écrire des templates | [Guide des templates](https://lynq.sh/docs/guides/templates), [référence LynqForm](https://lynq.sh/docs/reference/lynqform) |
| L’utiliser avec Argo CD ou Flux | [Argo CD](https://lynq.sh/docs/integrations/argocd), [Flux](https://lynq.sh/docs/integrations/flux) |
| L’exploiter en production | [Supervision](https://lynq.sh/docs/operate/monitoring), [Dashboard](https://lynq.sh/docs/operate/dashboard), [Montée de version](https://lynq.sh/docs/upgrade) |
| Résoudre un problème | [Dépannage](https://lynq.sh/docs/operate/troubleshooting), [Discussions](https://github.com/k8s-lynq/lynq/discussions) |
| Contribuer | [Guide de contribution](../../CONTRIBUTING.md), [Guide de développement](https://lynq.sh/docs/contribute/development) |

## État du projet

Utilisé en production. Testé de bout en bout sur Kubernetes v1.32 à v1.34. Sous licence [Apache 2.0](../../LICENSE).
