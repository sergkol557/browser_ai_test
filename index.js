const server = Bun.serve({
  port: 3000,
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === "/") {
      return new Response(Bun.file("index.html"), {
        headers: {
          "Content-Type": "text/html",
        },
      });
    }
    if (url.pathname === "/main.js") {
      return new Response(Bun.file("main.js"), {
        headers: {
          "Content-Type": "application/javascript",
        },
      });
    }
    if (url.pathname === "/worker.js") {
      return new Response(Bun.file("worker.js"), {
        headers: {
          "Content-Type": "application/javascript",
        },
      });
    }
    if (url.pathname === "/db.js") {
      return new Response(Bun.file("db.js"), {
        headers: {
          "Content-Type": "application/javascript",
        },
      });
    }
    return new Response("Not Found", { status: 404 });
  },
});

console.log(`Listening on http://localhost:${server.port}...`);
