const net = require("node:net");
const fs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline");
const { DIR } = require("./lib");

const FILE = path.join(DIR, "server.properties");

const getProps = (function () {
    const ret = Object.create(null), lines = fs.readFileSync(FILE, "utf8").split(/\r?\n/);
    for (let i = 0, n = lines.length; i < n; i++) {
        const line = lines[i], at = line.indexOf("=");
        if (at > 0 && line.charCodeAt(0) !== 35) ret[line.slice(0, at)] = line.slice(at + 1);
    }

    return ret;
});

const setProps = (function (obj) {
    const lines = fs.existsSync(FILE) ? fs.readFileSync(FILE, "utf8").split(/\r?\n/) : [ ], keys = Object.keys(obj);
    if (lines.length && !lines[lines.length - 1]) lines.pop();
    for (let i = 0, n = keys.length; i < n; i++) {
        const k = keys[i], line = `${k}=${obj[k]}`, at = lines.findIndex((l) => l.startsWith(`${k}=`));
        if (at < 0) lines.push(line);
        else lines[at] = line;
    }
    fs.writeFileSync(FILE, `${lines.join("\n")}\n`);
});

class Rcon {
    static #host = "127.0.0.1";
    #sock;
    #port = 0;
    #id = 0;
    #buf = Buffer.alloc(0);
    #packets = [ ];
    #waiters = [ ];
    #cbs = new Set();
    #closed = false;

    get port () {
        return this.#port;
    }

    connect () {
        return new Promise((res, rej) => {
            const props = getProps(), port = +props["rcon.port"], pass = props["rcon.password"];
            if (props["enable-rcon"] !== "true") throw new Error(`enable-rcon is not true in ${FILE}`);
            if (!Number.isInteger(port) || port < 1) throw new Error(`rcon.port is not set in ${FILE}`);
            if (!pass) throw new Error(`rcon.password is not set in ${FILE}`);
            this.#port = port;
            this.#sock = net.createConnection({ host: Rcon.#host, port }, async () => {
                try {
                    this.#write(3, pass);
                    let pkt;
                    while ((pkt = await this.#read()).type !== 2);
                    if (pkt.id === -1) throw new Error("RCON auth failed");
                    res();
                } catch (err) {
                    this.#sock.destroy();
                    rej(err);
                }
            });
            this.#sock.on("error", rej);
            this.#sock.on("data", (d) => this.#onData(d));
            this.#sock.on("close", () => this.#fin());
        });
    }

    onClose (cb) {
        if (this.#closed) cb();
        else this.#cbs.add(cb);

        return () => this.#cbs.delete(cb);
    }

    #onData (d) {
        this.#buf = Buffer.concat([ this.#buf, d ]);
        while (this.#buf.length >= 4) {
            const len = this.#buf.readInt32LE(0);
            if (this.#buf.length < 4 + len) break;
            const id = this.#buf.readInt32LE(4), type = this.#buf.readInt32LE(8), body = this.#buf.toString("utf8", 12, 2 + len);
            this.#buf = this.#buf.subarray(4 + len);
            this.#push({ id, type, body });
        }
    }

    #fin () {
        this.#closed = true;
        for (let i = 0, n = this.#waiters.length; i < n; i++) {
            const w = this.#waiters[i];
            clearTimeout(w.t);
            w.rej(new Error("RCON connection closed"));
        }
        this.#waiters = [ ];
        for (const cb of this.#cbs) cb();
    }

    #push (pkt) {
        const w = this.#waiters.shift();
        if (!w) return void(this.#packets.push(pkt));
        clearTimeout(w.t);
        w.res(pkt);
    }

    #read (ms = 5_000) {
        return new Promise((res, rej) => {
            if (this.#packets.length) return void(res(this.#packets.shift()));
            if (this.#closed) return void(rej(new Error("RCON connection closed")));
            const w = {
                res,
                rej,
                t: setTimeout(() => {
                    this.#waiters.splice(this.#waiters.indexOf(w), 1);
                    rej(new Error("RCON timed out"));
                }, ms)
            };
            this.#waiters.push(w);
        });
    }

    #write (type, body) {
        const b = Buffer.from(body, "utf8"), pkt = Buffer.alloc(14 + b.length), id = ++this.#id;
        pkt.writeInt32LE(10 + b.length, 0);
        pkt.writeInt32LE(id, 4);
        pkt.writeInt32LE(type, 8);
        b.copy(pkt, 12);
        this.#sock.write(pkt);

        return id;
    }

    async cmd (c) {
        this.#write(2, c);
        let ret = "";
        for (;;) {
            let pkt;
            try { pkt = await this.#read(); } catch (err) {
                if (ret) break;
                throw err;
            }
            if (pkt.type !== 0) continue;
            ret += pkt.body;
            if (Buffer.byteLength(pkt.body) < 4_096) break;
        }

        return ret;
    }

    close () {
        this.#sock.end();
    }
}

const connectWait = (async function () {
    for (let i = 0; ; i++) {
        const r = new Rcon();
        try {
            await r.connect();

            return r;
        } catch (err) {
            if (err.code !== "ECONNREFUSED" || i === 119) throw err;
            if (!i) console.log("Waiting for the server to open RCON...");
            await new Promise((res) => setTimeout(res, 1_000));
        }
    }
});

const run = (async function (c) {
    const r = new Rcon();
    await r.connect();
    try {
        return await r.cmd(c);
    } finally {
        r.close();
    }
});

const toProps = (function (str) {
    let ret = "";
    for (let i = 0, n = str.length; i < n; i++) {
        const c = str.charCodeAt(i);
        if (c === 38) ret += "\\u00A7";
        else if (c === 92 && str.charCodeAt(i + 1) === 110) {
            ret += "\\n";
            i++;
        } else if (c === 10) ret += "\\n";
        else if (c > 127) ret += `\\u${c.toString(16).toUpperCase().padStart(4, "0")}`;
        else ret += str[i];
    }

    return ret;
});

const setMotd = (function (text) {
    const val = toProps(text);
    setProps({ motd: val });

    return `motd=${val}`;
});

const help = (function () {
    console.log(this.text);
}).bind({
    text: `Usage: node rcon.js [command]

Commands:
  (none)                      Interactive RCON console (waits for the server,
                              closes itself when the server stops)
  cmd <command...>            Run one server command and print the output
  motd <text> [--restart]     Write motd to server.properties
                              (& = color code, \\n = new line)
                              --restart sends "stop" so the server restarts
  help, -h, --help            Show this message

rcon.port and rcon.password are read from server.properties`
});

const shell = (async function () {
    const r = await connectWait();
    console.log(`RCON connected to 127.0.0.1:${r.port}`);
    console.log("Type a server command (list, say hi, op <name>, stop). 'exit' leaves this console and keeps the server running.");
    const off = r.onClose(() => {
        console.log("\nServer stopped, closing console.");
        setTimeout(() => process.exit(0), 1_500);
    });
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: "rcon> " });
    try {
        rl.prompt();
        for await (const line of rl) {
            const str = line.trim();
            if (str === "exit" || str === "quit") break;
            if (str) console.log((await r.cmd(str)) || "(no output)");
            rl.prompt();
        }
    } finally {
        off();
        r.close();
        rl.close();
    }
});

const main = (async function () {
    const [ mode, ...rest ] = process.argv.slice(2);
    try {
        switch (mode) {
            case "help":
            case "-h":
            case "--help":
                help();
                break;
            case "cmd": {
                if (!rest.length) throw new Error("cmd needs a command. See: node rcon.js help");
                const out = await run(rest.join(" "));
                if (out) console.log(out);
            } break;
            case "motd": {
                const i = rest.indexOf("--restart"), restart = i >= 0;
                if (restart) rest.splice(i, 1);
                const text = rest.join(" ");
                if (!text) throw new Error("motd needs text. See: node rcon.js help");
                console.log(`Wrote: ${setMotd(text)}`);
                if (!restart) return void(console.log("Restart the server to apply."));
                await run("say Restarting to update MOTD...");
                await run("stop");
            } break;
            case undefined:
                await shell();
                break;
            default:
                throw new Error(`Unknown command "${mode}". See: node rcon.js help`);
        }
    } catch (err) {
        console.error(err.message);
        if (!mode && process.stdin.isTTY) await new Promise((res) => readline.createInterface({ input: process.stdin, output: process.stdout }).question("Press Enter to exit...", res));
        process.exit(1);
    }
});

module.exports = { run, setMotd, setProps, getProps };

if (require.main === module) main();