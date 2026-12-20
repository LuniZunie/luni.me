const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { DIR, PORT, validate, run, javaMajor, findPack, getTool, patchProps, writeStart } = require("./lib");

const install = (async function () {
    console.log(`Java ${await javaMajor()}`);

    const pack = findPack(), tool = await getTool();
    console.log(`Pack: ${pack}`);
    fs.mkdirSync(DIR, { recursive: true });
    await run(tool, [ pack, "--server-dir", DIR, "--server-file", "server.jar" ]);

    patchProps(path.join(DIR, "server.properties"), {
        "server-port": PORT,
        "online-mode": "true",
        "white-list": "true",
        "enforce-whitelist": "true",
    });

    return writeStart(DIR);
});

const acceptEula = (async function () {
    const bat = path.join(DIR, "start.bat"), eula = path.join(DIR, "eula.txt");
    if (!fs.existsSync(eula)) {
        if (!fs.existsSync(bat)) throw new Error(`${bat} not found, run init first`);
        console.log("Running start.bat to generate eula.txt");
        const code = await new Promise((res, rej) => {
            const p = spawn("cmd", [ "/c", "start.bat" ], { cwd: DIR, stdio: [ "ignore", "inherit", "inherit" ] });
            p.once("error", rej);
            p.once("close", res);
        });
        if (!fs.existsSync(eula)) throw new Error(`start.bat exited (code ${code}) without creating ${eula}`);
    }

    const str = fs.readFileSync(eula, "utf8");
    if (/^eula=true[ \t]*$/m.test(str)) return void(console.log("EULA already accepted"));
    if (!/^eula=false[ \t]*$/m.test(str)) throw new Error(`no eula=false line found in ${eula}`);
    fs.writeFileSync(eula, str.replace(/^eula=false[ \t]*$/m, "eula=true"));
    console.log("EULA accepted (eula=true)");
});

const main = (async function () {
    const args = process.argv.slice(2), accept = args.includes("--accept-eula"), bad = args.find((a) => a !== "--accept-eula");
    if (bad) throw new Error(`unknown argument "${bad}". Usage: node init.js [--accept-eula]`);

    validate();

    if (!fs.existsSync(path.join(DIR, "server.jar"))) {
        if (!await install()) return void(console.log(`Done, but no server.jar was made. Use the start script the installer created in ${DIR}, and accept the EULA in eula.txt.`));
        if (!accept) return void(console.log(`Done. Run "node init.js --accept-eula" to accept the EULA, then start the server and run "whitelist add <name>" in the console.`));
    } else if (!accept) throw new Error(`${DIR} already has a server, use update instead (or run with --accept-eula)`);

    await acceptEula();
    console.log(`Done. Start the server, then run "whitelist add <name>" in the console.`);
});

main().catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
});