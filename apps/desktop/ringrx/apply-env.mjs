#!/usr/bin/env node
/*
 * RingRx: add one environment's server settings to the desktop config.
 *
 * The fork holds no host or server names. Chef sets them at converge time and renders
 * them into the web client's config.json on each stack
 * (ringrx_matrix/templates/element/config.json.erb). This script copies the
 * environment keys from that rendered file onto our environment-neutral desktop
 * config, so Web and Desktop use the same values.
 *
 * Usage:
 *   node ringrx/apply-env.mjs <base config.json> <env config.json | https URL> <out file>
 *
 * Example (packing Desktop for the stack whose web client is at https://<matrix_domain>/):
 *   node ringrx/apply-env.mjs ringrx/release/config.json https://<matrix_domain>/config.json webapp/config.json
 */
import { readFile, writeFile } from "node:fs/promises";

// Keys that differ per environment. Everything else comes from the base config.
const REQUIRED = ["default_server_config", "web_base_url"];
const OPTIONAL = ["room_directory", "enable_presence_by_hs_url"];

async function load(source) {
    if (/^https:\/\//.test(source)) {
        const res = await fetch(source, { cache: "no-store" });
        if (!res.ok) throw new Error(`${source}: HTTP ${res.status}`);
        return res.json();
    }
    return JSON.parse(await readFile(source, "utf8"));
}

const [basePath, envSource, outPath] = process.argv.slice(2);
if (!basePath || !envSource || !outPath) {
    console.error("usage: apply-env.mjs <base config.json> <env config.json | https URL> <out file>");
    process.exit(2);
}

const base = await load(basePath);
const env = await load(envSource);

for (const key of ["default_server_name", "default_hs_url", "default_server_config", "web_base_url"]) {
    if (key in base) throw new Error(`${basePath} must not set ${key}: it comes from the environment`);
}
const missing = REQUIRED.filter((k) => !(k in env));
if (missing.length) throw new Error(`${envSource} has no ${missing.join(", ")}`);

const out = { ...base };
for (const key of [...REQUIRED, ...OPTIONAL]) {
    if (key in env) out[key] = env[key];
}

await writeFile(outPath, JSON.stringify(out, null, 4) + "\n");
const hs = out.default_server_config["m.homeserver"];
console.log(`${outPath}: server ${hs.server_name} (${hs.base_url}), web ${out.web_base_url}`);
