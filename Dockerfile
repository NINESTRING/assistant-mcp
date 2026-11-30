# syntax=docker/dockerfile:1

# The compiled server is plain JavaScript with no native modules (`pg` is pure JS), so the build runs
# once, natively on the builder's platform, and the runtime stage only copies files: no emulation.
FROM --platform=$BUILDPLATFORM node:26-alpine AS build
WORKDIR /app

# Install the pnpm version pinned in package.json's "packageManager" field.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN npm install -g "$(node -p "require('./package.json').packageManager")" \
 && pnpm install --frozen-lockfile

COPY . .
RUN pnpm build \
 && pnpm prune --prod


# Runs as the non-root `node` user. The server listens on PORT (3000) on every interface.
# The initContainer applies the migrations with `node dist/migrate.js`.
FROM node:26-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build --chown=node:node /app/package.json ./
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/drizzle ./drizzle
USER node
EXPOSE 3000
CMD ["node", "dist/main.js"]
