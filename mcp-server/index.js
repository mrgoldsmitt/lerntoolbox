#!/usr/bin/env node
// mcp-server/index.js
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
    CallToolRequestSchema,
    ListToolsRequestSchema
} from '@modelcontextprotocol/sdk/types.js';

import { LerntoolboxClient } from './api-client.js';
import {
    parseKanbanXML,
    generateKanbanXML,
    addCard,
    moveCard,
    editCard,
    deleteCard,
    getBoardSummary
} from './kanban-parser.js';
import {
    FASTBUZZ_CATEGORIES,
    normalizeQuestionInput,
    buildQuizPayload,
    resolveQuestionIndex,
    formatQuizSummary,
    formatQuizDetail
} from './fastbuzz-helper.js';

const client = new LerntoolboxClient({
    baseUrl: process.env.LERNDTOOLBOX_URL || 'https://lerntoolbox.mrgoldsmitt.work',
    token: process.env.LERNDTOOLBOX_API_TOKEN
});

const server = new Server(
    {
        name: 'lerntoolbox',
        version: '1.1.0'
    },
    {
        capabilities: {
            tools: {}
        }
    }
);

// Define tools
server.setRequestHandler(ListToolsRequestSchema, async () => {
    return {
        tools: [
            {
                name: 'kanban_list_boards',
                description: 'Listet alle vorhandenen Kanban-Boards des Benutzers in der Lerntoolbox auf.',
                inputSchema: {
                    type: 'object',
                    properties: {
                        filter: {
                            type: 'string',
                            description: 'Optionaler Suchfilter für den Board-Namen'
                        }
                    }
                }
            },
            {
                name: 'kanban_get_board',
                description: 'Lädt ein Kanban-Board und listet alle Spalten sowie die darin enthaltenen Aufgaben/Karten mit IDs und Details auf.',
                inputSchema: {
                    type: 'object',
                    properties: {
                        board: {
                            type: 'string',
                            description: 'Name oder ID des Kanban-Boards'
                        }
                    },
                    required: ['board']
                }
            },
            {
                name: 'kanban_create_board',
                description: 'Erstellt ein neues Kanban-Board in der Lerntoolbox.',
                inputSchema: {
                    type: 'object',
                    properties: {
                        name: {
                            type: 'string',
                            description: 'Name des neuen Boards'
                        },
                        columns: {
                            type: 'array',
                            items: { type: 'string' },
                            description: 'Optionale Liste von Spaltentiteln (Standard: ["Aufgaben", "In Bearbeitung", "Erledigt"])'
                        }
                    },
                    required: ['name']
                }
            },
            {
                name: 'kanban_add_card',
                description: 'Fügt eine neue Aufgabe/Karte zu einem Kanban-Board hinzu.',
                inputSchema: {
                    type: 'object',
                    properties: {
                        board: {
                            type: 'string',
                            description: 'Name oder ID des Kanban-Boards'
                        },
                        text: {
                            type: 'string',
                            description: 'Inhalt/Beschreibung der Aufgabe'
                        },
                        column: {
                            type: 'string',
                            description: 'Zielspalte, z. B. "Aufgaben", "In Bearbeitung" oder "Erledigt" (Standard: "Aufgaben")'
                        },
                        color: {
                            type: 'string',
                            description: 'Optionale Hintergrundfarbe (z. B. "#ffecb3" oder Hexcode)'
                        },
                        position: {
                            type: 'string',
                            enum: ['top', 'bottom'],
                            description: 'Position in der Spalte (Standard: "top")'
                        }
                    },
                    required: ['board', 'text']
                }
            },
            {
                name: 'kanban_move_card',
                description: 'Verschiebt eine Aufgabe in eine andere Spalte (z. B. auf "Erledigt", "In Bearbeitung" oder "Aufgaben").',
                inputSchema: {
                    type: 'object',
                    properties: {
                        board: {
                            type: 'string',
                            description: 'Name oder ID des Kanban-Boards'
                        },
                        card: {
                            description: 'Karten-ID (Zahl) oder Text/Teiltext der Aufgabe',
                            type: ['string', 'number']
                        },
                        target_column: {
                            type: 'string',
                            description: 'Zielspalte (z. B. "Erledigt", "In Bearbeitung", "Aufgaben")'
                        },
                        position: {
                            type: 'string',
                            enum: ['top', 'bottom'],
                            description: 'Position in der Zielspalte (Standard: "top")'
                        }
                    },
                    required: ['board', 'card', 'target_column']
                }
            },
            {
                name: 'kanban_edit_card',
                description: 'Bearbeitet den Text oder die Farbe einer vorhandenen Aufgabe/Karte.',
                inputSchema: {
                    type: 'object',
                    properties: {
                        board: {
                            type: 'string',
                            description: 'Name oder ID des Kanban-Boards'
                        },
                        card: {
                            description: 'Karten-ID (Zahl) oder Text/Teiltext der Aufgabe',
                            type: ['string', 'number']
                        },
                        text: {
                            type: 'string',
                            description: 'Neuer Text für die Aufgabe'
                        },
                        color: {
                            type: 'string',
                            description: 'Neue Farbe für die Aufgabe'
                        }
                    },
                    required: ['board', 'card']
                }
            },
            {
                name: 'kanban_delete_card',
                description: 'Löscht eine Aufgabe/Karte von einem Kanban-Board.',
                inputSchema: {
                    type: 'object',
                    properties: {
                        board: {
                            type: 'string',
                            description: 'Name oder ID des Kanban-Boards'
                        },
                        card: {
                            description: 'Karten-ID (Zahl) oder Text/Teiltext der Aufgabe',
                            type: ['string', 'number']
                        }
                    },
                    required: ['board', 'card']
                }
            },
            {
                name: 'kanban_delete_board',
                description: 'Löscht ein gesamtes Kanban-Board aus der Lerntoolbox (erfordert Sicherheitsbestätigung confirm=true).',
                inputSchema: {
                    type: 'object',
                    properties: {
                        board: {
                            type: 'string',
                            description: 'Name oder ID des Kanban-Boards'
                        },
                        confirm: {
                            type: 'boolean',
                            description: 'Muss explizit true sein, um versehentliches Löschen zu verhindern'
                        }
                    },
                    required: ['board', 'confirm']
                }
            },
            // --- Fastbuzz Tools ---
            {
                name: 'fastbuzz_list_quizzes',
                description: 'Listet alle eigenen Fastbuzz-Quizze des angemeldeten Benutzers in der Lerntoolbox auf (inkl. Sichtbarkeit Privat/Öffentlich, Kategorie und Fragenanzahl).',
                inputSchema: {
                    type: 'object',
                    properties: {
                        filter: {
                            type: 'string',
                            description: 'Optionaler Suchfilter für Titel, Beschreibung oder Tags'
                        },
                        category: {
                            type: 'string',
                            description: 'Optionaler Filter nach Kategorie'
                        }
                    }
                }
            },
            {
                name: 'fastbuzz_get_quiz',
                description: 'Lädt ein eigenes (oder öffentliches) Fastbuzz-Quiz mit allen Fragen, Antwortoptionen, Lösungen und Einstellungen.',
                inputSchema: {
                    type: 'object',
                    properties: {
                        quiz: {
                            type: 'string',
                            description: 'Titel oder ID des Fastbuzz-Quiz'
                        }
                    },
                    required: ['quiz']
                }
            },
            {
                name: 'fastbuzz_create_quiz',
                description: 'Erstellt ein komplettes neues Fastbuzz-Quiz im Konto des Benutzers (z. B. aus einem Thema, Unterrichtsentwurf oder Text). Unterstützt Einzelwahl (single), Mehrfachauswahl (multi), Wahr/Falsch (truefalse) und Umfrage (poll).',
                inputSchema: {
                    type: 'object',
                    properties: {
                        title: {
                            type: 'string',
                            description: 'Titel des Fastbuzz (max. 120 Zeichen)'
                        },
                        description: {
                            type: 'string',
                            description: 'Kurze Beschreibung (optional, max. 500 Zeichen)'
                        },
                        category: {
                            type: 'string',
                            enum: FASTBUZZ_CATEGORIES,
                            description: 'Kategorie (Standard: "Allgemeinwissen")'
                        },
                        tags: {
                            type: 'array',
                            items: { type: 'string' },
                            description: 'Optionale Schlagwörter (max. 8)'
                        },
                        is_public: {
                            type: 'boolean',
                            description: 'true = öffentlich im Katalog sichtbar, false = privat (Standard: false)'
                        },
                        author_name: {
                            type: 'string',
                            description: 'Optionaler Anzeigename im öffentlichen Katalog (Standard: "Community")'
                        },
                        questions: {
                            type: 'array',
                            description: 'Liste der Fragen (1 bis 100)',
                            items: {
                                type: 'object',
                                properties: {
                                    type: {
                                        type: 'string',
                                        enum: ['single', 'multi', 'truefalse', 'poll'],
                                        description: 'Fragetyp (Standard: "single")'
                                    },
                                    text: {
                                        type: 'string',
                                        description: 'Fragetext (max. 400 Zeichen)'
                                    },
                                    time_limit: {
                                        type: 'number',
                                        description: 'Zeitlimit in Sekunden (5–180, Standard: 20)'
                                    },
                                    points: {
                                        type: 'string',
                                        enum: ['standard', 'double', 'none'],
                                        description: 'Punktemodus (Standard: "standard", bei poll immer "none")'
                                    },
                                    explanation: {
                                        type: 'string',
                                        description: 'Optionale Erklärung nach Auflösung (max. 500 Zeichen)'
                                    },
                                    image: {
                                        type: 'string',
                                        description: 'Optionale HTTPS-Bild-URL'
                                    },
                                    correct_answer: {
                                        type: 'boolean',
                                        description: 'Nur bei type="truefalse" ohne options: true für Wahr, false für Falsch'
                                    },
                                    options: {
                                        type: 'array',
                                        description: '2 bis 4 Antwortmöglichkeiten',
                                        items: {
                                            type: 'object',
                                            properties: {
                                                text: { type: 'string' },
                                                is_correct: { type: 'boolean' }
                                            },
                                            required: ['text']
                                        }
                                    }
                                },
                                required: ['text']
                            }
                        }
                    },
                    required: ['title', 'questions']
                }
            },
            {
                name: 'fastbuzz_update_quiz',
                description: 'Aktualisiert Metadaten (Titel, Beschreibung, Kategorie, Tags, Sichtbarkeit) und/oder ersetzt alle Fragen eines vorhandenen Fastbuzz-Quiz.',
                inputSchema: {
                    type: 'object',
                    properties: {
                        quiz: {
                            type: 'string',
                            description: 'Titel oder ID des bestehenden Fastbuzz-Quiz'
                        },
                        title: { type: 'string' },
                        description: { type: 'string' },
                        category: { type: 'string', enum: FASTBUZZ_CATEGORIES },
                        tags: { type: 'array', items: { type: 'string' } },
                        is_public: { type: 'boolean' },
                        author_name: { type: 'string' },
                        questions: {
                            type: 'array',
                            description: 'Optional: vollständige neue Fragenliste',
                            items: { type: 'object' }
                        }
                    },
                    required: ['quiz']
                }
            },
            {
                name: 'fastbuzz_add_questions',
                description: 'Fügt eine oder mehrere neue Fragen zu einem bestehenden Fastbuzz-Quiz hinzu.',
                inputSchema: {
                    type: 'object',
                    properties: {
                        quiz: {
                            type: 'string',
                            description: 'Titel oder ID des Fastbuzz-Quiz'
                        },
                        questions: {
                            type: 'array',
                            description: 'Eine oder mehrere hinzuzufügende Fragen',
                            items: { type: 'object' }
                        },
                        position: {
                            type: 'number',
                            description: 'Optionale 1-basierte Zielposition (Standard: am Ende anhängen)'
                        }
                    },
                    required: ['quiz', 'questions']
                }
            },
            {
                name: 'fastbuzz_edit_question',
                description: 'Bearbeitet eine einzelne Frage innerhalb eines Fastbuzz-Quiz (Text, Typ, Zeitlimit, Punkte, Optionen oder Erklärung).',
                inputSchema: {
                    type: 'object',
                    properties: {
                        quiz: {
                            type: 'string',
                            description: 'Titel oder ID des Fastbuzz-Quiz'
                        },
                        question: {
                            type: ['number', 'string'],
                            description: '1-basierte Fragenummer (z. B. 2), Fragen-ID oder eindeutiger Textausschnitt'
                        },
                        text: { type: 'string' },
                        type: { type: 'string', enum: ['single', 'multi', 'truefalse', 'poll'] },
                        time_limit: { type: 'number' },
                        points: { type: 'string', enum: ['standard', 'double', 'none'] },
                        explanation: { type: 'string' },
                        image: { type: 'string' },
                        correct_answer: { type: 'boolean' },
                        options: { type: 'array', items: { type: 'object' } }
                    },
                    required: ['quiz', 'question']
                }
            },
            {
                name: 'fastbuzz_delete_question',
                description: 'Löscht eine einzelne Frage aus einem Fastbuzz-Quiz (sofern danach mindestens 1 Frage übrig bleibt).',
                inputSchema: {
                    type: 'object',
                    properties: {
                        quiz: {
                            type: 'string',
                            description: 'Titel oder ID des Fastbuzz-Quiz'
                        },
                        question: {
                            type: ['number', 'string'],
                            description: '1-basierte Fragenummer, Fragen-ID oder eindeutiger Textausschnitt'
                        }
                    },
                    required: ['quiz', 'question']
                }
            },
            {
                name: 'fastbuzz_set_visibility',
                description: 'Stellt ein eigenes Fastbuzz-Quiz auf öffentlich (im Katalog sichtbar) oder privat.',
                inputSchema: {
                    type: 'object',
                    properties: {
                        quiz: {
                            type: 'string',
                            description: 'Titel oder ID des Fastbuzz-Quiz'
                        },
                        is_public: {
                            type: 'boolean',
                            description: 'true = öffentlich, false = privat'
                        },
                        author_name: {
                            type: 'string',
                            description: 'Optionaler Anzeigename für den Katalog'
                        }
                    },
                    required: ['quiz', 'is_public']
                }
            },
            {
                name: 'fastbuzz_delete_quiz',
                description: 'Löscht ein eigenes Fastbuzz-Quiz dauerhaft (erfordert confirm=true).',
                inputSchema: {
                    type: 'object',
                    properties: {
                        quiz: {
                            type: 'string',
                            description: 'Titel oder ID des Fastbuzz-Quiz'
                        },
                        confirm: {
                            type: 'boolean',
                            description: 'Muss explizit true sein, um versehentliches Löschen zu verhindern'
                        }
                    },
                    required: ['quiz', 'confirm']
                }
            },
            {
                name: 'fastbuzz_search_catalog',
                description: 'Durchsucht den öffentlichen Fastbuzz-Katalog der Lerntoolbox nach Thema, Kategorie oder Sortierung.',
                inputSchema: {
                    type: 'object',
                    properties: {
                        q: {
                            type: 'string',
                            description: 'Suchbegriff für Titel, Beschreibung, Tags oder Autor'
                        },
                        category: {
                            type: 'string',
                            description: 'Kategorie-Filter (z. B. "Informatik" oder "Alle")'
                        },
                        sort: {
                            type: 'string',
                            enum: ['newest', 'popular', 'cloned'],
                            description: 'Sortierung (Standard: "newest")'
                        },
                        limit: {
                            type: 'number',
                            description: 'Maximale Anzahl Ergebnisse (1–60, Standard: 20)'
                        }
                    }
                }
            },
            {
                name: 'fastbuzz_clone_from_catalog',
                description: 'Kopiert ein öffentliches Fastbuzz-Quiz aus dem Katalog als private Kopie in das eigene Konto zum Weiterbearbeiten.',
                inputSchema: {
                    type: 'object',
                    properties: {
                        quiz_id: {
                            type: 'string',
                            description: 'ID des öffentlichen Fastbuzz-Quiz aus dem Katalog'
                        }
                    },
                    required: ['quiz_id']
                }
            }
        ]
    };
});

// Handle tool calls
server.setRequestHandler(CallToolRequestSchema, async request => {
    const { name, arguments: args } = request.params;

    try {
        switch (name) {
            case 'kanban_list_boards': {
                const projects = await client.listKanbanProjects();
                const filter = (args?.filter || '').toLowerCase();
                const filtered = filter
                    ? projects.filter(p => p.project_name.toLowerCase().includes(filter))
                    : projects;

                const result = filtered.map(p => ({
                    id: p.id,
                    name: p.project_name,
                    updated_at: p.updated_at
                }));

                return {
                    content: [
                        {
                            type: 'text',
                            text: JSON.stringify(result, null, 2)
                        }
                    ]
                };
            }

            case 'kanban_get_board': {
                const projectMeta = await client.resolveKanbanProject(args.board);
                const project = await client.getProject(projectMeta.id);

                let parsedData = {};
                try {
                    parsedData = JSON.parse(project.data_json);
                } catch (_) {}

                const state = parseKanbanXML(parsedData.xml || '');
                const summary = getBoardSummary(state);

                return {
                    content: [
                        {
                            type: 'text',
                            text: JSON.stringify({
                                id: projectMeta.id,
                                name: project.project_name,
                                updated_at: project.updated_at,
                                ...summary
                            }, null, 2)
                        }
                    ]
                };
            }

            case 'kanban_create_board': {
                const boardName = (args.name || '').trim();
                if (!boardName) throw new Error('Board-Name darf nicht leer sein.');

                const columnTitles = Array.isArray(args.columns) && args.columns.length > 0
                    ? args.columns
                    : ['Aufgaben', 'In Bearbeitung', 'Erledigt'];

                const state = {
                    columns: columnTitles.map((title, idx) => ({
                        id: `col${idx + 1}`,
                        title: title.trim(),
                        cardIds: []
                    })),
                    cards: {},
                    nextCardId: 1
                };

                const xml = generateKanbanXML(state);
                const dataJson = JSON.stringify({ xml });

                const res = await client.createProject(boardName, dataJson);
                return {
                    content: [
                        {
                            type: 'text',
                            text: `✅ Kanban-Board "${boardName}" erfolgreich erstellt (ID: ${res.id}).`
                        }
                    ]
                };
            }

            case 'kanban_add_card': {
                const projectMeta = await client.resolveKanbanProject(args.board);
                const project = await client.getProject(projectMeta.id);

                const parsedData = JSON.parse(project.data_json || '{"xml":""}');
                const state = parseKanbanXML(parsedData.xml || '');

                const added = addCard(state, {
                    text: args.text,
                    column: args.column,
                    color: args.color,
                    position: args.position || 'top'
                });

                const newXml = generateKanbanXML(state);
                await client.updateProject(projectMeta.id, {
                    data_json: JSON.stringify({ xml: newXml })
                });

                return {
                    content: [
                        {
                            type: 'text',
                            text: `✅ Aufgabe #${added.id} ("${added.text}") zum Board "${project.project_name}" in Spalte "${added.column}" hinzugefügt.`
                        }
                    ]
                };
            }

            case 'kanban_move_card': {
                const projectMeta = await client.resolveKanbanProject(args.board);
                const project = await client.getProject(projectMeta.id);

                const parsedData = JSON.parse(project.data_json || '{"xml":""}');
                const state = parseKanbanXML(parsedData.xml || '');

                const moved = moveCard(state, {
                    cardIdentifier: args.card,
                    targetColumn: args.target_column,
                    position: args.position || 'top'
                });

                const newXml = generateKanbanXML(state);
                await client.updateProject(projectMeta.id, {
                    data_json: JSON.stringify({ xml: newXml })
                });

                return {
                    content: [
                        {
                            type: 'text',
                            text: `✅ Aufgabe #${moved.card.id} ("${moved.card.text}") von "${moved.fromColumn}" nach "${moved.toColumn}" verschoben.`
                        }
                    ]
                };
            }

            case 'kanban_edit_card': {
                const projectMeta = await client.resolveKanbanProject(args.board);
                const project = await client.getProject(projectMeta.id);

                const parsedData = JSON.parse(project.data_json || '{"xml":""}');
                const state = parseKanbanXML(parsedData.xml || '');

                const edited = editCard(state, {
                    cardIdentifier: args.card,
                    text: args.text,
                    color: args.color
                });

                const newXml = generateKanbanXML(state);
                await client.updateProject(projectMeta.id, {
                    data_json: JSON.stringify({ xml: newXml })
                });

                return {
                    content: [
                        {
                            type: 'text',
                            text: `✅ Aufgabe #${edited.card.id} auf Board "${project.project_name}" aktualisiert:\n"${edited.card.text}"`
                        }
                    ]
                };
            }

            case 'kanban_delete_card': {
                const projectMeta = await client.resolveKanbanProject(args.board);
                const project = await client.getProject(projectMeta.id);

                const parsedData = JSON.parse(project.data_json || '{"xml":""}');
                const state = parseKanbanXML(parsedData.xml || '');

                const deleted = deleteCard(state, {
                    cardIdentifier: args.card
                });

                const newXml = generateKanbanXML(state);
                await client.updateProject(projectMeta.id, {
                    data_json: JSON.stringify({ xml: newXml })
                });

                return {
                    content: [
                        {
                            type: 'text',
                            text: `🗑️ Aufgabe #${deleted.deletedCard.id} ("${deleted.deletedCard.text}") wurde von Spalte "${deleted.fromColumn}" des Boards "${project.project_name}" gelöscht.`
                        }
                    ]
                };
            }

            case 'kanban_delete_board': {
                if (!args.confirm) {
                    throw new Error('Sicherheitsabbruch: confirm muss true sein, um das Board zu löschen.');
                }
                const projectMeta = await client.resolveKanbanProject(args.board);
                await client.deleteProject(projectMeta.id);

                return {
                    content: [
                        {
                            type: 'text',
                            text: `🗑️ Kanban-Board "${projectMeta.project_name}" (ID: ${projectMeta.id}) wurde dauerhaft gelöscht.`
                        }
                    ]
                };
            }

            // --- Fastbuzz Handlers ---
            case 'fastbuzz_list_quizzes': {
                const quizzes = await client.listFastbuzzQuizzes();
                const filter = (args?.filter || '').trim().toLowerCase();
                const category = (args?.category || '').trim().toLowerCase();

                const filtered = quizzes.filter(q => {
                    if (category && category !== 'alle' && (q.category || '').toLowerCase() !== category) {
                        return false;
                    }
                    if (!filter) return true;
                    const haystack = `${q.title} ${q.description || ''} ${(q.tags || []).join(' ')}`.toLowerCase();
                    return haystack.includes(filter);
                });

                return {
                    content: [
                        {
                            type: 'text',
                            text: JSON.stringify(filtered.map(formatQuizSummary), null, 2)
                        }
                    ]
                };
            }

            case 'fastbuzz_get_quiz': {
                const quizMeta = await client.resolveFastbuzzQuiz(args.quiz, { allowDirectIdFallback: true });
                const full = quizMeta.quizData ? quizMeta : await client.getFastbuzzQuiz(quizMeta.id);
                return {
                    content: [
                        {
                            type: 'text',
                            text: JSON.stringify(formatQuizDetail(full), null, 2)
                        }
                    ]
                };
            }

            case 'fastbuzz_create_quiz': {
                const payload = buildQuizPayload(args);
                const created = await client.createFastbuzzQuiz(payload);
                return {
                    content: [
                        {
                            type: 'text',
                            text: `✅ Fastbuzz "${created.title}" erfolgreich erstellt (ID: ${created.id}, Fragen: ${created.questionCount}, Sichtbarkeit: ${created.isPublic ? 'Öffentlich' : 'Privat'}).\n\n${JSON.stringify(formatQuizDetail(created), null, 2)}`
                        }
                    ]
                };
            }

            case 'fastbuzz_update_quiz': {
                const existing = await client.resolveFastbuzzQuiz(args.quiz);
                const full = existing.quizData ? existing : await client.getFastbuzzQuiz(existing.id);
                const payload = buildQuizPayload(args, full);
                const updated = await client.updateFastbuzzQuiz(existing.id, payload);
                return {
                    content: [
                        {
                            type: 'text',
                            text: `✅ Fastbuzz "${updated.title}" (ID: ${updated.id}) aktualisiert (${updated.questionCount} Fragen, Sichtbarkeit: ${updated.isPublic ? 'Öffentlich' : 'Privat'}).`
                        }
                    ]
                };
            }

            case 'fastbuzz_add_questions': {
                const existing = await client.resolveFastbuzzQuiz(args.quiz);
                const full = existing.quizData ? existing : await client.getFastbuzzQuiz(existing.id);
                const currentQuestions = (full.quizData?.questions || []).slice();
                const incoming = Array.isArray(args.questions) ? args.questions : [];
                if (incoming.length === 0) {
                    throw new Error('Bitte mindestens eine Frage in "questions" angeben.');
                }

                const normalizedIncoming = incoming.map((q, i) => normalizeQuestionInput(q, currentQuestions.length + i));
                if (typeof args.position === 'number' && args.position >= 1 && args.position <= currentQuestions.length + 1) {
                    currentQuestions.splice(args.position - 1, 0, ...normalizedIncoming);
                } else {
                    currentQuestions.push(...normalizedIncoming);
                }

                const payload = buildQuizPayload({ questions: currentQuestions }, full);
                const updated = await client.updateFastbuzzQuiz(existing.id, payload);
                return {
                    content: [
                        {
                            type: 'text',
                            text: `✅ ${normalizedIncoming.length} Frage(n) zu "${updated.title}" hinzugefügt (jetzt insgesamt ${updated.questionCount} Fragen).`
                        }
                    ]
                };
            }

            case 'fastbuzz_edit_question': {
                const existing = await client.resolveFastbuzzQuiz(args.quiz);
                const full = existing.quizData ? existing : await client.getFastbuzzQuiz(existing.id);
                const questions = (full.quizData?.questions || []).slice();
                const qIdx = resolveQuestionIndex(questions, args.question);
                const cur = questions[qIdx];

                const merged = {
                    ...cur,
                    ...(args.text !== undefined ? { text: args.text } : {}),
                    ...(args.type !== undefined ? { type: args.type } : {}),
                    ...(args.time_limit !== undefined ? { time_limit: args.time_limit } : {}),
                    ...(args.points !== undefined ? { points: args.points } : {}),
                    ...(args.explanation !== undefined ? { explanation: args.explanation } : {}),
                    ...(args.image !== undefined ? { image: args.image } : {}),
                    ...(args.correct_answer !== undefined ? { correct_answer: args.correct_answer } : {}),
                    ...(args.options !== undefined ? { options: args.options } : {})
                };
                if (args.type === 'truefalse' && args.options === undefined && args.correct_answer !== undefined) {
                    delete merged.options;
                }

                questions[qIdx] = normalizeQuestionInput(merged, qIdx);
                const payload = buildQuizPayload({ questions }, full);
                const updated = await client.updateFastbuzzQuiz(existing.id, payload);
                return {
                    content: [
                        {
                            type: 'text',
                            text: `✅ Frage ${qIdx + 1} in "${updated.title}" aktualisiert:\n${JSON.stringify(formatQuizDetail(updated).questions[qIdx], null, 2)}`
                        }
                    ]
                };
            }

            case 'fastbuzz_delete_question': {
                const existing = await client.resolveFastbuzzQuiz(args.quiz);
                const full = existing.quizData ? existing : await client.getFastbuzzQuiz(existing.id);
                const questions = (full.quizData?.questions || []).slice();
                if (questions.length <= 1) {
                    throw new Error('Die letzte verbleibende Frage kann nicht gelöscht werden. Ein Fastbuzz benötigt mindestens 1 Frage.');
                }
                const qIdx = resolveQuestionIndex(questions, args.question);
                const removed = questions.splice(qIdx, 1)[0];

                const payload = buildQuizPayload({ questions }, full);
                const updated = await client.updateFastbuzzQuiz(existing.id, payload);
                return {
                    content: [
                        {
                            type: 'text',
                            text: `🗑️ Frage ${qIdx + 1} ("${removed.text}") aus "${updated.title}" entfernt (${updated.questionCount} Fragen verbleibend).`
                        }
                    ]
                };
            }

            case 'fastbuzz_set_visibility': {
                const existing = await client.resolveFastbuzzQuiz(args.quiz);
                await client.setFastbuzzVisibility(existing.id, Boolean(args.is_public), args.author_name);
                return {
                    content: [
                        {
                            type: 'text',
                            text: `✅ Sichtbarkeit von "${existing.title}" auf ${args.is_public ? '🌐 Öffentlich (im Katalog)' : '🔒 Privat'} umgestellt.`
                        }
                    ]
                };
            }

            case 'fastbuzz_delete_quiz': {
                if (!args.confirm) {
                    throw new Error('Sicherheitsabbruch: confirm muss true sein, um das Fastbuzz zu löschen.');
                }
                const existing = await client.resolveFastbuzzQuiz(args.quiz);
                await client.deleteFastbuzzQuiz(existing.id);
                return {
                    content: [
                        {
                            type: 'text',
                            text: `🗑️ Fastbuzz "${existing.title}" (ID: ${existing.id}) wurde dauerhaft gelöscht.`
                        }
                    ]
                };
            }

            case 'fastbuzz_search_catalog': {
                const quizzes = await client.searchFastbuzzCatalog({
                    q: args?.q || '',
                    category: args?.category || '',
                    sort: args?.sort || 'newest',
                    limit: Math.max(1, Math.min(60, Number(args?.limit) || 20))
                });
                return {
                    content: [
                        {
                            type: 'text',
                            text: JSON.stringify(quizzes.map(formatQuizSummary), null, 2)
                        }
                    ]
                };
            }

            case 'fastbuzz_clone_from_catalog': {
                const cloned = await client.cloneFastbuzzQuiz(args.quiz_id);
                return {
                    content: [
                        {
                            type: 'text',
                            text: `✅ Öffentliches Fastbuzz als private Kopie "${cloned.title}" (ID: ${cloned.id}) in dein Konto übernommen.\n\n${JSON.stringify(formatQuizSummary(cloned), null, 2)}`
                        }
                    ]
                };
            }

            default:
                throw new Error(`Unbekanntes Tool: ${name}`);
        }
    } catch (err) {
        return {
            isError: true,
            content: [
                {
                    type: 'text',
                    text: `Fehler: ${err.message}`
                }
            ]
        };
    }
});

async function main() {
    const transport = new StdioServerTransport();
    await server.connect(transport);
    console.error('Lerntoolbox MCP Server (Kanban & Fastbuzz) gestartet und verbunden.');
}

main().catch(err => {
    console.error('Fataler Fehler im MCP Server:', err);
    process.exit(1);
});
