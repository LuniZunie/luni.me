const https = require("node:https");
const fs = require("node:fs");
const path = require("node:path");
const { WebSocketServer } = require("ws");

const PORT = +process.env.PORT, DOMAIN = process.env.DOMAIN;
const SUB_DIR = path.join(__dirname, "subdomain") + path.sep;
const DEV = process.env.NODE_ENV !== "production";

if (!Number.isInteger(PORT) || !DOMAIN) throw new TypeError("PORT and DOMAIN env vars are required");

const getSubdomain = (function (req) {
    const host = (req.headers.host || "").split(":")[0].toLowerCase();
    if (host === DOMAIN) return "www";
    if (!host.endsWith(`.${DOMAIN}`)) return "www";
    const sub = host.slice(0, -DOMAIN.length - 1);

    return this.re.test(sub) ? sub : null;
}).bind({ re: /^[a-z0-9-]+(\.[a-z0-9-]+)*$/ });

const load = (function (sub) {
    if (!sub) return null;
    const file = path.join(SUB_DIR, `${sub}.js`);
    if (!file.startsWith(SUB_DIR) || !fs.existsSync(file)) return null;
    if (DEV) delete require.cache[require.resolve(file)];

    return require(file);
});

const server = https.createServer({
    key: fs.readFileSync(process.env.TLS_KEY),
    cert: fs.readFileSync(process.env.TLS_CERT),
}, async (req, res) => {
    try {
        const mod = load(getSubdomain(req));
        if (typeof mod?.https !== "function") {
            res.writeHead(404, { "Content-Type": "text/plain" });
            return res.end("Not found");
        }
        await mod.https(req, res);
    } catch (err) {
        console.error(err);
        if (!res.headersSent) res.writeHead(500);
        res.end("Internal error");
    }
});

const wss = new WebSocketServer({ noServer: true });

server.on("upgrade", (req, socket, head) => {
    try {
        const mod = load(getSubdomain(req));
        if (typeof mod?.wss !== "function") {
            socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
            return socket.destroy();
        }
        wss.handleUpgrade(req, socket, head, (ws) => {
            Promise.resolve(mod.wss(ws, req)).catch((err) => {
                console.error(err);
                ws.close(1011);
            });
        });
    } catch (err) {
        console.error(err);
        socket.destroy();
    }
});

server.listen({ port: PORT, host: "::", ipv6Only: false }, () => console.log(`Listening on https/wss [::]:${PORT}`));