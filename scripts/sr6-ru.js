/**
 * SR6 — Русские компендиумы (RU) — модуль для Foundry VTT
 *
 * Модуль делает две вещи:
 *  1. Подменяет read-only шаблон листа заклинания системы shadowrun6-eden
 *     (в системе 4.0.11 он ссылается на несуществующие пути полей и потому пуст
 *     при открытии заклинания из компендиума без переноса на лист персонажа).
 *  2. Небольшие ручные помощники для системы shadowrun6-eden (каждый можно
 *     отключить в Настройках модулей → «SR6 — Русские компендиумы (RU)»):
 *     - учёт урона от истощения на листе персонажа игрока (поля «из них от
 *       истощения» у счётчиков Оглушения и Физического + подсветка ячеек);
 *     - автобонус активных фокусов в диалоге броска (рейтинг фокуса
 *       прибавляется в поле «Модификатор», его видно и можно поправить);
 *     - качество «Сосредоточенность N» снимает штраф −2 за N поддерживаемых
 *       заклинаний/сложных форм;
 *     - автоучёт боеприпасов (перезарядка из инвентаря, урон от гранат);
 *     - счётчик действий на листе персонажа игрока (сложное + простые
 *       по кубикам физической инициативы).
 */

const MODULE_ID = "sr6-ru";
const FLAG_DRAIN = "drain";
const FLAG_FOCUS_ACTIVE = "focusActive";
const FLAG_FOCUS_CONFIG = "focusConfig";

const MAGIC_SKILLS = new Set(["sorcery", "conjuring", "enchanting", "astral"]);

const SPELL_CATEGORY_LABELS = {
    combat: "Боевые",
    illusion: "Иллюзии",
    health: "Здоровье (исцеление)",
    detection: "Обнаружение",
    manipulation: "Управление"
};

/* ------------------------------------------------------------------ */
/* Настройки модуля                                                    */
/* ------------------------------------------------------------------ */

function readSetting(key) {
    try {
        if (game.system?.id === "shadowrun6-eden") return game.settings.get(MODULE_ID, key);
    } catch (err) {
        console.warn("SR6-RU | не удалось прочитать настройку", key, err);
    }
}

function settingOn(key) {
    return readSetting(key) === true;
}

function refreshPlayerSheets() {
    try {
        const apps = globalThis.foundry?.applications?.instances;
        const windows = new Set([...Object.values(ui.windows ?? {}), ...(apps?.values?.() ?? [])]);
        for (const win of windows) {
            const sheets = game.sr6?.applications;
            if ((sheets?.Shadowrun6ActorSheet && win instanceof sheets.Shadowrun6ActorSheet)
                || ["Shadowrun6ActorSheetPC", "Shadowrun6ActorSheetNPC", "Shadowrun6ActorSheetVehicle",
                    "SR6ItemSheet"].includes(win?.constructor?.name)) {
                win.render(false);
            }
        }
    } catch (err) {
        console.warn("SR6-RU | не удалось обновить листы персонажей", err);
    }
}

Hooks.once("init", () => {
    if (game.system?.id !== "shadowrun6-eden") return;
    game.settings.register(MODULE_ID, "freeReload", {
        name: "Свободная перезарядка без запасов",
        hint: "Разрешить штатное пополнение магазина, только если в инвентаре вообще нет боеприпасов и не выбрана стопка.",
        scope: "world", config: true, type: Boolean, default: false,
        onChange: refreshPlayerSheets
    });
    game.settings.register(MODULE_ID, "itemSheetLayout", {
        name: "Исправить прокрутку листов предметов",
        hint: "Закрепить шапку и прокручивать тело листа системы.",
        scope: "world", config: true, type: Boolean, default: false,
        onChange: refreshPlayerSheets
    });
    game.settings.register(MODULE_ID, "drainTracking", {
        name: "Учёт урона от истощения на листе персонажа",
        hint: "На листе персонажа игрока добавляет поля «из них от истощения» рядом со счётчиками Оглушения и Физического и подсвечивает оранжевым ячейки, пришедшие от истощения (магия, аптечка и первая помощь их не снимают).",
        scope: "world",
        config: true,
        type: Boolean,
        default: true,
        onChange: () => refreshPlayerSheets()
    });

    game.settings.register(MODULE_ID, "focusAuto", {
        name: "Автобонус фокусов в диалоге броска",
        hint: "Рейтинг активного фокуса прибавляется в поле «Модификатор» диалога броска заклинаний и магических навыков (видно в диалоге, можно поправить). Цели фокуса задаются на его листе или распознаются по названию/описанию.",
        scope: "world",
        config: true,
        type: Boolean,
        default: true,
        onChange: refreshPlayerSheets
    });

    game.settings.register(MODULE_ID, "focusedConcentration", {
        name: "Учитывать качество «Сосредоточенность»",
        hint: "Качество «Сосредоточенность N» на листе персонажа снимает штраф −2 кубика за N поддерживаемых заклинаний или сложных форм.",
        scope: "world",
        config: true,
        type: Boolean,
        default: true,
        onChange: refreshPlayerSheets
    });

    game.settings.register(MODULE_ID, "ammoTracking", {
        name: "Автоучёт боеприпасов (перезарядка из инвентаря, урон от гранат)",
        hint: "При перезарядке (⟳) оружия списывает нужные патроны или гранаты из инвентаря и заполняет счётчик боезапаса; для гранатомёта заряжает выбранную гранату (выбор — на листе оружия) и подставляет в оружие её урон и тип (ф/о). Если выключено — система работает как раньше (ammocount = ammocap без списания).",
        scope: "world",
        config: true,
        type: Boolean,
        default: true,
        onChange: refreshPlayerSheets
    });

    game.settings.register(MODULE_ID, "actionCounter", {
        name: "Счётчик действий на листе персонажа",
        hint: "На листе персонажа игрока под таблицей инициативы показывает, сколько действий у него в ходу: 1 сложное и простые (1 базовое + по 1 за каждый кубик физической инициативы). Считается по формуле системы: кубики физической инициативы + 1.",
        scope: "world",
        config: true,
        type: Boolean,
        default: true,
        onChange: () => refreshPlayerSheets()
    });

    game.settings.register(MODULE_ID, "qualityEdge", {
        name: "Автобонус Преимущества от качеств",
        hint: "В диалоге броска качества «Закалённость», «Стойкость», «Сопротивление магии», «Устойчивость к токсинам» и «Аналитический ум» сами добавляют Преимущество (Edge): к сопротивлению урону, матричному урону, защите от заклинаний, защите от токсинов и проверкам Логики.",
        scope: "world",
        config: true,
        type: Boolean,
        default: true,
        onChange: refreshPlayerSheets
    });
});

/* ------------------------------------------------------------------ */
/* Общие помощники                                                     */
/* ------------------------------------------------------------------ */

function normText(value) {
    return String(value ?? "")
        .toLowerCase()
        .replace(/ё/g, "е")
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}

function clampInt(value, min, max) {
    let n = parseInt(value, 10);
    if (!Number.isFinite(n)) n = min;
    if (n < min) n = min;
    if (max !== undefined && n > max) n = max;
    return n;
}

function elementOf(html) {
    if (!html) return null;
    if (html.jquery) return html[0] ?? null;
    if (html instanceof Element) return html;
    if (typeof html.querySelector === "function") return html;
    return html[0] ?? null;
}

/* ------------------------------------------------------------------ */
/* 1. Подмена read-only шаблона заклинания                             */
/* ------------------------------------------------------------------ */

async function patchSpellTemplate() {
    const systemPath = "systems/shadowrun6-eden/templates/item/shadowrun6-spell-sheet-ro.html";
    const modulePath = "modules/sr6-ru/templates/item/shadowrun6-spell-sheet-ro.html";
    try {
        const loader = foundry.applications?.handlebars?.loadTemplates ?? globalThis.loadTemplates;
        if (typeof loader !== "function") {
            console.warn("SR6-RU | loadTemplates недоступен, шаблон заклинания не подменён");
            return;
        }
        await loader({ [systemPath]: modulePath });
        console.log("SR6-RU | read-only шаблон заклинания подменён");
    } catch (err) {
        console.error("SR6-RU | не удалось подменить шаблон заклинания", err);
    }
}

/* ------------------------------------------------------------------ */
/* 2. «Сосредоточенность»: патч getSustainedModifier                  */
/* ------------------------------------------------------------------ */

function focusedConcentrationLevel(actor) {
    let total = 0;
    const items = actor?.items;
    if (!items || typeof items[Symbol.iterator] !== "function") return 0;
    for (const item of items) {
        if (item?.type !== "quality") continue;
        const name = normText(item.name);
        if (!/сосредоточенност|focused concentration/.test(name)) continue;
        const rank = item.getFlag?.(MODULE_ID, "focusRank");
        const old = item.system?.level;
        const named = Number(name.match(/(?:^|\s)([1-3])\s*$/)?.[1]);
        const valid = n => Number.isInteger(n) && n >= 1 && n <= 3;
        total += valid(rank) ? rank : valid(named) ? named : valid(old) ? old : 1;
    }
    return Math.min(3, total);
}

function patchActorSustainedModifier() {
    const cls = CONFIG.Actor?.documentClass;
    if (!cls?.prototype || cls.prototype.__sr6ruSustainPatched) return;
    const orig = cls.prototype.getSustainedModifier;
    if (typeof orig !== "function") {
        console.warn("SR6-RU | getSustainedModifier не найден у актора системы");
        return;
    }
    cls.prototype.getSustainedModifier = function (...args) {
        if (typeof this.items?.forEach !== "function") return 0;
        const base = orig.apply(this, args);
        if (!settingOn("focusedConcentration")) return base;
        try {
            const level = focusedConcentrationLevel(this);
            if (!level) return base;
            return Math.max(0, base - level * 2);
        } catch (err) {
            console.warn("SR6-RU | ошибка при расчёте «Сосредоточенности»", err);
            return base;
        }
    };
    Object.defineProperty(cls.prototype, "__sr6ruSustainPatched", { value: true });
    console.log("SR6-RU | качество «Сосредоточенность» учитывается");
}

/* ------------------------------------------------------------------ */
/* 3. Учёт урона от истощения на листе игрока                          */
/* ------------------------------------------------------------------ */

// какие листы раскрыты (кат открыт) в этой сессии браузера
const DRAIN_UI_OPEN = new Set();

function isGmUser() {
    try {
        return !!game?.user?.isGM;
    } catch (err) {
        return false;
    }
}

function monitorInfo(actor, key) {
    const m = key === "stun" ? actor?.system?.stun : actor?.system?.physical;
    const dmg = Math.max(0, parseInt(m?.dmg ?? 0, 10) || 0);
    const max = Math.max(dmg, parseInt(m?.max ?? m?.value ?? 0, 10) || 0);
    return { dmg, max };
}

function getDrainFlags(actor) {
    const raw = actor.getFlag?.(MODULE_ID, FLAG_DRAIN) ?? {};
    const stun = Math.max(0, parseInt(raw.stun ?? 0, 10) || 0);
    const phys = Math.max(0, parseInt(raw.phys ?? 0, 10) || 0);
    // on — учёт включён для этого персонажа; старые записи без флага считаем
    // включёнными, если в них уже были числа
    const on = typeof raw.on === "boolean" ? raw.on : (stun > 0 || phys > 0);
    return { stun, phys, on };
}

function buildDrainPanel() {
    const panel = document.createElement("details");
    panel.className = "sr6-ru-drain";
    const toggle = isGmUser()
        ? `<label class="sr6-ru-drain-toggle"><input type="checkbox" class="sr6-ru-drain-on"> вести учёт истощения для этого персонажа</label>`
        : "";
    panel.innerHTML = `
        <summary class="sr6-ru-drain-summary">
            <span class="sr6-ru-drain-title">Истощение — учёт урона</span>
            <span class="sr6-ru-drain-badge"></span>
        </summary>
        <div class="sr6-ru-drain-body">
            <div class="sr6-ru-drain-row">
                <span class="sr6-ru-drain-label">Оглушение <span class="sr6-ru-drain-count" data-monitor-count="stun"></span>: от истощения</span>
                <input type="number" class="sr6-ru-drain-input" data-monitor="stun" min="0" step="1" value="0"
                       title="Сколько ячеек оглушения получено от истощения (магия, аптечка и первая помощь их не снимают)">
            </div>
            <div class="sr6-ru-drain-row">
                <span class="sr6-ru-drain-label">Физический <span class="sr6-ru-drain-count" data-monitor-count="phys"></span>: от истощения</span>
                <input type="number" class="sr6-ru-drain-input" data-monitor="phys" min="0" step="1" value="0"
                       title="Сколько ячеек физического урона получено от истощения (переполнение счётчика оглушения)">
            </div>
            <div class="sr6-ru-drain-note">оранжевые ячейки — урон от истощения</div>
            ${toggle}
        </div>`;
    return panel;
}

function paintDrainBoxes(root, actor, flags) {
    const stun = monitorInfo(actor, "stun");
    const phys = monitorInfo(actor, "phys");
    const paint = (selector, count) => {
        const box = root.querySelector(selector);
        if (!box) return;
        const children = box.children;
        for (let i = 0; i < children.length; i++) {
            children[i].classList.toggle("sr6-ru-drain-box", i < count);
        }
    };
    paint("#barStunBoxes", Math.min(flags.stun, stun.dmg));
    paint("#barPhyBoxes", Math.min(flags.phys, phys.dmg));
}

function watchDrainBoxes(root, actor) {
    for (const selector of ["#barStunBoxes", "#barPhyBoxes"]) {
        const box = root.querySelector(selector);
        if (!box || box.__sr6ruDrainObserver) continue;
        try {
            const observer = new MutationObserver(() => {
                try {
                    const panel = root.querySelector(".sr6-ru-drain");
                    if (!panel) return;
                    const flags = getDrainFlags(actor);
                    paintDrainBoxes(root, actor, flags.on ? flags : { stun: 0, phys: 0 });
                } catch (err) { /* лист мог закрыться */ }
            });
            observer.observe(box, { childList: true });
            box.__sr6ruDrainObserver = observer;
        } catch (err) {
            console.warn("SR6-RU | не удалось следить за ячейками счётчика", err);
        }
    }
}

// preUpdateActor выполняется у инициатора: метка уменьшается в том же обновлении.
Hooks.on("preUpdateActor", (actor, change) => {
    if (!settingOn("drainTracking") || !actor.isOwner || actor.type !== "Player") return;
    const flags = getDrainFlags(actor);
    for (const [key, path] of [["stun", "stun"], ["phys", "physical"]]) {
        const dmg = change.system?.[path]?.dmg ?? change["system." + path + ".dmg"];
        if (dmg == null || !flags.on || !(flags[key] > Number(dmg))) continue;
        foundry.utils.setProperty(change, "flags.sr6-ru.drain." + key, clampInt(dmg, 0));
    }
});

function syncDrainPanel(actor, root, panel, editable = false) {
    const canEdit = !!actor.isOwner && editable;
    const flags = getDrainFlags(actor);
    const stun = monitorInfo(actor, "stun");
    const phys = monitorInfo(actor, "phys");

    const valueStun = Math.min(flags.stun, stun.dmg);
    const valuePhys = Math.min(flags.phys, phys.dmg);

    panel.classList.toggle("sr6-ru-drain-off", !flags.on);
    if (actor.id && DRAIN_UI_OPEN.has(actor.id)) panel.open = true;

    const badge = panel.querySelector(".sr6-ru-drain-badge");
    if (badge) {
        badge.textContent = flags.on
            ? `оглуш. ${valueStun} / физ. ${valuePhys}`
            : "выкл";
    }
    const onBox = panel.querySelector(".sr6-ru-drain-on");
    if (onBox) {
        onBox.checked = flags.on;
        onBox.disabled = !canEdit || !isGmUser();
    }

    for (const [key, info, value] of [["stun", stun, valueStun], ["phys", phys, valuePhys]]) {
        const input = panel.querySelector(`.sr6-ru-drain-input[data-monitor="${key}"]`);
        if (input) {
            input.max = String(info.dmg);
            input.value = String(value);
            input.disabled = !canEdit || !flags.on;
        }
        const count = panel.querySelector(`[data-monitor-count="${key}"]`);
        if (count) count.textContent = `${info.dmg}/${info.max}`;
    }
    paintDrainBoxes(root, actor, flags.on ? { stun: valueStun, phys: valuePhys } : { stun: 0, phys: 0 });
}

function bindDrainPanel(actor, root, panel) {
    for (const input of panel.querySelectorAll(".sr6-ru-drain-input")) {
        input.addEventListener("change", async () => {
            try {
                if (input.disabled || !actor.isOwner || !getDrainFlags(actor).on) return;
                const stun = monitorInfo(actor, "stun");
                const phys = monitorInfo(actor, "phys");
                const stunInput = panel.querySelector('.sr6-ru-drain-input[data-monitor="stun"]');
                const physInput = panel.querySelector('.sr6-ru-drain-input[data-monitor="phys"]');
                const next = {
                    stun: clampInt(stunInput?.value, 0, stun.dmg),
                    phys: clampInt(physInput?.value, 0, phys.dmg),
                    on: true
                };
                if (stunInput) stunInput.value = String(next.stun);
                if (physInput) physInput.value = String(next.phys);
                await actor.setFlag(MODULE_ID, FLAG_DRAIN, next);
                paintDrainBoxes(root, actor, next);
            } catch (err) {
                console.warn("SR6-RU | не удалось сохранить урон от истощения", err);
            }
        });
    }
    const onBox = panel.querySelector(".sr6-ru-drain-on");
    if (onBox) {
        onBox.addEventListener("change", async () => {
            if (onBox.disabled || !actor.isOwner || !isGmUser()) return;
            try {
                const flags = getDrainFlags(actor);
                const stun = monitorInfo(actor, "stun");
                const phys = monitorInfo(actor, "phys");
                await actor.setFlag(MODULE_ID, FLAG_DRAIN, {
                    stun: Math.min(flags.stun, stun.dmg),
                    phys: Math.min(flags.phys, phys.dmg),
                    on: !!onBox.checked
                });
            } catch (err) {
                console.warn("SR6-RU | не удалось сохранить настройку учёта истощения", err);
            }
        });
    }
    panel.addEventListener("toggle", () => {
        try {
            if (!actor.id) return;
            if (panel.open) DRAIN_UI_OPEN.add(actor.id);
            else DRAIN_UI_OPEN.delete(actor.id);
        } catch (err) { /* лист мог закрыться */ }
    });
}

function installDrainPanel(app, html) {
    try {
        if (!settingOn("drainTracking")) return;
        const actor = app?.actor ?? app?.document ?? app?.object;
        if (!actor || actor.type !== "Player") return;
        const root = elementOf(html);
        if (!root) return;
        const table = root.querySelector("table.monitors");
        if (!table) return;

        const flags = getDrainFlags(actor);
        let panel = root.querySelector(".sr6-ru-drain");
        // у игроков блока нет, пока мастер не включил учёт для этого персонажа;
        // мастеру строка-кат видна всегда, чтобы можно было включить
        if (!flags.on && !isGmUser()) {
            if (panel) panel.remove();
            paintDrainBoxes(root, actor, { stun: 0, phys: 0 });
            return;
        }
        if (!panel) {
            panel = buildDrainPanel();
            // ставим панель под строкой счётчиков (после flex-строки «счётчики + преимущество + ньюены»),
            // чтобы она не сжимала таблицу на узких окнах
            const host = table.parentElement ?? table;
            host.insertAdjacentElement("afterend", panel);
            bindDrainPanel(actor, root, panel);
        }
        syncDrainPanel(actor, root, panel, app.isEditable === true);
        watchDrainBoxes(root, actor);
    } catch (err) {
        console.warn("SR6-RU — не удалось добавить панель истощения", err);
    }
}

/* ------------------------------------------------------------------ */
/* 4. Автобонус фокусов                                                 */
/* ------------------------------------------------------------------ */

function spellNamesMatch(a, b) {
    return !!normText(a) && normText(a) === normText(b);
}

function categoryFromText(text) {
    const t = normText(text);
    const matches = [
        ["combat", /боев|combat/], ["illusion", /иллюз|illusion/],
        ["health", /здоров|исцел|health/], ["detection", /обнаруж|detection/],
        ["manipulation", /управлен|manipulat/]
    ].filter(([, re]) => re.test(t));
    return matches.length === 1 ? matches[0][0] : null;
}

function inferFocusTarget(item) {
    const name = normText(item.name);
    const desc = normText(item.system?.description);
    const category = categoryFromText(name.match(/\(([^)]+)\)/)?.[1]);
    if (category) return { kind: "category", category };
    const both = name + " " + desc;
    if (/фокус силы|power focus|фокус мощи/.test(name)) return { kind: "magic" };
    if (/фокус духа|spirit focus/.test(name)) return { kind: "conjuring" };
    if (/заклинательный источник|spell focus|spellcasting focus/.test(both)) {
        const quotes = [...both.matchAll(/[«"]([^»"]+)[»"]/g)];
        if (quotes.length) {
            if (quotes.length !== 1 || !/(?:^|\s)(?:к|для|заклинани[еяю]|источник)\s*$/.test(both.slice(0, quotes[0].index))) {
                return { kind: "none" };
            }
            return { kind: "spell", spell: quotes[0][1].replace(/ию$/, "ие") };
        }
    } else {
        if (/фокус силы|power focus|фокус мощи/.test(desc)) return { kind: "magic" };
        if (/фокус духа|spirit focus/.test(desc)) return { kind: "conjuring" };
    }
    const cat = categoryFromText(desc);
    return cat ? { kind: "category", category: cat } : { kind: "none" };
}

function resolveFocusTarget(item) {
    const cfg = item.getFlag?.(MODULE_ID, FLAG_FOCUS_CONFIG) ?? {};
    let kind = cfg.kind || "auto";
    if (kind === "auto") {
        const inferred = inferFocusTarget(item);
        return { ...inferred, auto: true };
    }
    if (kind === "none") return { kind: "none" };
    if (kind === "category") {
        return { kind, category: cfg.category || inferFocusTarget(item).category || null };
    }
    if (kind === "spell") {
        return { kind, spell: cfg.spell || "" };
    }
    return { kind };
}

function isFocusActive(item) {
    const flag = item.getFlag?.(MODULE_ID, FLAG_FOCUS_ACTIVE);
    return flag !== false; // по умолчанию фокус активен
}

function computeFocusBonus(actor, prepared) {
    if (!actor || !prepared) return { total: 0, names: [] };
    const rollType = prepared.rollType;
    let spellName = null;
    let spellCategory = null;
    let skillId = null;

    if (rollType === "spell" || rollType === "ritual") {
        spellName = prepared.item?.name ?? prepared.spellName ?? null;
        spellCategory = prepared.spell?.category
            ?? prepared.item?.system?.category
            ?? (typeof prepared.spell === "string" ? null : prepared.spell?.category ?? null);
        skillId = "sorcery";
    } else if (rollType === "skill") {
        skillId = prepared.skillId ?? null;
    } else {
        return { total: 0, names: [] };
    }
    if (!spellName && rollType !== "skill") spellName = null;

    let total = 0;
    const names = [];
    const items = actor.items;
    if (!items || typeof items[Symbol.iterator] !== "function") return { total: 0, names: [] };

    for (const item of items) {
        if (item?.type !== "focus" || !isFocusActive(item)) continue;
        const rating = Number(item.system?.rating) || 0;
        if (rating <= 0) continue;
        const target = resolveFocusTarget(item);
        let match = false;
        switch (target.kind) {
            case "category":
                match = (rollType === "spell" || rollType === "ritual")
                    && !!spellCategory && target.category === spellCategory;
                break;
            case "spell":
                match = (rollType === "spell" || rollType === "ritual")
                    && spellNamesMatch(target.spell, spellName);
                break;
            case "magic":
                match = rollType === "spell" || rollType === "ritual"
                    || (rollType === "skill" && MAGIC_SKILLS.has(skillId));
                break;
            case "conjuring":
                match = rollType === "skill" && skillId === "conjuring";
                break;
            default:
                match = false;
        }
        if (match) {
            total += rating;
            names.push(`${item.name} +${rating}`);
        }
    }
    return { total, names };
}

function applyFocusBonusToDialog(dialog, html) {
    if (!settingOn("focusAuto")) return;
    if (!dialog) return;
    const actor = dialog.actor ?? dialog.options?.actor;
    const prepared = dialog.prepared ?? dialog.options?.prepared;
    if (!actor || !prepared) return;

    const { total, names } = computeFocusBonus(actor, prepared);
    if (!total) return;

    const root = elementOf(html);
    if (!root || typeof root.querySelector !== "function") return;
    const input = root.querySelector('#modifier, input[name="modifier"]');
    if (!input) {
        console.warn("SR6-RU | поле «Модификатор» не найдено, бонус фокуса не применён");
        return;
    }

    const cur = parseInt(input.value, 10) || 0;
    const prior = dialog._sr6ruFocus;
    if (prior?.input === input) return;
    // Старый узел хранит и последнюю ручную правку, даже после замены формы.
    const base = prior ? (parseInt(prior.input.value, 10) || 0) - prior.total : cur;
    const next = base + total;
    input.value = String(next);
    dialog.modifier = next;
    dialog._sr6ruFocus = { input, base, next, total };

    try {
        if (typeof dialog._updateDicePool === "function") dialog._updateDicePool();
    } catch (err) {
        console.warn("SR6-RU | не удалось пересчитать пул после добавления фокуса", err);
    }

    // Подсказка — во всплывающем тексте поля «Модификатор» (title), без отдельной
    // строки в таблице диалога: та ломала вёрстку и выглядела чужеродно.
    const hintText = `Фокус: +${total} (${names.join(", ")}) — добавлено в «Модификатор», можно поправить`;
    input.title = input.title ? `${input.title}\n${hintText}` : hintText;
}

/* ------------------------------------------------------------------ */
/* Качества: автобонус Преимущества (Edge) в диалоге броска            */
/* ------------------------------------------------------------------ */

// Правила: качество -> какая проверка получает +N Преимущества.
// Названия — как в русском компендиуме качеств (сравниваются без регистра).
const QUALITY_EDGE_RULES = [
    {
        label: "Закалённость",
        names: ["закаленность"],
        test: (prepared) => prepared?.rollType === "soak"
            && (prepared?.soakType === "damage_phys" || prepared?.soakType === "damage_stun"
                || (!prepared.soakType && dialogDefenseId(prepared) === "damage_physical")),
        bonus: 1
    },
    {
        label: "Стойкость",
        names: ["стойкость"],
        test: (prepared) => prepared?.rollType === "soak"
            && prepared?.soakType === "damage_matrix",
        bonus: 1
    },
    {
        label: "Сопротивление магии",
        names: ["сопротивление магии"],
        test: (prepared) => {
            const id = dialogDefenseId(prepared);
            return id === "spells_direct" || id === "spells_indirect" || id === "spells_other";
        },
        bonus: 1
    },
    {
        label: "Устойчивость к токсинам",
        names: ["устойчивость к токсинам"],
        test: (prepared) => ["toxin", "toxins"].includes(dialogDefenseId(prepared)),
        bonus: 1
    },
    {
        label: "Аналитический ум",
        names: ["аналитический ум"],
        test: (prepared) => isLogicTest(prepared),
        bonus: 1
    }
];

function localizedOrEmpty(key) {
    try {
        return String(game.i18n?.localize?.(key) ?? "");
    } catch (err) {
        return "";
    }
}

// Как система выбирает проверку: defendedWith (только защитник) или подпись
// кнопки «Защита от…» на листе (actionText = shadowrun6.defense.<id>).
function dialogDefenseId(prepared) {
    const dw = String(prepared?.defendedWith ?? "").toLowerCase();
    if (dw) return dw;
    if (prepared?.rollType === "spell" || prepared?.rollType === "ritual") return "";
    const action = String(prepared?.actionText ?? "").trim();
    const check = String(prepared?.checkText ?? "").trim();
    if (!action && !check) return "";
    const ids = ["spells_direct", "spells_indirect", "spells_other", "toxin", "toxins", "physical", "astral", "damage_physical", "damage_astral"];
    for (const id of ids) {
        const label = localizedOrEmpty("shadowrun6.defense." + id);
        if (label && (action === label || check === label)) return id;
    }
    return "";
}

function attributeId(path) {
    return String(path ?? "").toLowerCase().replace(/^(system\.)?attributes\./, "").replace(/\.pool$/, "");
}

function skillAttributeId(prepared) {
    // Пустая строка означает явный выбор «Нет», не атрибут навыка по умолчанию.
    if (prepared?.attrib != null) {
        return attributeId(prepared.attrib);
    }
    const skillId = prepared?.skillId;
    if (skillId) {
        try {
            const def = CONFIG?.SR6?.ATTRIB_BY_SKILL?.get?.(skillId);
            if (def?.attrib) return attributeId(def.attrib);
        } catch (err) {
            /* конфиг системы недоступен — считаем без атрибута */
        }
    }
    return "";
}

function isLogicTest(prepared) {
    if (String(prepared?.rollType ?? "") === "soak") return false;
    const tested = attributeId(prepared?.attributeTested);
    if (tested === "logic" || tested === "log") return true;
    const attrib = skillAttributeId(prepared);
    if (attrib === "log" || attrib === "logic") return true;
    return false;
}

function actorQualityNames(actor) {
    const out = [];
    try {
        for (const item of actor?.items ?? []) {
            if (!item) continue;
            const category = String(item.system?.category ?? "").toUpperCase();
            const isQuality = item.type === "quality" || category === "ADVANTAGE" || category === "DISADVANTAGE";
            if (isQuality && item.name) out.push(normText(item.name));
        }
    } catch (err) {
        /* без списка предметов бонусов не будет */
    }
    return out;
}

function qualityEdgeBonuses(actor, prepared) {
    const names = actorQualityNames(actor);
    const bonuses = [];
    for (const rule of QUALITY_EDGE_RULES) {
        const has = names.some((n) => rule.names.some((frag) =>
            n === frag || n.startsWith(frag + " ") || n.startsWith(frag + "(")));
        if (!has) continue;
        let applies = false;
        try {
            applies = !!rule.test(prepared);
        } catch (err) {
            applies = false;
        }
        if (applies && rule.bonus > 0) {
            bonuses.push({ label: rule.label, bonus: rule.bonus });
        }
    }
    return bonuses;
}

// Вызывается после системного _onCalcEdge: добавляет бонус качеств к
// приобретаемому Преимуществу (edgePlayer) с теми же ограничениями
// (максимум 7/8 и лимит за раунд), обновляет цифру и список трат.
function applyQualityEdgeBonus(dialog) {
    if (!settingOn("qualityEdge")) return;
    const prepared = dialog?.prepared ?? dialog?.options?.prepared;
    const res = dialog?.dialogResult;
    const actor = dialog?.actor ?? dialog?.options?.actor;
    if (!prepared || !res || !actor?.system?.edge || res.noEdgeGain) return;

    const bonuses = qualityEdgeBonuses(actor, prepared);
    if (!bonuses.length && !dialog._sr6ruHadBonus) return;
    dialog._sr6ruHadBonus = !!bonuses.length;
    const total = bonuses.reduce((sum, b) => sum + b.bonus, 0);

    const actorData = actor.system ?? actor.data?.data ?? {};
    const edgeValue = Number(actorData.edge?.value ?? 0) || 0;
    const maxEdge = res.tempEdge ? 8 : 7;

    let max = 2;
    try {
        const setting = game.settings.get("shadowrun6-eden", "maxEdgePerRound");
        if (setting !== undefined && setting !== null && !Number.isNaN(Number(setting))) {
            max = Number(setting);
        }
    } catch (err) {
        /* настройка недоступна — оставим разумный предел */
    }
    if (game.combat && typeof game.combat.getMaxEdgeGain === "function") {
        try {
            const combatMax = Number(game.combat.getMaxEdgeGain(actor));
            if (!Number.isNaN(combatMax)) max = combatMax;
        } catch (err) {
            /* лимит раунда не прочитался */
        }
    }

    max = Math.max(0, max);
    const base = dialog._sr6ruEdgeBase ??= Math.max(0, Number(res.edgePlayer) || 0);
    let edgePlayer = base;
    edgePlayer = Math.min(edgePlayer + total, max);
    if (edgeValue + edgePlayer > maxEdge) {
        edgePlayer = Math.max(0, maxEdge - edgeValue);
    }
    const delta = Math.max(0, edgePlayer - base);
    const note = total ? "Качество: " + bonuses.map(b => b.label).join(", ") + " +" + delta
        + (delta < total ? " (лимит)" : "") : "";
    res.edgePlayer = edgePlayer;
    dialog.edge = Math.min(maxEdge, edgeValue + edgePlayer);

    const root = dialog.html?.[0] ?? dialog._element?.[0] ?? null;
    if (!root || typeof root.querySelector !== "function") return;
    const poolLabel = root.querySelector("label[name='edgePool']");
    if (poolLabel) {
        poolLabel.innerText = String(dialog.edge);

        if (!("sr6ruBaseTitle" in poolLabel.dataset)) {
            poolLabel.dataset.sr6ruBaseTitle = poolLabel.title || "";
        }
        poolLabel.title = [poolLabel.dataset.sr6ruBaseTitle, note].filter(Boolean).join("\n");
    }
    try {
        if (typeof dialog._updateEdgeBoosts === "function") {
            const boostsEl = root.getElementsByClassName("edgeBoosts")[0];
            if (boostsEl) dialog._updateEdgeBoosts(boostsEl, dialog.edge);
        }
    } catch (err) {
        /* список трат обновится при следующем изменении */
    }
    try {
        const label = root.querySelector("#edgeLabel");
        // У невстречных проверок нет #edgeLabel, но сообщение всё равно идёт в чат.
        const text = label?.innerText ?? res.edge_message ?? "";
        if (text !== dialog._sr6ruLabel) dialog._sr6ruBaseLabel = text;
        const prefix = delta && !base && !res.edgeTarget ? "" : dialog._sr6ruBaseLabel;
        res.edge_message = dialog._sr6ruLabel = [prefix, note].filter(Boolean).join(" · ");
        if (label) label.innerText = res.edge_message;
    } catch (err) {
        /* подписи нет в этой версии шаблона */
    }
    console.log("SR6-RU | качества дали Преимущество:", bonuses, "edgePlayer=", res.edgePlayer, "edge=", dialog.edge);
}

// В 4.0.11 система публикует классы в init. Резервный путь учитывает
// префикс сервера Foundry, в том числе при установке за reverse proxy.
function systemModule(path) {
    const url = "/systems/shadowrun6-eden/module/applications/" + path + ".js";
    return import(foundry.utils.getRoute(url));
}

// При пересчёте система пересоздаёт список и сбрасывает edgeSpending,
// но при закрытии всё ещё списывает стоимость из dialogResult.
function restoreEdgeChoice(dialog) {
    const res = dialog.dialogResult;
    const root = dialog.html?.[0];
    const boosts = root?.querySelector(".edgeBoosts");
    if (!boosts || !res.edgeBoost || res.edgeBoost === "none") return;
    const actions = root.querySelector(".edgeActions");
    const action = res.edgeBoost === "edge_action";
    const choice = action ? CONFIG.SR6.EDGE_ACTIONS.find(a => a.id === res.edgeAction)
        : CONFIG.SR6.EDGE_BOOSTS.find(b => b.id === res.edgeBoost);
    boosts.value = res.edgeBoost;
    if (action && actions) {
        dialog._updateEdgeActions(actions, dialog.edge);
        actions.value = res.edgeAction ?? "none";
    }
    if (choice && choice.cost <= dialog.edge && boosts.value === res.edgeBoost
        && (!action || actions?.value === res.edgeAction)) {
        dialog.edgeSpending = choice.cost;
        dialog.edge -= choice.cost;
        const label = root.querySelector("label[name='edgePool']");
        if (label) label.innerText = String(dialog.edge);
        return;
    }
    if (res.edgeBoost === "add_edge_pool") {
        res.edgePoolIgnoringCap = dialog.prepared.edgePoolIgnoringCap = 0;
        res.explode = false;
        const explode = root.querySelector("input[name='explode']");
        if (explode) explode.checked = false;
        dialog._updateDicePool();
    }
    boosts.value = "none";
    if (actions) dialog._updateEdgeActions(actions, 0);
    res.edgeBoost = "none";
    res.edgeAction = undefined;
    res.edge_use = "";
    dialog.edgeSpending = 0;
    ui.notifications?.warn?.("После пересчёта Преимущества выберите трату заново.");
}

async function patchRollDialog() {
    try {
        const mod = game.sr6?.applications?.RollDialog ?? await systemModule("RollDialog");
        const RollDialog = mod?.RollDialog;
        if (!RollDialog?.prototype) {
            console.warn("SR6-RU | класс RollDialog системы не найден");
            return;
        }
        if (RollDialog.prototype.__sr6ruPatched) return;
        const proto = RollDialog.prototype;
        const changeAmmo = proto._onAmmoChange;
        if (changeAmmo) proto._onAmmoChange = function (event) {
            if (!settingOn("ammoTracking")) return changeAmmo.call(this, event);
            const item = this.prepared?.item;
            if (!item?.system) return;
            if (!(Number(item.system.ammocap) > 0)) return changeAmmo.call(this, event);
            if (event?.currentTarget) event.currentTarget.value = item.system.ammoLoaded;
        };
        const changeAttrib = proto._onAttribChange;
        if (changeAttrib) proto._onAttribChange = function (event) {
            const track = settingOn("qualityEdge") && this.actor?.system?.edge && this.prepared;
            const wasLogic = track && isLogicTest(this.prepared);
            const result = changeAttrib.call(this, event);
            if (track) {
                if (this.prepared.useAttributeMod && this.prepared.rollType !== "skill") {
                    this.prepared.attrib = event?.currentTarget?.value ?? "";
                }
                if (wasLogic !== isLogicTest(this.prepared)
                    && (this._sr6ruHadBonus || qualityEdgeBonuses(this.actor, this.prepared).length)) {
                    this._onCalcEdge?.(event);
                }
            }
            return result;
        };
        // В 4.0.11 система ищет #modifier глобально. При двух окнах считаем
        // тем же способом, но читаем и обновляем только свою форму.
        const updatePool = proto._updateDicePool;
        if (updatePool) proto._updateDicePool = function (...args) {
            const root = this.html?.[0];
            const input = root?.querySelector("#modifier");
            if (!input || (!this._sr6ruFocus && !settingOn("focusAuto"))
                || (input.isConnected && document.querySelectorAll("#modifier").length < 2)) {
                return updatePool.apply(this, args);
            }
            this.modifier = parseInt(input.value, 10) || 0;
            const wound = root.querySelector("#useWoundModifier")?.checked ? this.actor?.getWoundModifier() ?? 0 : 0;
            const sustain = root.querySelector("#useSustainedSpellModifier")?.checked ? this.actor?.getSustainedModifier() ?? 0 : 0;
            const group = this.actor?.gruntGroup;
            const extra = group?.id && this.prepared.rollType === "weapon"
                && root.querySelector("#useGruntGroup")?.checked ? group.diceMod : 0;
            this.prepared.calcPool = Math.max(0, this.prepared.pool + this.modifier - wound - sustain + extra);
            this.prepared.checkHardDiceCap?.();
            const label = root.querySelector("label[name='dicePool']");
            if (label) label.innerText = String(this.prepared.calcPool);
        };
        const orig = RollDialog.prototype.activateListeners;
        if (typeof orig !== "function") {
            console.warn("SR6-RU | activateListeners не найден в RollDialog");
            return;
        }
        RollDialog.prototype.activateListeners = function (html) {
            const result = orig.call(this, html);
            if (settingOn("ammoTracking") && this.prepared?.rollType === "weapon"
                && Number(this.prepared.item?.system?.ammocap) > 0) {
                const select = elementOf(html)?.querySelector("select[name='ammoLoaded']");
                if (select) {
                    select.disabled = true;
                    select.title = "Меняйте боеприпас перезарядкой на листе оружия";
                }
            }
            try {
                applyFocusBonusToDialog(this, html);
            } catch (err) {
                console.warn("SR6-RU | ошибка автобонуса фокуса", err);
            }
            try {
                annotateGrenadeDamage(this, html);
            } catch (err) {
                console.warn("SR6-RU | ошибка подсказки урона гранаты", err);
            }
            return result;
        };
        const origCalcEdge = RollDialog.prototype._onCalcEdge;
        if (typeof origCalcEdge === "function") {
            RollDialog.prototype._onCalcEdge = function (event) {
                const res = this.dialogResult;
                if (!res?.actor?.system?.edge || res.actor.system.edge.value == null) {
                    if (res) res.edgePlayer = 0;
                    return;
                }
                // При noEdgeSpend единственный .edge-value в шаблоне — это пул кубиков.
                const dice = res.noEdgeSpend && this.html?.[0]?.querySelector("label[name='dicePool']");
                const pool = dice?.innerText;
                const result = origCalcEdge.call(this, event);
                if (dice) dice.innerText = pool;
                this._sr6ruEdgeBase = Math.max(0, Number(res.edgePlayer) || 0);
                try {
                    const hadBonus = this._sr6ruHadBonus;
                    applyQualityEdgeBonus(this);
                    if (hadBonus || this._sr6ruHadBonus) restoreEdgeChoice(this);
                } catch (err) {
                    console.warn("SR6-RU | ошибка автобонуса качеств", err);
                }
                return result;
            };
        } else {
            console.warn("SR6-RU | _onCalcEdge не найден в RollDialog, автобонус качеств не подключён");
        }
        Object.defineProperty(RollDialog.prototype, "__sr6ruPatched", { value: true });
        console.log("SR6-RU | автобонус фокуса в диалоге броска подключён");
    } catch (err) {
        console.warn("SR6-RU | не удалось подключить автобонус фокуса", err);
    }
}

/* ------------------------------------------------------------------ */
/* 5. Настройка цели фокуса на листе предмета                          */
/* ------------------------------------------------------------------ */

function buildFocusConfig(item) {
    const cfg = item.getFlag?.(MODULE_ID, FLAG_FOCUS_CONFIG) ?? {};
    const kind = cfg.kind || "auto";
    const active = isFocusActive(item);
    const inferred = inferFocusTarget(item);
    const category = cfg.category || inferred.category || "combat";
    const spell = cfg.spell || inferred.spell || "";

    const box = document.createElement("div");
    box.className = "sr6-ru-focus-config";
    const catOptions = Object.entries(SPELL_CATEGORY_LABELS)
        .map(([value, label]) => `<option value="${value}"${value === category ? " selected" : ""}>${label}</option>`)
        .join("");
    box.innerHTML = `
        <h3>Модуль sr6-ru — бонус фокуса</h3>
        <label class="sr6-ru-focus-line">
            <input type="checkbox" class="sr6-ru-focus-active"${active ? " checked" : ""}>
            Активен (рейтинг фокуса прибавляется в бросках)
        </label>
        <div class="form-group">
            <label>Применяется к</label>
            <select class="sr6-ru-focus-kind">
                <option value="auto">Авто (по названию и описанию)</option>
                <option value="category">Категория заклинаний</option>
                <option value="spell">Конкретное заклинание</option>
                <option value="magic">Все магические проверки (фокус силы)</option>
                <option value="conjuring">Призыв и управление духами</option>
                <option value="none">Не применять</option>
            </select>
        </div>
        <div class="form-group sr6-ru-focus-cat-wrap">
            <label>Категория</label>
            <select class="sr6-ru-focus-cat">${catOptions}</select>
        </div>
        <div class="form-group sr6-ru-focus-spell-wrap">
            <label>Название заклинания</label>
            <input type="text" class="sr6-ru-focus-spell" value="${spell.replace(/"/g, "&quot;")}" placeholder="например, Исцеление">
        </div>
        <p class="sr6-ru-focus-note">В авто приоритет у категории в скобках. Если цель неоднозначна, выберите категорию или укажите точное название заклинания вручную. Бонус идёт в поле «Модификатор», но не к сопротивлению истощению.</p>`;
    box.querySelector(".sr6-ru-focus-kind").value = kind;
    return box;
}

function wireFocusConfig(item, box) {
    // Не отправлять всю форму SR6ItemSheet (submitOnChange) поверх записи флагов.
    box.addEventListener("change", event => event.stopPropagation());
    const activeEl = box.querySelector(".sr6-ru-focus-active");
    const kindEl = box.querySelector(".sr6-ru-focus-kind");
    const catEl = box.querySelector(".sr6-ru-focus-cat");
    const spellEl = box.querySelector(".sr6-ru-focus-spell");
    const catWrap = box.querySelector(".sr6-ru-focus-cat-wrap");
    const spellWrap = box.querySelector(".sr6-ru-focus-spell-wrap");

    const refreshVisibility = () => {
        const kind = kindEl.value;
        if (catWrap) catWrap.style.display = kind === "category" ? "" : "none";
        if (spellWrap) spellWrap.style.display = kind === "spell" ? "" : "none";
    };
    refreshVisibility();

    const save = async () => {
        try {
            await item.update({
                [`flags.${MODULE_ID}.${FLAG_FOCUS_ACTIVE}`]: !!activeEl.checked,
                [`flags.${MODULE_ID}.${FLAG_FOCUS_CONFIG}`]: {
                    kind: kindEl.value, category: catEl.value, spell: spellEl.value.trim()
                }
            });
        } catch (err) {
            console.warn("SR6-RU | не удалось сохранить настройки фокуса", err);
        }
    };

    activeEl.addEventListener("change", save);
    kindEl.addEventListener("change", () => { refreshVisibility(); void save(); });
    catEl.addEventListener("change", save);
    spellEl.addEventListener("change", save);
}

function installFocusConfig(app, html) {
    try {
        if (!settingOn("focusAuto")) return;
        const item = app?.item ?? app?.document ?? app?.object;
        if (!item || item.type !== "focus") return;
        if (app?.isEditable === false || item.isOwner === false) return;
        const root = elementOf(html);
        if (!root) return;
        if (root.querySelector(".sr6-ru-focus-config")) return;
        const section = root.querySelector(".sheet-body .section") ?? root.querySelector(".sheet-body");
        if (!section) return;
        const box = buildFocusConfig(item);
        section.appendChild(box);
        wireFocusConfig(item, box);
    } catch (err) {
        console.warn("SR6-RU | не удалось добавить настройки фокуса на лист предмета", err);
    }
}

/* ------------------------------------------------------------------ */
/* 6. Автоучёт боеприпасов: перезарядка из инвентаря и урон от гранат  */
/* ------------------------------------------------------------------ */

const FLAG_LOADED_AMMO = "loadedAmmo";
const FLAG_AMMO_PICK = "ammoPick";

function isWeaponGear(item) {
    return item?.type === "gear" && String(item?.system?.type ?? "").toUpperCase().startsWith("WEAPON");
}

function isAmmoGear(item) {
    return item?.type === "gear" && String(item?.system?.type ?? "").toUpperCase() === "AMMUNITION";
}

function ammoSubtype(item) {
    return String(item?.system?.subtype ?? "").toUpperCase();
}

// Сначала проверяем класс оружия, затем вид боеприпаса. Неизвестное
// название не превращается в обычную пулю.
const BULLET_GROUPS = {
    PISTOLS_LIGHT: "light", MACHINE_PISTOLS: "light", HOLDOUTS: "light",
    PISTOLS_HEAVY: "heavy", SUBMACHINE_GUNS: "heavy",
    RIFLE_ASSAULT: "rifle", RIFLE_HUNTING: "rifle", RIFLE_SNIPER: "rifle",
    SHOTGUNS: "shotgun", LMG: "mg", MMG: "mg", HMG: "mg"
};
const BULLET_KEYS = new Set(["regular", "apds", "explosive", "flechette", "gel", "sticknshock"]);

function weaponAmmoKind(weapon) {
    const sub = ammoSubtype(weapon);
    // У двух моделей из gear-ru свои невзаимозаменяемые иглы.
    const name = normText(weapon?.name);
    if (sub === "PISTOLS_HEAVY" && /сливерган|slivergun/.test(name)) return "slivergun";
    if (sub === "HOLDOUTS" && /игольщик|tiffany needler/.test(name)) return "needler";
    if (Object.hasOwn(BULLET_GROUPS, sub)) return "bullet";
    if (sub === "LAUNCHERS") {
        const def = normText(weapon.system.dmgDef);
        if (/ракет|rocket|missile/.test(def)) return "rocket";
        if (/гранат|grenade/.test(def + " " + normText(weapon.name))) return "grenade";
    }
    if (sub === "OTHER_SPECIAL") {
        if (/дарт|dart/.test(normText(weapon.name))) return "dart";
        if (/сквирт|squirt/.test(normText(weapon.name))) return "dmso";
    }
    return ({ TASERS: "taser", ASSAULT_CANNON: "cannon", BOWS: "arrow", CROSSBOWS: "bolt" })[sub] ?? null;
}

function ammoCountOf(item) {
    const n = Number(item?.system?.count);
    return Number.isSafeInteger(n) && n > 0 ? n : 0;
}

function bulletGroup(name) {
    if (!/^патроны \(/.test(name)) return "";
    if (/дробовик/.test(name)) return "shotgun";
    if (/винтовка/.test(name)) return "rifle";
    if (/тяжелый пистолет|пистолет-пулемет/.test(name)) return "heavy";
    if (/карманный|легкий|автоматический пистолет/.test(name)) return "light";
    if (/пулемет/.test(name)) return "mg";
    return "";
}

function bulletTypeKey(item) {
    const t = normText(item?.name);
    if (/пбоп|бронебой|apds/.test(t)) return "apds";
    if (/взрывные патроны|explosive/.test(t)) return "explosive";
    if (/стреловид|flechette/.test(t)) return "flechette";
    if (/гелев|gel rounds/.test(t)) return "gel";
    if (/электрошок|stick.?n.?shock/.test(t)) return "sticknshock";
    if (/обычные патроны|regular|безгильзовые патроны/.test(t) || bulletGroup(t)) return "regular";
    return null;
}

function projectileClass(kind, name, profile) {
    return kind + ":" + JSON.stringify([normText(name), normText(profile.dmgDef), Number(profile.dmg) || 0, !!profile.stun]);
}

function ammoClassOf(item) {
    if (!isAmmoGear(item)) return "";
    const name = normText(item.name);
    switch (ammoSubtype(item)) {
        case "GRENADES": return projectileClass("grenade", name, item.system);
        case "ROCKETS": case "MISSILES": return projectileClass("rocket", name, item.system);
        case "BOWS": return "arrow:" + name;
        case "CROSSBOWS": return "bolt:" + name;
        case "AMMUNITION": {
            if (name === "патроны (сливерган)") return "slivergun:regular";
            if (name === "безгильзовые стреловидные патроны") return "needler:regular";
            if (/шокер/.test(name)) return "taser:regular";
            if (/инъекционн.*дротик/.test(name)) return "dart:regular";
            if (/дмсо/.test(name)) return "dmso:regular";
            if (/штурмовые патроны|штурмовая пушка/.test(name)) return "cannon:regular";
            if (/безгильзовые патроны/.test(name)) return "bullet:caseless";
            const key = bulletTypeKey(item);
            return key ? "bullet:" + key : "";
        }
        default: return "";
    }
}

function compatibleAmmo(weapon, item) {
    const kind = weaponAmmoKind(weapon);
    if (!kind || !ammoClassOf(item).startsWith(kind + ":")) return false;
    const group = bulletGroup(normText(item.name));
    return !group || group === BULLET_GROUPS[ammoSubtype(weapon)];
}

function loadedAmmoClass(weapon) {
    const prev = weapon.getFlag?.(MODULE_ID, FLAG_LOADED_AMMO);
    if (prev?.ammoClass?.startsWith("grenade:") && !prev.ammoClass.startsWith("grenade:[")) {
        return projectileClass("grenade", prev.name, prev);
    }
    if (prev?.ammoClass) return prev.ammoClass;
    if (prev?.name) {
        if (/гранат|grenade/.test(normText(prev.name))) return projectileClass("grenade", prev.name, prev);
        const key = bulletTypeKey(prev);
        return key ? "bullet:" + key : null;
    }
    const type = weapon.system.ammoLoaded;
    return weaponAmmoKind(weapon) === "bullet" && BULLET_KEYS.has(type) ? "bullet:" + type : null;
}

function actorAmmoItems(actor) {
    return [...(actor?.items ?? [])].filter(isAmmoGear);
}

function reloadAmmoPlan(actor, weapon) {
    const kind = weaponAmmoKind(weapon);
    const all = actorAmmoItems(actor);
    const pick = weapon.getFlag?.(MODULE_ID, FLAG_AMMO_PICK);
    const pool = all.filter(i => compatibleAmmo(weapon, i)).sort((a, b) => ammoCountOf(b) - ammoCountOf(a));
    const picked = pick && pool.find(i => i.id === pick);
    if (pick && !picked) return { kind, items: [], invalidPick: true };
    const available = pool.filter(i => ammoCountOf(i));
    const current = loadedAmmoClass(weapon);
    let cls = picked ? ammoClassOf(picked) : current;
    if (!picked && kind === "bullet") {
        // На пустом оружии селектор задаёт следующий тип, а флаг помнит
        // последний выстрел. Безгильзовые система отображает как regular.
        const next = weapon.system.ammoLoaded || "regular";
        if (!cls?.startsWith("bullet:") || (!Number(weapon.system.ammocount)
            && !(cls === "bullet:caseless" && next === "regular"))) cls = "bullet:" + next;
    }
    if (!picked && kind !== "bullet" && !available.some(i => ammoClassOf(i) === cls)) {
        const mini = kind === "grenade" && available.find(i => /мини|подствольн/.test(normText(i.name)));
        cls = ammoClassOf(mini || available[0]);
    }
    const items = available.filter(i => ammoClassOf(i) === cls);
    if (picked && items.includes(picked)) items.unshift(...items.splice(items.indexOf(picked), 1));
    return { kind, items, noAmmoAtAll: !all.length };
}

const reloadQueues = new Map();

async function sr6ruReloadWeapon(actor, weapon) {
    if (!actor?.items?.get || !weapon?.id) return ui.notifications?.warn?.("Оружие не найдено на листе.");
    const key = actor.uuid || actor;
    const task = (reloadQueues.get(key) ?? Promise.resolve()).catch(() => {}).then(() =>
        reloadFromStock(actor, actor.items.get(weapon.id)));
    reloadQueues.set(key, task);
    try {
        await task;
    } finally {
        if (reloadQueues.get(key) === task) reloadQueues.delete(key);
    }
}

// Проверяем сохранённые поля, а не длину ответа: Foundry может пропускать
// неизменившиеся документы. При частичной записи откатываем только свои поля.
async function saveReload(actor, updates) {
    const read = (id, path) => {
        const item = actor.items.get(id);
        return foundry.utils.getProperty(item?._source ?? item ?? {}, path);
    };
    const fields = updates.flatMap(({ _id, ...data }) => Object.entries(data).map(([path, value]) =>
        ({ id: _id, path, value, before: structuredClone(read(_id, path)) })));
    const equal = (a, b) => a === b || (a != null && b != null && typeof a === "object" && typeof b === "object"
        && Object.entries(b).every(([k, v]) => a[k] === v));
    try {
        await actor.updateEmbeddedDocuments("Item", updates);
        if (!fields.every(f => equal(read(f.id, f.path), f.value))) throw Error("Неполная запись магазина");
    } catch (err) {
        const restore = new Map();
        for (const { id, path, value, before } of fields) {
            const now = read(id, path);
            if (!equal(now, value) || (equal(now, before) && equal(before, now))) continue;
            const patch = restore.get(id) ?? { _id: id };
            if (before === undefined) patch[path.replace(/([^.]+)$/, "-=$1")] = null;
            else {
                patch[path] = before;
                if (before && typeof before === "object") {
                    for (const k of Object.keys(value ?? {})) if (!(k in before)) patch[path + ".-=" + k] = null;
                }
            }
            restore.set(id, patch);
        }
        if (restore.size) await actor.updateEmbeddedDocuments("Item", [...restore.values()]);
        if (!fields.every(f => equal(read(f.id, f.path), f.before) && equal(f.before, read(f.id, f.path)))) {
            throw Error("Не удалось вернуть остатки, проверьте инвентарь вручную", { cause: err });
        }
        throw err;
    }
}

async function reloadFromStock(actor, weapon, confirmedClass = null) {
    const warn = msg => ui.notifications?.warn?.("SR6-RU | " + msg);
    if (!isWeaponGear(weapon)) return warn("Оружие не найдено.");
    const cap = Number(weapon.system.ammocap);
    const cur = Number(weapon.system.ammocount ?? 0);
    if (!Number.isSafeInteger(cap) || cap <= 0 || !Number.isSafeInteger(cur) || cur < 0 || cur > cap) {
        return warn("Проверьте ёмкость и остаток магазина.");
    }
    const plan = reloadAmmoPlan(actor, weapon);
    if (plan.invalidPick) return warn("Выбранная стопка пропала или несовместима. Выберите боеприпас заново.");
    if (plan.noAmmoAtAll && settingOn("freeReload")) {
        const fields = { _id: weapon.id, "system.ammocount": cap };
        const last = weapon.getFlag?.(MODULE_ID, FLAG_LOADED_AMMO);
        if (!cur && plan.kind === "bullet" && last?.ammoClass?.startsWith("bullet:")
            && bulletTypeKey(last) !== weapon.system.ammoLoaded) {
            fields["flags.sr6-ru.loadedAmmo"] = null;
        }
        return saveReload(actor, [fields]);
    }
    const item = plan.items[0];
    if (!item) return warn("Нет подходящего боеприпаса. Проверьте выбор на листе оружия.");
    const prev = weapon.getFlag?.(MODULE_ID, FLAG_LOADED_AMMO);
    const old = loadedAmmoClass(weapon) ?? confirmedClass;
    const cls = ammoClassOf(item);
    const previousStack = prev?.itemId && actor.items.get(prev.itemId);
    if (cur && previousStack && ammoClassOf(previousStack) === old && !compatibleAmmo(weapon, previousStack)) {
        return warn("Прежняя стопка несовместима с оружием. Проверьте магазин и тип патронов.");
    }
    const same = old === cls;
    const updates = [];
    if (cur && !old) {
        if (!weapon.getFlag?.(MODULE_ID, FLAG_AMMO_PICK)) {
            return warn("Неизвестный заряд. Выберите стопку текущего боеприпаса на листе оружия.");
        }
        const Dialog = globalThis.foundry?.applications?.api?.DialogV2;
        const confirmed = await Dialog?.confirm?.({
            window: { title: "Уточните прежний заряд" },
            content: "<p>В магазине уже тот же боеприпас, что в выбранной стопке? Подтвердите для дозарядки.</p>",
            defaultYes: false
        });
        if (!confirmed) return;
        if (actor.items.get(weapon.id) !== weapon || Number(weapon.system.ammocount) !== cur
            || actor.items.get(item.id) !== item || weapon.getFlag(MODULE_ID, FLAG_AMMO_PICK) !== item.id
            || ammoClassOf(item) !== cls) {
            return warn("Выбор изменился. Повторите перезарядку.");
        }
        return reloadFromStock(actor, weapon, cls);
    }
    if (cur && !same) {
        const reusable = actorAmmoItems(actor).filter(i => compatibleAmmo(weapon, i) && ammoClassOf(i) === old);
        const stock = reusable.find(i => i.id === prev?.itemId) ?? reusable[0];
        if (!stock || !Number.isSafeInteger(Number(stock.system.count)) || Number(stock.system.count) < 0) {
            return warn("Некуда вернуть прежний заряд. Восстановите стопку старого типа.");
        }
        updates.push({ _id: stock.id, "system.count": ammoCountOf(stock) + cur });
    }
    let count = same ? cur : 0;
    for (const stack of plan.items) {
        if (count >= cap) break;
        const take = Math.min(cap - count, ammoCountOf(stack));
        updates.push({ _id: stack.id, "system.count": ammoCountOf(stack) - take });
        count += take;
    }
    const projectile = plan.kind === "grenade" || plan.kind === "rocket";
    const wasProjectile = /^(grenade|rocket):/.test(old);
    if (wasProjectile && !projectile && prev?.baseDmg == null) {
        return warn("Старый заряд без исходного урона. Восстановите оружие из компендиума.");
    }
    const baseDmg = wasProjectile ? prev?.baseDmg ?? null : Number(weapon.system.dmg) || 0;
    const baseStun = wasProjectile ? prev?.baseStun ?? null : !!weapon.system.stun;
    const loaded = {
        itemId: item.id, name: item.name, ammoClass: cls, baseDmg, baseStun,
        dmg: Number(item.system.dmg) || 0, dmgDef: String(item.system.dmgDef ?? ""), stun: !!item.system.stun
    };
    const fields = {
        _id: weapon.id, "system.ammocount": count,
        "system.ammoLoaded": plan.kind === "bullet" ? bulletTypeKey(item) : "regular",
        "flags.sr6-ru.loadedAmmo": loaded
    };
    if (projectile || wasProjectile) {
        fields["system.dmg"] = projectile ? loaded.dmg : baseDmg;
        fields["system.stun"] = projectile ? loaded.stun : baseStun;
    }
    updates.push(fields);
    await saveReload(actor, updates);
    const left = plan.items.reduce((n, i) => n + ammoCountOf(actor.items.get(i.id)), 0);
    ui.notifications?.info?.(weapon.name + ": " + count + "/" + cap + " · " + item.name + " (осталось " + left + " шт.)");
}

async function patchAmmoTracking() {
    for (const [file, method] of [["SR6ActorSheet", "_onWeaponAmmoReload"], ["SR6ItemSheet", "_weaponReload"]]) {
        try {
            const key = file === "SR6ActorSheet" ? "Shadowrun6ActorSheet" : "SR6ItemSheet";
            const Sheet = game.sr6?.applications?.[key] ?? (await systemModule("sheets/" + file)).default;
            const proto = Sheet?.prototype;
            const orig = proto?.[method];
            if (typeof orig !== "function" || proto.__sr6ruAmmoPatched) continue;
            proto[method] = async function (event) {
                try {
                    event?.preventDefault?.();
                    const uuid = event?.currentTarget?.dataset?.itemUuid;
                    const weapon = file === "SR6ActorSheet" ? (uuid && await fromUuid(uuid)) : this.item ?? this.document;
                    if (!weapon) return ui.notifications?.warn?.("Оружие не найдено.");
                    const tracking = readSetting("ammoTracking");
                    if (tracking === false) return orig.call(this, event);
                    if (tracking !== true) return ui.notifications?.warn?.("Не удалось проверить настройку боеприпасов.");
                    event?.stopPropagation?.();
                    await sr6ruReloadWeapon(this.actor ?? ammoActorOf(weapon), weapon);
                } catch (err) {
                    console.warn("SR6-RU | ошибка перезарядки", err);
                    ui.notifications?.error?.("Перезарядка прервана. Проверьте остатки: " + err.message);
                }
            };
            Object.defineProperty(proto, "__sr6ruAmmoPatched", { value: true });
        } catch (err) {
            console.warn("SR6-RU | не удалось подключить учёт боеприпасов: " + file, err);
        }
    }
}

function ammoActorOf(weapon) {
    const actor = weapon?.actor ?? null;
    if (actor) return actor;
    const parent = weapon?.parent ?? null;
    return parent?.documentName === "Actor" ? parent : null;
}

function ammoPickOptions(weapon) {
    const actor = ammoActorOf(weapon);
    const pickId = String(weapon?.getFlag?.(MODULE_ID, FLAG_AMMO_PICK) ?? "");
    const all = actor ? actorAmmoItems(actor).filter(i => compatibleAmmo(weapon, i)) : [];
    all.sort((a, b) => ammoCountOf(b) - ammoCountOf(a));
    let opts = `<option value="">${all.length
        ? "Авто (по типу патронов / самый многочисленный)"
        : "Авто: совместимых боеприпасов не найдено"}</option>`;
    if (pickId && !all.some(i => i.id === pickId)) {
        opts += '<option value="missing" disabled selected>Выберите боеприпас заново</option>';
    }
    for (const it of all) {
        opts += `<option value="${it.id}"${it.id === pickId ? " selected" : ""}>${it.name} — ${ammoCountOf(it)} шт.</option>`;
    }
    return { opts, count: all.length };
}

function buildWeaponAmmoBox(weapon) {
    const box = document.createElement("div");
    box.className = "sr6-ru-ammo-config";
    const loaded = weapon.getFlag?.(MODULE_ID, FLAG_LOADED_AMMO) ?? null;
    const { opts, count } = ammoPickOptions(weapon);
    const loadedLine = loaded?.itemId && Number(weapon.system.ammocount) > 0
        ? `<p class="sr6-ru-ammo-current">Заряжено: ${loaded.name}${loaded.dmgDef ? ` · урон ${loaded.dmgDef}` : ""}</p>`
        : "";
    const emptyNote = count ? ""
        : `<p class="sr6-ru-ammo-empty">Добавьте совместимый боеприпас в инвентарь этого персонажа и укажите количество.</p>`;
    box.innerHTML = `
        <h3>Модуль sr6-ru — боеприпас</h3>
        <div class="form-group">
            <label>Чем заряжать (⟳)</label>
            <select class="sr6-ru-ammo-pick">${opts}</select>
        </div>
        ${emptyNote}
        ${loadedLine}
        <p class="sr6-ru-ammo-note">При перезарядке (⟳) списывает этот боеприпас из инвентаря (по полю «Количество» у предмета-боеприпаса) и заполняет счётчик; у гранатомёта берёт из заряженной гранаты урон и тип (ф/о).</p>`;
    return box;
}

function refreshWeaponAmmoOptions(weapon, box) {
    const sel = box?.querySelector(".sr6-ru-ammo-pick");
    if (!sel) return;
    const cur = sel.value;
    const { opts } = ammoPickOptions(weapon);
    sel.innerHTML = opts;
    if (cur && [...sel.options].some(o => o.value === cur)) sel.value = cur;
}

function wireWeaponAmmoBox(weapon, box) {
    const sel = box.querySelector(".sr6-ru-ammo-pick");
    if (!sel) return;
    const refresh = () => {
        try {
            refreshWeaponAmmoOptions(weapon, box);
        } catch (err) {
            console.warn("SR6-RU | не удалось обновить список боеприпасов", err);
        }
    };
    sel.addEventListener("mousedown", refresh);
    sel.addEventListener("focus", refresh);
    sel.addEventListener("change", async (event) => {
        try {
            event?.stopPropagation?.();
            const val = sel.value || "";
            if (val) await weapon.setFlag(MODULE_ID, FLAG_AMMO_PICK, val);
            else await weapon.unsetFlag(MODULE_ID, FLAG_AMMO_PICK);
        } catch (err) {
            console.warn("SR6-RU | не удалось сохранить выбор боеприпаса", err);
            ui.notifications?.warn?.("SR6-RU | не удалось сохранить выбор боеприпаса — попробуйте ещё раз.");
        }
    });
}

function installAmmoConfig(app, html) {
    try {
        if (!settingOn("ammoTracking")) return;
        const item = app?.item ?? app?.document ?? app?.object;
        if (!item) return;
        if (app?.isEditable === false || item.isOwner === false) return;
        const root = elementOf(html);
        if (!root) return;
        const section = root.querySelector(".sheet-body .section") ?? root.querySelector(".sheet-body");
        if (!section) return;

        if (isWeaponGear(item) && Number(item.system?.ammocap) > 0) {
            if (!ammoActorOf(item)) return;
            const selector = root.querySelector('select[name="system.ammoLoaded"]');
            if (selector && (Number(item.system.ammocount) > 0 || weaponAmmoKind(item) !== "bullet")) {
                selector.disabled = true;
                selector.title = "Для смены заряда выберите стопку и перезарядите оружие";
            }
            if (root.querySelector(".sr6-ru-ammo-config")) return;
            const box = buildWeaponAmmoBox(item);
            section.appendChild(box);
            wireWeaponAmmoBox(item, box);
            return;
        }

    } catch (err) {
        console.warn("SR6-RU | не удалось добавить блок боеприпаса на лист предмета", err);
    }
}

function annotateGrenadeDamage(dialog, html) {
    try {
        if (!settingOn("ammoTracking")) return;
        const prepared = dialog?.prepared ?? dialog?.options?.prepared;
        const item = prepared?.item;
        if (!item || String(prepared?.rollType ?? "") !== "weapon") return;
        const loaded = item.getFlag?.(MODULE_ID, FLAG_LOADED_AMMO);
        if (!loaded?.dmgDef || !loadedAmmoClass(item)?.startsWith("grenade:")) return;
        const root = elementOf(html);
        if (!root || typeof root.querySelector !== "function") return;
        const el = root.querySelector("span[name='calcDamage']") ?? root.querySelector("td[name='calcDamage']");
        if (!el) return;
        const tip = `Урон гранаты «${loaded.name}»: ${loaded.dmgDef}`;
        el.title = tip;
        const td = el.closest?.("td");
        if (td && !td.title) td.title = tip;
    } catch (err) {
        console.warn("SR6-RU | не удалось добавить подсказку урона гранаты", err);
    }
}

/* ------------------------------------------------------------------ */
/* 7. Счётчик действий на листе игрока                                  */
/* ------------------------------------------------------------------ */

function pluralRu(n, one, few, many) {
    const m10 = Math.abs(n) % 10;
    const m100 = Math.abs(n) % 100;
    if (m10 === 1 && m100 !== 11) return one;
    if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
    return many;
}

// Формула системы shadowrun6-eden (actor.js _prepareDerivedAttributes):
// dicePool = clamp(1..5, dice + diceMod) числа физической инициативы;
// actions = dicePool + 1 (1 базовое простое + по 1 за каждый кубик).
function initiativeDicePool(actor) {
    const init = actor?.system?.initiative ?? {};
    const phys = init.physical ?? {};
    const dice = parseInt(phys.dice ?? 0, 10) || 0;
    const diceMod = parseInt(phys.diceMod ?? 0, 10) || 0;
    return Math.max(1, Math.min(5, dice + diceMod));
}

function actionCounts(actor) {
    const dicePool = initiativeDicePool(actor);
    const fromSystem = parseInt(actor?.system?.initiative?.actions, 10);
    const minor = Number.isFinite(fromSystem) && fromSystem > 0 ? fromSystem : dicePool + 1;
    return { dicePool, minor };
}

function buildActionCounter() {
    const box = document.createElement("div");
    box.className = "sr6-ru-actions";
    box.innerHTML = `
        <span class="sr6-ru-actions-label">Действия:</span>
        <span class="sr6-ru-actions-value"></span>`;
    return box;
}

function syncActionCounter(actor, box) {
    const { dicePool, minor } = actionCounts(actor);
    const minorWord = pluralRu(minor, "простое", "простых", "простых");
    const value = box.querySelector(".sr6-ru-actions-value");
    if (value) {
        value.textContent = `1 сложное, ${minor} ${minorWord}`;
    }
    box.title = `1 сложное действие и ${minor} ${minorWord}: 1 базовое простое + по 1 за каждый кубик физической инициативы (кубиков: ${dicePool}). Формула системы: кубики физической инициативы + 1.`;
}

function installActionCounter(app, html) {
    try {
        if (!settingOn("actionCounter")) return;
        const actor = app?.actor ?? app?.document ?? app?.object;
        if (!actor || actor.type !== "Player") return;
        const root = elementOf(html);
        if (!root) return;
        const phyDice = root.querySelector("#dataIniPhyDiceMod");
        if (!phyDice) return;
        const table = phyDice.closest("table");
        if (!table) return;
        let box = root.querySelector(".sr6-ru-actions");
        if (!box) {
            box = buildActionCounter();
            table.insertAdjacentElement("afterend", box);
        }
        syncActionCounter(actor, box);
    } catch (err) {
        console.warn("SR6-RU — не удалось добавить счётчик действий", err);
    }
}

/* ------------------------------------------------------------------ */
/* Подключение                                                          */
/* ------------------------------------------------------------------ */

// У редактора нет собственной проверки, пустой skill не даёт пула.
Hooks.on("renderShadowrun6ActorSheetPC", (app, html, data) => {
    if (game.system?.id !== "shadowrun6-eden") return;
    const root = elementOf(html);
    for (const button of root?.querySelectorAll?.(".complexform-roll") ?? []) {
        const form = app.actor?.items?.get?.(button.dataset.itemId);
        if (form?.system.genesisID !== "editor" || form.system.skill || button.dataset.sr6ruEditor) continue;
        button.dataset.sr6ruEditor = "1";
        button.addEventListener("click", event => {
            event.preventDefault();
            event.stopImmediatePropagation();
            ui.notifications?.info?.("Редактор: выполните «Редактировать файл» без требования доступа. Угасание 3.");
        }, true);
    }
    installDrainPanel(app, html);
    installActionCounter(app, html);
});

// Система 4.0.11 скрывает поле рейтинга WEAPON_RANGED/BOWS. Не меняем
// CONFIG для остальных луков и не сохраняем ничего при открытии листа.
function installBowRating(app, root) {
    const item = app.item ?? app.document;
    if (!item?.getFlag?.(MODULE_ID, "bow") || !app.isEditable || !item.isOwner) return;
    const section = root?.querySelector(".sheet-body .section") ?? root?.querySelector(".sheet-body");
    if (!section || root.querySelector(".sr6-ru-bow, [name='system.rating']")) return;
    const label = document.createElement("label");
    label.className = "form-group sr6-ru-bow";
    label.textContent = "Рейтинг лука (1–14)";
    const input = document.createElement("input");
    Object.assign(input, { type: "number", min: "1", max: "14", step: "1", value: item.system.rating });
    input.addEventListener("change", async event => {
        event.stopPropagation();
        const rating = input.valueAsNumber;
        if (!Number.isInteger(rating) || rating < 1 || rating > 14 || !app.isEditable || !item.isOwner) {
            input.value = item.system.rating;
            return;
        }
        try {
            await item.update({ "system.rating": rating });
        } catch (err) {
            input.value = item.system.rating;
            ui.notifications?.error?.("Не удалось изменить рейтинг лука: " + err.message);
        }
    });
    label.append(input);
    const summary = document.createElement("span");
    summary.textContent = item.system.price + " ¥ · " + item.system.avail + " (Л)";
    label.append(summary);
    section.prepend(label);
}

Hooks.on("renderSR6ItemSheet", (app, html, data) => {
    if (game.system?.id !== "shadowrun6-eden") return;
    const root = elementOf(html);
    root?.closest?.(".shadowrun6.sheet.item")?.classList.toggle("sr6-ru-layout", settingOn("itemSheetLayout"));
    if (!settingOn("focusAuto")) root?.querySelector(".sr6-ru-focus-config")?.remove();
    if (!settingOn("ammoTracking")) root?.querySelector(".sr6-ru-ammo-config")?.remove();
    installBowRating(app, root);
    installFocusConfig(app, html);
    installAmmoConfig(app, html);
});

Hooks.on("preUpdateItem", (item, change) => {
    if (game.system?.id !== "shadowrun6-eden" || !item.getFlag?.(MODULE_ID, "bow")) return;
    const value = change.system?.rating ?? change["system.rating"];
    if (value == null) return;
    const rating = clampInt(value, 1, 14);
    const dmg = Math.ceil(rating / 2);
    delete change["system.rating"];
    Object.assign(change.system ??= {}, {
        rating, dmg, attackRating: [dmg, rating, Math.ceil(rating / 4), 0, 0],
        price: 100 + rating * 10, avail: Math.ceil(rating / 3),
        priceDef: String(100 + rating * 10), availDef: Math.ceil(rating / 3) + " (Л)"
    });
});

function installRuntime() {
    try {
        patchActorSustainedModifier();
    } catch (err) {
        console.warn("SR6-RU | не удалось включить учёт «Сосредоточенности»", err);
    }
    return Promise.all([patchRollDialog(), patchAmmoTracking()]);
}

Hooks.once("setup", () => {
    if (game.system?.id === "shadowrun6-eden") return installRuntime();
});

Hooks.once("ready", async () => {
    if (game.system?.id !== "shadowrun6-eden") return;
    // Повторный вызов безопасен и подхватывает классы, недоступные в setup.
    await installRuntime();
    refreshPlayerSheets();
    await patchSpellTemplate();
});
