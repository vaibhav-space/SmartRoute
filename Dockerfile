FROM node:22-alpine
WORKDIR /app
COPY dist ./dist
COPY lab ./lab
COPY bin ./bin
COPY package.json ./
ENV SMARTROUTE_HOST=0.0.0.0
USER node
EXPOSE 8787
CMD ["node", "bin/smartroute.mjs", "serve"]
