FROM node:20-alpine
WORKDIR /app
COPY package*.json tsconfig.json ./
RUN npm install --ignore-scripts && npm install -g supergateway
COPY src ./src
RUN npm run build
EXPOSE 3000
CMD ["supergateway", "--port", "3000", "--stdio", "node dist/index.js"]
