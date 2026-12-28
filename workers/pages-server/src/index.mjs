import { createServer } from "node:http";
import { readConfig } from "./config.mjs";
import { makeLive } from "./live.mjs";
import { makeServe } from "./serve.mjs";
import { bucketStore, folderStore } from "./store.mjs";

/** Starts the pages server. It holds no key and calls nothing but Cloud Storage. */

const config = readConfig(process.env);
const log = (/** @type {Record<string, unknown>} */ line) => console.log(JSON.stringify(line));
const store = config.folder ? folderStore(config.folder) : bucketStore(config.bucket);
const serve = makeServe({ config, live: makeLive({ store }), log });

const server = createServer((req, res) => {
  // Nothing is read from a visitor but the address and headers.
  req.resume();
  serve({ method: req.method ?? "", url: req.url ?? "", headers: req.headers })
    .then((answer) => {
      res.writeHead(answer.status, answer.headers);
      res.end(req.method === "HEAD" ? undefined : answer.body);
    })
    .catch((err) => {
      log({ severity: "ERROR", message: "[pages-server] an answer failed", error: err instanceof Error ? err.message.slice(0, 200) : "error" });
      if (!res.headersSent) res.writeHead(500, { "cache-control": "no-store" });
      res.end();
    });
});
// Longer than the load balancer keeps an idle connection, so it never uses one that has just closed.
server.keepAliveTimeout = 620_000;
server.listen(config.port, config.local ? "127.0.0.1" : undefined, () => log({ severity: "INFO", message: `[pages-server] serving *.${config.pagesHost} on port ${config.port}` }));
process.on("SIGTERM", () => {
  server.close(() => process.exit(0));
  server.closeIdleConnections();
});
