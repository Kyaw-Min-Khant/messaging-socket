FROM node:24-alpine3.21
WORKDIR /app

COPY package*.json tsconfig.base.json ./
COPY services/identity-service/package.json ./services/identity-service/
RUN npm install --workspace=services/identity-service --include-workspace-root

COPY services/identity-service/tsconfig.json ./services/identity-service/
COPY services/identity-service/src ./services/identity-service/src
RUN npm run build -w services/identity-service

# Run from the service folder: Swagger reads src/routes relative to dist/.
WORKDIR /app/services/identity-service
EXPOSE 1500
CMD ["node", "dist/index.js"]
