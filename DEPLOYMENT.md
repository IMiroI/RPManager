# Déploiement

Ce document rassemble les informations opérationnelles (installation locale et
mise en production) qui vivaient auparavant dans le README — séparées ici pour
que le README reste une présentation de l'application plutôt qu'un guide
d'exploitation.

## Installation et démarrage

### Prérequis

- Node.js 18+
- **VGAMES** démarré sur le port `3000`

### 1. Configurer l'environnement

Le fichier `.env` est présent à la racine :

```env
PORT=3003
```

### 2. Installer les dépendances

```bash
corepack enable   # une seule fois par poste
pnpm install
```

### 3. Démarrer l'application

```bash
pnpm start
# → http://localhost:3003
```

## Succès VGAMES

RoleMaster crédite deux succès sur le compte VGAMES relié au joueur (`vgamesXp.js`) : « Bâtisseur de
Mondes » (première aventure créée) et « Coup Fatal » (réussite critique sur une compétence, en séance).

- `GAMES_API_SECRET` dans `.env` / `rolemaster.env` : même valeur que dans l'environnement de VGAMES.
  Sans elle, RoleMaster fonctionne normalement mais ne transmet aucun succès.
- `VGAMES_URL` : adresse de VGAMES.

## Bibliothèque musicale et YouTube

Chaque MJ dispose d'une bibliothèque musicale personnelle (dossiers, renommage, imports), conservée d'une
aventure à l'autre. Deux sources : des fichiers uploadés (stockés dans `uploads/_library/<utilisateur>/`,
donc déjà couverts par le volume `uploads`) et des vidéos/playlists YouTube, dont seuls le lien, le titre et
la durée sont conservés.

**Lecture YouTube : le lecteur intégré de YouTube, dans chaque navigateur.** Le serveur ne lit ni ne
télécharge rien depuis YouTube : il pilote seulement ce qui joue (piste, pause, position) et chaque participant
(MJ et joueurs) lit la vidéo avec l'API IFrame de YouTube, dans une iframe hors écran dont seul le son sert
(voir `public/js/music-sync.js`). Les fichiers uploadés, eux, restent servis par le serveur.

Pourquoi : YouTube bloque les requêtes venant d'hébergeurs (« Sign in to confirm you're not a bot »), ce qui
rendait l'ancienne extraction côté serveur (yt-dlp) inutilisable en production, et seule la lecture par son
lecteur intégré est prévue par ses conditions d'utilisation. Bonus : aucune bande passante ni dépendance
système côté serveur.

### Prérequis

- **Clé YouTube Data API v3** (facultative, gratuite) — uniquement pour importer des **playlists entières**
  (les vidéos seules s'importent sans clé). Pour la créer : Google Cloud Console → créer un projet → activer
  « YouTube Data API v3 » → Identifiants → Créer une clé API → la restreindre à cette API → la mettre dans
  `.env` / `rolemaster.env` : `YOUTUBE_API_KEY=...`. Le quota gratuit (10 000 unités/jour) est très large :
  importer une playlist de 200 vidéos coûte une dizaine d'unités.
- **`Referrer-Policy`** : le lecteur intégré refuse de lire sans référent (erreur 153). `server.js` envoie
  `strict-origin-when-cross-origin` ; un reverse proxy placé devant ne doit pas la remplacer par `no-referrer`.

### Exploitation — à savoir

- **Vidéos non intégrables** : certains propriétaires interdisent la lecture hors de youtube.com (erreurs
  101/150). Le lecteur du MJ affiche « Cette musique n'a pas pu être lue » et passe à la suivante ; il faut
  alors choisir une autre version de la musique.
- **Lecture automatique** : comme pour les fichiers, un navigateur peut bloquer le son tant que le
  participant n'a pas cliqué sur la page ; le bouton de déblocage de la musique s'affiche alors.
- **Droits** : diffuser de la musique protégée à un groupe peut relever du droit d'auteur.

## Mise en production

RoleMaster est déployé sur `https://rolemaster.vgames.fr` (serveur Hetzner
Cloud, base de données MongoDB Atlas). Récapitulatif de la mise en place :

### HTTPS

RoleMaster suppose qu'un reverse proxy termine le HTTPS devant lui (le cookie
de session est configuré en `secure:'auto'`, donc marqué sécurisé uniquement
si la requête arrive effectivement en HTTPS) — RoleMaster lui-même continue
d'écouter en HTTP simple sur le port `3003`, jamais exposé directement sur
Internet. En production, c'est **Caddy** qui gère ça (HTTPS automatique via
Let's Encrypt). Deux configurations de référence sont fournies dans
[`deploy/`](deploy/) : [`Caddyfile.example`](deploy/Caddyfile.example) (celle
utilisée) et [`nginx.conf.example`](deploy/nginx.conf.example) en alternative.

### Page légale

[`public/legal.html`](public/legal.html) (mentions légales + politique de
confidentialité, liée depuis la connexion et le tableau de bord) est à jour :
application et base de données MongoDB tournent toutes deux sur le même
serveur Hetzner Online GmbH (auto-hébergée, pas de MongoDB Atlas), dans
l'Union européenne. Voir aussi la page équivalente du portail
[VGAMES](../VGAMES/src/app/mentions-legales/page.tsx), dont RoleMaster fait
partie via le SSO.

### Ce qui est déjà en place

- En-têtes de sécurité (Helmet), limitation de débit (100 req/min), mots de
  passe hachés (bcrypt), sessions stockées côté serveur (MongoDB).
- Aucun cookie non-essentiel, aucun outil d'analytics/publicité tiers — pas de
  bandeau de consentement RGPD nécessaire (seul `connect.sid`, cookie de
  session strictement nécessaire, est déposé). Exception : le lecteur YouTube
  intégré (`youtube-nocookie.com`), chargé seulement quand une musique YouTube
  est jouée ; il est décrit dans la page légale. Son mode « confidentialité
  renforcée » limite les cookies sans les supprimer tout à fait (stockage local
  côté YouTube) : à réévaluer si un consentement préalable devient exigé.
