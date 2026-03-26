# Use the official bun image from oven
FROM oven/bun:latest

WORKDIR /app

COPY index.html index.html
COPY index.js index.js
COPY main.js main.js
COPY db.js db.js
COPY worker.js worker.js

EXPOSE 3000

CMD ["bun", "run", "index.js"]
