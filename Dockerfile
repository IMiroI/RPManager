FROM node:22-alpine

# yt-dlp : résout l'URL audio des musiques YouTube de la bibliothèque (voir youtubeService.js). Le serveur
# ne télécharge ni ne convertit rien (pas besoin de ffmpeg) : il relaie le flux. Le binaire officiel est un
# script Python, d'où python3. Il suit la dernière version à la construction de l'image : YouTube casse
# régulièrement les anciennes versions, donc reconstruire/redéployer l'image réactualise yt-dlp.
RUN apk add --no-cache python3
ADD --chmod=755 https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp /usr/local/bin/yt-dlp
# Les versions récentes de yt-dlp exigent un runtime JavaScript externe pour YouTube : Node est déjà là.
ENV YTDLP_EXTRA_ARGS="--js-runtimes node"

WORKDIR /app

RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile --prod

COPY . .

ENV NODE_ENV=production
EXPOSE 3003

USER node
CMD ["node", "server.js"]
