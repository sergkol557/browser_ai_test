# Use the official bun image from oven
FROM oven/bun:latest

WORKDIR /app

# Copy package files if you have them, currently not strict dependency required.
# COPY package.json package.json
# COPY bun.lockb bun.lockb
# RUN bun install

COPY index.html index.html
COPY index.js index.js
COPY main.js main.js

EXPOSE 3000

CMD ["bun", "run", "index.js"]
