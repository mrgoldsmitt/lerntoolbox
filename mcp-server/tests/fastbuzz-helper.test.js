// mcp-server/tests/fastbuzz-helper.test.js
import test from 'node:test';
import assert from 'node:assert';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    normalizeQuestionInput,
    buildQuizPayload,
    resolveQuestionIndex,
    formatQuizSummary,
    formatQuizDetail
} from '../fastbuzz-helper.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER_ENTRY = path.resolve(__dirname, '..', 'index.js');

test('normalizeQuestionInput handles single, multi, truefalse (with correct_answer), and poll', () => {
    const qSingle = normalizeQuestionInput({
        text: 'Hauptstadt von Frankreich?',
        time_limit: 15,
        options: [
            { text: 'Lyon', is_correct: false },
            { text: 'Paris', is_correct: true }
        ],
        explanation: 'Paris liegt an der Seine.'
    }, 0);
    assert.strictEqual(qSingle.type, 'single');
    assert.strictEqual(qSingle.timeLimit, 15);
    assert.strictEqual(qSingle.options[1].isCorrect, true);

    const qTf = normalizeQuestionInput({
        type: 'truefalse',
        text: 'Die Erde ist rund.',
        correct_answer: true
    }, 1);
    assert.strictEqual(qTf.options.length, 2);
    assert.deepStrictEqual(qTf.options, [
        { text: 'Wahr', isCorrect: true },
        { text: 'Falsch', isCorrect: false }
    ]);

    const qPoll = normalizeQuestionInput({
        type: 'poll',
        text: 'Lieblingsfarbe?',
        points: 'double',
        options: [
            { text: 'Blau', is_correct: true },
            { text: 'Grün', is_correct: false }
        ]
    }, 2);
    assert.strictEqual(qPoll.points, 'none');
    assert.strictEqual(qPoll.options[0].isCorrect, false);

    assert.throws(() => normalizeQuestionInput({
        text: 'Keine richtige Antwort',
        options: [{ text: 'A', is_correct: false }, { text: 'B', is_correct: false }]
    }, 0), /Mindestens eine Antwort/);
});

test('buildQuizPayload merges existing metadata and validates questions', () => {
    const existing = {
        id: '123',
        title: 'Alt',
        description: 'Beschreibung',
        category: 'Informatik',
        tags: ['JS'],
        authorName: 'Max',
        isPublic: true,
        quizData: {
            questions: [
                {
                    id: 'q_1',
                    type: 'single',
                    text: 'Alte Frage',
                    timeLimit: 20,
                    points: 'standard',
                    options: [{ text: 'Ja', isCorrect: true }, { text: 'Nein', isCorrect: false }]
                }
            ]
        }
    };

    const updated = buildQuizPayload({ title: 'Neu' }, existing);
    assert.strictEqual(updated.title, 'Neu');
    assert.strictEqual(updated.category, 'Informatik');
    assert.strictEqual(updated.isPublic, true);
    assert.strictEqual(updated.questions.length, 1);
});

test('resolveQuestionIndex resolves 1-based number, ID, and unique text substring', () => {
    const questions = [
        { id: 'q_1', text: 'Was ist HTML?' },
        { id: 'q_2', text: 'Was ist CSS?' },
        { id: 'q_3', text: 'Wofür steht SQL?' }
    ];
    assert.strictEqual(resolveQuestionIndex(questions, 2), 1);
    assert.strictEqual(resolveQuestionIndex(questions, 'q_3'), 2);
    assert.strictEqual(resolveQuestionIndex(questions, 'SQL'), 2);
    assert.throws(() => resolveQuestionIndex(questions, 'Was ist'), /mehrdeutig/);
    assert.throws(() => resolveQuestionIndex(questions, 99), /ungültig/);
});

test('formatQuizSummary & formatQuizDetail format fields cleanly', () => {
    const raw = {
        id: 'fb-1',
        title: 'Test',
        category: 'Mathematik',
        tags: ['Algebra'],
        isPublic: false,
        authorName: 'Ich',
        questionCount: 1,
        quizData: {
            questions: [
                {
                    id: 'q_1',
                    type: 'single',
                    text: '1+1?',
                    timeLimit: 10,
                    points: 'standard',
                    options: [{ text: '2', isCorrect: true }, { text: '3', isCorrect: false }]
                }
            ]
        }
    };
    assert.strictEqual(formatQuizSummary(raw).question_count, 1);
    assert.strictEqual(formatQuizDetail(raw).questions[0].options[0].is_correct, true);
});

test('MCP stdio handshake lists all 19 tools (8 Kanban + 11 Fastbuzz)', async () => {
    const child = spawn(process.execPath, [SERVER_ENTRY], {
        env: { ...process.env, LERNDTOOLBOX_API_TOKEN: 'dummy_test_token' },
        stdio: ['pipe', 'pipe', 'pipe']
    });

    let stdoutBuf = '';
    const responses = new Map();

    child.stdout.on('data', (chunk) => {
        stdoutBuf += chunk.toString('utf8');
        const lines = stdoutBuf.split('\n');
        stdoutBuf = lines.pop() || '';
        for (const line of lines) {
            if (!line.trim()) continue;
            const parsed = JSON.parse(line);
            if (parsed.id !== undefined) {
                responses.set(parsed.id, parsed);
            }
        }
    });

    const waitForId = (id, timeoutMs = 5000) => new Promise((resolve, reject) => {
        const start = Date.now();
        const timer = setInterval(() => {
            if (responses.has(id)) {
                clearInterval(timer);
                resolve(responses.get(id));
            } else if (Date.now() - start > timeoutMs) {
                clearInterval(timer);
                reject(new Error(`Timeout waiting for MCP response id=${id}`));
            }
        }, 25);
    });

    try {
        child.stdin.write(JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'initialize',
            params: {
                protocolVersion: '2024-11-05',
                capabilities: {},
                clientInfo: { name: 'test-client', version: '1.0.0' }
            }
        }) + '\n');

        const initResp = await waitForId(1);
        assert.ok(initResp.result?.serverInfo);

        child.stdin.write(JSON.stringify({
            jsonrpc: '2.0',
            method: 'notifications/initialized'
        }) + '\n');

        child.stdin.write(JSON.stringify({
            jsonrpc: '2.0',
            id: 2,
            method: 'tools/list',
            params: {}
        }) + '\n');

        const listResp = await waitForId(2);
        const toolNames = (listResp.result?.tools || []).map(t => t.name);
        assert.strictEqual(toolNames.length, 19);
        assert.ok(toolNames.includes('kanban_list_boards'));
        assert.ok(toolNames.includes('fastbuzz_create_quiz'));
        assert.ok(toolNames.includes('fastbuzz_search_catalog'));
        assert.ok(toolNames.includes('fastbuzz_clone_from_catalog'));
    } finally {
        child.kill();
    }
});
