module.exports = {
    https: (function (req, res) {
        res.writeHead(200, { "Content-Type": "text/plain" });
        res.end("Hello, World!");
    }),
    wss: (function (ws) {
        ws.send("Hello, World!");
        ws.close();
    }),
};