-- Unread counts (COUNT of messages without \Seen per folder) are computed for
-- every folder on each folder list request; with this covering index they no
-- longer read every message row (0.3 s -> 0.01 s for 36 folders and 127k
-- messages).
CREATE INDEX IF NOT EXISTS idx_messages_folder_flags ON messages(folder, flags);
