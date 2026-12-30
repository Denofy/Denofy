import type { Kind } from "./dialect.ts";

/**
 * Each migration runs exactly once, in this order.
 * Never change existing entries, always append. How tables are written here is explained in dialect.ts.
 * Forums from the time of SQLite went through import/old-migrations.ts first, see import/sqlite.ts.
 */
export type Migration = string | Record<Kind, string>;
export const migrations: Migration[] = [
  /* 1: everything up to version 0.9 */ `
  -- What extensions did to get their own tables, so that a backup can be restored without them
  CREATE TABLE extension_steps (id ID, extension VARCHAR(100) NOT NULL, code TEXT NOT NULL);
  CREATE TABLE groups (
    id ID, name TEXT NOT NULL, is_staff INTEGER NOT NULL DEFAULT 0, is_admin INTEGER NOT NULL DEFAULT 0, builtin INTEGER NOT NULL DEFAULT 0,
    file_mb INTEGER NOT NULL DEFAULT 8, quota_mb INTEGER NOT NULL DEFAULT 200, description TEXT NOT NULL DEFAULT '',
    joining VARCHAR(20) NOT NULL DEFAULT 'closed', need_posts INTEGER NOT NULL DEFAULT 0, need_days INTEGER NOT NULL DEFAULT 0,
    need_reactions INTEGER NOT NULL DEFAULT 0, color INTEGER NOT NULL DEFAULT 0, areas TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE users (
    id ID, username VARCHAR(120) NOT NULL, username_key VARCHAR(120) NOT NULL UNIQUE, email VARCHAR(320) NOT NULL UNIQUE, pass_hash TEXT NOT NULL,
    group_id INTEGER NOT NULL DEFAULT 2 REFERENCES groups(id), title TEXT NOT NULL DEFAULT '', location TEXT NOT NULL DEFAULT '',
    bio TEXT NOT NULL DEFAULT '', theme TEXT NOT NULL DEFAULT 'auto', avatar_at INTEGER, created_at INTEGER NOT NULL, last_seen_at INTEGER NOT NULL,
    post_count INTEGER NOT NULL DEFAULT 0, read_all_id INTEGER NOT NULL DEFAULT 0, banned_at INTEGER, banned_until INTEGER,
    ban_reason TEXT NOT NULL DEFAULT '', deleted_at INTEGER, email_verified_at INTEGER, mail_mentions INTEGER NOT NULL DEFAULT 1,
    mail_replies INTEGER NOT NULL DEFAULT 1, mail_messages INTEGER NOT NULL DEFAULT 1, mail_token VARCHAR(100), totp_secret TEXT, totp_at INTEGER,
    totp_step INTEGER NOT NULL DEFAULT 0, ban_id INTEGER, rules_at INTEGER, trust_fixed INTEGER, held INTEGER NOT NULL DEFAULT 0,
    invited_by INTEGER REFERENCES users(id), welcomed INTEGER NOT NULL DEFAULT 0, font_size TEXT NOT NULL DEFAULT 'm', cover_at INTEGER,
    mail_topics INTEGER NOT NULL DEFAULT 1, mail_weekly INTEGER NOT NULL DEFAULT 0, weekly_at INTEGER NOT NULL DEFAULT 0,
    no_password INTEGER NOT NULL DEFAULT 0, language TEXT NOT NULL DEFAULT '', skin TEXT NOT NULL DEFAULT '', mail_solutions INTEGER NOT NULL DEFAULT 1,
    mail_reminders INTEGER NOT NULL DEFAULT 1, mail_groups INTEGER NOT NULL DEFAULT 1, mail_reactions INTEGER NOT NULL DEFAULT 0,
    mail_badges INTEGER NOT NULL DEFAULT 0, here_off TEXT NOT NULL DEFAULT '', push_off TEXT NOT NULL DEFAULT 'decision',
    see_profile TEXT NOT NULL DEFAULT 'all', see_online TEXT NOT NULL DEFAULT 'all', may_write TEXT NOT NULL DEFAULT 'members', news_at INTEGER
  );
  CREATE INDEX users_seen ON users(last_seen_at);
  CREATE UNIQUE INDEX users_mail_token ON users(mail_token);
  CREATE TABLE avatars (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, mime TEXT NOT NULL, data BLOB NOT NULL
  );
  CREATE TABLE sessions (
    id ID, token_hash VARCHAR(100) NOT NULL UNIQUE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL,
    device TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL DEFAULT 0, used_at INTEGER NOT NULL DEFAULT 0, admin_at INTEGER
  );
  CREATE INDEX sessions_user ON sessions(user_id);
  CREATE TABLE password_resets (
    token_hash VARCHAR(100) PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL
  );
  CREATE TABLE nodes (
    id ID, parent_id INTEGER REFERENCES nodes(id), type VARCHAR(20) NOT NULL CHECK (type IN ('category', 'forum')), title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '', position INTEGER NOT NULL DEFAULT 0, topic_count INTEGER NOT NULL DEFAULT 0,
    post_count INTEGER NOT NULL DEFAULT 0, last_topic_id INTEGER, hint TEXT NOT NULL DEFAULT '', questions TEXT NOT NULL DEFAULT '',
    voting INTEGER NOT NULL DEFAULT 0, icon TEXT NOT NULL DEFAULT '', kind VARCHAR(20) NOT NULL DEFAULT '', display TEXT NOT NULL DEFAULT '',
    menu INTEGER NOT NULL DEFAULT 0, private_topics INTEGER NOT NULL DEFAULT 0, answers INTEGER NOT NULL DEFAULT 0,
    support_id INTEGER REFERENCES nodes(id) ON DELETE SET NULL, inherit INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX nodes_support ON nodes(support_id) WHERE support_id IS NOT NULL;
  CREATE TABLE topics (
    id ID, forum_id INTEGER NOT NULL REFERENCES nodes(id), user_id INTEGER NOT NULL REFERENCES users(id), title TEXT NOT NULL,
    created_at INTEGER NOT NULL, pinned INTEGER NOT NULL DEFAULT 0, locked INTEGER NOT NULL DEFAULT 0, deleted_at INTEGER, first_post_id INTEGER,
    last_post_id INTEGER, last_post_at INTEGER NOT NULL, last_user_id INTEGER REFERENCES users(id), solution_id INTEGER,
    reply_count INTEGER NOT NULL DEFAULT 0, view_count INTEGER NOT NULL DEFAULT 0, pending INTEGER NOT NULL DEFAULT 0,
    slow_minutes INTEGER NOT NULL DEFAULT 0, merged_into INTEGER REFERENCES topics(id), vote_count INTEGER NOT NULL DEFAULT 0,
    summary TEXT NOT NULL DEFAULT '', comments_off INTEGER NOT NULL DEFAULT 0, support_topic_id INTEGER REFERENCES topics(id) ON DELETE SET NULL,
    deleted_by INTEGER REFERENCES users(id)
  );
  CREATE INDEX topics_forum ON topics(forum_id, pinned DESC, last_post_id DESC);
  CREATE INDEX topics_last ON topics(last_post_id DESC);
  CREATE INDEX topics_pending ON topics(id) WHERE pending = 1;
  CREATE INDEX topics_alone ON topics(created_at) WHERE reply_count = 0 AND locked = 0;
  CREATE INDEX topics_unread ON topics(forum_id, last_post_id DESC);
  CREATE INDEX topics_facts ON topics(forum_id, last_post_id DESC, deleted_at, merged_into, pinned, last_post_at, user_id, reply_count, vote_count, solution_id);
  CREATE INDEX topics_own ON topics(forum_id, user_id);
  CREATE INDEX topics_support ON topics(support_topic_id) WHERE support_topic_id IS NOT NULL;
  CREATE INDEX topics_bin ON topics(deleted_at) WHERE deleted_at IS NOT NULL;
  CREATE TABLE posts (
    id ID, topic_id INTEGER NOT NULL REFERENCES topics(id), user_id INTEGER NOT NULL REFERENCES users(id), body TEXT NOT NULL, html TEXT NOT NULL,
    created_at INTEGER NOT NULL, edited_at INTEGER, edited_by INTEGER REFERENCES users(id), deleted_at INTEGER, deleted_by INTEGER REFERENCES users(id),
    pending INTEGER NOT NULL DEFAULT 0, wiki INTEGER NOT NULL DEFAULT 0, vote_count INTEGER NOT NULL DEFAULT 0, official INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX posts_user ON posts(user_id, id);
  CREATE INDEX posts_pending ON posts(id) WHERE pending = 1;
  CREATE INDEX posts_light ON posts(id, topic_id, user_id, created_at, deleted_at);
  CREATE INDEX posts_topic ON posts(topic_id, id, deleted_at, user_id, pending);
  CREATE INDEX posts_created ON posts(created_at) WHERE deleted_at IS NULL;
  CREATE INDEX posts_bin ON posts(deleted_at) WHERE deleted_at IS NOT NULL;
  CREATE INDEX posts_official ON posts(topic_id) WHERE official = 1;
  CREATE TABLE revisions (
    id ID, post_id INTEGER NOT NULL REFERENCES posts(id), user_id INTEGER NOT NULL REFERENCES users(id), body TEXT NOT NULL, created_at INTEGER NOT NULL
  );
  CREATE INDEX revisions_post ON revisions(post_id);
  CREATE TABLE reactions (
    post_id INTEGER NOT NULL REFERENCES posts(id), user_id INTEGER NOT NULL REFERENCES users(id), type VARCHAR(40) NOT NULL, created_at INTEGER NOT NULL,
    PRIMARY KEY (post_id, user_id)
  );
  CREATE INDEX reactions_created ON reactions(created_at);
  CREATE TABLE topic_reads (
    user_id INTEGER NOT NULL REFERENCES users(id), topic_id INTEGER NOT NULL REFERENCES topics(id), last_post_id INTEGER NOT NULL,
    position_id INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, topic_id)
  );
  CREATE TABLE follows (
    user_id INTEGER NOT NULL REFERENCES users(id), topic_id INTEGER NOT NULL REFERENCES topics(id), PRIMARY KEY (user_id, topic_id)
  );
  CREATE INDEX follows_topic ON follows(topic_id);
  CREATE TABLE notifications (
    id ID, user_id INTEGER NOT NULL REFERENCES users(id), actor_id INTEGER NOT NULL REFERENCES users(id), type VARCHAR(20) NOT NULL,
    post_id INTEGER NOT NULL REFERENCES posts(id), created_at INTEGER NOT NULL, read_at INTEGER, mailed_at INTEGER, hidden INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX notifications_user ON notifications(user_id, read_at, id);
  CREATE TABLE conversations (
    id ID, title TEXT NOT NULL, last_message_id INTEGER NOT NULL DEFAULT 0, mailing_id INTEGER
  );
  CREATE TABLE conversation_members (
    conversation_id INTEGER NOT NULL REFERENCES conversations(id), user_id INTEGER NOT NULL REFERENCES users(id), last_read_id INTEGER NOT NULL DEFAULT 0,
    mailed_id INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (conversation_id, user_id)
  );
  CREATE INDEX conversation_members_user ON conversation_members(user_id);
  CREATE TABLE messages (
    id ID, conversation_id INTEGER NOT NULL REFERENCES conversations(id), user_id INTEGER NOT NULL REFERENCES users(id), html TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX messages_conversation ON messages(conversation_id, id);
  CREATE TABLE reports (
    id ID, post_id INTEGER NOT NULL REFERENCES posts(id), user_id INTEGER NOT NULL REFERENCES users(id), reason TEXT NOT NULL,
    created_at INTEGER NOT NULL, handled_at INTEGER, handled_by INTEGER REFERENCES users(id), outcome TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '', seen_at INTEGER
  );
  CREATE INDEX reports_user ON reports(user_id);
  CREATE INDEX reports_open ON reports(id) WHERE handled_at IS NULL;
  CREATE TABLE mod_log (
    id ID, user_id INTEGER NOT NULL REFERENCES users(id), forum_id INTEGER, action TEXT NOT NULL, target TEXT NOT NULL, link TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  );
  CREATE TABLE settings (
    key VARCHAR(190) PRIMARY KEY, value TEXT NOT NULL
  );
  CREATE TABLE labels (
    id ID, name TEXT NOT NULL, color INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE polls (
    topic_id INTEGER PRIMARY KEY REFERENCES topics(id), question TEXT NOT NULL, multi INTEGER NOT NULL DEFAULT 0, closes_at INTEGER,
    most INTEGER NOT NULL DEFAULT 0, change INTEGER NOT NULL DEFAULT 0, names INTEGER NOT NULL DEFAULT 0, later INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE poll_options (
    id ID, topic_id INTEGER NOT NULL REFERENCES polls(topic_id), text TEXT NOT NULL
  );
  CREATE INDEX poll_options_topic ON poll_options(topic_id);
  CREATE TABLE poll_votes (
    option_id INTEGER NOT NULL REFERENCES poll_options(id), user_id INTEGER NOT NULL REFERENCES users(id), PRIMARY KEY (option_id, user_id)
  );
  CREATE TABLE email_tokens (
    token_hash VARCHAR(100) PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, email TEXT NOT NULL, expires_at INTEGER NOT NULL
  );
  CREATE TABLE recovery_codes (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, code_hash VARCHAR(100) NOT NULL, PRIMARY KEY (user_id, code_hash)
  );
  CREATE TABLE login_challenges (
    token_hash VARCHAR(100) PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL
  );
  CREATE TABLE known_devices (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, token_hash VARCHAR(100) NOT NULL, seen_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, token_hash)
  );
  CREATE TABLE blocks (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, blocked_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (user_id, blocked_id)
  );
  CREATE TABLE warning_types (
    id ID, title TEXT NOT NULL, points INTEGER NOT NULL, days INTEGER NOT NULL, text TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE ban_rules (
    points INTEGER PRIMARY KEY, days INTEGER NOT NULL
  );
  CREATE TABLE pages (
    slug VARCHAR(100) PRIMARY KEY, body TEXT NOT NULL, html TEXT NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE TABLE cases (
    id ID, token VARCHAR(100) NOT NULL UNIQUE, kind TEXT NOT NULL CHECK (kind IN ('contact', 'illegal')), user_id INTEGER REFERENCES users(id),
    name TEXT NOT NULL, email TEXT NOT NULL, category TEXT NOT NULL, target TEXT NOT NULL, post_id INTEGER REFERENCES posts(id), text TEXT NOT NULL,
    created_at INTEGER NOT NULL, outcome TEXT NOT NULL DEFAULT '', answer TEXT NOT NULL DEFAULT '', answered_at INTEGER,
    answered_by INTEGER REFERENCES users(id)
  );
  CREATE INDEX cases_open ON cases(id) WHERE answered_at IS NULL;
  CREATE TABLE mail_queue (
    id ID, user_id INTEGER REFERENCES users(id) ON DELETE CASCADE, recipient TEXT NOT NULL, subject TEXT NOT NULL, body TEXT NOT NULL,
    unsubscribe TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL
  );
  CREATE TABLE errors (
    hash VARCHAR(100) PRIMARY KEY, place TEXT NOT NULL, message TEXT NOT NULL, stack TEXT NOT NULL, count INTEGER NOT NULL, first_at INTEGER NOT NULL,
    last_at INTEGER NOT NULL
  );
  CREATE TABLE files (
    id ID, key VARCHAR(60) NOT NULL UNIQUE, ext TEXT NOT NULL, user_id INTEGER NOT NULL REFERENCES users(id), name TEXT NOT NULL, mime TEXT NOT NULL,
    size INTEGER NOT NULL, width INTEGER, height INTEGER, created_at INTEGER NOT NULL, used_at INTEGER NOT NULL,
    big_id INTEGER REFERENCES files(id) ON DELETE CASCADE
  );
  CREATE INDEX files_user ON files(user_id, id);
  CREATE INDEX files_big ON files(big_id) WHERE big_id IS NOT NULL;
  CREATE TABLE own_pages (
    id ID, slug VARCHAR(100) NOT NULL UNIQUE, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', blocks TEXT NOT NULL DEFAULT '[]', -- JSON, see own-pages.ts
    groups TEXT NOT NULL DEFAULT '', -- numbers with commas, empty = everyone
    live INTEGER NOT NULL DEFAULT 0, menu INTEGER NOT NULL DEFAULT 0, icon TEXT NOT NULL DEFAULT '', position INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE file_uses (
    id ID, file_id INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE, post_id INTEGER REFERENCES posts(id) ON DELETE CASCADE,
    message_id INTEGER REFERENCES messages(id) ON DELETE CASCADE, page_id INTEGER REFERENCES own_pages(id) ON DELETE CASCADE
  );
  CREATE INDEX file_uses_file ON file_uses(file_id);
  CREATE INDEX file_uses_post ON file_uses(post_id);
  CREATE INDEX file_uses_message ON file_uses(message_id);
  CREATE INDEX file_uses_page ON file_uses(page_id) WHERE page_id IS NOT NULL;
  CREATE TABLE drafts (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, key VARCHAR(60) NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL,
    updated_at INTEGER NOT NULL, PRIMARY KEY (user_id, key)
  );
  CREATE TABLE scheduled (
    id ID, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, forum_id INTEGER NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
    title TEXT NOT NULL, body TEXT NOT NULL, extras TEXT NOT NULL, publish_at INTEGER NOT NULL, error TEXT NOT NULL DEFAULT '',
    topic_id INTEGER REFERENCES topics(id) ON DELETE CASCADE
  );
  CREATE TABLE links (
    url VARCHAR(700) PRIMARY KEY, title TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '', site TEXT NOT NULL DEFAULT '',
    state INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL -- 0 waiting, 1 found, 2 nothing found
  );
  CREATE TABLE link_posts (
    id ID, url VARCHAR(700) NOT NULL REFERENCES links(url) ON DELETE CASCADE, post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE
  );
  CREATE INDEX link_posts_url ON link_posts(url);
  CREATE INDEX link_posts_post ON link_posts(post_id);
  CREATE TABLE rules (
    id ID, kind VARCHAR(20) NOT NULL CHECK (kind IN ('word', 'link', 'email', 'name', 'ip')), pattern VARCHAR(500) NOT NULL,
    action TEXT NOT NULL CHECK (action IN ('refuse', 'hold', 'block')), hits INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL,
    UNIQUE (kind, pattern)
  );
  CREATE TABLE member_notes (
    id ID, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, by_id INTEGER NOT NULL REFERENCES users(id), text TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX member_notes_user ON member_notes(user_id);
  CREATE TABLE team_tasks (
    item VARCHAR(60) PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), taken_at INTEGER NOT NULL
  );
  CREATE TABLE team_comments (
    id ID, item VARCHAR(60) NOT NULL, user_id INTEGER NOT NULL REFERENCES users(id), text TEXT NOT NULL, created_at INTEGER NOT NULL
  );
  CREATE INDEX team_comments_item ON team_comments(item);
  CREATE TABLE announcements (
    id ID, text TEXT NOT NULL, html TEXT NOT NULL, members_only INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, ends_at INTEGER,
    tone TEXT NOT NULL DEFAULT '', place TEXT NOT NULL DEFAULT '', groups TEXT NOT NULL DEFAULT '', starts_at INTEGER
  );
  CREATE TABLE announcements_seen (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, announcement_id INTEGER NOT NULL REFERENCES announcements(id) ON DELETE CASCADE,
    PRIMARY KEY (user_id, announcement_id)
  );
  CREATE TABLE user_groups (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    auto INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, PRIMARY KEY (user_id, group_id)
  );
  CREATE INDEX user_groups_group ON user_groups(group_id);
  CREATE TABLE group_requests (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    text TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (user_id, group_id)
  );
  CREATE TABLE invites (
    id ID, token VARCHAR(100) NOT NULL UNIQUE, user_id INTEGER NOT NULL REFERENCES users(id), group_id INTEGER REFERENCES groups(id) ON DELETE SET NULL,
    note TEXT NOT NULL DEFAULT '', max_uses INTEGER NOT NULL, uses INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL
  );
  CREATE TABLE covers (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, mime TEXT NOT NULL, data BLOB NOT NULL
  );
  CREATE TABLE profile_fields (
    id ID, title TEXT NOT NULL, hint TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL CHECK (kind IN ('text', 'long', 'link', 'choice')),
    choices TEXT NOT NULL DEFAULT '', audience TEXT NOT NULL CHECK (audience IN ('all', 'members', 'staff')), in_posts INTEGER NOT NULL DEFAULT 0,
    position INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE profile_values (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, field_id INTEGER NOT NULL REFERENCES profile_fields(id) ON DELETE CASCADE,
    value TEXT NOT NULL, PRIMARY KEY (user_id, field_id)
  );
  CREATE TABLE badges (
    id ID, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', icon TEXT NOT NULL,
    rule TEXT NOT NULL DEFAULT '' CHECK (rule IN ('', 'posts', 'topics', 'reactions', 'solutions', 'days')), amount INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE user_badges (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, badge_id INTEGER NOT NULL REFERENCES badges(id) ON DELETE CASCADE,
    reason TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, PRIMARY KEY (user_id, badge_id)
  );
  CREATE TABLE ranks (
    posts INTEGER PRIMARY KEY, title TEXT NOT NULL
  );
  CREATE TABLE watches (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, kind VARCHAR(20) NOT NULL CHECK (kind IN ('forum', 'label', 'member')),
    ref INTEGER NOT NULL, level INTEGER NOT NULL, PRIMARY KEY (user_id, kind, ref)
  );
  CREATE INDEX watches_ref ON watches(kind, ref);
  CREATE TABLE bookmarks (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
    note TEXT NOT NULL DEFAULT '', remind_at INTEGER, created_at INTEGER NOT NULL, PRIMARY KEY (user_id, post_id)
  );
  CREATE INDEX bookmarks_due ON bookmarks(remind_at) WHERE remind_at IS NOT NULL;
  CREATE TABLE alerts (
    id ID, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, text TEXT NOT NULL, link TEXT NOT NULL, created_at INTEGER NOT NULL,
    read_at INTEGER, mailed_at INTEGER, hidden INTEGER NOT NULL DEFAULT 0, kind VARCHAR(20) NOT NULL DEFAULT 'group'
  );
  CREATE INDEX alerts_user ON alerts(user_id, read_at);
  CREATE TABLE push_devices (
    id ID, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, endpoint ASCII(1000) NOT NULL UNIQUE, device TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE topic_labels (
    topic_id INTEGER NOT NULL REFERENCES topics(id) ON DELETE CASCADE, label_id INTEGER NOT NULL REFERENCES labels(id) ON DELETE CASCADE,
    PRIMARY KEY (topic_id, label_id)
  );
  CREATE INDEX topic_labels_label ON topic_labels(label_id);
  CREATE TABLE topic_votes (
    topic_id INTEGER NOT NULL REFERENCES topics(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL, PRIMARY KEY (topic_id, user_id)
  );
  CREATE TABLE api_keys (
    id ID, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL, key_hash VARCHAR(100) NOT NULL UNIQUE,
    scopes TEXT NOT NULL, created_at INTEGER NOT NULL, used_at INTEGER, expires_at INTEGER
  );
  CREATE INDEX api_keys_user ON api_keys(user_id);
  CREATE TABLE webhooks (
    id ID, name TEXT NOT NULL, url TEXT NOT NULL, secret TEXT NOT NULL, events TEXT NOT NULL, format TEXT NOT NULL DEFAULT 'json',
    reach TEXT NOT NULL DEFAULT 'public', active INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL
  );
  CREATE TABLE deliveries (
    id ID, webhook_id INTEGER NOT NULL REFERENCES webhooks(id) ON DELETE CASCADE, event TEXT NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL,
    next_at INTEGER, tries INTEGER NOT NULL DEFAULT 0, status INTEGER, error TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX deliveries_due ON deliveries(next_at) WHERE next_at IS NOT NULL;
  CREATE INDEX deliveries_hook ON deliveries(webhook_id, id);
  CREATE TABLE passkeys (
    id ID, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, credential_id ASCII(1400) NOT NULL UNIQUE, public_key TEXT NOT NULL,
    sign_count INTEGER NOT NULL DEFAULT 0, name TEXT NOT NULL, created_at INTEGER NOT NULL, used_at INTEGER
  );
  CREATE INDEX passkeys_user ON passkeys(user_id);
  CREATE TABLE login_services (
    id ID, name TEXT NOT NULL, issuer TEXT NOT NULL, client_id TEXT NOT NULL, client_secret TEXT NOT NULL, signup INTEGER NOT NULL DEFAULT 1,
    active INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE identities (
    service_id INTEGER NOT NULL REFERENCES login_services(id) ON DELETE CASCADE, subject VARCHAR(500) NOT NULL,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, created_at INTEGER NOT NULL, PRIMARY KEY (service_id, subject)
  );
  CREATE UNIQUE INDEX identities_user ON identities(user_id, service_id);
  CREATE TABLE clients (
    id VARCHAR(60) PRIMARY KEY, name TEXT NOT NULL, secret_hash TEXT, redirects TEXT NOT NULL, created_at INTEGER NOT NULL
  );
  CREATE TABLE client_codes (
    code_hash VARCHAR(100) PRIMARY KEY, client_id VARCHAR(60) NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, redirect TEXT NOT NULL, scope TEXT NOT NULL, nonce TEXT NOT NULL,
    challenge TEXT NOT NULL, auth_at INTEGER NOT NULL, expires_at INTEGER NOT NULL
  );
  CREATE TABLE client_tokens (
    token_hash VARCHAR(100) PRIMARY KEY, client_id VARCHAR(60) NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, scope TEXT NOT NULL, expires_at INTEGER NOT NULL
  );
  CREATE TABLE client_grants (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, client_id VARCHAR(60) NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    scope TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (user_id, client_id)
  );
  CREATE TABLE old_ids (
    source VARCHAR(40) NOT NULL, kind VARCHAR(20) NOT NULL, old_id VARCHAR(200) NOT NULL, new_id INTEGER NOT NULL, PRIMARY KEY (source, kind, old_id)
  );
  CREATE TABLE assets (
    name VARCHAR(100) PRIMARY KEY, mime TEXT NOT NULL, data BLOB NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE TABLE themes (
    id VARCHAR(100) PRIMARY KEY, data TEXT NOT NULL, created_at INTEGER NOT NULL
  );
  CREATE TABLE stats_days (
    day VARCHAR(20) PRIMARY KEY, active INTEGER NOT NULL, views INTEGER NOT NULL, guest_views INTEGER NOT NULL
  );
  CREATE TABLE data_fields (
    id ID, node_id INTEGER NOT NULL REFERENCES nodes(id) ON DELETE CASCADE, title TEXT NOT NULL, type TEXT NOT NULL, options TEXT NOT NULL DEFAULT '',
    must INTEGER NOT NULL DEFAULT 0, listed INTEGER NOT NULL DEFAULT 0, position INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX data_fields_node ON data_fields(node_id);
  CREATE TABLE data_values (
    topic_id INTEGER NOT NULL REFERENCES topics(id) ON DELETE CASCADE, field_id INTEGER NOT NULL REFERENCES data_fields(id) ON DELETE CASCADE,
    value TEXT NOT NULL, number REAL, -- numbers and dates once more, to sort by
    PRIMARY KEY (topic_id, field_id)
  );
  CREATE INDEX data_values_field ON data_values(field_id);
  CREATE TABLE old_names (
    id ID, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL, name_key VARCHAR(120) NOT NULL, by_id INTEGER, -- the administrator who changed it, empty = the member
    changed_at INTEGER NOT NULL
  );
  CREATE INDEX old_names_key ON old_names(name_key);
  CREATE INDEX old_names_user ON old_names(user_id);
  CREATE TABLE fine_rights (
    id ID, group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE, node_id INTEGER REFERENCES nodes(id) ON DELETE CASCADE,
    name VARCHAR(40) NOT NULL, value INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX fine_rights_place ON fine_rights(group_id, node_id, name);
  CREATE INDEX fine_rights_node ON fine_rights(node_id) WHERE node_id IS NOT NULL;
  CREATE TABLE post_votes (
    post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL, PRIMARY KEY (post_id, user_id)
  );
  CREATE INDEX post_votes_user ON post_votes(user_id);
  CREATE TABLE decisions (
    id ID, token VARCHAR(100) NOT NULL UNIQUE, user_id INTEGER NOT NULL REFERENCES users(id), by_id INTEGER NOT NULL REFERENCES users(id),
    kind TEXT NOT NULL, -- warning, ban, post, topic, reply
    reason TEXT NOT NULL, post_id INTEGER REFERENCES posts(id), topic_id INTEGER REFERENCES topics(id), points INTEGER NOT NULL DEFAULT 0,
    ends_at INTEGER, parent_id INTEGER REFERENCES decisions(id) ON DELETE SET NULL, reported INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL,
    read_at INTEGER, objection TEXT NOT NULL DEFAULT '', objected_at INTEGER, answer TEXT NOT NULL DEFAULT '', answered_at INTEGER, withdrawn_at INTEGER
  );
  CREATE INDEX decisions_user ON decisions(user_id, id);
  CREATE TABLE topic_stops (
    topic_id INTEGER NOT NULL REFERENCES topics(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    by_id INTEGER NOT NULL REFERENCES users(id), decision_id INTEGER, reason TEXT NOT NULL, ends_at INTEGER, created_at INTEGER NOT NULL,
    PRIMARY KEY (topic_id, user_id)
  );
  CREATE INDEX topic_stops_user ON topic_stops(user_id);
  CREATE TABLE mailings (
    id ID, by_id INTEGER NOT NULL REFERENCES users(id), way TEXT NOT NULL, kind TEXT NOT NULL, -- message or email, news or notice
    title TEXT NOT NULL, body TEXT NOT NULL, filter TEXT NOT NULL DEFAULT '{}', -- JSON, see mailings.ts
    state VARCHAR(20) NOT NULL DEFAULT 'draft', -- draft, sending, stopped, done
    created_at INTEGER NOT NULL, started_at INTEGER, done_at INTEGER
  );
  CREATE TABLE mailing_people (
    mailing_id INTEGER NOT NULL REFERENCES mailings(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    state INTEGER NOT NULL DEFAULT 0, -- 0 = waits, 1 = sent, 2 = left out
    sent_at INTEGER, PRIMARY KEY (mailing_id, user_id)
  );
  CREATE INDEX mailing_people_waiting ON mailing_people(mailing_id, user_id) WHERE state = 0;
  CREATE TABLE feeds (
    id ID, url TEXT NOT NULL, forum_id INTEGER NOT NULL REFERENCES nodes(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id),
    prefix TEXT NOT NULL DEFAULT '', whole INTEGER NOT NULL DEFAULT 0, first INTEGER NOT NULL DEFAULT 3, minutes INTEGER NOT NULL DEFAULT 60,
    active INTEGER NOT NULL DEFAULT 1, etag TEXT NOT NULL DEFAULT '', modified TEXT NOT NULL DEFAULT '', next_at INTEGER NOT NULL DEFAULT 0,
    read_at INTEGER, error TEXT NOT NULL DEFAULT '', fails INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
  );
  CREATE TABLE feed_entries (
    feed_id INTEGER NOT NULL REFERENCES feeds(id) ON DELETE CASCADE, hash VARCHAR(100) NOT NULL,
    topic_id INTEGER REFERENCES topics(id) ON DELETE SET NULL, seen_at INTEGER NOT NULL, PRIMARY KEY (feed_id, hash)
  );
  CREATE INDEX feed_entries_topic ON feed_entries(topic_id) WHERE topic_id IS NOT NULL;
  CREATE TABLE outside_pictures (
    hash VARCHAR(100) PRIMARY KEY, ext TEXT NOT NULL DEFAULT '', size INTEGER NOT NULL DEFAULT 0, -- no ext = couldn't be fetched
    fetched_at INTEGER NOT NULL, used_at INTEGER NOT NULL, fails INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX outside_pictures_used ON outside_pictures(used_at);
  CREATE TABLE attachments (
    post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE, file_id INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
    position INTEGER NOT NULL DEFAULT 0, note TEXT NOT NULL DEFAULT '', downloads INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (post_id, file_id)
  );
  CREATE INDEX attachments_file ON attachments(file_id);
  CREATE TABLE versions (
    post_id INTEGER PRIMARY KEY REFERENCES posts(id) ON DELETE CASCADE, name TEXT NOT NULL, link TEXT NOT NULL DEFAULT '',
    clicks INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE ratings (
    post_id INTEGER PRIMARY KEY REFERENCES posts(id) ON DELETE CASCADE, stars INTEGER NOT NULL CHECK (stars BETWEEN 1 AND 5)
  );
  CREATE TABLE other_reports (
    id ID, kind VARCHAR(20) NOT NULL, ref INTEGER NOT NULL, -- message or event, and its number
    user_id INTEGER NOT NULL REFERENCES users(id), author_id INTEGER NOT NULL REFERENCES users(id), reason TEXT NOT NULL, created_at INTEGER NOT NULL,
    handled_at INTEGER, handled_by INTEGER REFERENCES users(id), outcome TEXT NOT NULL DEFAULT '', UNIQUE (kind, ref, user_id)
  );
  CREATE INDEX other_reports_open ON other_reports(kind, ref) WHERE handled_at IS NULL;
  CREATE TABLE conversation_left (
    conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    left_at INTEGER NOT NULL, PRIMARY KEY (conversation_id, user_id)
  );
  CREATE TABLE events (
    id ID, user_id INTEGER NOT NULL REFERENCES users(id), title TEXT NOT NULL, place TEXT NOT NULL DEFAULT '', body TEXT NOT NULL DEFAULT '',
    html TEXT NOT NULL DEFAULT '', starts VARCHAR(20) NOT NULL, ends TEXT NOT NULL, all_day INTEGER NOT NULL DEFAULT 0,
    repeats TEXT NOT NULL DEFAULT '' CHECK (repeats IN ('', 'week', 'weeks', 'month', 'year')), repeat_until TEXT NOT NULL DEFAULT '',
    seats INTEGER NOT NULL DEFAULT 0, -- 0 = as many as like
    topic_id INTEGER REFERENCES topics(id) ON DELETE SET NULL, cancelled_at INTEGER, created_at INTEGER NOT NULL, edited_at INTEGER
  );
  CREATE INDEX events_starts ON events(starts);
  CREATE INDEX events_user ON events(user_id);
  CREATE INDEX events_topic ON events(topic_id) WHERE topic_id IS NOT NULL;
  CREATE TABLE events_off (
    event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE, day VARCHAR(20) NOT NULL, PRIMARY KEY (event_id, day)
  );
  CREATE TABLE event_answers (
    event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE, day VARCHAR(20) NOT NULL,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, answer VARCHAR(10) NOT NULL CHECK (answer IN ('yes', 'maybe', 'no')),
    created_at INTEGER NOT NULL, reminded INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (event_id, day, user_id)
  );
  CREATE INDEX event_answers_user ON event_answers(user_id);
  CREATE INDEX event_answers_due ON event_answers(day) WHERE answer = 'yes' AND reminded = 0;
  CREATE TABLE guest_texts (
    token_hash VARCHAR(100) PRIMARY KEY, topic_id INTEGER NOT NULL REFERENCES topics(id) ON DELETE CASCADE, body TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX guest_texts_time ON guest_texts(created_at);
  CREATE TABLE own_texts (
    language VARCHAR(20) NOT NULL, key VARCHAR(700) NOT NULL, text TEXT NOT NULL, PRIMARY KEY (language, key)
  );
  CREATE TABLE failed_logins (
    id ID, user_id INTEGER REFERENCES users(id) ON DELETE CASCADE, step TEXT NOT NULL CHECK (step IN ('password', 'code')), device TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX failed_logins_time ON failed_logins(created_at);
  CREATE INDEX failed_logins_user ON failed_logins(user_id);
  CREATE TABLE permissions (
    node_id INTEGER NOT NULL REFERENCES nodes(id) ON DELETE CASCADE, group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE, view INTEGER,
    topic INTEGER, reply INTEGER, moderate INTEGER, PRIMARY KEY (node_id, group_id)
  );
  CREATE TABLE member_rights (
    id ID, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, node_id INTEGER REFERENCES nodes(id) ON DELETE CASCADE,
    name VARCHAR(40) NOT NULL, value INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX member_rights_place ON member_rights(user_id, node_id, name);
  CREATE INDEX member_rights_node ON member_rights(node_id) WHERE node_id IS NOT NULL;
  INSERT INTO groups (name, is_staff, is_admin, builtin, file_mb, quota_mb) VALUES
    ('Guests', 0, 0, 1, 0, 0), ('Members', 0, 0, 1, 8, 200), ('Moderators', 1, 0, 1, 25, 2000), ('Administrators', 1, 1, 1, 25, 2000);
  INSERT INTO warning_types (title, points, days) VALUES ('Off topic or repeated posts', 1, 60), ('Advertising', 2, 180), ('Insults or harassment', 3, 180);
  INSERT INTO ban_rules VALUES (4, 3), (6, 14), (9, 0);
  INSERT INTO badges (title, description, icon, rule, amount) VALUES
    ('First words', 'Wrote a first post', 'plant', 'posts', 1), ('Conversation starter', 'Started 10 topics', 'chat', 'topics', 10),
    ('Problem solver', 'Wrote a reply that solved a topic', 'wrench', 'solutions', 1), ('Expert', 'Solved 25 topics', 'study', 'solutions', 25),
    ('Appreciated', 'Received 50 reactions', 'starred', 'reactions', 50), ('One year', 'A member for a year', 'calendar', 'days', 365);
  `,
  /* 2: search. The words are stored without accents and in small letters, see search.ts */ {
    postgres: `
  CREATE TABLE post_search (post_id INTEGER PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL, words TSVECTOR NOT NULL);
  CREATE INDEX post_search_words ON post_search USING GIN (words);
  `,
    mysql: `
  CREATE TABLE post_search (post_id INTEGER PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL, title_words TEXT NOT NULL, body_words TEXT NOT NULL,
    FULLTEXT post_search_title (title_words), FULLTEXT post_search_body (body_words), FULLTEXT post_search_all (title_words, body_words));
  `,
  },
  /* 3: titles have an index of their own, as in MySQL. Without it, PostgreSQL reads every post with one of the words */ {
    postgres: "CREATE INDEX post_search_titles ON post_search USING GIN (ts_filter(words, '{a}'));",
    mysql: "",
  },
  /* 4: signs for the team, signatures, badges with shape and colour */ `
  ALTER TABLE groups ADD COLUMN sign VARCHAR(20) NOT NULL DEFAULT ''; -- '' = crown or shield, none, or one of TEAM_SIGNS in icons.ts. An uploaded picture comes first, see assets
  ALTER TABLE users ADD COLUMN signature TEXT NOT NULL DEFAULT '';
  ALTER TABLE users ADD COLUMN show_signatures INTEGER NOT NULL DEFAULT 1; -- those of others
  ALTER TABLE badges ADD COLUMN shape VARCHAR(20) NOT NULL DEFAULT 'round'; -- see BADGE_SHAPES in icons.ts
  ALTER TABLE badges ADD COLUMN color INTEGER NOT NULL DEFAULT 0; -- see BADGE_COLORS
  UPDATE badges SET shape = CASE rule WHEN 'solutions' THEN 'shield' WHEN 'reactions' THEN 'seal' WHEN 'days' THEN 'ribbon' WHEN 'topics' THEN 'hexagon' ELSE 'round' END,
    color = CASE icon WHEN 'chat' THEN 1 WHEN 'wrench' THEN 4 WHEN 'study' THEN 2 WHEN 'starred' THEN 5 WHEN 'calendar' THEN 3 WHEN 'heart' THEN 3 WHEN 'medal' THEN 5 WHEN 'trophy' THEN 5 ELSE 0 END;
  UPDATE badges SET icon = CASE icon WHEN 'plant' THEN 'd-sprout' WHEN 'chat' THEN 'd-talk' WHEN 'wrench' THEN 'd-tool' WHEN 'study' THEN 'd-cap' WHEN 'starred' THEN 'd-star' WHEN 'heart' THEN 'd-heart' WHEN 'trophy' THEN 'd-cup' ELSE icon END;
  UPDATE badges SET icon = 'd-cake' WHERE icon = 'calendar' AND rule = 'days';
  `,
  /* 5: addresses that refuse email, see mail.ts */ `
  ALTER TABLE users ADD COLUMN mail_refused INTEGER NOT NULL DEFAULT 0; -- on how many days in a row, 0 = the last one arrived
  ALTER TABLE users ADD COLUMN mail_refused_at INTEGER;
  ALTER TABLE email_tokens ADD COLUMN refused INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE users ADD COLUMN mail_answer TEXT NOT NULL DEFAULT ''; -- what the mail server said
  `,
  /* 6: what stays for how long, see unused.ts and privacy.ts */ `
  ALTER TABLE users ADD COLUMN unused_mail_at INTEGER; -- reminded that the account is about to be deleted
  ALTER TABLE users ADD COLUMN age_confirmed INTEGER NOT NULL DEFAULT 0; -- "at least so many years old", never a date of birth
  ALTER TABLE messages ADD COLUMN erase INTEGER NOT NULL DEFAULT 0; -- the text goes as soon as no report about it is open
  UPDATE mod_log SET target = 'Deleted member' WHERE action = 'Account deleted';
  `,
  /* 7: private messages can be changed, deleted and found, and people can join later, see messages.ts */ `
  ALTER TABLE messages ADD COLUMN body TEXT; -- as it was written. Missing in messages from before this step, which can't be changed
  ALTER TABLE messages ADD COLUMN words TEXT; -- what it is found by, see lineFor in search.ts. Missing = not prepared yet
  ALTER TABLE messages ADD COLUMN edited_at INTEGER;
  ALTER TABLE messages ADD COLUMN deleted_at INTEGER; -- by its author. The text goes with "erase"
  ALTER TABLE messages ADD COLUMN added INTEGER NOT NULL DEFAULT 0; -- 1 = no text, but the note that somebody was added
  ALTER TABLE conversation_members ADD COLUMN since_id INTEGER NOT NULL DEFAULT 0; -- added later: sees messages from this one on
  ALTER TABLE other_reports ADD COLUMN seen TEXT; -- the message as it was when it was reported, until the report is closed
  `,
  /* 8: programs act for members who agreed, see oidc.ts */ `
  ALTER TABLE clients ADD COLUMN api INTEGER NOT NULL DEFAULT 0; -- may ask members to use the API in their name
  ALTER TABLE client_codes ADD COLUMN resource VARCHAR(500) NOT NULL DEFAULT ''; -- what the token will be for, '' = only who somebody is
  ALTER TABLE client_tokens ADD COLUMN resource VARCHAR(500) NOT NULL DEFAULT '';
  ALTER TABLE client_tokens ADD COLUMN family VARCHAR(60) NOT NULL DEFAULT ''; -- the connection it belongs to
  ALTER TABLE client_grants ADD COLUMN used_at INTEGER; -- last request to the API
  CREATE TABLE client_refresh (
    token_hash VARCHAR(100) PRIMARY KEY, client_id VARCHAR(60) NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, scope TEXT NOT NULL, resource VARCHAR(500) NOT NULL, family VARCHAR(60) NOT NULL,
    expires_at INTEGER NOT NULL, used_at INTEGER -- works once. If it comes back after that, somebody copied it, and the whole connection ends
  );
  CREATE INDEX client_refresh_family ON client_refresh(family);
  CREATE INDEX client_refresh_user ON client_refresh(user_id);
  `,
  /* 9: programs nobody has added, see programs.ts */ `
  ALTER TABLE clients ADD COLUMN url VARCHAR(500) NOT NULL DEFAULT ''; -- where it describes itself, '' = added by the administration
  `,
  /* 10: texts that an AI assistant wrote or changed for a member, see routes/mcp.ts */ `
  ALTER TABLE posts ADD COLUMN assistant INTEGER NOT NULL DEFAULT 0;
  `,
  /* 11: tools for the team: prepared replies, notes on topics, topics that lock themselves, see prepared.ts and topic-care.ts */ `
  CREATE TABLE prepared_replies (id ID, title TEXT NOT NULL, body TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE topic_notes (
    id ID, topic_id INTEGER NOT NULL REFERENCES topics(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id), text TEXT NOT NULL, created_at INTEGER NOT NULL
  );
  CREATE INDEX topic_notes_topic ON topic_notes(topic_id);
  ALTER TABLE topics ADD COLUMN lock_at INTEGER; -- locks itself then
  ALTER TABLE topics ADD COLUMN lock_days INTEGER NOT NULL DEFAULT 0; -- or after so many days without a reply. 0 = never
  ALTER TABLE topics ADD COLUMN lock_by INTEGER; -- who wanted that. NULL = nobody, then nothing happens
  CREATE INDEX topics_lock ON topics(id) WHERE lock_by IS NOT NULL;
  `,
  /* 12: solved topics, mentioning groups, a private address for the calendar, reactions and signs of reading in conversations */ `
  ALTER TABLE users ADD COLUMN mail_solved INTEGER NOT NULL DEFAULT 1;
  ALTER TABLE users ADD COLUMN calendar_key VARCHAR(60); -- part of the private address, NULL = there is none
  ALTER TABLE users ADD COLUMN show_read INTEGER NOT NULL DEFAULT 0;
  CREATE UNIQUE INDEX users_calendar_key ON users(calendar_key);
  ALTER TABLE groups ADD COLUMN mentions VARCHAR(20) NOT NULL DEFAULT ''; -- who may mention it: '' = nobody, team, members, all
  CREATE TABLE message_reactions (
    message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id),
    type VARCHAR(40) NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (message_id, user_id)
  );
  CREATE INDEX message_reactions_user ON message_reactions(user_id);
  `,
  /* 13: the bot of the forum, see bot.ts */ `
  ALTER TABLE users ADD COLUMN is_bot INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE topics ADD COLUMN bot_replies INTEGER NOT NULL DEFAULT 0; -- part of reply_count, but no answer from a person
  CREATE TABLE bot_members (
    user_id INTEGER PRIMARY KEY REFERENCES users(id), conversation_id INTEGER, welcomed INTEGER NOT NULL DEFAULT 0, reminded INTEGER NOT NULL DEFAULT 0,
    explained INTEGER NOT NULL DEFAULT 0, tour INTEGER NOT NULL DEFAULT 0, level INTEGER -- the highest one so far, NULL = not looked at yet
  );
  `,
  /* 14: groups that follow a login service, and topics that are comments below an article elsewhere. user_groups.auto = 2 comes from a login service */ `
  ALTER TABLE login_services ADD COLUMN groups_claim VARCHAR(200) NOT NULL DEFAULT ''; -- where the service names the groups, '' = groups
  CREATE TABLE service_groups (
    service_id INTEGER NOT NULL REFERENCES login_services(id) ON DELETE CASCADE, theirs VARCHAR(200) NOT NULL,
    group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE, PRIMARY KEY (service_id, theirs, group_id)
  );
  CREATE TABLE articles (
    address_hash VARCHAR(64) PRIMARY KEY, address TEXT NOT NULL, topic_id INTEGER NOT NULL REFERENCES topics(id) ON DELETE CASCADE, created_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX articles_topic ON articles(topic_id);
  `,
  /* 15: what members have chosen in the settings of extensions */ `
  CREATE TABLE extension_choices (
    extension VARCHAR(100) NOT NULL, user_id INTEGER NOT NULL REFERENCES users(id), name VARCHAR(100) NOT NULL, value TEXT NOT NULL, PRIMARY KEY (extension, user_id, name)
  );
  CREATE INDEX extension_choices_user ON extension_choices(user_id);
  `,
  /* 16: badges count the topics that somebody started and solved, see awardBadges */ `
  CREATE INDEX topics_user ON topics(user_id);
  CREATE INDEX topics_solution ON topics(solution_id) WHERE solution_id IS NOT NULL;
  `,
  /* 17: moderators hear about posts that wait. Whoever wanted no emails about other news gets none about this either */ `
  ALTER TABLE users ADD COLUMN mail_waiting INTEGER NOT NULL DEFAULT 1;
  UPDATE users SET mail_waiting = mail_groups;
  `,
  /* 18: deleting for good looks for these by post and topic */ `
  CREATE INDEX notifications_post ON notifications(post_id);
  CREATE INDEX topic_reads_topic ON topic_reads(topic_id);
  CREATE INDEX topic_reads_position ON topic_reads(position_id);
  `,
];
