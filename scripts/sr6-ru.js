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

function settingOn(key) {
    try {
        return game.settings.get(MODULE_ID, key) !== false;
    } catch (err) {
        return true;
    }
}

function refreshPlayerSheets() {
    try {
        for (const win of Object.values(ui.windows ?? {})) {
            const actor = win?.actor ?? win?.document;
            if (actor?.type === "Player" && win?.constructor?.name === "Shadowrun6ActorSheetPC") {
                win.render(false);
            }
        }
    } catch (err) {
        console.warn("SR6-RU | не удалось обновить листы персонажей", err);
    }
}

Hooks.once("init", () => {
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
        default: true
    });

    game.settings.register(MODULE_ID, "focusedConcentration", {
        name: "Учитывать качество «Сосредоточенность»",
        hint: "Качество «Сосредоточенность N» на листе персонажа снимает штраф −2 кубика за N поддерживаемых заклинаний или сложных форм.",
        scope: "world",
        config: true,
        type: Boolean,
        default: true
    });

    game.settings.register(MODULE_ID, "ammoTracking", {
        name: "Автоучёт боеприпасов (перезарядка из инвентаря, урон от гранат)",
        hint: "При перезарядке (⟳) оружия списывает нужные патроны или гранаты из инвентаря и заполняет счётчик боезапаса; для гранатомёта заряжает выбранную гранату (выбор — на листе оружия) и подставляет в оружие её урон и тип (ф/о). Если выключено — система работает как раньше (ammocount = ammocap без списания).",
        scope: "world",
        config: true,
        type: Boolean,
        default: true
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
        default: true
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
        let level = Number(item.system?.level);
        if (!Number.isFinite(level) || level <= 0) {
            const m = name.match(/(\d+)/);
            level = m ? parseInt(m[1], 10) : 1;
        }
        if (level > 0) total += level;
    }
    return total;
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

function syncDrainPanel(actor, root, panel) {
    const flags = getDrainFlags(actor);
    const stun = monitorInfo(actor, "stun");
    const phys = monitorInfo(actor, "phys");

    // если урон вылечили ниже отметки об истощении — подрезаем сохранённое значение,
    // иначе при следующем росте урона старое число «всплыло» бы снова
    let valueStun = flags.stun;
    let valuePhys = flags.phys;
    if (flags.on) {
        valueStun = Math.min(flags.stun, stun.dmg);
        valuePhys = Math.min(flags.phys, phys.dmg);
        if (valueStun !== flags.stun || valuePhys !== flags.phys) {
            actor.setFlag(MODULE_ID, FLAG_DRAIN, { stun: valueStun, phys: valuePhys, on: true })
                .catch(err => console.warn("SR6-RU | не удалось сохранить урон от истощения", err));
        }
    }

    panel.classList.toggle("sr6-ru-drain-off", !flags.on);
    if (actor.id && DRAIN_UI_OPEN.has(actor.id)) panel.open = true;

    const badge = panel.querySelector(".sr6-ru-drain-badge");
    if (badge) {
        badge.textContent = flags.on
            ? `оглуш. ${valueStun} / физ. ${valuePhys}`
            : "выкл";
    }
    const onBox = panel.querySelector(".sr6-ru-drain-on");
    if (onBox) onBox.checked = flags.on;

    for (const [key, info, value] of [["stun", stun, valueStun], ["phys", phys, valuePhys]]) {
        const input = panel.querySelector(`.sr6-ru-drain-input[data-monitor="${key}"]`);
        if (input) {
            input.max = String(info.dmg);
            input.value = String(value);
            input.disabled = !flags.on;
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
        syncDrainPanel(actor, root, panel);
        watchDrainBoxes(root, actor);
    } catch (err) {
        console.warn("SR6-RU — не удалось добавить панель истощения", err);
    }
}

/* ------------------------------------------------------------------ */
/* 4. Автобонус фокусов                                                 */
/* ------------------------------------------------------------------ */

function spellNamesMatch(a, b) {
    const x = normText(a).replace(/\s+/g, " ").trim();
    const y = normText(b).replace(/\s+/g, " ").trim();
    if (!x || !y) return false;
    if (x === y || x.includes(y) || y.includes(x)) return true;
    // «Исцелению» (дательный падеж из описания) ↔ «Исцеление»
    const n = Math.min(x.length, y.length) - 2;
    return n >= 4 && x.slice(0, n) === y.slice(0, n);
}

function categoryFromText(text) {
    const t = normText(text);
    if (/боев|combat/.test(t)) return "combat";
    if (/иллюз|illusion/.test(t)) return "illusion";
    if (/здоров|исцел|health/.test(t)) return "health";
    if (/обнаруж|detection/.test(t)) return "detection";
    if (/управлен|manipulat/.test(t)) return "manipulation";
    return null;
}

function inferFocusTarget(item) {
    const name = normText(item.name);
    const desc = normText(item.system?.description);
    const both = `${name} ${desc}`;

    if (/фокус силы|power focus|фокус мощи/.test(both)) return { kind: "magic" };
    if (/фокус духа|spirit focus/.test(both)) return { kind: "conjuring" };
    if (/заклинательный источник|spell focus|spellcasting focus/.test(both)) {
        // конкретное заклинание в кавычках в описании: «Исцеление» / «Исцелению»
        const m = desc.match(/[«"]([^»"]+)[»"]/);
        if (m && m[1]) return { kind: "spell", spell: m[1] };
        const paren = String(item.name ?? "").match(/\(([^)]+)\)/);
        const cat = categoryFromText(paren?.[1] ?? "") || categoryFromText(desc);
        if (cat) return { kind: "category", category: cat };
        return { kind: "none" };
    }
    const cat = categoryFromText(desc);
    if (cat) return { kind: "category", category: cat };
    return { kind: "none" };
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
        return { kind, spell: cfg.spell || inferFocusTarget(item).spell || "" };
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
    if (!dialog || dialog._sr6ruFocusApplied) return;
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
    const next = cur + total;
    input.value = String(next);
    dialog.modifier = next;
    dialog._sr6ruFocusApplied = true;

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
            && (prepared?.soakType === "damage_phys" || prepared?.soakType === "damage_stun"),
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
        test: (prepared) => dialogDefenseId(prepared) === "toxin",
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

// Как система выбирает проверку: defendWith (боевой поток) или подпись
// кнопки «Защита от…» на листе (actionText = shadowrun6.defense.<id>).
function dialogDefenseId(prepared) {
    const dw = String(prepared?.defendedWith ?? prepared?.defendWith ?? "").toLowerCase();
    if (dw) return dw;
    const action = String(prepared?.actionText ?? "").trim();
    const check = String(prepared?.checkText ?? "").trim();
    if (!action && !check) return "";
    const ids = ["spells_direct", "spells_indirect", "spells_other", "toxin", "physical", "astral", "damage_physical", "damage_astral"];
    for (const id of ids) {
        const label = localizedOrEmpty("shadowrun6.defense." + id);
        if (label && (action === label || check === label)) return id;
    }
    return "";
}

function skillAttributeId(prepared) {
    if (prepared?.attrib) {
        return String(prepared.attrib).toLowerCase().replace(/^attributes\./, "");
    }
    const skillId = prepared?.skillId;
    if (skillId) {
        try {
            const def = CONFIG?.SR6?.ATTRIB_BY_SKILL?.get?.(skillId);
            if (def?.attrib) return String(def.attrib).toLowerCase();
        } catch (err) {
            /* конфиг системы недоступен — считаем без атрибута */
        }
    }
    return "";
}

function isLogicTest(prepared) {
    if (String(prepared?.rollType ?? "") === "soak") return false;
    const tested = String(prepared?.attributeTested ?? "").toLowerCase();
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
    if (!prepared || !res || !actor || res.noEdgeGain) return;

    const bonuses = qualityEdgeBonuses(actor, prepared);
    if (!bonuses.length) return;
    const total = bonuses.reduce((sum, b) => sum + b.bonus, 0);
    if (!total) return;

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

    let edgePlayer = Number(res.edgePlayer ?? 0) || 0;
    edgePlayer = Math.min(edgePlayer + total, max);
    if (edgeValue + edgePlayer > maxEdge) {
        edgePlayer = Math.max(0, maxEdge - edgeValue);
    }
    res.edgePlayer = edgePlayer;
    dialog.edge = Math.min(maxEdge, edgeValue + edgePlayer);

    const root = dialog.html?.[0] ?? dialog._element?.[0] ?? null;
    if (!root || typeof root.querySelector !== "function") return;
    const poolLabel = root.querySelector("label[name='edgePool']") ?? root.getElementsByClassName("edge-value")[0];
    if (poolLabel) {
        poolLabel.innerText = String(dialog.edge);
        const note = "Качество: " + bonuses.map((b) => `${b.label} +${b.bonus}`).join(", ");
        if (!poolLabel.dataset.sr6ruBaseTitle) {
            poolLabel.dataset.sr6ruBaseTitle = poolLabel.title || "";
        }
        poolLabel.title = poolLabel.dataset.sr6ruBaseTitle
            ? poolLabel.dataset.sr6ruBaseTitle + "\n" + note
            : note;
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
        if (label) {
            const note = "Качество: " + bonuses.map((b) => `${b.label} +${b.bonus}`).join(", ");
            label.innerText = (label.innerText ? label.innerText + " · " : "") + note;
        }
    } catch (err) {
        /* подписи нет в этой версии шаблона */
    }
    console.log("SR6-RU | качества дали Преимущество:", bonuses, "edgePlayer=", res.edgePlayer, "edge=", dialog.edge);
}

async function patchRollDialog() {
    try {
        const mod = await import("/systems/shadowrun6-eden/module/applications/RollDialog.js");
        const RollDialog = mod?.RollDialog;
        if (!RollDialog?.prototype) {
            console.warn("SR6-RU | класс RollDialog системы не найден");
            return;
        }
        if (RollDialog.prototype.__sr6ruPatched) return;
        const orig = RollDialog.prototype.activateListeners;
        if (typeof orig !== "function") {
            console.warn("SR6-RU | activateListeners не найден в RollDialog");
            return;
        }
        RollDialog.prototype.activateListeners = function (html) {
            const result = orig.call(this, html);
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
                const result = origCalcEdge.call(this, event);
                try {
                    applyQualityEdgeBonus(this);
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
        <p class="sr6-ru-focus-note">При автозадаче «Заклинательный источник (…), Мощь N» получает категорию из скобок или описание; кавычки «…» в описании задают конкретное заклинание. Бонус идёт в поле «Модификатор» диалога броска. К сопротивлению истощению он пока не применяется автоматически.</p>`;
    box.querySelector(".sr6-ru-focus-kind").value = kind;
    return box;
}

function wireFocusConfig(item, box) {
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
            await item.setFlag(MODULE_ID, FLAG_FOCUS_ACTIVE, !!activeEl.checked);
            await item.setFlag(MODULE_ID, FLAG_FOCUS_CONFIG, {
                kind: kindEl.value,
                category: catEl.value,
                spell: spellEl.value.trim()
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
const FLAG_AMMO_PER_ITEM = "ammoPerItem";
const FLAG_AMMO_LOOSE = "loose";

function isWeaponGear(item) {
    return item?.type === "gear" && String(item?.system?.type ?? "").toUpperCase().startsWith("WEAPON");
}

function isAmmoGear(item) {
    return item?.type === "gear" && String(item?.system?.type ?? "").toUpperCase() === "AMMUNITION";
}

function ammoSubtype(item) {
    return String(item?.system?.subtype ?? "").toUpperCase();
}

function isGrenadeAmmo(item) {
    return isAmmoGear(item) && ammoSubtype(item) === "GRENADES";
}

function weaponAmmoKind(weapon) {
    const subtype = String(weapon?.system?.subtype ?? "").toUpperCase();
    const name = normText(weapon?.name);
    if (subtype === "LAUNCHERS" || /гранатомет|подствольн|launcher/.test(name)) return "grenade";
    return "bullet";
}

function ammoCountOf(item) {
    const n = Number(String(item?.system?.count ?? 0).replace(",", "."));
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

function ammoPerItem(item) {
    const flag = parseInt(item?.getFlag?.(MODULE_ID, FLAG_AMMO_PER_ITEM) ?? 0, 10);
    if (Number.isFinite(flag) && flag >= 1) return flag;
    const text = `${normText(item?.name)} ${normText(item?.system?.description ?? "")}`;
    if (/пачк|пачек/.test(text)) {
        const m = text.match(/по\s*(\d+)/);
        if (m) {
            const n = parseInt(m[1], 10);
            if (Number.isFinite(n) && n >= 1 && n <= 1000) return n;
        }
    }
    return 1;
}

// «Россыпь» — патроны из открытой пачки сверх целых пачек (count).
function ammoLoose(item) {
    const n = Number(String(item?.getFlag?.(MODULE_ID, FLAG_AMMO_LOOSE) ?? 0).replace(",", "."));
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

// Всего доступно патронов: целые пачки × патронов в штуке + россыпь.
function ammoPatronsOf(item) {
    return ammoCountOf(item) * Math.max(1, ammoPerItem(item)) + ammoLoose(item);
}

function bulletTypeKey(item) {
    const t = `${normText(item?.name)} ${normText(item?.system?.description ?? "")}`;
    if (/пбо|бронебой|apds/.test(t)) return "apds";
    if (/взрывн|explosive/.test(t)) return "explosive";
    if (/стреловид|flechette/.test(t)) return "flechette";
    if (/гелев|gel/.test(t)) return "gel";
    if (/электрошок|шок|sticknshock/.test(t)) return "sticknshock";
    if (/обычн|regular/.test(t)) return "regular";
    return null;
}

function actorAmmoItems(actor) {
    const items = actor?.items;
    if (!items || typeof items[Symbol.iterator] !== "function") return [];
    return [...items].filter(isAmmoGear);
}

// Класс боеприпаса: тип пули (обычные/взрывные/ПБОП…) или название гранаты.
function ammoClassOf(item) {
    if (!item) return "";
    if (isGrenadeAmmo(item)) return "grenade:" + normText(item.name);
    return "bullet:" + (bulletTypeKey(item) ?? "regular");
}

// Класс заряженного ранее боеприпаса по флагу оружия (старый флаг без ammoClass — по имени).
function loadedAmmoClass(weapon) {
    const prev = weapon?.getFlag?.(MODULE_ID, FLAG_LOADED_AMMO) ?? null;
    if (!prev) return null;
    if (prev.ammoClass) return String(prev.ammoClass);
    if (String(prev.dmgDef ?? "").trim() || Number(prev.dmg) > 0) return "grenade:" + normText(prev.name);
    return "bullet:" + (bulletTypeKey({ name: prev.name }) ?? "regular");
}

// План перезарядки: подходящие стопки боеприпаса по убыванию остатка.
// Один тип патронов может лежать несколькими стопками (например, по 10 шт. из компендиума).
function reloadAmmoPlan(actor, weapon) {
    const kind = weaponAmmoKind(weapon);
    const all = actorAmmoItems(actor);
    if (!all.length) return { kind, items: [], noAmmoAtAll: true };
    const byStock = arr => [...arr].sort((a, b) => ammoPatronsOf(b) - ammoPatronsOf(a));

    const pickId = String(weapon?.getFlag?.(MODULE_ID, FLAG_AMMO_PICK) ?? "").trim();
    const picked = pickId ? all.find(it => it.id === pickId) : null;
    if (picked) {
        const cls = ammoClassOf(picked);
        const rest = all.filter(it => it.id !== picked.id && ammoClassOf(it) === cls && ammoPatronsOf(it) > 0);
        if (ammoPatronsOf(picked) > 0) return { kind, items: [picked, ...byStock(rest)], noAmmoAtAll: false };
        if (rest.length) return { kind, items: byStock(rest), noAmmoAtAll: false };
        return { kind, items: [], noAmmoAtAll: false, pickedEmpty: picked.name };
    }

    let pool;
    if (kind === "grenade") {
        const gren = all.filter(it => isGrenadeAmmo(it) && ammoPatronsOf(it) > 0);
        const mini = gren.filter(it => /мини|подствольн/.test(normText(it.name)));
        pool = mini.length ? mini : gren;
    } else {
        const loaded = String(weapon?.system?.ammoLoaded ?? "regular").toLowerCase();
        pool = all.filter(it =>
            ammoSubtype(it) === "AMMUNITION" && ammoPatronsOf(it) > 0 && (bulletTypeKey(it) ?? "regular") === loaded
        );
    }
    return { kind, items: byStock(pool), noAmmoAtAll: false };
}

// Списывает ровно take патронов со стопки: сначала из россыпи (открытая пачка), потом
// открывает следующие целые пачки — без округления до целой пачки.
async function spendAmmoFromItem(item, take) {
    const per = Math.max(1, ammoPerItem(item));
    const count = ammoCountOf(item);
    const looseBefore = ammoLoose(item);
    let loose = looseBefore;
    let packs = count;
    let rem = take;
    const fromLoose = Math.min(loose, rem);
    loose -= fromLoose;
    rem -= fromLoose;
    if (rem > 0) {
        const openPacks = Math.min(packs, Math.ceil(rem / per));
        packs -= openPacks;
        loose += openPacks * per - rem;
    }
    await item.update({ "system.count": packs });
    try {
        if (loose > 0) await item.setFlag(MODULE_ID, FLAG_AMMO_LOOSE, loose);
        else if (looseBefore > 0) await item.unsetFlag(MODULE_ID, FLAG_AMMO_LOOSE);
    } catch (err) {
        console.warn("SR6-RU | не удалось сохранить остаток открытой пачки", err);
    }
    return { packs, loose };
}

async function sr6ruReloadWeapon(actor, weapon) {
    const cap = clampInt(weapon?.system?.ammocap, 0, 1000000);
    if (!actor || !weapon || cap <= 0) return false;
    const cur = clampInt(weapon?.system?.ammocount, 0, cap);

    const plan = reloadAmmoPlan(actor, weapon);
    if (plan.noAmmoAtAll) return false; // в инвентаре нет боеприпасов вовсе — система заряжает как раньше
    if (!plan.items.length) {
        const msg = plan.pickedEmpty
            ? `SR6-RU | «${weapon.name}»: выбранный боеприпас «${plan.pickedEmpty}» кончился — перезарядка отменена.`
            : `SR6-RU | «${weapon.name}»: в инвентаре нет подходящего боеприпаса — перезарядка отменена.`;
        ui.notifications?.warn(msg);
        return true;
    }

    const item = plan.items[0];
    const grenade = isGrenadeAmmo(item);
    const prev = weapon.getFlag?.(MODULE_ID, FLAG_LOADED_AMMO) ?? null;
    const wantClass = ammoClassOf(item);
    const prevClass = loadedAmmoClass(weapon);
    // Тот же класс боеприпаса (тип пули / название гранаты), даже если стопка в инвентаре другая —
    // дозаряжаем только недостающее. Другой класс — полная замена магазина.
    const sameType = !!prev && prevClass === wantClass;
    const need = sameType ? (cap - cur) : cap;
    if (need <= 0) {
        ui.notifications?.info(`«${weapon.name}» уже заряжено полностью (${cur}/${cap}).`);
        return true;
    }

    const totals = plan.items.map(it => ammoPatronsOf(it));
    const totalBefore = totals.reduce((a, b) => a + b, 0);
    let rem = need;
    let taken = 0;
    for (let i = 0; i < plan.items.length && rem > 0; i++) {
        const avail = totals[i];
        if (avail <= 0) continue;
        const take = Math.min(rem, avail);
        try {
            await spendAmmoFromItem(plan.items[i], take);
        } catch (err) {
            console.warn("SR6-RU | не удалось списать боеприпас", err);
            break;
        }
        taken += take;
        rem -= take;
    }
    if (taken <= 0) {
        ui.notifications?.warn(`«${weapon.name}»: у «${item.name}» не осталось патронов — перезарядка отменена.`);
        return true;
    }
    const leftTotal = totalBefore - taken;

    // При смене типа боеприпаса невыстреленные патроны старого магазина возвращаем в его стопку.
    if (!sameType && cur > 0 && prev?.itemId) {
        try {
            const old = actorAmmoItems(actor).find(it => it.id === prev.itemId);
            if (old) {
                if (isGrenadeAmmo(old)) await old.update({ "system.count": ammoCountOf(old) + cur });
                else await old.setFlag(MODULE_ID, FLAG_AMMO_LOOSE, ammoLoose(old) + cur);
            }
        } catch (err) {
            console.warn("SR6-RU | не удалось вернуть остаток старого боеприпаса", err);
        }
    }

    const newAmmo = Math.min(cap, (sameType ? cur : 0) + taken);

    const fields = { "system.ammocount": newAmmo };
    if (grenade) {
        fields["system.dmg"] = Number(item.system?.dmg) || 0;
        fields["system.stun"] = !!item.system?.stun;
        fields["system.ammoLoaded"] = "regular";
    }
    await weapon.update(fields);

    try {
        await weapon.setFlag(MODULE_ID, FLAG_LOADED_AMMO, {
            itemId: item.id,
            name: item.name,
            ammoClass: wantClass,
            dmg: Number(item.system?.dmg) || 0,
            dmgDef: String(item.system?.dmgDef ?? ""),
            stun: !!item.system?.stun
        });
    } catch (err) {
        console.warn("SR6-RU | не удалось сохранить заряженный боеприпас", err);
    }

    if (grenade) {
        const dmgNote = item.system?.dmgDef ? ` · урон: ${item.system.dmgDef}` : "";
        ui.notifications?.info(`«${weapon.name}»: заряжено ${newAmmo}/${cap} — ${item.name}${dmgNote} (осталось ${leftTotal} шт.)`);
    } else {
        ui.notifications?.info(`«${weapon.name}»: заряжено ${newAmmo}/${cap} — ${item.name} (списано ${taken} патр., осталось ${leftTotal} патр.)`);
    }
    return true;
}

async function patchAmmoTracking() {
    try {
        const mod = await import("/systems/shadowrun6-eden/module/applications/sheets/SR6ActorSheet.js");
        const proto = mod?.default?.prototype;
        if (proto && typeof proto._onWeaponAmmoReload === "function" && !proto.__sr6ruAmmoPatched) {
            const orig = proto._onWeaponAmmoReload;
            proto._onWeaponAmmoReload = async function (event) {
                if (settingOn("ammoTracking")) {
                    try {
                        event?.preventDefault?.();
                        const uuid = event?.currentTarget?.dataset?.itemUuid;
                        const weapon = uuid ? await fromUuid(uuid) : null;
                        const actor = this?.actor ?? weapon?.actor ?? null;
                        if (weapon && await sr6ruReloadWeapon(actor, weapon)) return;
                    } catch (err) {
                        console.warn("SR6-RU | ошибка перезарядки (лист актёра)", err);
                    }
                }
                return orig.call(this, event);
            };
            Object.defineProperty(proto, "__sr6ruAmmoPatched", { value: true });
            console.log("SR6-RU | учёт боеприпасов подключён (лист актёра)");
        }
    } catch (err) {
        console.warn("SR6-RU | не удалось подключить учёт боеприпасов (лист актёра)", err);
    }

    try {
        const mod = await import("/systems/shadowrun6-eden/module/applications/sheets/SR6ItemSheet.js");
        const proto = mod?.default?.prototype;
        if (proto && typeof proto._weaponReload === "function" && !proto.__sr6ruAmmoPatched) {
            const orig = proto._weaponReload;
            proto._weaponReload = async function (event) {
                if (settingOn("ammoTracking")) {
                    try {
                        event?.preventDefault?.();
                        event?.stopPropagation?.();
                        const weapon = this?.item ?? this?.document ?? null;
                        const actor = weapon?.actor ?? this?.actor ?? null;
                        if (weapon && await sr6ruReloadWeapon(actor, weapon)) return;
                    } catch (err) {
                        console.warn("SR6-RU | ошибка перезарядки (лист предмета)", err);
                    }
                }
                return orig.call(this, event);
            };
            Object.defineProperty(proto, "__sr6ruAmmoPatched", { value: true });
            console.log("SR6-RU | учёт боеприпасов подключён (лист предмета)");
        }
    } catch (err) {
        console.warn("SR6-RU | не удалось подключить учёт боеприпасов (лист предмета)", err);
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
    const all = actor ? actorAmmoItems(actor) : [];
    all.sort((a, b) => ammoPatronsOf(b) - ammoPatronsOf(a));
    let opts = `<option value="">${all.length
        ? "Авто (по типу патронов / самый многочисленный)"
        : "Авто — боеприпасов в инвентаре не найдено"}</option>`;
    for (const it of all) {
        const cnt = ammoCountOf(it);
        const per = ammoPerItem(it);
        const loose = ammoLoose(it);
        const total = cnt * per + loose;
        let tail;
        if (per > 1) {
            tail = loose > 0
                ? `${total} шт. (${cnt} пачек + ${loose} шт.)`
                : `${cnt} × ${per} = ${total} шт.`;
        } else {
            tail = `${total} шт.`;
        }
        opts += `<option value="${it.id}"${it.id === pickId ? " selected" : ""}>${it.name} — ${tail}</option>`;
    }
    return { opts, count: all.length };
}

function buildWeaponAmmoBox(weapon) {
    const box = document.createElement("div");
    box.className = "sr6-ru-ammo-config";
    const loaded = weapon.getFlag?.(MODULE_ID, FLAG_LOADED_AMMO) ?? null;
    const { opts, count } = ammoPickOptions(weapon);
    const loadedLine = loaded?.itemId
        ? `<p class="sr6-ru-ammo-current">Заряжено: ${loaded.name}${loaded.dmgDef ? ` · урон ${loaded.dmgDef}` : ""}</p>`
        : "";
    const emptyNote = count ? ""
        : `<p class="sr6-ru-ammo-empty">Модуль не видит на листе этого персонажа предметов-боеприпасов (патроны и гранаты — тип «Боеприпасы»). Проверьте, что они лежат в инвентаре именно этого персонажа.</p>`;
    box.innerHTML = `
        <h3>Модуль sr6-ru — боеприпас</h3>
        <div class="form-group">
            <label>Чем заряжать (⟳)</label>
            <select class="sr6-ru-ammo-pick">${opts}</select>
        </div>
        ${emptyNote}
        ${loadedLine}
        <p class="sr6-ru-ammo-note">При перезарядке (⟳) списывает этот боеприпас из инвентаря и заполняет счётчик; у гранатомёта берёт из заряженной гранаты урон и тип (ф/о). Число патронов в 1 шт. (для пачек) — на листе патрона.</p>`;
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

function buildAmmoPerItemBox(item) {
    const per = ammoPerItem(item);
    const box = document.createElement("div");
    box.className = "sr6-ru-ammo-config";
    const cnt = ammoCountOf(item);
    const loose = ammoLoose(item);
    const total = cnt * per + loose;
    const stock = per > 1
        ? `Остаток: ${total} патр.${loose > 0 ? ` (${cnt} пачек + ${loose} шт.)` : ` (${cnt} × ${per})`}`
        : `Остаток: ${total} шт.`;
    box.innerHTML = `
        <h3>Модуль sr6-ru — боеприпас</h3>
        <div class="form-group">
            <label>Патронов в 1 шт.</label>
            <input type="number" class="sr6-ru-ammo-per" min="1" step="1" value="${per}">
        </div>
        <p class="sr6-ru-ammo-stock">${stock}</p>
        <p class="sr6-ru-ammo-note">Для патронов в пачках (например, «20 пачек по 10») — 10; для гранат и штучных — 1. Используется при перезарядке; недоеденные патроны открытой пачки хранятся отдельно и тоже тратятся.</p>`;
    return box;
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
            if (root.querySelector(".sr6-ru-ammo-config")) return;
            const box = buildWeaponAmmoBox(item);
            section.appendChild(box);
            wireWeaponAmmoBox(item, box);
            return;
        }

        if (isAmmoGear(item) && ammoActorOf(item)) {
            if (root.querySelector(".sr6-ru-ammo-per")) return;
            const box = buildAmmoPerItemBox(item);
            section.appendChild(box);
            const input = box.querySelector(".sr6-ru-ammo-per");
            input?.addEventListener("change", async () => {
                try {
                    const n = clampInt(input.value, 1, 10000);
                    input.value = String(n);
                    if (n === 1) await item.unsetFlag(MODULE_ID, FLAG_AMMO_PER_ITEM);
                    else await item.setFlag(MODULE_ID, FLAG_AMMO_PER_ITEM, n);
                } catch (err) {
                    console.warn("SR6-RU | не удалось сохранить число патронов в единице", err);
                }
            });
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
        if (!loaded?.dmgDef) return;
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

Hooks.on("renderShadowrun6ActorSheetPC", (app, html, data) => {
    installDrainPanel(app, html);
    installActionCounter(app, html);
});

Hooks.on("renderSR6ItemSheet", (app, html, data) => {
    installFocusConfig(app, html);
    installAmmoConfig(app, html);
});

Hooks.once("ready", async () => {
    await patchSpellTemplate();
    try {
        patchActorSustainedModifier();
    } catch (err) {
        console.warn("SR6-RU | не удалось включить учёт «Сосредоточенности»", err);
    }
    try {
        await patchRollDialog();
    } catch (err) {
        console.warn("SR6-RU | не удалось включить автобонус фокуса", err);
    }
    try {
        await patchAmmoTracking();
    } catch (err) {
        console.warn("SR6-RU | не удалось включить учёт боеприпасов", err);
    }
});
