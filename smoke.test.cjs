/*
 * Smoke-проверка браузерной части autoskip на заглушках DOM/Lampa.
 * node plugins/autoskip/smoke.test.cjs
 */
'use strict';

const assert = require('node:assert');

// ---------- мини-DOM ----------

class FakeEl {
    constructor(tag) {
        this.tagName = (tag || 'div').toUpperCase();
        this.children = [];
        this.parentNode = null;
        this.style = {};
        this.textContent = '';
        this.classes = new Set();
        this.handlers = {};
        this.classList = {
            add: (c) => this.classes.add(c),
            remove: (c) => this.classes.delete(c),
            contains: (c) => this.classes.has(c)
        };
    }

    set className(value) {
        this.classes = new Set(String(value).split(/\s+/).filter(Boolean));
    }

    get className() {
        return Array.from(this.classes).join(' ');
    }

    appendChild(child) {
        child.parentNode = this;
        this.children.push(child);
        return child;
    }

    removeChild(child) {
        this.children = this.children.filter((c) => c !== child);
        child.parentNode = null;
    }

    addEventListener(name, fn) {
        (this.handlers[name] = this.handlers[name] || []).push(fn);
    }

    set innerHTML(html) {
        const stack = [this];
        const re = /<span class="([^"]+)">|<\/span>/g;
        let match;

        while ((match = re.exec(html))) {
            if (match[1]) {
                const child = new FakeEl('span');

                child.classes.add(match[1]);
                stack[stack.length - 1].appendChild(child);
                stack.push(child);
            }
            else {
                stack.pop();
            }
        }
    }

    dispatch(name) {
        (this.handlers[name] || []).forEach((fn) => fn({ preventDefault() {}, stopPropagation() {} }));
    }

    matches(selector) {
        return selector.startsWith('.') ? this.classes.has(selector.slice(1)) : this.tagName === selector.toUpperCase();
    }

    querySelectorAll(selector) {
        const found = [];

        const walk = (node) => {
            node.children.forEach((child) => {
                if (child.matches(selector)) found.push(child);
                walk(child);
            });
        };

        walk(this);

        return found;
    }

    querySelector(selector) {
        return this.querySelectorAll(selector)[0] || null;
    }

    contains(node) {
        let current = node;

        while (current) {
            if (current === this) return true;
            current = current.parentNode;
        }

        return false;
    }
}

const document = {
    head: new FakeEl('head'),
    body: new FakeEl('body'),
    createElement: (tag) => new FakeEl(tag),
    getElementById: () => null,
    querySelector(selector) {
        if (selector === '.player') return document.player;
        if (selector === '.player-panel__timeline-segments') return document.panel;
        return null;
    }
};

document.player = new FakeEl('div');
document.player.classes.add('player');
document.panel = new FakeEl('div');
document.panel.classes.add('player-panel__timeline-segments');

// ---------- заглушки Lampa ----------

function emitter() {
    const handlers = {};

    return {
        follow(name, fn) { (handlers[name] = handlers[name] || []).push(fn); },
        send(name, data) { (handlers[name] || []).forEach((fn) => fn(data)); }
    };
}

const store = new Map();
store.set('autoskip_auto', 'true');
store.set('autoskip_111_s1_e1', JSON.stringify({
    ts: Date.now(),
    segments: [{ type: 'intro', start: 100, end: 200, source: 'both' }]
}));

const storage = {
    get(name, empty) {
        if (!store.has(name)) return empty;

        const value = store.get(name);

        if (value === 'true') return true;
        if (value === 'false') return false;

        return value;
    },
    set(name, value) { store.set(name, String(value)); },
    field(name) { return this.get(name); }
};

const seeks = [];
const video = { currentTime: 0, duration: 3000 };
const controllers = {};
let controllerName = 'player';

const Lampa = {
    Listener: emitter(),
    SettingsApi: { addComponent() {}, addParam() {} },
    Storage: storage,
    Player: Object.assign({ listener: emitter(), render: () => document.player, close() {}, toggle() {} }),
    PlayerVideo: Object.assign({
        listener: emitter(),
        video: () => video,
        to(seconds) { seeks.push(seconds); video.currentTime = seconds; }
    }),
    PlayerPanel: { visibleStatus: () => false, toggle() {}, hide() {}, reveal() {} },
    Controller: {
        add(name, calls) { controllers[name] = calls; },
        enabled: () => ({ name: controllerName }),
        toggle(name) { controllerName = name; if (controllers[name] && controllers[name].toggle) controllers[name].toggle(); },
        collectionSet() {},
        collectionFocus() {}
    },
    Activity: { active: () => null }
};

global.window = { Lampa, localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) } };
global.document = document;
global.localStorage = global.window.localStorage;
global.XMLHttpRequest = class { open() {} send() { this.status = 0; this.onerror && this.onerror(); } };

// Без CommonJS-обёртки: в vm у файла нет module.exports, поэтому выполняется браузерная часть
require('node:vm').runInThisContext(
    require('node:fs').readFileSync(require('node:path').join(__dirname, 'autoskip.js'), 'utf8')
);

// ---------- сценарий ----------

Lampa.Listener.send('app', { type: 'ready' });

assert.strictEqual(storage.get('player_segments_skip'), 'none', 'встроенный пропуск Lampa должен быть выключен');

Lampa.Player.listener.send('start', { card: { id: 111 }, season: 1, episode: 1, url: 'x' });

setTimeout(() => {
    video.currentTime = 150;
    Lampa.PlayerVideo.listener.send('timeupdate', { current: 150 });

    const button = document.player.querySelector('.autoskip-btn');

    assert.ok(button, 'кнопка должна появиться в .player');
    assert.strictEqual(button.querySelector('.autoskip-btn__text').textContent, 'Пропуск через');
    assert.strictEqual(button.classList.contains('autoskip-hide'), false);
    assert.strictEqual(controllerName, 'autoskip', 'OK должен обрабатывать контроллер плагина');
    assert.strictEqual(button.handlers.click, undefined, 'свой click-обработчик не нужен: клик Lampa шлёт как hover:enter');

    button.dispatch('hover:enter');

    assert.deepStrictEqual(seeks, [200], 'OK перематывает на конец сегмента');
    assert.strictEqual(button.querySelector('.autoskip-btn__text').textContent, 'Вернуть');

    button.dispatch('hover:enter');

    assert.deepStrictEqual(seeks, [200, 150], 'повторный OK возвращает на момент пропуска');
    assert.strictEqual(button.classList.contains('autoskip-hide'), true);

    // После возврата сегмент снова доступен, но уже без автопропуска
    Lampa.PlayerVideo.listener.send('timeupdate', { current: 150 });

    assert.strictEqual(button.classList.contains('autoskip-hide'), false, 'кнопка должна появиться снова');
    assert.strictEqual(button.querySelector('.autoskip-btn__text').textContent, 'Пропустить заставку');
    assert.strictEqual(button.querySelector('.autoskip-btn__hint').textContent, 'OK');

    button.dispatch('hover:enter');

    assert.deepStrictEqual(seeks, [200, 150, 200], 'ручная кнопка тоже пропускает');
    assert.strictEqual(button.querySelector('.autoskip-btn__text').textContent, 'Вернуть');

    const bands = document.panel.querySelectorAll('.autoskip-band');
    assert.strictEqual(bands.length, 1, 'на таймлайне должна быть фиолетовая полоса');
    assert.strictEqual(bands[0].style.left, (100 / 3000 * 100) + '%');

    // Выключили плагин на ходу: кнопка прячется, отсчёт не срабатывает
    store.set('autoskip_enabled', 'false');
    Lampa.PlayerVideo.listener.send('timeupdate', { current: 150 });

    assert.strictEqual(button.classList.contains('autoskip-hide'), true, 'после выключения кнопки нет');

    store.set('autoskip_enabled', 'true');

    // Сбой API не должен кэшироваться: серия без кэша повторит запрос при следующем запуске
    Lampa.Player.listener.send('destroy');
    Lampa.Player.listener.send('start', { card: { id: 222 }, season: 1, episode: 1, url: 'y' });

    setTimeout(() => {
        assert.strictEqual(store.has('autoskip_222_s1_e1'), false, 'ошибку сети не кэшируем');
        assert.strictEqual(store.has('autoskip_111_s1_e1'), true, 'успешный ответ остался в кэше');

        console.log('smoke ok: автопропуск, возврат, повторная кнопка, клик, выключение, сбой API не кэшируется');
    }, 10);
}, 10);

