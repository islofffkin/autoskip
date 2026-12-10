/*
 * Проверки чистой логики autoskip: node plugins/autoskip/autoskip.test.cjs
 */
'use strict';

const assert = require('node:assert');
const api = require('./autoskip.js');

const tests = [];

function test(name, fn) {
    tests.push({ name, fn });
}

test('TheIntroDB: миллисекунды в секунды, null-начало = 0', () => {
    const list = api.parseTheIntroDb({
        intro: [{ start_ms: 446150, end_ms: 545184, submission_count: 22, confidence: 0.08 }],
        credits: [{ start_ms: 3630331, end_ms: null, submission_count: 18, confidence: 0.5 }]
    });

    assert.strictEqual(list.length, 2);
    assert.deepStrictEqual(
        list.map((s) => [s.type, s.start, s.end]),
        [['intro', 446.15, 545.184], ['credits', 3630.331, null]]
    );

    const fromZero = api.parseTheIntroDb({ intro: [{ start_ms: null, end_ms: 24806 }] });
    assert.strictEqual(fromZero[0].start, 0);
});

test('TheIntroDB: end_ms = 0 и пустой сегмент отбрасываются', () => {
    const list = api.parseTheIntroDb({
        recap: [{ start_ms: 0, end_ms: 0 }],
        intro: [{ start_ms: 200000, end_ms: 200000 }]
    });

    assert.deepStrictEqual(list, []);
});

test('IntroHater: типы из label, мусор отбрасывается', () => {
    const list = api.parseIntroHater([
        { start: 437, end: 535, label: 'Intro', votes: 0, verified: true },
        { start: 700, end: 740, label: 'Recap', votes: 1 },
        { start: 900, end: 1000, label: 'End Credits' },
        { start: 10, end: 10, label: 'Intro' },
        { start: 5, end: 9, label: 'Sponsor' }
    ]);

    assert.deepStrictEqual(
        list.map((s) => [s.type, s.start, s.end]),
        [['intro', 437, 535], ['recap', 700, 740], ['credits', 900, 1000]]
    );
    assert.strictEqual(list[0].verified, true);
});

test('Два источника согласны — медиана границ', () => {
    const merged = api.mergeSources(
        api.parseTheIntroDb({ intro: [{ start_ms: 446000, end_ms: 545000, submission_count: 22, confidence: 0.9 }] }),
        api.parseIntroHater([{ start: 437, end: 535, label: 'Intro', verified: true }])
    );

    assert.deepStrictEqual(merged, [{ type: 'intro', start: 442, end: 540, source: 'both' }]);
});

test('Два источника расходятся — пропуска нет', () => {
    const merged = api.mergeSources(
        api.parseTheIntroDb({ intro: [{ start_ms: 5000, end_ms: 40000, submission_count: 9, confidence: 0.99 }] }),
        api.parseIntroHater([{ start: 437, end: 535, label: 'Intro', verified: true }])
    );

    assert.deepStrictEqual(merged, []);
});

test('Один достоверный источник TheIntroDB — берём', () => {
    const merged = api.mergeSources(
        api.parseTheIntroDb({ credits: [{ start_ms: 2381497, end_ms: null, submission_count: 11, confidence: 0.99 }] }),
        []
    );

    assert.deepStrictEqual(merged, [{ type: 'credits', start: 2381, end: null, source: 'theintrodb' }]);
});

test('Один слабый источник TheIntroDB — не берём', () => {
    const merged = api.mergeSources(
        api.parseTheIntroDb({ intro: [{ start_ms: 201000, end_ms: 266000, submission_count: 1, confidence: 0.6 }] }),
        []
    );

    assert.deepStrictEqual(merged, []);
});

test('Один источник IntroHater: verified или голоса', () => {
    const verified = api.mergeSources([], api.parseIntroHater([
        { start: 437, end: 535, label: 'Intro', votes: 0, verified: true }
    ]));
    assert.deepStrictEqual(verified, [{ type: 'intro', start: 437, end: 535, source: 'introhater' }]);

    const voted = api.mergeSources([], api.parseIntroHater([
        { start: 437, end: 535, label: 'Intro', votes: 2 }
    ]));
    assert.strictEqual(voted.length, 1);

    const lonely = api.mergeSources([], api.parseIntroHater([
        { start: 745, end: 1033, label: 'Intro', votes: 0 }
    ]));
    assert.deepStrictEqual(lonely, []);
});

test('Один источник без подтверждения, второй пуст — не берём', () => {
    const merged = api.mergeSources(
        api.parseTheIntroDb({ intro: [{ start_ms: 446150, end_ms: 545184, submission_count: 22, confidence: 0.08 }] }),
        []
    );

    assert.deepStrictEqual(merged, []);
});

test('Сегмент короче 5 секунд не предлагается', () => {
    const merged = api.mergeSources(
        [
            { type: 'intro', start: 0, end: 3, submissions: 9, confidence: 0.99 },
            { type: 'credits', start: 2400, end: null, submissions: 9, confidence: 0.99 }
        ],
        []
    );

    assert.deepStrictEqual(merged, [{ type: 'credits', start: 2400, end: null, source: 'theintrodb' }]);
});

test('Битые числа и форма ответа отбрасываются', () => {
    const list = api.parseTheIntroDb({
        intro: [
            { start_ms: -5000, end_ms: 10000 },
            { start_ms: '12junk', end_ms: 20000 },
            { start_ms: 1000, end_ms: 'Infinity' },
            { start_ms: 1000, end_ms: 4000 }
        ],
        recap: 'нет'
    });

    assert.deepStrictEqual(list.map((s) => [s.start, s.end]), [[1, 4]]);
    assert.deepStrictEqual(api.parseTheIntroDb('мусор'), []);
    assert.deepStrictEqual(api.parseIntroHater([{ start: -1, end: 10, label: 'Intro' }]), []);
    assert.deepStrictEqual(api.parseIntroHater([{ start: 0, end: 'Infinity', label: 'Intro' }]), []);
});

test('findSegment: границы и открытый конец', () => {
    const list = [{ type: 'intro', start: 100, end: 200 }, { type: 'credits', start: 2400, end: null }];

    assert.strictEqual(api.findSegment(list, 99), null);
    assert.strictEqual(api.findSegment(list, 100).type, 'intro');
    assert.strictEqual(api.findSegment(list, 199).type, 'intro');
    assert.strictEqual(api.findSegment(list, 200), null);
    assert.strictEqual(api.findSegment(list, 9999).type, 'credits');
});

let failed = 0;

for (const t of tests) {
    try {
        t.fn();
        console.log('ok   ' + t.name);
    }
    catch (e) {
        failed++;
        console.log('FAIL ' + t.name);
        console.log('     ' + e.message);
    }
}

if (failed) {
    console.log(failed + ' из ' + tests.length + ' провалено');
    process.exit(1);
}

console.log(tests.length + ' проверок пройдено');
