const { spawn, spawnSync } = require("node:child_process");
const net = require("node:net");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { ROOT, DIR, RAM, JAVA, validate, javaMajor } = require("./lib");
const { setProps, run } = require("./rcon");

const LOG = path.join(ROOT, "playit.log");

const findPlayit = (function () {
    if (process.env.PLAYIT) return process.env.PLAYIT;
    const hit = this.dirs.map((d) => path.join(d, "playit.exe")).find((f) => fs.existsSync(f));

    return hit || "playit";
}).bind({ dirs: [
    process.env.ProgramFiles && path.join(process.env.ProgramFiles, "playit_gg", "bin"),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Programs", "playit_gg", "bin"),
].filter(Boolean) });

const playitRunning = (function () {
    if (process.platform !== "win32") return false;
    const r = spawnSync("tasklist", [ "/FI", "IMAGENAME eq playit.exe", "/NH" ], { encoding: "utf8" });

    return /playit\.exe/i.test(r.stdout || "");
});

const startPlayit = (function (exe) {
    return new Promise((res, rej) => {
        const out = fs.openSync(LOG, "a");
        const p = spawn(exe, (process.env.PLAYIT_ARGS || "").split(" ").filter(Boolean), { stdio: [ "ignore", out, out ], windowsHide: true });
        p.once("error", (err) => rej(new Error(`could not start playit (${exe}): ${err.message}. Set PLAYIT in .env to its full path`)));
        p.once("spawn", () => res(p));
    });
});

const freePort = (function () {
    return new Promise((res, rej) => {
        const srv = net.createServer();
        srv.once("error", rej);
        srv.listen(0, () => {
            const { port } = srv.address();
            srv.close(() => res(port));
        });
    });
});

const killTree = (function (pid) {
    if (!pid) return;
    if (process.platform === "win32") return void(spawnSync("taskkill", [ "/pid", `${pid}`, "/t", "/f" ], { stdio: "ignore" }));
    try { process.kill(pid, "SIGKILL"); } catch { }
});

const openRcon = (function () {
    if (process.platform !== "win32") return void(console.log(`RCON console: run "node ${this.script}" in another terminal`));
    const p = spawn("cmd", [ "/c", "start", "", "/wait", process.execPath, this.script ], { stdio: "ignore", windowsHide: false });
    p.once("error", (err) => console.log(`could not open the RCON window: ${err.message}. Run "node ${this.script}" manually`));

    return p;
}).bind({ script: require.resolve("./rcon") });

const main = (async function () {
    validate();

    const jar = path.join(DIR, "server.jar"), eula = path.join(DIR, "eula.txt");
    if (!fs.existsSync(jar)) throw new Error(`${jar} not found, run init first`);
    if (fs.existsSync(eula) && !/^eula=true\s*$/m.test(fs.readFileSync(eula, "utf8"))) throw new Error(`accept the EULA first: set eula=true in ${eula}`);

    console.log(`Java ${await javaMajor()}`);

    const port = await freePort();
    setProps({ "enable-rcon": "true", "rcon.port": port, "rcon.password": crypto.randomBytes(16).toString("hex") });
    console.log(`RCON on 127.0.0.1:${port}`);

    let tunnel = null;
    if (playitRunning()) console.log("playit is already running, leaving it alone");
    else {
        tunnel = await startPlayit(findPlayit());
        tunnel.once("exit", (code) => console.log(`playit exited (code ${code}), see ${LOG}`));
        console.log(`playit started, logging to ${LOG}`);
    }

    const mc = spawn(JAVA, [ `-Xms${RAM}`, `-Xmx${RAM}`, "-jar", "server.jar", "nogui" ], { cwd: DIR, stdio: "inherit" });
    const closed = new Promise((res, rej) => {
        mc.once("error", rej);
        mc.once("close", res);
    });
    const rc = openRcon();

    let n = 0, timer = null;
    const onSig = () => {
        if (n++) return void(killTree(mc.pid));
        console.log("Stopping the server, press Ctrl+C again to force quit");
        run("stop").catch(() => { });
        timer = setTimeout(() => {
            console.log("Server did not stop within 30s, forcing it");
            killTree(mc.pid);
        }, 30_000);
    };
    for (let i = 0, list = [ "SIGINT", "SIGTERM", "SIGBREAK", "SIGHUP" ], len = list.length; i < len; i++) process.on(list[i], onSig);

    const code = await closed.finally(() => {
        clearTimeout(timer);
        tunnel?.kill();
        killTree(rc?.pid);
    });

    console.log("Server stopped");
    process.exit(code || 0);
});

main().catch((err) => {
    console.error(err.message);
    process.exit(1);
});