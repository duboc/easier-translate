# Easier Translate — Cloud Run container
FROM node:22-slim

WORKDIR /app

# Install deps (dev deps needed for the Vite build)
COPY package.json package-lock.json ./
RUN npm ci

# Build the frontend bundle (dist/)
COPY . .
RUN npm run build

ENV NODE_ENV=production
# Cloud Run injects PORT (defaults to 8080); the server reads process.env.PORT.
CMD ["npm", "start"]
