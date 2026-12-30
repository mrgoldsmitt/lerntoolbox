CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    birth_date TEXT,
    email_verified INTEGER NOT NULL DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS email_verifications (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    token_hash TEXT NOT NULL,
    expires_at DATETIME NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_email_verifications_hash ON email_verifications(token_hash);
CREATE INDEX IF NOT EXISTS idx_email_verifications_user ON email_verifications(user_id);

CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    expires_at DATETIME NOT NULL,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    tool_name TEXT NOT NULL,
    project_name TEXT NOT NULL,
    data_json TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_projects_user ON projects(user_id);

CREATE TABLE IF NOT EXISTS api_tokens (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    name TEXT NOT NULL,
    token_hash TEXT NOT NULL,
    scopes TEXT DEFAULT 'kanban:read,kanban:write,fastbuzz:read,fastbuzz:write',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    expires_at DATETIME,
    last_used_at DATETIME,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_api_tokens_hash ON api_tokens(token_hash);
CREATE INDEX IF NOT EXISTS idx_api_tokens_user ON api_tokens(user_id);

CREATE TABLE IF NOT EXISTS fastbuzz_quizzes (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT DEFAULT '',
    category TEXT DEFAULT 'Allgemeinwissen',
    tags TEXT DEFAULT '[]',
    author_name TEXT DEFAULT 'Community',
    is_public INTEGER DEFAULT 0,
    question_count INTEGER DEFAULT 0,
    play_count INTEGER DEFAULT 0,
    clone_count INTEGER DEFAULT 0,
    forked_from_id TEXT,
    quiz_json TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_fastbuzz_user ON fastbuzz_quizzes(user_id);
CREATE INDEX IF NOT EXISTS idx_fastbuzz_public ON fastbuzz_quizzes(is_public, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_fastbuzz_category ON fastbuzz_quizzes(is_public, category);

CREATE TABLE IF NOT EXISTS short_links (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    slug TEXT UNIQUE NOT NULL,
    target_url TEXT NOT NULL,
    title TEXT DEFAULT '',
    is_active INTEGER NOT NULL DEFAULT 1,
    click_count INTEGER NOT NULL DEFAULT 0,
    last_clicked_at DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_short_links_user ON short_links(user_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_short_links_slug_lower ON short_links(LOWER(slug));

CREATE TABLE IF NOT EXISTS user_e2ee_keys (
    user_id TEXT PRIMARY KEY,
    salt TEXT NOT NULL,
    wrapped_key TEXT NOT NULL,
    recovery_wrapped_key TEXT,
    version INTEGER NOT NULL DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS assignment_lists (
    id TEXT PRIMARY KEY,
    owner_user_id TEXT NOT NULL,
    share_token TEXT UNIQUE NOT NULL,
    owner_wrapped_key TEXT NOT NULL,
    encrypted_payload TEXT NOT NULL,
    item_limits_json TEXT NOT NULL DEFAULT '{}',
    access_mode TEXT NOT NULL DEFAULT 'authenticated',
    public_visibility TEXT NOT NULL DEFAULT 'first_name',
    max_per_person INTEGER NOT NULL DEFAULT 0,
    allow_self_unassign INTEGER NOT NULL DEFAULT 1,
    locked INTEGER NOT NULL DEFAULT 0,
    due_date TEXT,
    is_active INTEGER NOT NULL DEFAULT 1,
    restrict_to_emails INTEGER NOT NULL DEFAULT 0,
    allowed_email_hashes_json TEXT NOT NULL DEFAULT '[]',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(owner_user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_assignment_lists_owner ON assignment_lists(owner_user_id, updated_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_assignment_lists_share_token ON assignment_lists(share_token);

CREATE TABLE IF NOT EXISTS assignment_entries (
    id TEXT PRIMARY KEY,
    list_id TEXT NOT NULL,
    item_id TEXT NOT NULL,
    actor_key TEXT NOT NULL,
    user_id TEXT,
    encrypted_entry TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(list_id, item_id, actor_key),
    FOREIGN KEY(list_id) REFERENCES assignment_lists(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_assignment_entries_list ON assignment_entries(list_id, item_id);
CREATE INDEX IF NOT EXISTS idx_assignment_entries_actor ON assignment_entries(list_id, actor_key);




