# Use the official bun image from oven
FROM oven/bun:latest

WORKDIR /app

COPY server.js server.js
COPY public public

EXPOSE 3000

CMD ["bun", "run", "server.js"]
