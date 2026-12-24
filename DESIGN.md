---
version: alpha
name: RPManager
description: Outil de jeu de rôle en direct pour un MJ et ses amis, sur PC, le soir ; l'interface est une figurine d'étain non peinte, la couleur appartient aux personnages et à la campagne.
colors:
  etain-creux: "#161615"     # champs de saisie
  etain-fond: "#1c1c1b"      # fond de page, scène
  etain-plateau: "#232321"   # colonnes, en-tête, rail, tiroirs
  etain-releve: "#2c2b29"    # fiche, ligne active, couches flottantes
  etain-saillie: "#353431"   # survol dans une couche flottante
  etain-poli: "#c9c5bb"      # interrupteur actif, action principale sans campagne
  texte: "#eceae4"
  texte-2: "#bcb8ae"
  texte-3: "#9a968c"
  texte-inerte: "#6f6c65"    # désactivé seulement
  encre-claire: "#141413"    # texte sur surface claire
  bord-champ: "#7a776f"
  reussite: "#72d394"
  echec: "#f2806f"
  campagne: "oklch(from var(--theme) clamp(0.72, l, 0.86) min(c, 0.13) h)"  # calculée, voir « Couleur de campagne »
typography:
  noms:
    fontFamily: Alegreya
    fontWeight: 700
    letterSpacing: -0.01em
    lineHeight: 1.2
  interface:
    fontFamily: Alegreya Sans
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1.45
  echelle: [12px, 14px, 16px, 19px, 22px, 28px]
rounded:
  commande: 4px
  panneau: 6px
  rond: 999px
spacing:
  serre: 4px
  proche: 8px
  interne: 12px
  bloc: 16px
  section: 24px
  zone: 32px
components:
  bouton-campagne:
    backgroundColor: "{colors.campagne}"
    textColor: "{colors.encre-claire}"
    rounded: "{rounded.commande}"
    height: 32px
    padding: 0 12px
  bouton:
    backgroundColor: transparent
    textColor: "{colors.texte}"
    border: 1px rgba(255,255,255,0.16)
    rounded: "{rounded.commande}"
    height: 32px
  champ:
    backgroundColor: "{colors.etain-creux}"
    border: "1px {colors.bord-champ}"
    rounded: "{rounded.commande}"
    height: 32px
---

# DESIGN.md — RPManager, direction « Étain »

**Seule source de vérité du système visuel.** Choisi le 2026-12-16 (direction A « Étain », avec deux emprunts à C : la hachure et « Ouvrir une fiche »). Appliqué aux 9 pages de `public/` lors de la refonte de décembre 2026. Tout nouvel écran part de ce document.

Fichiers :

| Fichier | Contenu |
|---|---|
| `public/css/tokens.css` | Polices (`@font-face`) et propriétés personnalisées. Aucun sélecteur d'élément : le charger ne change aucune page existante. |
| `public/css/composants.css` | Base (sous `body.etain` seulement) et composants. |
| `public/css/editeur.css` | Gabarit d'éditeur (G14), commun à `aventure-editor.html` et `editor.html` (lot 2). |
| `public/css/accueil.css` | Pages d'entrée : tableau de bord (`index.html`), connexion (`login.html`), mentions légales (`legal.html`) (lot 3). |
| `public/css/oneshot.css` | Parties OneShot en direct : MJ (`gm.html`) et joueur (`player.html`) (lot 4). |
| `public/css/musique.css` | Bibliothèque musicale et lecteur de séance : tiroir Musique du MJ (`adventure-gm.html`), ligne « Musique » du joueur (`adventure.html`). |
| `public/icones.svg` | Sprite d'icônes au trait. |
| `public/fonts/alegreya-variable.woff2` + `OFL.txt` | Alegreya (titres et noms), licence OFL 1.1 vérifiée dans le fichier. |

Ordre de chargement d'une page migrée :

```html
<link rel="stylesheet" href="/css/tokens.css">
<link rel="stylesheet" href="/css/composants.css">
<!-- puis, tant qu'elle existe, la feuille propre à la page -->
<body class="etain">
```

---

## 1. Intention

**Qui.** Un MJ, le soir, sur un portable de 1366 px, quatre amis en vocal. Il jette un coup d'œil entre deux phrases : *à qui le tour, qu'a donné ce jet, que vaut ce PNJ*. Ses joueurs voient la même table depuis leur fiche.

**Ce que ça doit faire ressentir.** Une figurine d'étain non peinte : grise, mate, discrète, solide. Le cadre se tait pour que deux couleurs déjà choisies par les utilisateurs parlent : celle de chaque personnage (`tokenColor`, sa « peinture ») et celle de la campagne (`themeColor`). Une partie de Hunter X Hunter est verte, une autre campagne a sa couleur, sans changer une ligne de CSS.

**Signature : la peinture des figurines.** La couleur d'un personnage le suit partout : anneau du jeton, pastille dans l'initiative, dans le journal, dans « À la table », dans « Ouvrir une fiche », portrait de la fiche. Le MJ reconnaît « le rose, c'est Aurore » sans lire.

**Un seul code de confidentialité.** La hachure veut dire « aucun joueur ne voit ceci », partout et seulement là.

---

## 2. Couleurs par rôle

Une seule teinte pour toute la structure (gris chaud, OKLCH h ≈ 100°) ; seule la clarté varie, de 0,20 à 0,32. Aucune surface n'a une autre teinte.

| Rôle | Token | Valeur | Où |
|---|---|---|---|
| Creux | `--etain-creux` | `#161615` | Champs : on y verse du contenu, ils sont plus bas que leur surface |
| Fond | `--etain-fond` | `#1c1c1b` | Fond de page, scène sous la carte |
| Plateau | `--etain-plateau` | `#232321` | En-tête, rail, tiroirs, colonne initiative + journal |
| Relevé | `--etain-releve` | `#2c2b29` | Fiche, ligne active, couches flottantes (liste, avis, modale), étiquette « Privé » |
| Saillie | `--etain-saillie` | `#353431` | Survol ou option active **dans** une couche flottante, rien d'autre |
| Étain poli | `--etain-poli` | `#c9c5bb` | Interrupteur actif, compteur de non-lus, action principale quand il n'y a pas de campagne |
| Filet | `--filet` | blanc 8 % | Séparations |
| Filet fort | `--filet-fort` | blanc 16 % | Contour des boutons, bord d'un panneau posé |
| Bord de champ | `--bord-champ` | `#7a776f` | Contour des champs et interrupteurs (≥ 3:1, WCAG 1.4.11) |
| Voile de survol / d'appui | `--voile-survol`, `--voile-appui` | blanc 6 % / 10 % | Survol et appui, valables sur toutes les surfaces |
| Texte | `--texte` | `#eceae4` | Principal |
| Texte secondaire | `--texte-2` | `#bcb8ae` | Contenu du journal, libellés, rôles |
| Texte discret | `--texte-3` | `#9a968c` | Méta, en-têtes de colonnes. **Interdit sur saillie et sur la hachure** |
| Texte inerte | `--texte-inerte` | `#6f6c65` | Commande désactivée seulement |
| Encre claire | `--encre-claire` | `#141413` | Texte sur campagne et sur étain poli |
| Réussite | `--reussite` | `#72d394` | Réussite critique (1d100 ≤ 5), point « connecté » |
| Échec | `--echec` | `#f2806f` | Échec critique (1d100 ≥ 95), erreur, danger |
| Peinture | `--peinture` | donnée (`tokenColor`) | Jeton, pastille, portrait. Posée en style en ligne : `style="--peinture:#cd10da"` |
| Campagne | `--campagne` | calculée depuis `--theme` | Voir § 3 |

Répartition visée sur l'écran de séance : environ 90 % d'étain, la carte (image du MJ) et les jetons pour la couleur, moins de 1 % de campagne.

---

## 3. Couleur de campagne (`themeColor`)

### 3.1 Calcul

Le JS pose `--theme` sur `<html>` (déjà le cas : `adventure-gm.html:431`, `adventure.html:470`, `gm.html:178`, `player.html:211`). `tokens.css` en tire `--campagne`, sans JS :

```css
--campagne: oklch(from var(--theme) clamp(0.72, l, 0.86) <chroma> h);
/* <chroma> = min(c, 0.13), ramené à 0 si c < 0.02 */
```

- **La teinte du MJ est conservée.** Seules la clarté (bornée entre 0,72 et 0,86) et la saturation (plafonnée à 0,13) changent.
- **Garanti pour toute couleur** (balayage des 360 teintes, saturations 0,02 à 0,37, clartés 0 à 1, puis 5 cas mesurés dans Chromium) :
  - texte `--encre-claire` sur `--campagne` : **≥ 6,98:1** ; sur `--campagne-survol` : ≥ 8,38:1 ; sur `--campagne-appui` : ≥ 6,47:1 ;
  - `--campagne` sur relevé : ≥ 5,36:1, sur plateau : ≥ 6,00:1 (repère visible même seul).
- **Le texte sur la couleur de campagne est toujours `--encre-claire`.** Aucun calcul blanc ou noir : la borne de clarté rend l'encre sombre toujours lisible.
- **Couleur sombre** (`#15374c`) : remontée à L 0,72, elle devient un bleu acier lisible (7,51:1 avec l'encre).
- **Couleur pâle** (`#f5e663`) : plafonnée à L 0,86 (12,22:1).
- **Couleur presque grise** (chroma < 0,02) : devient un gris neutre (Chromium déclare sa teinte « none », qui tirait vers le rose).
- **Repli.** Sans `--theme` (accueil, connexion) : la campagne vaut l'étain poli. Sans prise en charge de la syntaxe de couleur relative (`@supports` faux : Chromium < 119, Firefox < 128, Safari < 18) : la campagne vaut l'étain poli partout.
- **Élément qui porte sa propre campagne** (ligne d'aventure de l'accueil) : `class="campagne-locale" style="--theme:#…"`, sinon `--campagne` reste celle de la page.
- **À faire côté JS** : ne poser `--theme` que si la valeur est un `#rrggbb` valide (`/^#[0-9a-f]{6}$/i`). Une valeur invalide rendrait le fond du bouton principal transparent (propriété invalide au calcul).

### 3.2 Où la campagne a le droit d'apparaître (et nulle part ailleurs)

1. La **marque** de l'aventure : carré de 10 px devant son nom (`.marque-campagne`).
2. **Une** action principale par panneau (`.bouton--campagne`) : « Tour suivant : <nom> » dans la colonne, « Enregistrer la fiche » dans la fiche, « Enregistrer » d'une section d'éditeur, l'action d'une modale non destructive. Jamais deux dans le même panneau.
3. Le **repère « en cours »** : trait de 3 px de l'outil ouvert du rail et de la ligne d'initiative de celui qui joue.

### 3.3 Règle de garde contre « fond presque noir + un accent vif » (risque 1)

- **La campagne remplit, elle n'écrit jamais.** Aucun texte, aucun contour, aucune icône en `--campagne`.
- Pas de grand aplat : rien de plus large qu'un bouton. Pas de halo, pas d'ombre colorée, pas de dégradé, pas de lueur au survol.
- Saturation plafonnée à 0,13 : un vert acide (`#50a62b`, chroma 0,18) devient un vert sauge vif (`oklch(0.72 0.13 138)`), une couleur fluo ne passe jamais.
- Le fond n'est pas un noir teinté (`#0b0b0b`, `#111`) : l'étain le plus sombre est à L 0,20, et l'interface est faite de quatre clartés d'étain, pas d'un fond unique.
- Pas de police à chasse fixe, pas de libellé en capitales espacées.
- Contrôle : sur une capture de la séance, compter les éléments `--campagne` visibles. Plus de 4 : refuser.

### 3.4 Campagne rouge contre échec critique et danger (risque 2)

Une campagne rouge (`#e61942` devient `#eb8183`) est de la même famille que `--echec`. On ne change pas la teinte du MJ ; on sépare par la **forme** :

| | Campagne | Échec critique, erreur, danger |
|---|---|---|
| Forme | **Aplat** (bouton plein, carré, trait) | **Texte ou contour**, jamais d'aplat |
| Texte | Jamais | Toujours, et toujours **avec le mot** : « échec critique », « 120 dépasse le maximum de 99 », « Fermer la séance… » |
| Icône | Jamais | `i-attention` devant les erreurs |
| Où | En-tête, pied de panneau, ligne active | Journal (chiffre + mention), champs, bouton « Fermer la séance… » |

La couleur ne porte donc jamais seule le sens (WCAG 1.4.1) : un daltonien, ou un MJ dont la campagne est rouge, lit « échec critique ».

---

## 4. Typographie

- **Alegreya Sans** (`--police-interface`), 400 / 500 / 700 : tout le texte d'interface. Déjà servie (`public/fonts/alegreya-sans-*.woff2`).
- **Alegreya** (`--police-noms`), variable 400 à 900, utilisée en 700 : noms propres et titres (aventure, personnages, PNJ, titres de bloc, de tiroir, de modale, de page). Les noms ont une voix de livre ; l'interface reste neutre. Même famille, même dessinateur : les deux s'accordent sans effort.
- **Chiffres** : `font-variant-numeric: lining-nums` sur tout `body.etain` (Alegreya Sans a des chiffres elzéviriens par défaut, « 1 284 » descendrait sous la ligne). `.chiffres` ajoute `tabular-nums` pour les colonnes : scores, valeurs, dés, compteurs.
- **Pas d'italique** : aucun fichier italique n'est servi ; le navigateur fabriquerait un faux penché. La biographie d'un PNJ est en `--texte-2`, droite.
- **Casse de phrase partout.** Les capitales ne viennent que des données (« OUAIS OUAIS OUAIS »).

Échelle : six tailles, rapport ≈ 1,2 à partir de 14 px.

| Token | Taille | Police / graisse | Usage |
|---|---|---|---|
| `--taille-legende` | 12 px | Sans 400–500 | Libellés du rail, en-têtes de colonnes, étiquettes, méta, raccourcis |
| `--taille-corps` | 14 px | Sans 400 / 500 / 700 | Texte courant, commandes, champs, entrées du journal |
| `--taille-bloc` | 16 px | Alegreya 700, ou Sans 700 pour un dé | Titres de bloc (Initiative, Journal), titres de section de fiche, valeur d'un dé |
| `--taille-aventure` | 19 px | Alegreya 700 | Nom de l'aventure dans l'en-tête, titre de modale |
| `--taille-fiche` | 22 px | Alegreya 700 | Nom dans la fiche, titre d'une erreur pleine page |
| `--taille-page` | 28 px | Alegreya 700, −0,015 em | Titre de page hors séance (accueil, éditeurs) |

La hiérarchie passe d'abord par la graisse et la couleur (`--texte`, `--texte-2`, `--texte-3`), ensuite par la taille. Interlignes : 1,2 pour les noms et titres, 1,45 pour le texte.

Remplace 41 tailles (audit) par 6. Une 7ᵉ taille demande une ligne ici avant d'être utilisée.

---

## 5. Espacement, mesures, formes

**Base 4 px.** `--espace-serre` 4, `--espace-proche` 8, `--espace-interne` 12, `--espace-bloc` 16, `--espace-section` 24, `--espace-zone` 32. Densité moyenne : lignes de 32 px, texte de 14 px.

**Mesures de structure** (`03-structure.md`) : commande 32 px (28 en tableau), ligne 32 px, en-tête 44 px, bande « À la table » 40 px, rail 64 px, tiroir 300 px, colonne et fiche 320 px (340 px dès 1440 px de large, `--largeur-colonne`).

**Rayons : trois.** `--rayon-commande` 4 px (boutons, champs, étiquettes, lignes), `--rayon-panneau` 6 px (couches flottantes), `--rayon-rond` (jetons, pastilles, interrupteur, puces de joueur). Les panneaux posés (colonnes, tiroirs, fiche) n'ont pas de rayon : ils touchent les bords. Remplace 13 rayons.

**Élévations : deux.**
- **Posé** (`--elevation-posee` : aucune ombre). La profondeur vient de la clarté (creux < fond < plateau < relevé) et d'un filet.
- **Flottant** (`--elevation-flottante` : anneau blanc 10 % + ombre 0 12 32 noire 55 %). Seulement ce qui passe au-dessus d'autre chose : barre du jeton sur la carte, liste « Ouvrir une fiche », suggestions `/mp`, avis, modale.

Aucune autre ombre. Pas de flou d'arrière-plan.

**Mouvement.** `--duree-reflexe` 120 ms (survol, appui), `--duree-panneau` 200 ms (tiroir, fiche, liste, avis, modale), `--courbe-sortie` `cubic-bezier(0.23, 1, 0.32, 1)`. Seuls `transform` et `opacity` sont animés. Appui : `scale(0.97)`. Rien n'apparaît depuis `scale(0)`. Pas d'animation sur les gestes répétés au clavier (déplacer un jeton, « Tour suivant »). `prefers-reduced-motion` : animations ramenées à 1 ms.

---

## 6. Hachure « aucun joueur ne voit ceci »

`--hachure` : traits à 135°, blanc chaud à 6 %, 2 px sur 7. `--hachure-forte` (22 %) seulement sur la carte, où le fond est une image.

**Un seul sens. Jamais décorative.** Elle s'applique uniquement là où le MJ pourrait croire que la table voit la même chose que lui :

| Où | Classe | Condition |
|---|---|---|
| Cadre de la carte en préparation + étiquette « Invisible des joueurs » | `.cadre-invisible`, `.etiquette-carte` | `nowShowing && !mapVisible` |
| Case de brouillard non révélée (aperçu MJ) | `.brouillard-case` | `fog.enabled`, case absente de `revealedCells` |
| Anneau d'un jeton de PNJ ou de décor caché par le brouillard + « caché » dans son nom | `.jeton.est-cache` | règle de `isTokenHiddenByFog` |
| Compétence cachée (fiche, barre du jeton) + étiquette « MJ seul » | `.competence--cachee`, `.bouton--jet.est-cachee` | `hiddenSkills` |
| Entrée du journal + étiquette « MJ seul » | `.entree--mj-seul` | `visibility === 'gm'` |

**Pas de hachure** pour un message ou un jet privé (un joueur le voit) : étiquette texte « Privé » ou « Privé, au MJ » avec `i-prive`. Côté joueur (`adventure.html`), **aucune hachure** : rien de ce qu'il voit n'est « invisible des joueurs » (le serveur ne lui envoie pas les entrées `visibility: 'gm'`, et la page les écarte encore par défense). Ses entrées privées portent « Privé, au MJ » (les siennes) ou « Privé, du MJ » (message du MJ). Ni pour les notes du chapitre, les fiches PNJ, le tiroir : tout l'écran du MJ est privé.

**Texte posé sur la hachure** : `--texte`, `--texte-2`, `--reussite`, `--echec` seulement (tous ≥ 4,6:1, § 10). L'étiquette « MJ seul » a un fond plein (`--etain-creux`).

---

## 7. Icônes

Sprite local `public/icones.svg` : 44 symboles dessinés pour le produit, grille 24, trait 1,6 posé par `.icone`, `currentColor`. Tailles : 18 px (`.icone`), 20 px dans le rail (`.icone--rail`), 14 px dans les étiquettes (`.icone--petite`).

```html
<svg class="icone" aria-hidden="true"><use href="/icones.svg#i-de"/></svg>
```

**Toujours avec un libellé visible.** Exceptions, avec `aria-label` obligatoire et nommant l'objet (« Retirer Kirua de l'initiative ») : fermer, ajouter, plus d'actions, envoyer, retirer, lancer dans une ligne du tableau des statistiques, commandes du lecteur de musique (lecture/pause, précédente, suivante, aléatoire, boucle, couper le son) et actions d'une ligne de la bibliothèque musicale (renommer, ranger, supprimer, jouer un dossier au hasard).

| Icône | Usage |
|---|---|
| `i-chapitre`, `i-cartes`, `i-pnj`, `i-decor`, `i-musique`, `i-brouillard` | Les six outils du rail (coulisses) |
| `i-de` | « Lancer » : dés libres, statistiques, compétences, barre du jeton |
| `i-initiative` | « Ajouter à l'initiative » (fiche) |
| `i-tour-suivant` | Réservée : « Tour suivant » reste en texte seul |
| `i-ko` | « Marquer KO » |
| `i-placer` | « Placer sur la carte » |
| `i-peindre` | « Peindre : révéler / masquer », indicateur de peinture sur la carte |
| `i-grille` | « Grille » (outils de la carte) |
| `i-visible` | « Montrer aux joueurs », « Tout révéler » |
| `i-cache` | « MJ seul », « Invisible des joueurs », « Masquer aux joueurs », « Tout masquer » |
| `i-prive` | « Privé », « Privé, au MJ » (messages et jets privés) |
| `i-fermer` | Fermer un tiroir, la fiche, une modale |
| `i-ajouter`, `i-retirer` | Ajouter (participants, compétence), retirer (de l'initiative, une compétence) |
| `i-actions` | Menu « plus d'actions » |
| `i-envoyer` | Envoyer un message du journal |
| `i-loupe` | « Ouvrir une fiche », champs de recherche |
| `i-modifier` | « Modifier », « Modifier dans l'éditeur » |
| `i-supprimer` | « Supprimer… » (éditeurs, accueil) |
| `i-copier` | « Copier le lien joueur » |
| `i-televerser` | « Ajouter une carte / musique / un décor », « Déposer un document » |
| `i-document` | Document d'inventaire |
| `i-recharger` | « Vérifier à nouveau » (joueur qui attend l'ouverture) |
| `i-lecture`, `i-arret` | « Lancer pour tous », « Arrêter » (musique) |
| `i-pause`, `i-precedent`, `i-suivant`, `i-aleatoire`, `i-boucle`, `i-boucle-une` | Commandes du lecteur de musique ; `i-aleatoire` aussi pour « jouer un dossier au hasard » |
| `i-volume`, `i-muet` | Couper le son pour soi (MJ et joueur) : `i-muet` = `i-volume` barré d’une croix ; `i-volume` marque aussi la piste qui joue |
| `i-dossier`, `i-chevron` | Dossiers de la bibliothèque musicale (nouveau, ranger, déplier) |
| `i-lumiere` | Lumières de la scène, de nuit (outil « Lumière » du tiroir Scène, marqueur d'une lumière sur la carte) |
| `i-reglages` | « Mon profil » (fiche identité VGAMES et réglages de l'utilisateur, à côté de son nom) |
| `i-deconnexion` | « Déconnexion » |
| `i-info`, `i-attention`, `i-valide` | Avis d'information, erreur ou connexion perdue, « Enregistré » |

Aucun émoji dans l'interface : une icône de ce sprite, toujours avec son libellé.

---

## 8. Composants

Tous dans `public/css/composants.css`. États communs à tout élément interactif : repos, survol, appui, **focus clavier visible**, désactivé. Les états marqués par ARIA (`aria-pressed`, `aria-expanded`, `aria-current`, `aria-selected`, `aria-invalid`, `aria-checked`, `aria-busy`, `aria-disabled`) sont la seule source de style d'état : pas de classe `.active` parallèle.

### Bouton — `.bouton`
- **Rôle** : déclencher une action. `<button>` pour une action, `<a>` pour une navigation (même classe).
- **Variantes** : `.bouton` secondaire (contour `--filet-fort`) ; `.bouton--campagne` principal (aplat campagne, encre claire, 700) ; `.bouton--danger` (texte et contour `--echec`, survol teinté à 6 %, jamais plein) ; `.bouton--discret` (sans contour, `--texte-2`) ; `.bouton--icone` (carré, `aria-label`) ; `.bouton--petit` (28 px) ; `.bouton--large` ; `.bouton--jet` (barre du jeton : nom + formule en `small`).
- **États** : survol (voile 6 %, ou campagne +0,05 de clarté) ; appui (voile 10 %, `scale(0.97)`) ; focus (anneau 2 px `--texte`, écart 2 px) ; `disabled` ou `aria-disabled="true"` (couleur retirée, `--texte-inerte`, contour `--filet`) ; `aria-pressed="true"` (bascule : fond relevé, double contour) ; `aria-busy="true"` (rouet devant le libellé ; le JS change le libellé en « Enregistrement… »).
- **Contenu long** : `white-space: nowrap` ; le conteneur décide (la barre du jeton passe à la ligne). Libellés qui disent ce qu'ils font (« Mener la séance », pas « Valider »).
- **Ne pas** : deux `.bouton--campagne` dans un même panneau ; un `.bouton--campagne` pour une action destructive ; un `<div onclick>`. Préférer `aria-disabled` à `disabled` quand une explication doit rester lisible au clavier (jets en séance fermée).

### Champ — `.champ`, `.libelle`, `.aide`, `.champ-erreur`
- **Rôle** : saisir. Fond creux, contour `--bord-champ` à 3:1 (c'est lui qui dit « on écrit ici »).
- **Variantes** : `.champ--petit` (28 px), `.champ--nombre` (centré, chiffres tabulaires), `textarea.champ`.
- **États** : survol (contour `--texte-3`) ; focus (anneau + contour `--texte-2`) ; `aria-invalid="true"` (contour et texte `--echec`) + `.champ-erreur` avec `i-attention` et une phrase qui dit la règle (« 120 dépasse le maximum de 99. »), reliée par `aria-describedby` ; `disabled` ; `readonly` (sans fond, texte secondaire).
- **Ne pas** : un texte d'exemple à la place du libellé ; une erreur rouge sans phrase.

### Sélecteur — `<span class="selecteur"><select class="champ">`
- Le `<select>` natif garde son clavier et sa liste ; seul le chevron est dessiné. États du champ, plus `disabled` (chevron inerte).
- **Ne pas** l'utiliser pour plus de ~15 options à chercher : préférer une liste filtrable (combobox).

### Interrupteur — `<button class="interrupteur" role="switch" aria-checked>`
- **Rôle** : réglage qui agit tout de suite (« Carte visible des joueurs », « Brouillard sur cette carte »).
- **États** : inactif (piste creuse, curseur `--texte-3` à gauche) ; actif (piste étain poli, curseur encre à droite) ; survol ; focus ; `disabled` (« Aucune carte sur la table »). L'état se lit à la **position** du curseur.
- **Ne pas** le colorer de la campagne ; ne pas l'utiliser pour une action qui demande confirmation.

### Onglets — `.onglets`, `.onglet[aria-selected]`, `.compteur`
- **Seulement** pour le OneShot joueur sous 1024 px (`03-structure.md` Q10). La séance Aventure n'en a plus.
- Onglet actif : texte `--texte` + trait de 2 px `--texte` (pas la campagne). Compteur de non-lus : chiffre sur étain poli, doublé d'un texte pour lecteur d'écran.

### Coulisses (rail d'outils) — `.coulisses`, `.coulisses__outil[aria-expanded]`
- 64 px, icône au-dessus du libellé (12 px), séparateur entre préparation et outils continus.
- **États** : survol ; ouvert (`aria-expanded="true"` : fond relevé + trait de campagne à gauche) ; focus ; `.coulisses__signal` (point clair : musique en cours, brouillard actif, peinture), doublé d'un texte `.lecteur-seul`.
- **Ne pas** retirer les libellés, ni en faire une barre d'onglets exclusive.

### Tiroir — `.tiroir`, `__tete`, `__titre[tabindex=-1]`, `__contexte`, `__fermer`, `__corps`, `__pied`
- 300 px, contre le rail, **par-dessus** la carte (Q1 révisé, 03-structure.md §10) : le cadre de la carte ne change jamais de taille, l'image et les jetons ne bougent pas. Fond opaque, élévation flottante, s'arrête au-dessus de la bande « À la table ». Les commandes posées sur la carte (outils, barre du jeton, avis, états) se décalent de sa largeur (`--masque-gauche`, posée par `.seance[data-tiroir]`). Non modal. Focus sur le titre à l'ouverture, `Échap` rend le focus au bouton du rail.
- Listes internes : `.liste`, `.liste__groupe`, `.liste__ligne[aria-current]`, `.liste__texte` (tronqué avec « … » et `title`), `.liste__meta`.
- **État vide** : `.etat-vide` avec une phrase qui dit quoi faire (« Ajoutez une image : … ») et l'action en pied.

### Fiche — `.fiche`, `__tete`, `__portrait`, `__nom`, `__role`, `__corps`, `__section`, `__titre`, `__pied`, `__statut`
- Panneau de 320/340 px contre la colonne, fond relevé, **par-dessus** la carte (comme le tiroir ; `--masque-droite` par `.seance[data-fiche]`), élévation flottante. En-tête et pied fixes, corps qui défile. Sous 1600 px, un seul panneau (tiroir ou fiche) à la fois.
- Portrait 40 px : peinture + double anneau, initiale dont l'encre bascule seule du blanc au noir selon la luminance de la peinture (`--encre-jeton`, ≥ 4,58:1).
- Statistiques : `.fiche-stats` (4 colonnes ; `--sans-modif` : 3), `.fiche-stats__entete`, `.fiche-stats__nom`, champs `.champ--petit.champ--nombre`, bouton dé icône seule. Erreur : `.champ-erreur` sur toute la ligne.
- Compétences : `.competence`, `__nom`, `__detail`, `__actions` ; cachée : `.competence--cachee` + étiquette « MJ seul ».
- Pied : `.fiche__statut` (« Enregistré à 21 h 42 », `role="status"`) à gauche, une action campagne à droite.
- **Contenu long** : nom sur plusieurs lignes (`overflow-wrap: anywhere`), nom de statistique tronqué.
- **Ne pas** en faire une modale (pas de voile, pas de piège de focus).

### Ligne d'initiative — `.initiative__liste`, `.init-ligne`
- Grille : score, pastille, nom (tronqué), type, retirer. 32 px. Au-delà de 6 lignes, la liste défile.
- **États** : survol ; celui qui joue (`aria-current="true"` : fond relevé, nom 700, trait de campagne, type remplacé par le mot « joue ») ; KO (`.est-ko` : nom barré `--texte-3`, pastille évidée, type « KO ») ; score modifiable (`.champ` de 24 px dans `__score`).
- Hors combat : `.initiative__vide`, une ligne de 36 px. « Tour suivant : <nom> » : `.initiative__suivant` > `.bouton--campagne.bouton--large`.

### Notes du chapitre — `<details class="notes-chapitre">`
- Repliées sur une ligne (titre + début du texte, ou « Aucune note pour « Elections ». » en `--texte-3`), dépliées en place jusqu'à 40 % de hauteur.

### Entrée de journal — `.entree`
- Grille : pastille (peinture de l'auteur ; `.pastille--mj` évidée pour le MJ), auteur 700 + heure, contenu `--texte-2` avec l'objet en `.entree__quoi`.
- **Variantes** :
  - message : texte seul ;
  - jet public : `.des` > `.des__type` (« 1d100 ») + `.des__valeur` (16 px, 700, tabulaire) ;
  - jet ou message privé : `.etiquette` + `i-prive` « Privé » ou « Privé, au MJ » ;
  - MJ seul : `.entree--mj-seul` (hachure) + `.etiquette--mj-seul` + `i-cache` ;
  - critique : `.des__valeur--reussite` / `--echec` **et** `.mention-critique--reussite` « réussite critique » / `--echec` « échec critique » (mot obligatoire) ;
  - événement de séance : `.entree--evenement` (12 px, `--texte-3`, sans pastille).
- Dés libres `.journal__des`, saisie `.journal__saisie`, suggestions `/mp` `.journal__suggestions` (vers le haut, options `.ouvrir-fiche__option`).
- **Contenu long** : retour à la ligne (`overflow-wrap: anywhere`).
- **Ne pas** préfixer d'émoji ; l'émoji `authorIcon` envoyé par le serveur pour le MJ (`server.js:903`) n'est pas affiché : la pastille `--mj` le remplace.

### Jeton de carte — `.jeton`, `.jeton__nom`
- Peinture + double anneau (sombre 2 px puis clair 1 px) : un jeton `#15374c` (1,4:1 seul sur le fond) reste visible. Taille : `--taille-jeton` (le JS la règle sur la case).
- **États** : normal ; sélectionné (`.est-selectionne` : anneau clair plein) ; actif, c'est son tour (`.est-actif` : anneau de sa propre peinture + anneau clair) ; actif et sélectionné ; caché aux joueurs (`.est-cache` : halo hachuré, « caché » dans le nom) ; KO (`.est-ko` : peinture éteinte, croix, « KO » dans le nom) ; focus clavier (anneau `--texte` à 5 px).
- Barre d'action `.barre-jeton` (flottante) : `.barre-jeton__qui` (bouton : ouvre la fiche), `.bouton--jet`, `.barre-jeton__aide`.
- Bande « À la table » `.a-la-table`, puces `.puce-joueur` (`.est-hors-ligne` : contour pointillé + « hors ligne »).

### Plateau (couches de la carte) — `.plateau__*` (ajouté au pilote, partagé avec la séance joueur)
- `.plateau__defilement` (défilement et glisser de la carte, `.est-deplace` pendant le glisser), `.plateau__contenu` (taille posée par le JS pour le zoom local ; fixe `--taille-jeton` à `--cell-size`), `.plateau__media` (image en `object-fit: contain`), `.plateau__grille` (grille tactique en `--filet-fort`, case `--cell-size`), `.plateau__couche` (brouillard, jetons, pings ; `--pings` au-dessus).
- Jetons posés : `.jeton__image` (image ronde du jeton), `.jeton--decor` (décor : ni anneau ni peinture, image entière), `.jeton.est-deplace` (pendant le glisser). Cases de brouillard : `.brouillard-case` positionnée, hachure calée sur toute la carte par `--brouillard-l` / `--brouillard-h` posées sur la couche, pour que les traits se suivent d'une case à l'autre.
- `.plateau__ping` : cercle de 160 px qui part de `scale(0.06)` et s'efface en 1 s ; `--ping-color` est une donnée (couleur du jeton sélectionné), validée `#rrggbb` avant d'être posée. Avec `prefers-reduced-motion` : cercle fixe de 40 × 40 px réels, contour 3 px, `translate(-50%, -50%)` sans aucune échelle, visible 1,2 s puis retiré (lot 1, N5).
- `.repere-ping` (+ `__point`) : quand un ping tombe sous un panneau ouvert (tiroir, fiche), une étiquette « Ping sous la fiche / le tiroir » est posée au bord du panneau, à la hauteur du ping, 1,6 s, et l'annonce de la carte le dit (lot 1, N6). Fond relevé, élévation flottante, `pointer-events: none`.
- `.brouillard-masque` : case de brouillard vue par un **joueur** : opaque (`--etain-creux`), sans hachure (le joueur ne voit pas dessous ; la hachure reste l'aperçu du MJ).
- **Jetons sous un panneau** (règle de comportement, lot 1, N1) : un jeton focalisable dont le centre est sous un tiroir ou une fiche ouverts passe à `tabindex="-1"` (recalculé à l'ouverture et à la fermeture des panneaux, à chaque rendu des jetons, au zoom et au défilement) ; s'il était sélectionné, la sélection est retirée et annoncée.
- **Annonce de la carte** (`#annonce-carte`, `role="status"`) : sélection et désélection d'un jeton annoncées ; le texte est vidé 5 s plus tard.
- **Ne pas** ajouter de marge, bordure ou rembourrage dans le conteneur de la carte : positions en %, géométrie du brouillard (`getFogGeometry`) intouchée.

### Gabarit de séance — `.page-seance`, `.seance`, `.scene`, `.scene__carte`, `.scene__haut`, `.scene__etat` (commun MJ et joueur depuis le lot 1)
- Règles déplacées de `seance-mj.css` vers `composants.css` § 15 ter : en-tête qui cède la place, panneaux (`.tiroir`, `.fiche`) par-dessus la carte avec `--masque-gauche` / `--masque-droite`, `--bas-panneaux` (0 ; le MJ y réserve la bande « À la table »), commandes posées sur la carte, états de la carte, barre du jeton, avis, contenus communs de fiche (`.fiche__fermee`, `.documents`, `.competence-edition`…), journal, modales, `.page-erreur`.
- **Sous 1024 px** (zoom 200 %) : la colonne initiative + journal devient un tiroir **modal** à droite (`role="dialog"`, `aria-modal`, `aria-labelledby` posés par le JS seulement dans ce mode ; `inert` sur tout le reste ; Tab qui boucle ; fiche et tiroir fermés à l'ouverture ; `F` ignoré) (lot 1, N2). La liste « Ouvrir une fiche » est ancrée à droite du champ et ne dépasse jamais `100vw − 16 px` (N4).
- La carte focalisable est une `role="region" aria-label="Carte"`, consigne clavier en `.lecteur-seul` reliée par `aria-describedby` (N3).

### En-tête d'application (G13) — `.entete-app`, `__marque`, `__droite`, `__qui` ; `.page-app__contenu`, `.titre-page`, `.avis-pile--page`
- Pages hors séance : 44 px, plateau, nom « RPManager » en Alegreya 19 (lien vers `/`), à droite « Tableau de bord », pseudo (tronqué), « Déconnexion ». Contenu dans `.page-app__contenu` (mesure de lecture : 720 px max, marges `--espace-zone`), titre `.titre-page` (28 px). Avis de ces pages : `.avis-pile.avis-pile--page` (fixe, sous l'en-tête). Créé au lot 1 (`adventure.html`), à reprendre aux lots 2 et 3.
- **Hauteur minimale** 44 px, pas fixe : l'en-tête et sa partie droite passent à la ligne quand la place manque (zoom 400 %, éditeur chargé) au lieu de déborder (lot 2, Mo2, WCAG 1.4.10).
- Contexte de page (éditeurs, `editeur.css`) : `.entete-app__contexte` après la marque, séparé par un filet : `.marque-campagne`, `.entete-app__titre` (nom de l'aventure, Alegreya 16, tronqué à 320 px avec `title`), étiquette du type.

### Case à cocher — `<label class="case"><input type="checkbox"><span>…</span></label>`
- **Rôle** : réglage enregistré plus tard avec le formulaire (« Activer les modificateurs »), choix multiple dans une liste (PNJ, cartes, musiques d'un chapitre). L'interrupteur reste réservé à ce qui agit tout de suite.
- Case native de 16 px (clavier et état natifs), `accent-color: --etain-poli` ; libellé `--texte` qui passe à la ligne. Désactivée : libellé `--texte-inerte`. Ajoutée au lot 2.

### Gabarit d'éditeur (G14) — `public/css/editeur.css` (`aventure-editor.html`, `editor.html`)
- `<body class="etain corps-editeur">` (pose `color-scheme: dark` pour les contrôles natifs). `.page-editeur` > G13 + `.editeur` (grille **200 px** | contenu) + `.etat-erreur--page` (introuvable, remplace l'éditeur).
- Navigation `.editeur__nav` collante : `.editor-nav-item[data-section]` ↔ `section#section-*` (`hidden`), état par `aria-current="true"` (fond relevé, 700 ; pas de trait coloré) ; verrouillé par `aria-disabled="true"` + raison visible `.editeur-nav__verrou` reliée par `aria-describedby` ; compte `.editeur-nav__compte`. Flèches haut/bas entre les sections.
- Section : `.editor-section` (**880 px** max), `.section-tete` (titre `.titre-page` + `.section-tete__aide`, action principale à droite), `.champs` / `.champ-bloc` / `.rangee-champs`, `.sous-titre` (Alegreya 16).
- `.barre-enregistrement` (collée en bas de la section qui a son propre enregistrement, ou de tout l'éditeur OneShot) : `.barre-enregistrement__statut[data-etat="modifie|erreur|ok"]` (`role="status"`) à gauche, une action campagne à droite.
- Listes : `.liste-editeur` > `.ligne-editeur` (`__visuel` jeton peint 32 px, `__numero`, `__texte` > `__nom` tronqué + `__meta`, `__actions` « Modifier » / « Supprimer… ») ; `.liste-vide`, `.liste-editeur__erreur` (« Impossible de charger… Réessayer »).
- Médiathèque : `.zones-depot` > `.zone-depot` (bord pointillé `--bord-champ`, `.est-survolee` pendant un glisser, `__etat` pour l'envoi et son échec) ; `.vignettes` > `.vignette` (`--decor` : image entière) ; musiques en `.ligne-editeur` avec lecteur natif.
- Modales de formulaire : `.modale--large`, `.modale__section` (identité, statistiques, compétences), `.modale__statut[data-etat]` dans le pied ; `.jeton-edition` / `.jeton-apercu` ; `.fiche-stats--edition` (`--avec-modif`) ; `.bloc-competences` (`--cachees` : **hachure** + « MJ seul », G11) avec lignes `.competence-edition` (`--sans-de` pour le OneShot) ; `.liste-a-cocher` filtrable + `.libelle-ligne__compte`.
- Scénario OneShot : `.etapes` > `.etape` (numéro, titre, détails, retirer).
- Sous 1024 px : une colonne, navigation en rangée qui passe à la ligne, modales à marges réduites ; aucun défilement horizontal.

### Pages d'entrée (lot 3) — `public/css/accueil.css` (`index.html`, `login.html`, `legal.html`)
- `<body class="etain corps-accueil">` (`color-scheme: dark`) ; `.page-app` (en-tête G13, `main`, `.pied-app` « Mentions légales et confidentialité » toujours en bas).
- **Tableau de bord** : les deux vues « Mes roleplays » / « Mes personnages » sont une navigation dans l'en-tête G13 (`.accueil-nav` > `.accueil-nav__lien[data-tab][aria-current]`, même état que la navigation d'éditeur : fond relevé, 700) — pas des `.onglets`, réservés au OneShot joueur. Contenu `.accueil` (**880 px**, comme une section d'éditeur), tête `.accueil__tete` (titre de page + une action campagne « Créer un roleplay »), `.accueil__compte`.
- Liste à lignes `.liste-rp` > `.ligne-rp.campagne-locale` (`--theme` posé seulement si `#rrggbb`) : `.marque-campagne`, `__tete` (nom Alegreya 19 + étiquettes contour type et rôle), `__meta` (joueurs max, personnages), `__desc` (une ligne tronquée avec `title`), `__actions` (une action campagne **par ligne** : chaque ligne porte sa propre campagne ; « Supprimer… » `.bouton--danger` à l'extrémité droite, `.ligne-rp__supprimer`). Chaque libellé d'action porte le nom du roleplay en `.lecteur-seul` dans le même `<span>` (« Supprimer Hunter X Hunter… »). Variante `.ligne-rp--personnage` : `.ligne-rp__jeton` 32 px (image ou initiale), `.ligne-rp__aventure` (marque + nom de l'aventure).
- États : `.liste-rp__etat` (chargement `.chargement`, vide `.etat-vide`, erreur `.liste-rp__erreur` + « Réessayer »). `.parties-en-cours` : parties OneShot lancées depuis la page (code `.code-partie` en chiffres tabulaires, pas de chasse fixe).
- Modales : `.choix-type` (deux liens bordés, titre Alegreya 16), `.partie` (`__code` 28 px, lien des joueurs en `.champ[readonly]`, `__actions`), `.message-erreur` (texte `--echec` + `i-attention`). Page derrière une modale : `#page` rendu `inert` ; avis (`#toast-container`, `#avis-alerte`) hors de `#page`.
- **Connexion** : `.connexion` (**400 px**, centrée) > `.connexion__carte` (plateau, filet, rayon commande) ; `.connexion__erreur` (contour et texte `--echec`, `i-attention`, `role="alert"`, au-dessus des actions) ; `.connexion__etape` (`hidden`) ; erreurs de champ `.champ-erreur` reliées par `aria-describedby`.
- **Mentions légales** : `.document-legal`, colonne de **70 caractères**, texte 16 px (`--taille-bloc`, taille existante employée pour la lecture longue), sections séparées par un filet, `h2.titre-page`, `h3` Alegreya 19, `.document-legal__date` ; liens soulignés `--texte`.

### Parties OneShot (lot 4) — `public/css/oneshot.css` (`gm.html`, `player.html`)
- `<body class="etain corps-oneshot">` (`color-scheme: dark`) ; `.page-oneshot` (`#page`, rendu `inert` derrière une modale ; avis `#toast-container` et `#avis-alerte` hors de `#page`). En-tête G1 `.entete-seance` qui **passe à la ligne** au lieu de déborder (zoom 200 %), comme `.entete-app`.
- **Code de la partie** (D14) : `.code-session` (`__libelle` 12 px `--texte-2`, `__valeur` 19 px 700 en `.chiffres`, pas de chasse fixe) ; côté joueur `.rejoindre__code-valeur` en 28 px. Phase en texte `.etape-partie` (« Salle d'attente », « Choix des personnages », « Partie en cours ») ; connexion en `.etat-seance[data-etat]` + `.bandeau-connexion` (G12).
- **MJ, atelier à deux zones** : `.atelier` > `__principal` (contenu **880 px** max) | `__colonne` (plateau, `--largeur-colonne`). Blocs `.bloc-oneshot` (`__tete`, `__titre` Alegreya 16, `__meta`, `__aide`) séparés par un filet. Commandes `.partie-commandes` : **une seule** action campagne, celle de la phase (« Distribuer les cartes », puis « Lancer la partie ») ; « Réinitialiser… » en `.bouton--danger` à droite, confirmation G6. Consigne `.partie-consigne` (`#start-hint`, `role="status"`) : ce qu'il faut faire ensuite, et l'explication du bouton inopérant (`aria-describedby`).
- **Joueurs** : liste à lignes `.joueurs` > `.joueur` (`__tete` : nom Alegreya 16, `.point` + « En ligne / Hors ligne », état de sélection en texte, actions « Messages » + `.compteur` de non-lus et « Fiche ») ; personnage `__perso` (portrait `.fiche__portrait` réutilisé : peinture `--peinture` validée `#rrggbb`, icône du personnage — donnée du MJ — ou initiale) ; compétences visibles `.etiquettes` ; **compétences cachées non révélées : `.joueur__cachees.hachure` + « MJ seul »** (G11), une ligne `.competence-cachee` par compétence avec « Révéler », puis « Révélée » (`i-valide`) ; plus de hachure quand tout est révélé. Pool commun `.pool` > `.pool__carte` (lecture seule).
- **Colonne** : `.colonne-oneshot__bloc` (Lien joueurs en `.champ[readonly]` + « Copier le lien joueur », Lancers de dés, Scénario). Lancers : `.journal-des` d'entrées `.entree` + `.des` (+ `.des__detail` pour le détail d'un jet multiple), dans une zone `role="log"` (`.journal-des-zone`, 45 vh, focalisable quand elle défile) : **plus de toast par jet**. Étapes `.etapes-partie` > `.etape-ligne` (numéro, titre, `aria-current="step"` = « En cours » : fond relevé + trait de campagne de 3 px, comme l'initiative ; `.est-validee` barré + « Validée »).
- **Modales** (G6) : étape (`.modale__surtitre` « Étape N », `.texte-etape`), fiche (`.section-modale`, `.sous-titre-oneshot`, `.stats-edition` 3 colonnes de champs étiquetés, `.inventaire-edition`, `.ajout-objet`), messages (`.fil-messages` d'entrées `.entree`, pastille `--mj` pour le MJ, saisie étiquetée dans `.modale__pied--saisie`), confirmation de réinitialisation (focus sur « Annuler »).
- **Joueur, flux centré** (D13) : `.oneshot-ecrans` > `.flux` (**720 px** : choix des cartes) / `.flux--etroit` (**420 px** : rejoindre, attente, erreur). `.rejoindre` (plateau, filet) : titre, code, champ « Votre nom de joueur » + `.champ-erreur` relié (`aria-invalid`, `aria-describedby`), « Rejoindre » campagne (`aria-busy` pendant la connexion).
- **Cartes de personnage** `.cartes` > `.carte-perso` (200 px min., plateau, filet ; l'objet du jeu, pas un décor) : dos `.carte-perso--cachee` (relevé + double filet intérieur, **sans hachure**), « Retourner » ; face : portrait, nom, titre, compétences visibles, « Choisir » (bouton secondaire : plusieurs par écran) ; choisie : `.est-choisie` (contour `--texte-2`) + étiquette « Votre personnage ». Pool : mêmes cartes, « Prendre ». `.barre-choix` (non collante) : statut `role="status"` + « Valider mon personnage » (campagne).
- **Partie en cours** : `.table-joueur` (**1200 px**) > `__colonnes` : `__perso` (Personnage, Compétences, Inventaire) | `__mj` (Messages du MJ, Dés), chaque section `.volet` (`__perso`, `__tete`, `__titre`, `__texte`, `__vide`). Statistiques en lecture `.stats-lecture` (`dl`, 3 colonnes, valeur 16 px 700). **Sous 1024 px** : une colonne et les cinq `.onglets` (`role="tablist"`, flèches/Début/Fin seulement quand le focus est dans la liste ; ils passent à la ligne au lieu de défiler) ; au-delà, pas d'onglets, tout est visible. Nouveautés : `.compteur` sur l'onglet (ids `#char-badge`, `#skills-badge`, `#inv-badge`, `#msg-badge`) **et** sur le titre de la section (`[data-compteur]`) ; effacé après 2 s de visibilité de la section.
- **Côté joueur, aucune hachure** (comme en Aventure) : une compétence cachée est « Compétence à découvrir » + étiquette « Cachée », puis « Débloquée ».
- Moins de 1024 px : une colonne partout, aucun défilement horizontal ; moins de 520 px : statistiques sur 2 colonnes.

### Bibliothèque musicale et lecteur — `public/css/musique.css` (`adventure-gm.html`, `adventure.html`)
- **Bibliothèque** (tiroir Musique du MJ, rendue par `public/js/music-gm.js`) : personnelle au MJ, commune à toutes ses aventures. `.musique-outils` (« Ajouter des pistes », « Nouveau dossier »), recherche `.champ.musique-recherche`, dossiers `.musique-dossier` (`__tete` cible de glisser-déposer, `.est-cible` : contour `--texte-3` + fond relevé ; `__bascule[aria-expanded]` avec `i-chevron` tourné ; `__compte` ; « Sans dossier » toujours en dernier), pistes `.musique-piste` (`__lancer` : tout le texte lance la piste pour la table ; `__meta` source et durée ; piste en cours : `aria-current="true"`, fond relevé, titre 500). Actions de ligne `__actions` en `.bouton--discret.bouton--icone.bouton--petit`, visibles au survol et au focus, toujours visibles sans survol (tactile). Renommer : `.champ--petit` en place (Entrée valide, Échap annule sans fermer le tiroir). Supprimer : confirmation G6 (`demanderConfirmation`).
- **Anciennes musiques** (médiathèque de l'aventure) : `<details class="musique-anciennes">` replié en fin de tiroir, affiché seulement s'il en existe ; plus d'ajout.
- **Mini-lecteur** `.lecteur` dans le **pied** du tiroir Musique : titre, `__sous-titre` (`role="status"` : dossier, rang, aléatoire, pause, préparation), `__position` (temps tabulaires + `.curseur`), `__commandes` sur **une seule ligne** de boutons `--petit` icône seule : aléatoire, précédente, lecture/pause (**la** `.bouton--campagne` du tiroir), suivante, boucle, arrêter, couper le son (local au MJ, sans `data-exige`) ; aléatoire, boucle et muet par `aria-pressed`, la boucle dit son mode dans `aria-label`), puis `__volume` (curseur de volume local du MJ, pleine largeur). `.est-inactif` sans musique. Les commandes qui agissent sur la table portent `data-exige="seance"`.
- **Curseur** `.curseur` : `input[type=range]` natif, `accent-color: --etain-poli` (comme le zoom de la carte).
- **Import** : modale G6 `.import-musique` ; source YouTube / fichiers par deux bascules `aria-pressed` (`.import-musique__source`), **pas** des onglets ; champs `.champ-bloc` + `.libelle` ; cases `.case`. Nouveau dossier : modale à un champ.
- **Joueur** : ligne `.colonne-musique` de la colonne (titre tronqué, couper le son `aria-pressed` avec `i-volume`/`i-muet`, volume local) ; si le navigateur bloque le son, `.colonne-musique__activer` « Activer la musique de la séance » sur toute la largeur.
- **Ne pas** : afficher un lecteur `<audio controls>` natif (le serveur pilote la position) ; colorer de campagne une piste ou un dossier en cours.

### Champ couleur et valeur en lecture — `.champ--couleur`, `.fiche-stats__valeur`
- `.champ--couleur` : `<input type="color" class="champ champ--couleur">`, 48 × 32 px, pastille sans bordure interne (peinture d'un personnage).
- `.fiche-stats__valeur` : valeur de statistique en lecture seule (fiche du joueur), centrée, chiffres tabulaires.

### « Ouvrir une fiche » — `.ouvrir-fiche` (combobox, touche `F`)
- Champ `.ouvrir-fiche__champ` (`role="combobox"`, `aria-expanded`, `aria-controls`, `aria-activedescendant`), loupe à gauche, `<kbd class="touche">F</kbd>` à droite (masquée au focus).
- Liste `.ouvrir-fiche__liste` (`role="listbox"`, flottante), groupes `.ouvrir-fiche__groupe` (« Personnages », « PNJ du chapitre courant », « Autres PNJ »), options `.ouvrir-fiche__option[aria-selected]` (fond saillie **et** contour), correspondance en `<mark>` (gras souligné), méta `--texte-2`.
- **Vide** : `.ouvrir-fiche__vide` « Aucun personnage ni PNJ ne correspond à « xyz ». »
- Clavier : flèches, `Entrée` ouvre, `Échap` vide puis ferme puis rend le focus.
- Couche `.ouvrir-fiche__flottant` (porte la liste et son pied) ; `.ouvrir-fiche__pied` contient l'interrupteur « Touche F pour venir ici » (WCAG 2.1.4, mémorisé en `localStorage`), atteint par Tab depuis le champ. Le champ porte `aria-keyshortcuts="F"` tant que le raccourci est actif ; la touche affichée disparaît sinon.

### Avis (toast) — `.avis-pile`, `.avis`, `.avis--erreur`
- En haut et au centre de la carte, 360 px max, **`pointer-events: none`** : ne capte aucun clic. `role="status"`, erreurs `role="alert"`. 3,2 s.
- Seulement pour les événements hors champ (joueur arrivé, MP reçu, envoi terminé, erreur). **Jamais pour un jet** quand le journal est visible.

### Modale de confirmation — `.modal-overlay.voile.open` > `.modale`
- Garder `.modal-overlay` et `.open` : le clavier des jetons s'en sert comme garde.
- `role="dialog"`, `aria-modal`, `aria-labelledby` ; tête (titre Alegreya 19), corps qui défile, pied fixe. Piège de focus, `Échap`, retour du focus.
- Confirmation destructive : focus initial sur « Annuler » (discret), action à droite en `.bouton--danger` avec le verbe exact (« Fermer la séance »). Le corps dit la conséquence (« Les 3 joueurs connectés verront « Séance fermée ». »).

### Badge d'état de séance — `.etat-seance[data-etat]`
- `ouverte` (point `--reussite`, « Séance ouverte, 3 connectés ») ; `fermee` (point évidé, texte `--texte` 500 : **13,09:1**, corrige D8 à 2,94:1) ; `perdue` (point `--echec`, « Connexion perdue, reconnexion… ») ; `chargement` (rouet). `role="status"`. L'état est dans les mots ; le point n'est qu'un rappel.
- Connexion perdue : `.bandeau-connexion` sous l'en-tête.

### États vide, chargement, erreur
- **Vide** `.etat-vide` (+ `__titre`) : ce qui manque, puis ce qu'il faut faire, puis l'action. Pas d'illustration, pas d'émoji.
- **Chargement** `.chargement` (rouet + phrase : « Connexion à la séance… ») et `.squelette` (lignes qui respirent lentement, sans reflet balayant).
- **Erreur bloquante** `.etat-erreur.etat-erreur--page` : titre Alegreya 22, explication, actions (« Tableau de bord », « Se reconnecter »). Erreur ponctuelle : avis d'erreur.

### En-tête de séance — `.entete-seance`
- 44 px : `Tableau de bord` à gauche, puis `.marque-campagne` + `__aventure` (tronqué à 220 px) + `__chapitre` (200 px) ; « Ouvrir une fiche » ; à droite état, interrupteur, et `__danger` (« Fermer la séance… ») séparé par 16 px. Navigation et danger aux deux extrémités, jamais côte à côte.

---

## 9. Focus visible

Une seule règle (`body.etain :focus-visible`) : anneau plein de 2 px en `--texte`, écart 2 px. Contraste de l'anneau sur toutes les surfaces : ≥ 10:1. Il ne prend jamais la couleur de campagne (elle peut être proche du fond). Les jetons ont un écart de 5 px pour ne pas se confondre avec l'anneau de sélection. Les titres de tiroir (`tabindex="-1"`) n'ont pas d'anneau quand ils reçoivent le focus par programme. Remplace l'absence totale de `:focus-visible` (audit K7).

---

## 10. Contrastes vérifiés (WCAG 2.2 AA)

Calculés par script (formule WCAG sur les valeurs sRVB), et mesurés dans Chromium sur les couleurs réellement rendues pendant la refonte (lignes marquées *). Seuils : texte 4,5:1, composant d'interface 3:1.

| Couple | Rapport | Seuil |
|---|---|---|
| `--texte` sur creux / fond / plateau / relevé / saillie * | 15,05 / 14,18 / 13,09 / 11,76 / 10,35 | 4,5 |
| `--texte-2` sur creux / fond / plateau / relevé / saillie * | 9,15 / 8,61 / 7,95 / 7,14 / 6,29 | 4,5 |
| `--texte-3` sur creux / fond / plateau / relevé * | 6,14 / 5,78 / 5,33 / **4,79** | 4,5 |
| `--texte-3` sur saillie * | **4,22 : interdit** | 4,5 |
| « Séance fermée » (`--texte` sur plateau) * | 13,09 (avant : 2,94) | 4,5 |
| `--encre-claire` sur `--campagne`, pire cas sur 360 teintes | **6,98** | 4,5 |
| … mesuré : vert `#50a62b` / rouge `#e61942` / bleu presque noir `#15374c` / jaune pâle `#f5e663` / sans campagne * | 7,79 / 7,02 / 7,51 / 12,22 / 10,68 | 4,5 |
| `--encre-claire` sur `--campagne-survol` / `--campagne-appui` (pire cas) | 8,38 / 6,47 | 4,5 |
| `--campagne` sur relevé / plateau (pire cas) | 5,36 / 6,00 | 3 |
| `--encre-claire` sur `--etain-poli` | 10,70 | 4,5 |
| `--reussite` sur creux / plateau / relevé | 9,88 / 8,59 / 7,72 | 4,5 |
| `--echec` sur creux / plateau / relevé | 6,98 / 6,07 / 5,45 | 4,5 |
| `--echec` sur bouton danger survolé / appuyé (plateau) | 5,54 / 5,36 | 4,5 |
| `--echec` sur bouton danger survolé / appuyé (relevé, modale) | 4,96 / 4,80 | 4,5 |
| Hachure 6 % sur plateau : `--texte` / `--texte-2` / `--echec` / `--reussite` | 10,9 / 6,6 / 5,17 / 7,1 | 4,5 |
| Hachure 6 % sur relevé : `--texte-2` / `--echec` | 6,05 / **4,62** | 4,5 |
| `--texte` sur étiquette « MJ seul » (creux) / « Privé » (relevé) | 15,05 / 11,76 | 4,5 |
| `--texte` sur nom de jeton / étiquette de carte, pire cas (carte blanche) | 10,62 / 11,37 | 4,5 |
| `--texte-2` / `--texte-3` sur barre du jeton, pire cas (carte blanche) | 7,09 / **4,75** | 4,5 |
| `--texte-2` sur outil de carte, pire cas | 6,42 | 4,5 |
| `--bord-champ` sur creux / plateau / relevé | 4,05 / 3,52 / **3,16** | 3 |
| Interrupteur actif (étain poli) sur plateau ; curseur inactif sur creux | 9,14 ; 6,14 | 3 |
| Anneau de focus sur fond / relevé | 14,18 / 11,76 | 3 |
| Initiale d'un jeton : encre blanche ou noire choisie par la feuille sur la luminance WCAG (seuil 0,179) ; pire cas théorique, et minimum mesuré sur 9 jetons * | 4,58 | 4,5 |
| `--texte-inerte` sur plateau (désactivé, exempté) | 3,01 | — |

**Limites** : `--texte-3` sur relevé (4,79), `--echec` sur hachure relevé (4,62), contour de champ sur relevé (3,16). Ne pas assombrir ces fonds ni éclaircir ces textes sans refaire le calcul.

---

## 11. Ancien thème « Grimoire » (retiré)

L'ancien thème (`style.css`, `cards.css`, `aventure.css`, police Cinzel) a été retiré à la fin de la refonte : aucune page ne le charge plus.

- `tokens.css` ne déclare que des propriétés en français. `--theme` n'y est **pas** déclarée (le JS la pose, seulement si la valeur est un `#rrggbb` valide).
- `composants.css` ne touche aux éléments (`body`, `button`, focus) que sous `body.etain` : toute nouvelle page doit porter `class="etain"`.
- `.modal-overlay` reste un crochet JS (stylé par `.voile`) : ne pas le supprimer.

---

## 12. À faire et à ne pas faire

- **Faire** : charger `tokens.css` puis `composants.css` et poser `class="etain"` sur chaque page migrée ; ajouter un token ici avant de l'utiliser ; reprendre ces composants tels quels sur les 9 pages ; poser la peinture par `--peinture`, la campagne par `--theme` (validée).
- **Ne pas changer** : l'ambiance sombre (imposée) ; la couleur de campagne choisie par le MJ (teinte conservée) ; la couleur des personnages ; la convention des critiques (≤ 5 vert, ≥ 95 rouge) ; Alegreya + Alegreya Sans (choix de l'utilisateur).
- **Ne pas utiliser** :
  - violet, or, dégradés, lueurs colorées, flou d'arrière-plan, cartes arrondies autour de tout (l'ancien thème « Grimoire », audit C1, C2, C5, K3) ;
  - **SD2** fond presque noir + un accent vif : règles § 3.3 ;
  - **SD4** capitales espacées, police à chasse fixe pour les libellés ou les commandes, métadonnées reliées par des points médians, libellés « MOT — fragment » ;
  - **SD1 / SD9** crème et terre cuite, bleu ardoise, expresso et orange : le gris vient de l'étain, pas d'une palette à la mode ;
  - **SD5** un mot coloré dans un titre ; **SD6** numéros décoratifs 01 / 02 / 03 ;
  - **K4** bordure colorée sur le côté d'une carte ou d'un avis (le trait de 3 px n'existe que pour « en cours », en campagne) ;
  - **K13** point qui pulse ; **M8** cartes qui se soulèvent au survol ;
  - émojis comme icônes ; ✨ ; flèche collée aux libellés ;
  - une deuxième couleur d'accent, une deuxième hachure, une 7ᵉ taille de texte, un 4ᵉ rayon, une 3ᵉ élévation ;
  - un toast par jet ; un onglet en séance Aventure.
