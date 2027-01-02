// node --experimental-vm-modules --test tests/runtime.mjs
// SR6_ROOT и SR6_SYSTEM указывают на модуль и checkout release-4.0.11.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test, beforeEach } from "node:test";
import vm from "node:vm";
import { JSDOM } from "jsdom";
import { readPacks } from "./packs.mjs";

const root = process.env.SR6_ROOT || ".";
const system = process.env.SR6_SYSTEM || "../shadowrun6-eden";
const sys = file => readFileSync(join(system, file), "utf8");
assert.equal(JSON.parse(sys("system.json")).version, "4.0.11");
const lang = JSON.parse(sys("lang/ru.json"));
const packs = await readPacks(["gear", "archetypes", "qualities", "spells"]);
const raw = readFileSync(join(root, "scripts/sr6-ru.js"), "utf8");
const { window } = new JSDOM("<body></body>");
const { document, Element, MutationObserver, Event } = window;
const getProperty = (o, path) => path.split(".").reduce((v, k) => v?.[k], o);
function setProperty(o, path, value) {
    const keys = path.split(".");
    const last = keys.pop();
    for (const key of keys) o = o[key] ??= {};
    if (last.startsWith("-=")) delete o[last.slice(2)];
    else if (value && typeof value === "object" && !Array.isArray(value)) {
        for (const [k, v] of Object.entries(value)) setProperty(o[last] ??= {}, k, v);
    } else o[last] = value;
}
const hooks = {}, settings = {}, values = {}, notices = [], imports = [], docs = new Map();
const listen = (k, f) => { hooks[k] = f; };
const noop = () => {};
const ui = { windows: {}, notifications: { warn: m => notices.push(m), error: m => notices.push(m), info: noop } };
const game = {
    release: { generation: 14 }, system: { id: "shadowrun6-eden" }, user: { targets: new Set() }, users: {},
    i18n: { localize: k => getProperty(lang, k) ?? k, format: (k, d) => k + ":" + d.value },
    settings: {
        register: (_, k, s) => { settings[k] = s; values[k] = s.default; },
        get: (_, k) => {
            if (values[k] instanceof Error) throw values[k];
            return k === "maxEdgePerRound" ? 2 : values[k];
        }
    }
};
const CONFIG = { Actor: {}, SR6: {
    GEAR: { SUBTYPES_MATRIX_ACCESS: new Set(["CYBERDECK","CYBERJACK","COMMLINK","RIGGER_CONSOLE"]) },
    ATTRIB_BY_SKILL: new Map([["electronics", { attrib: "log" }]]),
    EDGE_BOOSTS: [{ id: "add_edge_pool", when: "PRE", cost: 4 }, { id: "negate_1_edge", when: "PRE", cost: 2 }],
    EDGE_ACTIONS: [{ id: "shank", cost: 1 }], ATTRIBUTE_SELECT_OPTIONS: {}
} };
const foundry = {
    CONST: {}, appv1: { sheets: { ItemSheet: class {}, ActorSheet: class {} } },
    utils: { getProperty, setProperty, deepClone: structuredClone, getRoute: s => "/vtt" + s },
    applications: { api: { DialogV2: { confirm: async () => false } }, handlebars: { loadTemplates: async () => {} } }
};
class Dialog {
    constructor(data, options) { this.data = data; this.options = options; }
    activateListeners() {}
}
const context = vm.createContext({
    game, CONFIG, ui, foundry, document, Element, MutationObserver, structuredClone, Dialog,
    Actor: class {}, Item: class {}, Hooks: { once: listen, on: listen },
    fromUuid: async uuid => docs.get(uuid), $: selector => document.querySelectorAll(selector),
    console: { log: noop, warn: noop, error: noop, debug: noop }
});
const types = Object.fromEntries(["ActorTypes.js","ItemTypes.js"].map(file =>
    [file, new vm.SourceTextModule(sys("module/" + file), { context, identifier: file })]));
await types["ActorTypes.js"].link(spec => types[spec.split("/").at(-1)]);
await types["ActorTypes.js"].evaluate();
// Загружаем исходные классы системы без переписывания методов. Импорты
// неиспользуемых зависимостей и объекты ядра Foundry заменены заглушками.
async function load(file) {
    const mod = new vm.SourceTextModule(sys("module/" + file), { context, identifier: file });
    await mod.link(spec => {
        const type = types[spec.split("/").at(-1)];
        if (type) return type;
        const names = [...new Set([...sys("module/" + file).matchAll(/^import \{([^}]+)\}/gm)]
            .flatMap(m => m[1].split(",").map(k => k.trim())).filter(Boolean))];
        const stub = { SYSTEM_NAME: game.system.id, RollType: { Weapon: "weapon" } };
        return new vm.SyntheticModule(names, function () {
            for (const name of names) this.setExport(name, stub[name]);
        }, { context, identifier: spec });
    });
    await mod.evaluate();
    return mod;
}
const modules = {
    "RollDialog.js": await load("applications/RollDialog.js"),
    "SR6ActorSheet.js": await load("applications/sheets/SR6ActorSheet.js"),
    "SR6ItemSheet.js": await load("applications/sheets/SR6ItemSheet.js")
};
const { RollDialog } = modules["RollDialog.js"].namespace;
const ActorSheet = modules["SR6ActorSheet.js"].namespace.default;
const ItemSheet = modules["SR6ItemSheet.js"].namespace.default;
const Actor = CONFIG.Actor.documentClass = (await load("documents/actor.js")).namespace.default;
const Item = (await load("documents/item.mjs")).namespace.default;
game.sr6 = { applications: { RollDialog: { RollDialog }, Shadowrun6ActorSheet: ActorSheet, SR6ItemSheet: ItemSheet } };
new vm.Script(raw, { filename: "scripts/sr6-ru.js", importModuleDynamically: async id => {
    imports.push(id);
    return modules[id.split("/").at(-1)];
} }).runInContext(context);
hooks.init();
await hooks.setup?.();
const early = [ActorSheet.prototype.__sr6ruAmmoPatched, ItemSheet.prototype.__sr6ruAmmoPatched, RollDialog.prototype.__sr6ruPatched];
await hooks.ready();
const api = context;
beforeEach(() => {
    document.body.replaceChildren();
    docs.clear();
    notices.length = 0;
    game.combat = null;
    game.user.isGM = false;
    for (const [k, s] of Object.entries(settings)) values[k] = s.default;
});

function item(name, count, pack = "gear") {
    const record = [...packs[pack].values()].find(v => v.name === name);
    assert(record, name);
    const result = structuredClone(record);
    result.id = result._id;
    result.isOwner = true;
    result.flags ??= {};
    result.getFlag = (m, k) => result.flags[m]?.[k];
    if (count != null) result.system.count = count;
    return result;
}
function flag(doc, k, v) { (doc.flags["sr6-ru"] ??= {})[k] = v; }
const last = w => w.getFlag("sr6-ru", "loadedAmmo");
const pick = (w, a) => flag(w, "ammoPick", a.id);
const gun = () => item("Арес Предатор VI");
const bullets = n => item("Обычные патроны", n);
const explosive = n => item("Взрывные патроны", n);
const event = w => ({ currentTarget: { dataset: { itemUuid: w?.id } }, preventDefault: noop, stopPropagation: noop });
function actor(...items) {
    const a = { items, type: "Player", isOwner: true, system: { edge: { value: 2, max: 4 } }, calls: 0,
        getWoundModifier: () => 0, getSustainedModifier: () => 0, updateSkillRoll: (p, attr) => { p.checkText = attr; },
        async updateEmbeddedDocuments(type, updates) {
            assert.equal(type, "Item");
            this.calls++;
            await new Promise(resolve => setImmediate(resolve));
            for (const { _id, ...data } of updates) {
                const d = items.get(_id);
                for (const [path, v] of Object.entries(data)) setProperty(d, path, structuredClone(v));
            }
        }
    };
    items.get = id => items.find(i => i.id === id);
    for (const i of items) {
        i.actor = a;
        docs.set(i.id, i);
        i.update = async data => a.updateEmbeddedDocuments("Item", [{ _id: i.id, ...data }]);
    }
    return a;
}
const reload = (a, w = a.items[0]) => api.sr6ruReloadWeapon(a, w);
const roll = (a, p) => api.qualityEdgeBonuses(a, p).length;
const quality = name => ({ type: "quality", name });
const mind = () => quality("Аналитический ум");
const logic = "system.attributes.log.pool";
const focus = () => ({ type: "focus", name: "Фокус силы", system: { rating: 2 } });
const div = html => {
    const node = document.createElement("div");
    node.innerHTML = html;
    document.body.append(node);
    return node;
};
function render(d) {
    const root = div(`<form><h2 id="rolldia-checkText"></h2><label name="edgePool" class="edge-value"></label>
        <select class="edgeBoosts" name="edgeBoost"><option value="none">-</option><option value="edge_action">A</option></select>
        <select class="edgeActions"><option value="none">-</option></select>
        <label name="dicePool" class="edge-value"></label><input id="modifier" name="modifier" value="0">
        <input id="useWoundModifier" type="checkbox"><input id="useSustainedSpellModifier" type="checkbox">
        <input id="useGruntGroup" type="checkbox"><input name="explode" type="checkbox">
        <select name="ammoLoaded"><option value="regular">R</option></select><span name="calcDamage"></span>
        <select name="attrib"><option value="">-</option><option value="${logic}">LOG</option><option value="agi">AGI</option></select></form>`);
    const html = d._element = [root];
    html.find = selector => Object.assign([...root.querySelectorAll(selector)], { change: noop, keyup: noop });
    html.show = cb => cb();
    d.activateListeners(html);
    return root;
}
function dialog(a, prepared = {}, result = {}) {
    const d = new RollDialog({}, { actor: a, prepared: { pool: 8, checkHardDiceCap: noop, ...prepared },
        dialogResult: { actor: a, speaker: { alias: "PC" }, ...result } });
    render(d);
    return d;
}
function change(d, value) {
    const currentTarget = d.html[0].querySelector("[name=attrib]");
    currentTarget.value = value;
    d._onAttribChange({ currentTarget });
}

test("Н1: оба листа и диалог готовы до ready, без импорта от корня", () => {
    assert.deepEqual(early, [true, true, true]);
    assert(!imports.some(id => id.startsWith("/systems/")));
});
test("Н1: резервные импорты за префиксом /vtt", async () => {
    const registry = game.sr6.applications;
    const start = imports.length;
    try {
        game.sr6.applications = {};
        await Promise.all([api.patchRollDialog(),api.patchAmmoTracking()]);
        const urls = imports.slice(start);
        assert.equal(urls.length,3);
        assert(urls.every(url => url.startsWith("/vtt/systems/shadowrun6-eden/")));
    } finally {
        game.sr6.applications = registry;
    }
});
test("Н3: чужая система не регистрирует настройки", () => {
    const other = {};
    new vm.Script(raw).runInNewContext({ Hooks: { once: (k,f) => { other[k] = f; }, on: noop }, game: { system: { id: "dnd5e" } } });
    other.init();
    other.setup?.();
    return other.ready();
});
test("К1: без флага 12/15 + 10", async () => {
    const w = gun(), b = bullets(10), a = actor(w,b);
    w.system.ammocount = 12;
    await reload(a);
    assert.deepEqual([w.system.ammocount, b.system.count, a.calls], [15,7,1]);
});
test("К1: некуда вернуть заряд", async () => {
    const w = gun(), b = bullets(20), a = actor(w,b);
    w.system.ammocount = 7;
    flag(w, "loadedAmmo", { ammoClass: "bullet:explosive", itemId: "deleted" });
    pick(w,b);
    await reload(a);
    assert.equal(a.calls, 0);
});
test("К2: очередь на актёра, общая стопка", async () => {
    const w = gun(), v = gun(), b = bullets(10);
    v.id += "2";
    const a = actor(w,v,b);
    await Promise.all([reload(a,w), reload(a,v)]);
    assert.deepEqual([w.system.ammocount,v.system.ammocount,b.system.count], [10,0,0]);
});
for (const fail of ["throw","partial"]) test("К2: компенсация " + fail + ", нет бесплатного fallback", async () => {
    const w = gun(), b = bullets(8), a = actor(w,b);
    const save = a.updateEmbeddedDocuments.bind(a);
    a.updateEmbeddedDocuments = async (type, rows) => {
        a.updateEmbeddedDocuments = save;
        await save(type, rows.slice(0,1));
        if (fail === "throw") throw Error("rollback");
    };
    await ActorSheet.prototype._onWeaponAmmoReload.call({ actor:a }, event(w));
    assert.deepEqual([b.system.count, w.system.ammocount, a.calls], [8,0,2]);
    assert(notices.some(m => m.includes("прервана")));
});
test("В1: пусто, freeReload, нулевая стопка", async () => {
    const w = gun(), a = actor(w);
    await reload(a);
    assert.equal(a.calls, 0);
    values.freeReload = true;
    await reload(a);
    assert.equal(w.system.ammocount, 15);
    w.system.ammocount = 0;
    a.items.push(bullets(0));
    await reload(a);
    assert.equal(w.system.ammocount, 0);
});
test("К2: ошибка после применения всего пакета, первый флаг снимается", async () => {
    const w = gun(), b = bullets(8), a = actor(w,b);
    const save = a.updateEmbeddedDocuments.bind(a);
    a.updateEmbeddedDocuments = async (type, rows) => {
        a.updateEmbeddedDocuments = save;
        await save(type, rows);
        throw Error("after write");
    };
    await assert.rejects(reload(a),/after write/);
    assert.deepEqual([w.system.ammocount, b.system.count, last(w)], [0,8,undefined]);
});
test("К1: неизвестный заряд, отказ от подтверждения", async () => {
    const w = item("Арес Антиох II"), g = item("Осколочная граната", 2), a = actor(w,g);
    w.system.ammocount = 3;
    pick(w,g);
    await reload(a);
    assert.deepEqual([a.calls,w.system.ammocount,g.system.count], [0,3,2]);
});
test("В2: полный каталог, все магазины определены, взрывчатка исключена", () => {
    const gear = [...packs.gear.values()].filter(i => i.type === "gear");
    const weapons = gear.filter(w => api.isWeaponGear(w) && w.system.ammocap > 0);
    const stocks = gear.filter(api.isAmmoGear);
    assert.equal(stocks.length,37);
    assert(weapons.length >= 50);
    for (const w of weapons) {
        assert(api.weaponAmmoKind(w),w.name);
        for (const s of stocks) {
            if (s.system.subtype === "EXPLOSIVES") assert(!api.compatibleAmmo(w,s));
        }
    }
});
test("В2: фильтр выбора и автоплан, удалённая стопка", () => {
    const w = gun(), a = actor(w, ...["Инъекционная стрела","Патроны (дробовик)","Ракета","Пластиковая взрывчатка"].map(n => item(n,5)));
    assert.equal(api.ammoPickOptions(w).count, 0);
    assert.equal(api.reloadAmmoPlan(a,w).items.length, 0);
    a.items.push(bullets(3));
    flag(w,"ammoPick","missing");
    assert(api.reloadAmmoPlan(a,w).invalidPick);
    for (const name of ["Онотари Интерсептор","Ацтекнолоджи Страйкер"]) assert.equal(api.weaponAmmoKind(item(name)), "rocket");
});
test("В2: переименованная несовместимая стопка не получает остаток", async () => {
    const w = gun(), wrong = item("Патроны (дробовик)", 0), next = explosive(9), a = actor(w,wrong,next);
    w.system.ammocount = 4;
    flag(w,"loadedAmmo",{ itemId: wrong.id, ammoClass: "bullet:regular" });
    pick(w,next);
    await reload(a);
    assert.deepEqual([wrong.system.count, w.system.ammocount, next.system.count], [0,4,9]);
});
for (const [model, name] of [["Арес Вайпер Сливерган","Патроны (Сливерган)"],["Игольщик Фичетти Тиффани","Безгильзовые стреловидные патроны"]]) {
    test("В2: специальная стопка " + model, async () => {
        const w = item(model), b = bullets(10), special = item("Стреловидные патроны", 3);
        special.name = name;
        assert(!api.compatibleAmmo(w,b) && !api.compatibleAmmo(gun(),special));
        await reload(actor(w,b,special));
        assert.deepEqual([w.system.ammocount,b.system.count,special.system.count], [3,10,0]);
    });
}
test("В3: гранаты не смешиваются, смена профиля возвращает остаток", async () => {
    const w = item("Арес Антиох II"), f = item("Осколочная граната",1), h = item("Фугасная граната",1), a = actor(w,f,h);
    await reload(a);
    assert.deepEqual([w.system.ammocount,f.system.count,h.system.count,w.system.dmg], [1,0,1,16]);
    pick(w,h);
    await reload(a);
    assert.deepEqual([w.system.ammocount,f.system.count,h.system.count,last(w).dmgDef], [1,1,0,"16ф/10ф/4ф"]);
});
test("В4: взрывные, calculatedDamage системы, блокировка селектора", async () => {
    const w = gun(), b = explosive(3), a = actor(w,b);
    pick(w,b);
    await ItemSheet.prototype._weaponReload.call({ item:w }, event(w));
    assert.equal(w.system.ammoLoaded,"explosive");
    assert.equal(Reflect.get(Item.prototype, "calculatedDamage", Object.assign(Object.create(Item.prototype), {system:w.system, actor:a})),4);
    const d = dialog(a,{rollType:"weapon",item:w});
    assert(d.html[0].querySelector("[name=ammoLoaded]").disabled);
    assert.equal(d.html[0].querySelector("[name=calcDamage]").title, "");
});
test("В4: пустой магазин, Авто следует новому типу", async () => {
    const w = gun(), b = bullets(10), e = explosive(3), a = actor(w,b,e);
    await reload(a);
    w.system.ammocount = 0;
    w.system.ammoLoaded = "explosive";
    b.system.count = 5;
    await reload(a);
    assert.deepEqual([b.system.count, e.system.count, w.system.ammoLoaded, last(w).ammoClass], [5,0,"explosive","bullet:explosive"]);
});
test("В4: смена типа в непустом магазине, прежняя стопка удалена, есть замена", async () => {
    const w = gun(), b = bullets(1), e = explosive(20), a = actor(w,b,e);
    w.system.ammocount = 7;
    flag(w,"loadedAmmo",{name:b.name,ammoClass:"bullet:regular",itemId:"old"});
    pick(w,e);
    await reload(a);
    assert.deepEqual([w.system.ammocount,w.system.ammoLoaded,b.system.count,e.system.count],[15,"explosive",8,5]);
});
test("В4: повреждённый старый профиль без baseDmg не списывает пули", async () => {
    const w = gun(), b = bullets(10), a = actor(w,b);
    flag(w,"loadedAmmo",{name:"Осколочная граната",ammoClass:"grenade:осколочная граната",dmg:16});
    w.system.dmg = 16;
    await reload(a);
    assert.equal(a.calls,0);
    assert(notices.some(m => m.includes("исходного урона")));
});
test("В4: свободное пополнение не возвращает старый класс", async () => {
    values.freeReload = true;
    const w = gun(), a = actor(w);
    flag(w,"loadedAmmo",{ name:"Взрывные патроны", ammoClass:"bullet:explosive" });
    await reload(a);
    assert.equal(api.loadedAmmoClass(w),"bullet:regular");
});
test("В4: без магазина не запрещаем штатный выбор", () => {
    const w = item("Лук"), d = dialog(actor(w),{rollType:"weapon",item:w});
    assert(!d.html[0].querySelector("[name=ammoLoaded]").disabled);
});
test("В5: атака и защита", () => {
    const a = actor(quality("Сопротивление магии"));
    for (const id of ["spells_direct","spells_indirect","spells_other"]) {
        assert.equal(roll(a,{rollType:"spell",defendWith:id}),0);
        assert.equal(roll(a,{rollType:"defense",defendedWith:id}),1);
    }
});
test("В6: LOG → AGI → LOG без накопления", () => {
    const d = dialog(actor(mind()), {rollType:"skill",skillId:"electronics",attrib:logic});
    assert.equal(d.dialogResult.edgePlayer,1);
    change(d,"agi");
    assert.equal(d.dialogResult.edgePlayer,0);
    change(d,logic);
    d._onCalcEdge();
    assert.equal(d.dialogResult.edgePlayer,1);
});
test("В6: явное «Нет» не возвращает LOG по умолчанию", () => {
    const d = dialog(actor(mind()), {rollType:"skill",skillId:"electronics",attrib:logic});
    change(d,"");
    assert.equal(d.dialogResult.edgePlayer,0);
});
for (const start of [3,4]) test("В6: смена атрибута после выбора траты, Edge " + start, () => {
    const a = actor(mind());
    a.system.edge.value = start;
    const d = dialog(a,{rollType:"skill",skillId:"electronics",attrib:logic});
    const currentTarget = d.html[0].querySelector(".edgeBoosts");
    currentTarget.value = "add_edge_pool";
    d._onEdgeBoostActionChange({currentTarget});
    assert.equal(d.edgeSpending,4);
    change(d,"agi");
    assert.equal(d.dialogResult.edgeBoost, start === 3 ? "none" : "add_edge_pool");
    assert.equal(d.edge, start === 3 ? 3 : 0);
    assert.equal(d.prepared.edgePoolIgnoringCap,start === 3 ? 0 : 4);
    assert.equal(currentTarget.value,d.dialogResult.edgeBoost);
});
test("В7: кнопка, drain, fading, токсины", () => {
    const a = actor(quality("Закалённость"),quality("Устойчивость к токсинам"));
    assert.equal(roll(a,{rollType:"soak",actionText:"Сопротивление физическому урону"}),1);
    for (const soakType of ["drain","fading"]) assert.equal(roll(a,{rollType:"soak",soakType}),0);
    for (const defendedWith of ["toxin","toxins"]) assert.equal(roll(a,{defendedWith}),1);
});
test("В8: оба архетипа, предел и штраф системы", () => {
    const ranks = [...packs.archetypes.values()].filter(d => d.name === "Сосредоточенность 2");
    assert.equal(ranks.length,2);
    for (const q of ranks) {
        const a = actor(structuredClone(q), ...Array.from({length:3}, () => ({type:"spell", system:{duration:"sustained",isSustained:true}})));
        assert.equal(Actor.prototype.getSustainedModifier.call(a),2);
    }
    assert.equal(api.focusedConcentrationLevel(actor(...structuredClone(ranks))),3);
    assert.equal(api.focusedConcentrationLevel(actor(quality("Сосредоточенность* (1–3)"))),1);
});
test("В9: точная цель и приоритет категории", () => {
    const f = focus();
    f.name = "Заклинательный источник (Здоровье)";
    f.system.description = "к «Исцелению»";
    assert.equal(api.inferFocusTarget(f).category,"health");
    f.getFlag = (_, k) => k === "focusConfig" ? { kind:"spell",spell:"Исцеление" } : true;
    const found = [...packs.spells.values()].filter(i => i.type === "spell" && api.computeFocusBonus(actor(f),{rollType:"spell",item:i}).total);
    assert.deepEqual(found.map(i => i.name),["Исцеление"]);
});
test("В13: Редактор перехватывается один раз", () => {
    const f = item("Редактор",null,"archetypes");
    const app = {actor:actor(f)};
    const root = div('<a class="complexform-roll"></a>');
    const button = root.firstChild;
    button.dataset.itemId = f.id;
    let rolls = 0;
    button.addEventListener("click", () => rolls++);
    for (let i=0; i<2; i++) hooks.renderShadowrun6ActorSheetPC(app,root);
    button.click();
    assert.equal(rolls,0);
});
function players() {
    return [...packs.archetypes.values()].filter(v => v.type === "Player").map(v => {
        const a = Object.assign(Object.create(Actor.prototype), { system:structuredClone(v.system),
            name:v.name, traits:{hardenedArmor:0}, items:v.items.map(id => {
                const doc = structuredClone(packs.archetypes.get("!actors.items!" + v._id + "." + id));
                // 4.0.11 _prepareElectronicMatrixDevice: CYBERJACK имеет ALWAYS.
                if (doc.system.subtype === "CYBERJACK") doc.system.isElectronicMatrixDevice = true;
                return Object.assign(Object.create(Item.prototype),doc);
            }) });
        return a;
    });
}
test("В14: начальная persona.used всех архетипов совпадает с updatePersona()", async () => {
    const mismatches = [];
    for (const a of players()) {
        a.update = changes => {
            const expected = ["a","s","d","f"].map(k => changes["system.persona.used." + k]);
            const saved = ["a","s","d","f"].map(k => a.system.persona.used[k]);
            if (saved.join() !== expected.join()) mismatches.push(a.name + ": " + saved + " → " + expected);
        };
        await a.updatePersona();
        assert(a.system.persona.isOnlineOnMatrix);
    }
    assert.deepEqual(mismatches,[]);
});
test("В14: живая персона не удваивает базу", async () => {
    const a = players().find(a => a.system.mortype === "technomancer");
    a.update = changes => assert.deepEqual(["a","s","d","f"].map(k => changes["system.persona.used."+k]),[7,7,5,5]);
    await a.updatePersona();
});
test("В14: штатный расчёт физической и матричной защиты", () => {
    const dr = { "Техномант (Sparks)":10, "Риггер":6, "Уличный самурай":15,
        "Специалист по оружию (KaBoom)":13, "Уличный шаман":6, "Адепт":8, "Харизматик":7,
        "Боевой маг":10, "Декер":7, "Диверсант":5 };
    for (const a of players()) {
        a._preparePersona();
        a._prepareAttackRatings();
        a._prepareDefenseRatings();
        assert.equal(a.system.defenserating.physical.pool, dr[a.name], a.name);
        if (a.name === "Декер") assert.deepEqual([a.system.attackrating.matrix.pool,a.system.defenserating.matrix.pool],[15,7]);
    }
});
test("М1: Observer, редактируемый лист, лечение при закрытом листе", () => {
    const a = actor();
    let writes = 0;
    a.setFlag = () => writes++;
    a.isOwner = false;
    a.getFlag = () => ({stun:3,phys:2,on:true});
    a.system.stun = {dmg:1};
    a.system.physical = {dmg:2};
    const root = div('<div><table class="monitors"></table></div>');
    const app = { actor:a, isEditable:false };
    hooks.renderShadowrun6ActorSheetPC(app,root);
    const input = root.querySelector(".sr6-ru-drain-input");
    assert(input.disabled);
    assert.equal(writes,0);
    app.isEditable = a.isOwner = true;
    hooks.renderShadowrun6ActorSheetPC(app,root);
    assert(!input.disabled);
    root.remove();
    const changes = {system:{stun:{dmg:0}}, "system.physical.dmg":1};
    hooks.preUpdateActor(a,changes);
    assert.deepEqual([changes.flags["sr6-ru"].drain.stun, changes.flags["sr6-ru"].drain.phys],[0,1]);
    assert.equal(writes,0);
});
test("М2: 7, временный предел 8, заголовок не дублируется", () => {
    const a = actor(mind());
    a.system.edge.value = 7;
    const d = dialog(a,{attrib:logic});
    d._onCalcEdge();
    assert.equal(d.dialogResult.edgePlayer,0);
    const label = d.html[0].querySelector("[name=edgePool]");
    assert.equal(label.title,"Качество: Аналитический ум +0 (лимит)");
    d.dialogResult.tempEdge = true;
    d._onCalcEdge();
    assert.equal(d.edge,8);
    assert.equal(d.dialogResult.edgePlayer,1);
});
test("М2: невстречная проверка не сообщает в чате «нет прироста»", () => {
    const d = dialog(actor(mind()),{attrib:logic});
    assert.match(d.dialogResult.edge_message,/Аналитический ум \+1/);
});
test("М2: запрет траты не меняет число кубиков", () => {
    const d = dialog(actor(mind()),{attrib:logic});
    d.dialogResult.noEdgeSpend = true;
    d.html[0].querySelector("[name=edgePool]").remove();
    d.html[0].querySelector(".edgeBoosts").remove();
    const label = d.html[0].querySelector("[name=dicePool]");
    label.innerText = "8";
    d._onCalcEdge();
    assert.equal(label.innerText,"8");
});
test("М2: исчерпанный лимит раунда не даёт отрицательного Edge", () => {
    game.combat = { getMaxEdgeGain: () => -1 };
    const d = dialog(actor(mind()),{attrib:logic});
    assert.deepEqual([d.dialogResult.edgePlayer,d.edge],[0,2]);
});
test("М2: noEdgeGain", () => {
    assert.equal(dialog(actor(mind()),{attrib:logic},{noEdgeGain:true}).dialogResult.edgePlayer,0);
});
test("М3: ручная правка при замене поля, повторная установка", () => {
    const d = dialog(actor(focus()),{rollType:"spell"});
    const first = d.html[0].querySelector("#modifier");
    assert.equal(first.value,"2");
    first.value = "5";
    d.html[0].remove();
    const root = render(d);
    api.applyFocusBonusToDialog(d,root);
    assert.equal(root.querySelector("#modifier").value,"5");
    assert.equal(d.prepared.calcPool,13);
});
test("М3: второе окно без фокуса, оружие группы", () => {
    const first = dialog(actor(focus()),{rollType:"spell"});
    const a = actor(gun());
    a.gruntGroup = {id:"g", diceMod:3};
    const d = dialog(a,{rollType:"weapon",item:a.items[0]});
    d.html[0].querySelector("#modifier").value = "1";
    d.html[0].querySelector("#useGruntGroup").checked = true;
    d._updateDicePool();
    assert.equal(d.prepared.calcPool,12);
    assert.equal(first.html[0].querySelector("[name=dicePool]").innerText,"10");
});
test("М4: восемь настроек и отказ чтения без fallback", async () => {
    assert.equal(Object.keys(settings).length,8);
    assert(Object.values(settings).every(s => typeof s.onChange === "function"));
    assert(!values.itemSheetLayout && !values.freeReload);
    const w = gun(), a = actor(w);
    values.ammoTracking = Error("settings");
    await ItemSheet.prototype._weaponReload.call({ item:w },event(w));
    assert.equal(a.calls,0);
    values.ammoTracking = false;
    await ItemSheet.prototype._weaponReload.call({ item:w },event(w));
    assert.equal(w.system.ammocount,15);
});
test("М4: фокус записывает оба флага без отправки родительской формы", () => {
    const writes = [];
    const f = Object.assign(focus(),{isOwner:true,update:data => writes.push(data)});
    const root = div('<form><section class="sheet-body"></section></form>');
    root.firstChild.addEventListener("change", () => writes.push("submit"));
    const app = {item:f,isEditable:true};
    for (let i=0; i<3; i++) hooks.renderSR6ItemSheet(app,root);
    assert.equal(root.querySelectorAll(".sr6-ru-focus-config").length,1);
    root.querySelector(".sr6-ru-focus-active").dispatchEvent(new Event("change",{bubbles:true}));
    assert.equal(writes.length,1);
    assert.equal(Object.keys(writes[0]).length,2);
    values.focusAuto = false;
    hooks.renderSR6ItemSheet(app,root);
    assert(!root.querySelector(".sr6-ru-focus-config"));
});
test("М5: раскладка включается и отключается", () => {
    const root = div('<section class="sheet-body"></section>');
    root.className = "shadowrun6 sheet item";
    for (const v of [false,true,false]) {
        values.itemSheetLayout = v;
        hooks.renderSR6ItemSheet({item:gun()},root);
        assert.equal(root.classList.contains("sr6-ru-layout"),v);
    }
});
test("М7: поле рейтинга у владельца, не у Observer", () => {
    const bow = item("Лук");
    const root = div('<section class="sheet-body"><div class="section"></div></section>');
    const app = {item:bow,isEditable:false};
    hooks.renderSR6ItemSheet(app,root);
    assert(!root.querySelector(".sr6-ru-bow"));
    app.isEditable = true;
    let rating;
    bow.update = data => { rating = data["system.rating"]; };
    for (let i=0; i<2; i++) hooks.renderSR6ItemSheet(app,root);
    assert.equal(root.querySelectorAll(".sr6-ru-bow input").length,1);
    const input = root.querySelector(".sr6-ru-bow input");
    input.value = "11";
    input.dispatchEvent(new Event("change",{bubbles:true}));
    assert.equal(rating,11);
});
test("М7: числа и видимые поля лука в диапазоне 1–14", () => {
    for (const r of [0,1,5,9,14,15]) {
        const data = r % 2 ? {"system.rating":r} : {system:{rating:r}};
        hooks.preUpdateItem(item("Лук"),data);
        const n = Math.min(14,Math.max(1,r)), s = data.system;
        assert.deepEqual([...s.attackRating],[Math.ceil(n/2),n,Math.ceil(n/4),0,0]);
        assert.equal(s.priceDef,String(100+n*10));
        assert.equal(s.availDef,Math.ceil(n/3)+" (Л)");
    }
});
test("Н2: нет items, UUID или edge", async () => {
    assert.equal(Actor.prototype.getSustainedModifier.call({}),0);
    await ActorSheet.prototype._onWeaponAmmoReload.call({actor:actor()},event({id:"gone"}));
    assert(notices.includes("Оружие не найдено."));
    const a = actor(mind());
    delete a.system.edge;
    const d = dialog(a,{attrib:logic},{edgePlayer:1});
    assert.equal(d.dialogResult.edgePlayer,0);
});
test("Н2: не начислять за другого actor после раннего выхода системы", () => {
    const d = dialog(actor(mind()),{attrib:logic},{actor:{system:{}}, edgePlayer:0});
    assert.equal(d.dialogResult.edgePlayer,0);
});
