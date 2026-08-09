# Build and run the API. Multi-stage so the image that ships does not carry
# the TypeScript toolchain — but devDependencies are kept in the runtime stage
# for one deliberate reason: the TypeORM CLI needs ts-node to read
# src/db/data-source.ts, and running migrations from the same image that runs
# the app is what keeps the two in step.
FROM node:20-alpine AS build

WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig*.json nest-cli.json ./
COPY src ./src
RUN npm run build

FROM node:20-alpine

WORKDIR /app
ENV NODE_ENV=production

COPY package*.json ./
RUN npm ci && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY tsconfig*.json ./
COPY src/db ./src/db

# Recording is what this process is for, so it should not run as root while
# doing it.
USER node

EXPOSE 3011

# Shutdown hooks are enabled in main.ts, so SIGTERM drains in flight requests
# rather than dropping the trace of whichever call was mid-relay. Node as PID 1
# receives it directly.
CMD ["node", "dist/main"]
