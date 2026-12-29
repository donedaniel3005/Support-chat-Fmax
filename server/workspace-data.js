const Database = require('better-sqlite3');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

function serviceReadiness(env = process.env) {
  const preview = env.DEPLOYMENT_MODE === "preview";
  return {
    emailRecovery: !preview && ['SMTP_HOST','SMTP_USER','SMTP_PASSWORD','MAIL_FROM'].every(key => Boolean(env[key])),
    automaticPayments: !preview && ['WHOP_API_KEY','WHOP_ACCOUNT_ID','WHOP_WEBHOOK_SECRET','WHOP_STARTER_PLAN_ID','WHOP_GROWTH_PLAN_ID','WHOP_PARTNER_PLAN_ID'].every(key => Boolean(env[key])),
    paymentEnvironment: env.WHOP_ENVIRONMENT === 'production' ? 'production' : 'sandbox',
    encryptedIntegrations: !preview && /^[a-f0-9]{64}$/i.test(env.INTEGRATION_ENCRYPTION_KEY || ''),
    storage: preview ? 'ephemeral' : ['persistent','ephemeral'].includes(env.STORAGE_DURABILITY) ? env.STORAGE_DURABILITY : 'unverified'
  };
}
function registerWorkspaceData({ app, db, requireAdmin, requireWorkspaceAdmin, env = process.env }) {
  const exporting = new Set();
  app.get('/api/projects/current/readiness', requireAdmin, requireWorkspaceAdmin, (req, res) => res.json(serviceReadiness(env)));
  app.get('/api/projects/current/export', requireAdmin, requireWorkspaceAdmin, async (req, res) => {
    const projectId = req.admin.project_id;
    if (exporting.has(projectId) || exporting.size >= 2) return res.status(429).json({ error: 'An export is already running. Please try again shortly.' });
    exporting.add(projectId);
    let directory, snapshot, closed = false;
    const onClose = () => { closed = true; };
    res.on('close', onClose);
    async function write(value) {
      if (closed || res.destroyed) throw new Error('Download closed');
      if (!res.write(value)) await new Promise((resolve, reject) => {
        const cleanup = () => { res.off('drain', drained); res.off('close', disconnected); res.off('error', failed); };
        const drained = () => { cleanup(); resolve(); };
        const disconnected = () => { cleanup(); reject(new Error('Download closed')); };
        const failed = () => { cleanup(); reject(new Error('Download failed')); };
        res.once('drain', drained); res.once('close', disconnected); res.once('error', failed);
      });
    }
    async function rows(name, sql, format = value => value) {
      await write(',"' + name + '":[');
      let cursor = 0, first = true;
      while (true) {
        // Read one bounded page at a time from an immutable snapshot.
        const page = snapshot.prepare(sql).all(projectId, cursor);
        if (!page.length) break;
        for (const row of page) {
          const { export_cursor, ...data } = row;
          cursor = export_cursor;
          await write((first ? '' : ',') + JSON.stringify(format(data))); first = false;
        }
      }
      await write(']');
    }
    try {
      directory = await fs.mkdtemp(path.join(os.tmpdir(), 'support-export-'));
      const target = path.join(directory, 'snapshot.sqlite');
      await db.backup(target);
      snapshot = new Database(target, { readonly: true, fileMustExist: true });
      const project = snapshot.prepare('SELECT name,website_url,theme_json,created_at FROM projects WHERE id = ?').get(projectId);
      if (!project) throw new Error('Workspace missing');
      const { theme_json, ...profile } = project;
      res.set('Content-Type', 'application/json; charset=utf-8');
      res.set('Content-Disposition', 'attachment; filename="support-workspace-' + new Date().toISOString().slice(0,10) + '.json"');
      res.set('Cache-Control', 'no-store');
      await write(JSON.stringify({ format: '24-7support-workspace', version: 1, exportedAt: new Date().toISOString(), workspace: { ...profile, theme: JSON.parse(theme_json) } }).slice(0,-1));
      await rows('customers', 'SELECT rowid AS export_cursor,id,name,email,wallet,x_username,created_at FROM customers WHERE project_id = ? AND rowid > ? ORDER BY rowid LIMIT 25');
      await rows('conversations', 'SELECT rowid AS export_cursor,id,customer_id,status,page_url,created_at,updated_at FROM conversations WHERE project_id = ? AND rowid > ? ORDER BY rowid LIMIT 25');
      await rows('messages', 'SELECT m.rowid AS export_cursor,m.id,m.conversation_id,m.sender_type,m.sender_name,m.body,m.attachments_json,m.ai_generated,m.created_at FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.project_id = ? AND m.rowid > ? ORDER BY m.rowid LIMIT 1', row => {
        const { attachments_json, ai_generated, ...message } = row;
        return { ...message, attachments: JSON.parse(attachments_json || '[]'), aiGenerated: Boolean(ai_generated) };
      });
      await rows('privateNotes', 'SELECT rowid AS export_cursor,id,conversation_id,author_name,body,created_at FROM team_notes WHERE project_id = ? AND rowid > ? ORDER BY rowid LIMIT 25');
      await rows('savedReplies', 'SELECT rowid AS export_cursor,id,title,body,auto_send,sort_order FROM automation_templates WHERE project_id = ? AND rowid > ? ORDER BY rowid LIMIT 25');
      await rows('assignments', 'SELECT o.rowid AS export_cursor,o.conversation_id,u.email AS assignedTo FROM conversation_owners o JOIN conversations c ON c.id = o.conversation_id JOIN staff_users u ON u.id = o.user_id AND u.project_id = c.project_id WHERE c.project_id = ? AND o.rowid > ? ORDER BY o.rowid LIMIT 25');
      await write('}'); res.end();
    } catch {
      if (!res.headersSent && !closed) res.status(503).json({ error: 'Could not create the export. Please try again.' });
      else if (!closed) res.destroy();
    } finally {
      res.off('close', onClose);
      if (snapshot) snapshot.close();
      if (directory) {
        await fs.unlink(path.join(directory, 'snapshot.sqlite')).catch(() => {});
        await fs.rmdir(directory).catch(() => {});
      }
      exporting.delete(projectId);
    }
  });
}
module.exports = { registerWorkspaceData, serviceReadiness };
