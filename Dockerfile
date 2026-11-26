FROM node:22-alpine
RUN apk add --no-cache postgresql16-client
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
ENV NODE_ENV=production
EXPOSE 3000
CMD ["sh", "scripts/start.sh"]
