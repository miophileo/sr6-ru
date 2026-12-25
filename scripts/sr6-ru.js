/**
 * SR6 — Русские компендиумы (RU)
 *
 * Исправление read-only листа заклинания system shadowrun6-eden.
 * В системе (4.0.11) шаблон templates/item/shadowrun6-spell-sheet-ro.html
 * обращается к несуществующим полям system.system.range/type/duration/drain,
 * из-за чего при открытии заклинания из компендиума (без переноса на лист
 * персонажа) таблица показывается пустой. Модуль подменяет этот шаблон своим,
 * где пути взяты из редактируемого листа системы (item.system.*).
 */
Hooks.once("ready", async () => {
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
});
