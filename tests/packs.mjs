// node tests/packs.mjs [корень модуля]. Зависимость: classic-level@3.0.0.
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ClassicLevel } from "classic-level";

export const root = resolve(process.argv[2] || process.env.SR6_ROOT || ".");
export const read = path => readFileSync(join(root, path), "utf8");
export const manifest = JSON.parse(read("module.json"));

export async function readPacks(names) {
    const tmp = mkdtempSync(join(tmpdir(), "sr6-ru-"));
    const out = {};
    try {
        for (const { name, path } of manifest.packs) {
            const id = name.replace(/-ru$/, "");
            if (names && !names.includes(id)) continue;
            const dir = join(tmp, id);
            cpSync(join(root, path), dir, { recursive: true });
            const db = new ClassicLevel(dir, { readOnly: true, createIfMissing: false, valueEncoding: "json" });
            try {
                out[id] = new Map(await db.iterator().all());
            } finally {
                await db.close();
            }
        }
        return out;
    } finally {
        rmSync(tmp, { recursive: true, force: true });
    }
}

if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const packs = await readPacks();
    const totals = {};
    for (const db of Object.values(packs)) {
        for (const [key, doc] of db) {
            const [, type, ids] = key.split("!");
            const path = type.split(".");
            const chain = ids.split(".");
            assert.equal(path.length, chain.length, key);
            assert.equal(doc._id, chain.at(-1), key);
            totals[type] = (totals[type] || 0) + 1;
            if (doc.folder) assert(db.has("!folders!" + doc.folder), key);
            if (path.length > 1) {
                const parent = db.get("!" + path.slice(0, -1).join(".") + "!" + chain.slice(0, -1).join("."));
                assert(parent?.[path.at(-1)]?.includes(doc._id), key);
            }
            for (const field of ["items", "effects", "pages"]) {
                const children = doc[field] ?? [];
                assert.equal(new Set(children).size, children.length, key);
                for (const id of children) assert(db.has("!" + type + "." + field + "!" + ids + "." + id), key);
            }
        }
    }
    assert.equal(Object.keys(packs).length, 12);
    assert.equal(totals.actors + totals.items + totals.journal, 798);
    assert.equal(Object.values(totals).reduce((a, b) => a + b), 1376);
    const rows = (pack, type) => [...packs[pack]].filter(([k]) => k.startsWith("!" + type + "!")).map(([, d]) => d);
    const embedded = rows("archetypes", "actors.items");
    const effects = rows("archetypes", "actors.items.effects");
    assert.equal(effects.length, 5);
    assert.deepEqual(effects.map(e => e.changes[0].value).sort(), ["+1", "+1", "+2", "+2", "high"]);
    const quality = rows("qualities", "items.effects");
    assert.equal(quality.find(e => e._id === "b7dba533099292a4").changes[0].key, "system.badLuck");
    const mask = quality.find(e => e._id === "f6d0e1c2081c3ec9");
    assert(mask.disabled && !mask.changes.length);
    const skills = embedded.filter(i => i.type === "skill");
    assert.equal(skills.length, 39);
    assert(skills.every(({ system: s }) => ["knowledge", "language"].includes(s.genesisID) && s.points >= 1 && s.points <= 4));
    const forms = embedded.filter(i => i.type === "complexform");
    assert.equal(forms.length, 6);
    const expected = {
        diffusion: ["sustained", "wil", "f", 0], infusion: ["sustained", "", "", 4],
        static_veil: ["sustained", "f", "f", 0], mirrored_persona: ["sustained", "", "", 0],
        cleaner: ["permanent", "", "", 0], editor: ["permanent", "", "", 0]
    };
    assert.equal(new Set(forms.map(i => i.system.genesisID)).size, 6);
    for (const { system: s } of forms) {
        assert.deepEqual([s.duration, s.oppAttr1, s.oppAttr2, s.threshold], expected[s.genesisID]);
        assert.equal(s.skill, s.genesisID === "editor" ? "" : "electronics");
    }
    const gear = embedded.filter(i => i.type === "gear");
    assert.equal(gear.length, 147);
    assert(gear.every(i => i.system.matrix.deviceRating > 0));
    assert.equal(gear.filter(i => i.system.type === "ARMOR" && i.system.usedForPool && i.system.defense > 0).length, 9);
    for (const [sub, stats] of Object.entries({ CYBERDECK: [8, 7, 0, 0], CYBERJACK: [0, 0, 4, 3], RIGGER_CONSOLE: [0, 0, 6, 5] })) {
        const s = gear.find(i => i.system.subtype === sub && i.system.usedForPool).system;
        assert(s.matrix.hasWirelessInterface && s.matrix.wirelessActive && s.matrix.matrixCM.value > 0);
        assert.deepEqual([s.a, s.s, s.d, s.f], stats);
    }
    const sprites = rows("sprites", "actors");
    const profiles = { fault: [6,3,4,5,7], crack: [3,6,5,4,8], data: [2,3,7,4,10],
        machine: [4,3,6,5,9], courier: [3,6,4,5,7] };
    assert.equal(new Set(sprites.map(i => i.system.type)).size, 5);
    for (const { type, system: s } of sprites) {
        assert(type === "sprite" && s.level === 3 && s.initiative.matrix.dice === 4);
        const m = s.matrix.attributes;
        assert.deepEqual([m.attack, m.sleaze, m.dataProcessing, m.firewall, s.initiative.matrix.rank], profiles[s.type]);
        assert.equal(s.matrix.conditionMonitor.max, 10);
    }
    const catalog = rows("gear", "items");
    assert.equal(catalog.filter(i => i.system.type === "ACCESSORY" && i.system.subtype === "ACCESSORY").length, 23);
    const bows = [...catalog, ...gear].filter(i => i.flags?.["sr6-ru"]?.bow);
    assert.deepEqual(bows.map(i => i.system.rating), [1, 5]);
    for (const { system: s } of bows) {
        assert.equal(s.dmg, Math.ceil(s.rating / 2));
        assert.deepEqual(s.attackRating, [s.dmg, s.rating, Math.ceil(s.rating / 4), 0, 0]);
    }
    const pages = rows("rules", "journal.pages");
    assert.equal(pages.length, 129);
    const tables = pages.flatMap(p => p.text.content.match(/<table\b[^>]*>/g) ?? []);
    assert.equal(tables.length, 268);
    assert(tables.every(t => t.includes("sr6-ru-rules")));
    assert(!read("styles/sr6-ru.css").includes(".journal-page-content"));
    console.log("OK", manifest.version, totals, "languages", skills.filter(i => i.system.genesisID === "language").length);
}
