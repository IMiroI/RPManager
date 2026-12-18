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

## Bibliothèque musicale et YouTube

Chaque MJ dispose d'une bibliothèque musicale personnelle (dossiers, renommage, imports), conservée d'une
aventure à l'autre. Deux sources : des fichiers uploadés (stockés dans `uploads/_library/<utilisateur>/`,
donc déjà couverts par le volume `uploads`) et des vidéos/playlists YouTube, **lues en streaming** : seuls le lien et le titre sont conservés, aucun
fichier n'est ajouté à la bibliothèque ni à `uploads/`.

Comment ça marche (voir `youtubeService.js`) : YouTube refuse qu'un autre programme que `yt-dlp` lise
directement l'URL audio, c'est donc `yt-dlp` qui télécharge le flux. Le serveur le relaie aux participants
**au fur et à mesure**, sans écrire sur disque : les octets déjà reçus restent **en mémoire** (quelques pistes,
48 Mo au maximum — `YT_MEMORY_MAX_MB`) pour servir les sauts dans le morceau et les autres participants sans
retélécharger. Une extraction préalable (~5 s, une seule fois par vidéo) est faite en arrière-plan à l'import
et pour les deux pistes suivantes de la file : une piste préparée démarre instantanément. Pour une piste jamais
préparée, le lecteur du MJ affiche « Préparation de la vidéo… » quelques secondes, puis **tout le monde démarre
ensemble**. Les pistes très longues (plus de la moitié du budget mémoire, ex : ambiance de plusieurs heures)
sont relayées directement, sans saut possible dans le morceau.

> Réglage de secours : `YT_MODE=disk` télécharge chaque titre en entier dans un cache disque temporaire
> (`YT_CACHE_DIR`, `YT_CACHE_MAX_MB`) avant de le lire. À éviter sur un serveur dont on ne maîtrise pas
> l'espace disque.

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
npm install
```

### 3. Démarrer l'application

```bash
npm start
# → http://localhost:3003
```

## Bibliothèque musicale et YouTube

Chaque MJ dispose d'une bibliothèque musicale personnelle (dossiers, renommage, imports), conservée d'une
aventure à l'autre. Deux sources : des fichiers uploadés (stockés dans `uploads/_library/<utilisateur>/`,
donc déjà couverts par le volume `uploads`) et des vidéos/playlists YouTube. Ces dernières ne sont **jamais
ajoutées à la bibliothèque ni à `uploads/`** : seuls le lien et le titre sont conservés. À la lecture,
`yt-dlp` télécharge l'audio seul (3-5 Mo par titre) dans un **cache temporaire** (dossier temporaire du
système, vidé à chaque démarrage, plafonné à 500 Mo — `YT_CACHE_MAX_MB` — avec éviction des titres les moins
récents) puis le serveur le sert à tous les participants. Un titre n'est donc téléchargé qu'une fois quel que
soit le nombre de joueurs, et la piste suivante est préchargée. La première lecture d'un titre non préparé
prend une dizaine de secondes (le lecteur du MJ affiche « Préparation de la vidéo… », puis tout le monde
démarre ensemble). Voir `youtubeService.js`.

> Pourquoi pas un simple relais de flux ? YouTube refuse (HTTP 403) qu'un autre programme que `yt-dlp` lise
> directement l'URL audio qu'il fournit ; seul le téléchargement par `yt-dlp` lui-même est fiable.

### Prérequis

- **yt-dlp** installé sur le serveur. Déjà inclus dans l'image Docker (téléchargé à la construction de
  l'image, dernière version). En local : `winget install yt-dlp` (Windows), puis, si le binaire n'est pas
  dans le `PATH`, `YTDLP_PATH=...` dans `.env`. Sans yt-dlp, l'import de vidéos fonctionne mais leur lecture
  renvoie « Lecture YouTube indisponible ».
- **Clé YouTube Data API v3** (facultative, gratuite) — uniquement pour importer des **playlists entières**
  (les vidéos seules s'importent sans clé). Pour la créer : Google Cloud Console → créer un projet → activer
  « YouTube Data API v3 » → Identifiants → Créer une clé API → la restreindre à cette API → la mettre dans
  `.env` / `rolemaster.env` : `YOUTUBE_API_KEY=...`. Le quota gratuit (10 000 unités/jour) est très large :
  importer une playlist de 200 vidéos coûte une dizaine d'unités.

### Exploitation — à savoir

- **YouTube change régulièrement** et casse les anciennes versions de yt-dlp. Si des musiques YouTube se
  mettent à échouer en masse (« Cette musique n'a pas pu être lue », logs `[youtube] stream:`), reconstruire
  et redéployer l'image suffit en général (elle récupère la dernière version). Si une nouvelle option devient
  nécessaire, elle se règle sans toucher au code via `YTDLP_EXTRA_ARGS` (ex : `--js-runtimes node`, déjà
  positionné dans l'image).
- **Adresses IP de serveurs** : YouTube refuse souvent les requêtes venant d'hébergeurs (« Sign in to confirm
  you're not a bot »). Si c'est le cas sur le serveur de production, la lecture YouTube sera indisponible
  quelle que soit la version de yt-dlp. À vérifier tôt, avec une vraie vidéo, depuis le serveur.
- **Charge** : un téléchargement entrant par titre (une extraction `yt-dlp` ~5 s, 3 simultanées au plus) puis,
  pour chaque participant, la bande passante sortante d'un fichier audio de quelques Mo. Mémoire : 48 Mo
  maximum pour les pistes en cours, ~2 Ko de disque temporaire par vidéo préparée.
- **Conditions d'utilisation et droits** : l'extraction côté serveur n'est pas prévue par les CGU de YouTube,
  et diffuser de la musique protégée à un groupe peut relever du droit d'auteur. Le code isole la source
  YouTube dans `youtubeService.js` : si cela devient un problème, le remplacer par le lecteur intégré de
  YouTube (lecture dans le navigateur de chaque participant, plus rien ne transite par le serveur) ne
  touche pas au reste de la bibliothèque.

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
  session strictement nécessaire, est déposé).
