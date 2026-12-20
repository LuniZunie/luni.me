const net = require("node:net");
const fs = require("node:fs");
const path = require("node:path");
const { DIR, PORT, validate, run, javaMajor, findPack, getTool, writeStart } = require("./lib");

const isRunning = (function (port) {
    return new Promise((res) => {
        const s = net.connect({ port, host: "127.0.0.1", timeout: 1_000 });
        s.once("connect", () => {
            s.destroy();
            res(true);
        });
        s.once("timeout", () => {
            s.destroy();
            res(false);
        });
        s.once("error", () => res(false));
    });
});

const readProp = (function (dir, key) {
    const file = path.join(dir, "server.properties");
    if (!fs.existsSync(file)) return null;
    const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
    for (let i = 0, n = lines.length; i < n; i++)
        if (lines[i].startsWith(`${key}=`)) return lines[i].slice(key.length + 1).trim();

    return null;
});

const keepList = (function (dir) {
    const level = readProp(dir, "level-name") || "world", extra = (process.env.KEEP || "").split(",").map((s) => s.trim()).filter(Boolean);

    return [ ...new Set([ level, `${level}_nether`, `${level}_the_end`, ...this.files, ...extra ]) ];
}).bind({ files: [
    "server.properties", "eula.txt", "whitelist.json", "ops.json",
    "banned-players.json", "banned-ips.json", "usercache.json",
] });

const main = (async function () {
    validate();

    const root = path.resolve(DIR);
    if (!fs.existsSync(root)) throw new Error(`${root} does not exist, run init first`);

    const ports = [ ...new Set([ +PORT, +readProp(root, "server-port") ]) ].filter((p) => p > 0);
    for (let i = 0, n = ports.length; i < n; i++)
        if (await isRunning(ports[i])) throw new Error(`something is listening on port ${ports[i]}, stop the server first`);

    console.log(`Java ${await javaMajor()}`);

    const pack = findPack(), tool = await getTool();
    const stamp = new Date().toISOString().replace(/[:.]/g, "-"), tmp = `${root}.new`, old = `${root}.old-${stamp}`;
    console.log(`Pack: ${pack}`);

    fs.rmSync(tmp, { recursive: true, force: true });
    fs.mkdirSync(tmp, { recursive: true });

    try {
        await run(tool, [ pack, "--server-dir", tmp, "--server-file", "server.jar" ]);

        const list = keepList(root), kept = [ ], skipped = [ ];
        for (let i = 0, n = list.length; i < n; i++) {
            const src = path.resolve(root, list[i]), dest = path.resolve(tmp, list[i]);
            if (!src.startsWith(`${root}${path.sep}`)) throw new Error(`"${list[i]}" is outside ${root}`);
            if (!fs.existsSync(src)) {
                skipped.push(list[i]);
                continue;
            }
            fs.rmSync(dest, { recursive: true, force: true });
            fs.mkdirSync(path.dirname(dest), { recursive: true });
            fs.cpSync(src, dest, { recursive: true, preserveTimestamps: true });
            kept.push(list[i]);
        }

        try { fs.renameSync(root, old); } catch (err) {
            throw new Error(`could not move ${root} (${err.message}), close anything using that folder and try again`);
        }
        try { fs.renameSync(tmp, root); } catch (err) {
            try { fs.renameSync(old, root); } catch { throw new Error(`swap failed (${err.message}) and rollback failed, your server is in ${old}`); }
            throw err;
        }

        writeStart(root);

        console.log(`Kept: ${kept.join(", ")}`);
        if (skipped.length) console.log(`Not present, skipped: ${skipped.join(", ")}`);
        console.log(`Updated ${root}. The previous server is untouched in ${old}; delete it once you have checked the new one.`);
    } catch (err) {
        fs.rmSync(tmp, { recursive: true, force: true });
        throw err;
    }
});

main().catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
});