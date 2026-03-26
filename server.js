const server = Bun.serve({
  port: 3000,
  fetch(req) {
    const url = new URL(req.url);
    
    if (url.pathname === "/") {
      return new Response(Bun.file("public/index.html"), {
        headers: { "Content-Type": "text/html" },
      });
    }

    // Serve static files automatically from /public
    const relativePath = "public" + url.pathname;
    const file = Bun.file(relativePath);

    // Simple mime mapping
    if (file.size > 0) {
      let contentType = "text/plain";
      if (url.pathname.endsWith(".js")) contentType = "application/javascript";
      if (url.pathname.endsWith(".css")) contentType = "text/css";
      if (url.pathname.endsWith(".html")) contentType = "text/html";

      return new Response(file, { headers: { "Content-Type": contentType } });
    }

    return new Response("Not Found", { status: 404 });
  },
});

console.log(`Listening on http://localhost:${server.port}...`);
