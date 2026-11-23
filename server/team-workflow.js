function registerTeamWorkflow({ app, db, requireAdmin, emitProject }) {
  db.exec(`CREATE TABLE IF NOT EXISTS conversation_owners (conversation_id TEXT PRIMARY KEY, user_id TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS team_notes (id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, project_id TEXT NOT NULL, author_name TEXT NOT NULL, body TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS team_notes_thread ON team_notes(conversation_id, created_at);`);
  function access(req, res, next) {
    if (!db.prepare('SELECT id FROM conversations WHERE id = ? AND project_id = ?').get(req.params.id, req.admin.project_id)) return res.status(404).json({ error: 'Conversation not found.' });
    next();
  }
  function changed(req) { emitProject(req.admin.project_id, 'team:updated', { conversationId: req.params.id }); }
  app.get('/api/conversations/:id/team', requireAdmin, access, (req, res) => {
    const teammates = db.prepare('SELECT id,email FROM staff_users WHERE project_id = ? ORDER BY email').all(req.admin.project_id);
    const owner = db.prepare('SELECT user_id FROM conversation_owners WHERE conversation_id = ?').get(req.params.id);
    const notes = db.prepare('SELECT id,author_name,body,created_at FROM team_notes WHERE conversation_id = ? AND project_id = ? ORDER BY created_at DESC,rowid DESC LIMIT 100').all(req.params.id, req.admin.project_id).reverse();
    res.json({ teammates, assigneeId: teammates.some(u => u.id === owner?.user_id) ? owner.user_id : null, notes });
  });
  app.patch('/api/conversations/:id/assignee', requireAdmin, access, (req, res) => {
    const id = req.body.userId;
    if (id !== null && (typeof id !== 'string' || !db.prepare('SELECT id FROM staff_users WHERE id = ? AND project_id = ?').get(id, req.admin.project_id))) return res.status(400).json({ error: 'Choose a teammate in this workspace.' });
    if (id === null) db.prepare('DELETE FROM conversation_owners WHERE conversation_id = ?').run(req.params.id);
    else db.prepare('INSERT OR REPLACE INTO conversation_owners VALUES (?,?)').run(req.params.id,id);
    changed(req); res.json({ assigneeId:id });
  });
  app.post('/api/conversations/:id/notes', requireAdmin, access, (req, res) => {
    const { body, requestId } = req.body;
    if (typeof body !== 'string' || !body.trim() || body.length > 4000 || typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/i.test(requestId)) return res.status(400).json({ error: 'Write a note of up to 4,000 characters.' });
    const existing = db.prepare('SELECT id,conversation_id,project_id FROM team_notes WHERE id = ?').get(requestId);
    if (existing && (existing.conversation_id !== req.params.id || existing.project_id !== req.admin.project_id)) return res.status(409).json({ error: 'Please retry with a new note identifier.' });
    if (!existing) {
      db.prepare('INSERT INTO team_notes VALUES (?,?,?,?,?,?)').run(requestId, req.params.id, req.admin.project_id, req.admin.email, body.trim(), new Date().toISOString());
      changed(req);
    }
    res.status(201).json({ id:requestId });
  });
}
module.exports = { registerTeamWorkflow };
