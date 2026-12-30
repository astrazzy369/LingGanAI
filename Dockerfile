FROM node:24.24.0-bookworm-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg libimage-exiftool-perl ca-certificates && apt-get clean
COPY --chown=node:node . .
RUN mkdir -p .data .local backups && chown -R node:node /app
USER node
RUN npm ci --no-audit --no-fund && npm ci --prefix commerce-lab --no-audit --no-fund && npm run build
ENV COMMUNITY_CONTAINER=1 COMMUNITY_ONLINE=0
EXPOSE 18940
CMD ["node","--import","tsx","scripts/start.mjs"]
