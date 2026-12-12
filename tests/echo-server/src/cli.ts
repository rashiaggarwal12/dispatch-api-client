import { startEchoServer } from "./index.js";

const port = Number(process.env.ECHO_PORT ?? 4555);
const httpsPort = Number(process.env.ECHO_HTTPS_PORT ?? 4556);

const server = await startEchoServer({ port, httpsPort });
console.log(`echo server listening on ${server.httpUrl} and ${server.httpsUrl}`);

const shutdown = (): void => {
  void server.close().then(() => process.exit(0));
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
