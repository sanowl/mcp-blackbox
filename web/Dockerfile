# The dashboard. NEXT_PUBLIC_API_URL is read at build time by Next, not at
# runtime, so it is a build argument rather than an environment variable —
# baking in localhost and then wondering why a deployed dashboard talks to the
# viewer's own machine is the usual way to discover that.
FROM node:20-alpine AS build

WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .

ARG NEXT_PUBLIC_API_URL=http://localhost:3011
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL
RUN npm run build

FROM node:20-alpine

WORKDIR /app
ENV NODE_ENV=production

COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/.next ./.next
COPY --from=build /app/next.config.js ./

USER node

EXPOSE 3000

CMD ["npm", "run", "start"]
