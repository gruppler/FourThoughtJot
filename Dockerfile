# The Jot PWA and its one-port server (deploy/serve.mjs).
#
#   docker build -t fourthought-jot .
#   docker run -p 127.0.0.1:4450:4450 -e JOT_RHIZOME=http://rhizome:4444 fourthought-jot
#
# deploy/docker-compose.tunnel.yml runs it next to Rhizome. The settings
# serve.mjs reads are described at the top of that file and in the README.

FROM node:22-alpine AS build
WORKDIR /jot
COPY package.json yarn.lock ./
RUN yarn install --frozen-lockfile --network-timeout 600000
COPY . .
RUN yarn build:pwa

FROM node:22-alpine
WORKDIR /jot
COPY --from=build /jot/dist/pwa ./dist/pwa
COPY deploy/serve.mjs deploy/update.mjs ./deploy/
ENV NODE_ENV=production JOT_HOST=0.0.0.0 JOT_PORT=4450
USER node
EXPOSE 4450
CMD ["node", "deploy/serve.mjs"]
