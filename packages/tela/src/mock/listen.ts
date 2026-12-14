import { createServer } from "node:http";
import { attachGateway } from "./http.ts";

const port = Number(process.env.TELA_PORT ?? 7416);
const host = process.env.TELA_HOST ?? "127.0.0.1";
const mock = attachGateway();
const server = createServer((req, res) => {
    void mock.handle(req, res);
});
server.listen(port, host, () => {
    console.log(`tela mock gateway http://${host}:${port}`);
});
