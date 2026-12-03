// mcp-server/fastbuzz-helper.js

export const FASTBUZZ_CATEGORIES = [
    'Allgemeinwissen',
    'Informatik',
    'Mathematik',
    'Deutsch',
    'Englisch',
    'Naturwissenschaften',
    'Geschichte & Politik',
    'Wirtschaft',
    'Musik & Kunst',
    'Sport',
    'Sonstiges'
];

export const VALID_TYPES = ['single', 'multi', 'truefalse', 'poll'];
export const VALID_POINTS = ['standard', 'double', 'none'];

export function normalizeQuestionInput(raw, index = 0) {
    if (!raw || typeof raw !== 'object') {
        throw new Error(`Frage ${index + 1}: Ungültiges Frage-Objekt.`);
    }

    const type = VALID_TYPES.includes(raw.type) ? raw.type : 'single';
    const text = String(raw.text ?? '').trim().slice(0, 400);
    if (!text) {
        throw new Error(`Frage ${index + 1}: Fragetext (text) darf nicht leer sein.`);
    }

    const rawTime = raw.time_limit ?? raw.timeLimit ?? 20;
    const timeLimit = Math.max(5, Math.min(180, Number(rawTime) || 20));

    const rawPoints = raw.points ?? (type === 'poll' ? 'none' : 'standard');
    const points = type === 'poll'
        ? 'none'
        : (VALID_POINTS.includes(rawPoints) ? rawPoints : 'standard');

    const explanation = String(raw.explanation ?? '').trim().slice(0, 500);
    const image = typeof raw.image === 'string' ? raw.image.trim() : '';

    let options;
    if (type === 'truefalse' && (!Array.isArray(raw.options) || raw.options.length === 0)) {
        const isTrue = raw.correct_answer !== undefined
            ? Boolean(raw.correct_answer)
            : (raw.correctAnswer !== undefined ? Boolean(raw.correctAnswer) : true);
        options = [
            { text: 'Wahr', isCorrect: isTrue },
            { text: 'Falsch', isCorrect: !isTrue }
        ];
    } else {
        const rawOpts = Array.isArray(raw.options) ? raw.options.slice(0, 4) : [];
        if (rawOpts.length < 2) {
            throw new Error(`Frage ${index + 1}: Mindestens 2 Antwortmöglichkeiten (options) erforderlich.`);
        }
        options = rawOpts.map((opt, optIdx) => {
            if (typeof opt === 'string') {
                return { text: opt.trim().slice(0, 160), isCorrect: false };
            }
            const optText = String(opt?.text ?? '').trim().slice(0, 160);
            if (!optText) {
                throw new Error(`Frage ${index + 1}, Option ${optIdx + 1}: Antworttext darf nicht leer sein.`);
            }
            const isCorrect = type === 'poll'
                ? false
                : Boolean(opt?.is_correct ?? opt?.isCorrect);
            return { text: optText, isCorrect };
        });

        if (type !== 'poll' && !options.some(o => o.isCorrect)) {
            throw new Error(`Frage ${index + 1}: Mindestens eine Antwort muss als richtig (is_correct: true) markiert sein.`);
        }
    }

    return {
        id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim().slice(0, 64) : `q_${index + 1}`,
        type,
        text,
        image,
        timeLimit,
        points,
        explanation,
        options
    };
}

export function buildQuizPayload(args, existingQuiz = null) {
    const baseData = existingQuiz?.quizData || {};
    const title = String(
        args.title !== undefined ? args.title : (existingQuiz?.title ?? '')
    ).trim().slice(0, 120);

    if (!title) {
        throw new Error('Der Quiz-Titel (title) darf nicht leer sein.');
    }

    const description = String(
        args.description !== undefined ? args.description : (existingQuiz?.description ?? baseData.description ?? '')
    ).trim().slice(0, 500);

    const category = String(
        args.category !== undefined ? args.category : (existingQuiz?.category ?? baseData.category ?? 'Allgemeinwissen')
    ).trim().slice(0, 60) || 'Allgemeinwissen';

    const rawTags = args.tags !== undefined ? args.tags : (existingQuiz?.tags ?? baseData.tags ?? []);
    const tags = Array.isArray(rawTags)
        ? [...new Set(rawTags.map(t => String(t).trim().slice(0, 24)).filter(Boolean))].slice(0, 8)
        : [];

    const isPublic = args.is_public !== undefined
        ? Boolean(args.is_public)
        : (args.isPublic !== undefined ? Boolean(args.isPublic) : Boolean(existingQuiz?.isPublic));

    const authorName = String(
        args.author_name !== undefined
            ? args.author_name
            : (args.authorName !== undefined ? args.authorName : (existingQuiz?.authorName ?? baseData.authorName ?? 'Community'))
    ).trim().slice(0, 40) || 'Community';

    const sourceQuestions = args.questions !== undefined
        ? args.questions
        : (baseData.questions || existingQuiz?.questions || []);

    if (!Array.isArray(sourceQuestions) || sourceQuestions.length === 0) {
        throw new Error('Ein Fastbuzz benötigt mindestens eine Frage (questions).');
    }
    if (sourceQuestions.length > 100) {
        throw new Error('Maximal 100 Fragen pro Fastbuzz erlaubt.');
    }

    const questions = sourceQuestions.map((q, idx) => normalizeQuestionInput(q, idx));

    return {
        title,
        description,
        category,
        tags,
        authorName,
        isPublic,
        questions
    };
}

export function resolveQuestionIndex(questions, identifier) {
    if (!Array.isArray(questions) || questions.length === 0) {
        throw new Error('Dieses Fastbuzz enthält keine Fragen.');
    }
    if (identifier === undefined || identifier === null || identifier === '') {
        throw new Error('Bitte gib eine Fragenummer (1-basiert), Fragen-ID oder einen Textausschnitt an.');
    }

    // 1. 1-based numeric index
    const num = typeof identifier === 'number'
        ? identifier
        : (/^\d+$/.test(String(identifier).trim()) ? Number(String(identifier).trim()) : NaN);

    if (Number.isInteger(num)) {
        if (num >= 1 && num <= questions.length) {
            return num - 1;
        }
        throw new Error(`Fragenummer ${num} ist ungültig (gültig: 1 bis ${questions.length}).`);
    }

    const query = String(identifier).trim();
    // 2. Exact ID match
    const byId = questions.findIndex(q => q.id === query);
    if (byId >= 0) return byId;

    // 3. Substring match on question text
    const lower = query.toLowerCase();
    const matches = [];
    questions.forEach((q, idx) => {
        if ((q.text || '').toLowerCase().includes(lower)) {
            matches.push(idx);
        }
    });

    if (matches.length === 1) return matches[0];
    if (matches.length > 1) {
        throw new Error(`Frage "${query}" ist mehrdeutig (${matches.length} Treffer). Bitte Fragenummer (1..${questions.length}) angeben.`);
    }
    throw new Error(`Keine Frage passend zu "${query}" gefunden.`);
}

export function formatQuizSummary(quiz) {
    return {
        id: quiz.id,
        title: quiz.title,
        description: quiz.description || '',
        category: quiz.category || 'Allgemeinwissen',
        tags: Array.isArray(quiz.tags) ? quiz.tags : [],
        is_public: Boolean(quiz.isPublic),
        author_name: quiz.authorName || 'Community',
        question_count: Number(quiz.questionCount ?? quiz.quizData?.questions?.length ?? 0),
        play_count: Number(quiz.playCount || 0),
        clone_count: Number(quiz.cloneCount || 0),
        updated_at: quiz.updatedAt
    };
}

export function formatQuizDetail(quiz) {
    const questions = quiz.quizData?.questions || quiz.questions || [];
    return {
        ...formatQuizSummary(quiz),
        is_owner: Boolean(quiz.isOwner),
        created_at: quiz.createdAt,
        questions: questions.map((q, idx) => ({
            number: idx + 1,
            id: q.id,
            type: q.type,
            text: q.text,
            time_limit: q.timeLimit,
            points: q.points,
            explanation: q.explanation || '',
            image: q.image || '',
            options: (q.options || []).map((o, oIdx) => ({
                index: oIdx + 1,
                text: o.text,
                is_correct: Boolean(o.isCorrect)
            }))
        }))
    };
}
