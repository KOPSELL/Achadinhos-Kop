FROM node:24-alpine
WORKDIR /app
COPY package.json server.js bot.js campaigns.js ./
COPY public ./public
ENV PORT=3000 DATA_DIR=/data
EXPOSE 3000
CMD ["node","server.js"]