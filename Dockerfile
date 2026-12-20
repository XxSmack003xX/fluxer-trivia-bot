# Dependencies are installed on the building machine's own architecture. They are
# plain JavaScript, so building for ARM needs no emulation.
FROM --platform=$BUILDPLATFORM node:22-slim AS deps
WORKDIR /deps
COPY package.json ./
# Stop if a dependency ever ships compiled code, which would break the note above.
RUN npm install --omit=dev --no-audit --no-fund \
 && if find node_modules -name '*.node' | grep .; then exit 1; fi \
 && mkdir /data

FROM node:22-slim
LABEL org.opencontainers.image.source=https://github.com/XxSmack003xX/fluxer-trivia-bot
LABEL org.opencontainers.image.description="Multiple-choice trivia game bot for self-hosted Fluxer servers"
WORKDIR /app
COPY --from=deps /deps/node_modules ./node_modules
COPY package.json questions.json *.mjs ./
# Copied with this owner so the volume belongs to the non-root "node" user.
COPY --from=deps --chown=node:node /data /data
ENV DATA_DIR=/data NODE_ENV=production
USER node
CMD ["node", "bot.mjs"]
