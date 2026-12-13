import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    host: { type: "string", default: "127.0.0.1" },
    port: { type: "string", default: process.env.PORT || "5173" }
  }
});
const types = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8", ".webp": "image/webp",
  ".woff2": "font/woff2", ".svg": "image/svg+xml", ".txt": "text/plain; charset=utf-8"
};
const server = createServer(async (req, res) => {
  try {
    const requestPath = new URL(req.url, "http://localhost").pathname;
    const path = requestPath === "/" ? "/index.html" : requestPath;
    if (!/^\/(index\.html|style\.css|game\.js|assets\/[\w.-]+)$/.test(path)) {
      res.writeHead(404).end();
      return;
    }
    const body = await readFile(new URL("." + path, import.meta.url));
    res.writeHead(200, { "Content-Type": types[extname(path)] || "application/octet-stream" });
    res.end(body);
  } catch {
    res.writeHead(404).end();
  }
});
server.listen(Number(values.port), values.host, () => {
  console.log(`Aura Farmer is ready at http://${values.host}:${server.address().port}`);
});
