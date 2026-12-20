const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const envFile = path.join(ROOT, ".env");
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

const PACK_DIR = path.join(ROOT, "modpack");
const DIR = path.resolve(ROOT, process.env.SERVER_DIR || "server");
const RAM = process.env.RAM || "6G", JAVA = process.env.JAVA || "java", PORT = +(process.env.PORT || 25_565);

const validate = (function () {
    if (!/^\d+[MG]$/i.test(RAM)) throw new TypeError("RAM must look like 4G or 4096M");
    if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65_535) throw new RangeError("PORT must be 1-65535");
});

const run = (function (cmd, args) {
    return new Promise((res, rej) => {
        const p = spawn(cmd, args, { stdio: "inherit" });
        p.on("error", rej);
        p.on("close", (code) => code ? rej(new Error(`${cmd} exited with code ${code}`)) : res());
    });
});

const javaMajor = (function () {
    return new Promise((res, rej) => {
        const p = spawn(JAVA, [ "-version" ]);
        let out = "";
        p.stdout.on("data", (d) => out += d);
        p.stderr.on("data", (d) => out += d);
        p.on("error", () => rej(new Error(`${JAVA} not found`)));
        p.on("close", () => {
            const m = /version "(\d+)/.exec(out);
            if (m) res(+m[1]);
            else rej(new Error("could not read Java version"));
        });
    });
});

const findPack = (function () {
    if (!fs.existsSync(PACK_DIR)) throw new Error(`${PACK_DIR} does not exist`);

    const files = fs.readdirSync(PACK_DIR).filter((f) => f.toLowerCase().endsWith(".mrpack")).map((f) => {
        const file = path.join(PACK_DIR, f);
        return { file, time: fs.statSync(file).mtimeMs };
    });
    if (!files.length) throw new Error(`no .mrpack file in ${PACK_DIR}`);

    return files.sort((a, b) => b.time - a.time)[0].file;
});

const getTool = (async function () {
    const dir = path.join(ROOT, "bin"), file = path.join(dir, process.platform === "win32" ? "mrpack-install.exe" : "mrpack-install");
    if (fs.existsSync(file)) return file;

    const keys = this.keys[process.platform], arm = process.arch === "arm64";
    if (!keys) throw new Error(`unsupported platform: ${process.platform}`);

    const url = "https://api.github.com/repos/nothub/mrpack-install/releases/latest";
    const res = await fetch(url, { headers: { Accept: "application/vnd.github+json", "User-Agent": "mrpack-setup" } });
    if (!res.ok) throw new Error(`GET ${url} failed: HTTP ${res.status}`);

    const { assets } = await res.json();
    const asset = assets.find((a) => {
        const n = a.name.toLowerCase();
        return keys.some((k) => n.includes(k)) && /arm|aarch/.test(n) === arm && !/\.(sha\d*|sig|asc|txt|sbom)$/.test(n);
    });
    if (!asset) throw new Error(`no matching release asset: ${assets.map((a) => a.name).join(", ")}`);

    const url2 = asset.browser_download_url, res2 = await fetch(url2);
    if (!res2.ok) throw new Error(`GET ${url2} failed: HTTP ${res2.status}`);

    const buf = Buffer.from(await res2.arrayBuffer());
    fs.mkdirSync(dir, { recursive: true });

    if (/\.(zip|tar\.gz|tgz)$/i.test(asset.name)) {
        const archive = path.join(dir, asset.name);
        fs.writeFileSync(archive, buf);
        try {
            await run("tar", [ "-xf", archive, "-C", dir ]);
        } finally {
            fs.rmSync(archive, { force: true });
        }
    } else fs.writeFileSync(file, buf);

    if (!fs.existsSync(file)) throw new Error(`${asset.name} did not contain ${path.basename(file)}`);
    fs.chmodSync(file, 0o755);
    console.log(`Installed ${asset.name}`);

    return file;
}).bind({ keys: { win32: [ "windows", ".exe" ], linux: [ "linux" ], darwin: [ "macos", "darwin" ] } });

const patchProps = (function (file, props) {
    const lines = fs.existsSync(file) ? fs.readFileSync(file, "utf8").split(/\r?\n/) : [ ], seen = new Set();
    for (let i = 0, n = lines.length; i < n; i++) {
        const k = lines[i].split("=")[0];
        if (!Object.hasOwn(props, k)) continue;
        lines[i] = `${k}=${props[k]}`;
        seen.add(k);
    }
    for (const k in props) if (!seen.has(k)) lines.push(`${k}=${props[k]}`);
    fs.writeFileSync(file, lines.filter(Boolean).join("\n") + "\n");
});

const writeStart = (function (dir) {
    if (!fs.existsSync(path.join(dir, "server.jar"))) return false;
    fs.writeFileSync(path.join(dir, "start.bat"), `@"${JAVA}" -Xms${RAM} -Xmx${RAM} -jar server.jar nogui\r\n@pause\r\n`);

    return true;
});

module.exports = { ROOT, PACK_DIR, DIR, RAM, JAVA, PORT, validate, run, javaMajor, findPack, getTool, patchProps, writeStart };