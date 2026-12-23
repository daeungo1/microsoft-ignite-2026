FROM node:24-bookworm-slim AS browser
WORKDIR /build
COPY genui/package.json genui/package-lock.json genui/copilotkit-browser.mjs ./genui/
RUN npm ci --prefix genui && npm run build:browser --prefix genui

FROM python:3.12-slim AS site
WORKDIR /build
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY mkdocs.yml CONTRIBUTING.md ./
COPY docs/ docs/
COPY overrides/ overrides/
COPY --from=browser /build/docs/javascripts/copilotkit.bundle.js ./docs/javascripts/
RUN mkdocs build --strict

FROM node:24-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY genui/package.json genui/package-lock.json ./genui/
RUN npm ci --omit=dev --prefix genui
COPY genui/server.mjs genui/spectrum.mjs genui/protocol.mjs genui/architecture.mjs ./genui/
COPY --from=site /build/_site/ ./_site/
USER node
EXPOSE 8080
CMD ["node", "genui/server.mjs"]
