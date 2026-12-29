# No build step: the image is Node.js, the source code, and the packages that talk to the databases.
FROM node:26-alpine
WORKDIR /app
COPY package.json package-lock.json LICENSE ./
RUN npm ci --omit=dev --omit=peer --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY docs/licenses ./docs/licenses
COPY src ./src
COPY public ./public
COPY extensions ./extensions
COPY languages ./languages
COPY themes ./themes
# compose.yaml puts your own extensions, themes and languages into own/. Extensions import from ../../src.
RUN mkdir -p /data own/extensions own/themes own/languages && ln -s ../src own/src && chown node:node /data
USER node
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8000 DATA_DIR=/data
VOLUME /data
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD ["node", "-e", "fetch('http://127.0.0.1:' + process.env.PORT + '/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "--disable-warning=ExperimentalWarning", "src/main.ts"]
