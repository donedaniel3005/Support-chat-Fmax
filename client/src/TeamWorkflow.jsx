import React, { useEffect, useRef, useState } from 'react';
export default function TeamWorkflow({ api, token, socket, conversationId }) {
  const [data, setData] = useState(null), [note, setNote] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const refreshRef = useRef(() => {}), pending = useRef(null);
  useEffect(() => {
    let active = true, sequence = 0;
    async function refresh() {
      const request = ++sequence;
      try { const result = await api(`/api/conversations/${conversationId}/team`, {}, token); if (active && request === sequence) setData(result); }
      catch (e) { if (active) setError(e.error || 'Could not load team activity.'); }
    }
    refreshRef.current = refresh; refresh();
    const update = event => { if (event.conversationId === conversationId) refresh(); };
    socket.on('team:updated', update);
    const timer = setInterval(refresh, 15000);
    return () => { active = false; clearInterval(timer); socket.off('team:updated', update); };
  }, [conversationId, token]);
  async function assign(userId) {
    setBusy(true); setError('');
    try { await api(`/api/conversations/${conversationId}/assignee`, { method:'PATCH', body:JSON.stringify({ userId:userId || null }) },token); await refreshRef.current(); }
    catch (e) { setError(e.error || 'Could not assign conversation.'); }
    finally { setBusy(false); }
  }
  async function addNote(event) {
    event.preventDefault(); if (!note.trim() || busy) return;
    if (!pending.current || pending.current.body !== note) pending.current = { body:note, requestId:crypto.randomUUID() };
    setBusy(true); setError('');
    try { await api(`/api/conversations/${conversationId}/notes`, { method:'POST', body:JSON.stringify(pending.current) },token); setNote(''); pending.current = null; await refreshRef.current(); }
    catch (e) { setError(e.error || 'Could not save note. Your draft is kept.'); }
    finally { setBusy(false); }
  }
  return <section className="team-workflow" aria-label="Private team workflow">
    <label>Assigned to<select aria-label="Assigned teammate" disabled={!data || busy} value={data?.assigneeId || ''} onChange={e => assign(e.target.value)}><option value="">Unassigned</option>{data?.teammates.map(user => <option key={user.id} value={user.id}>{user.email}</option>)}</select></label>
    <details><summary>Team notes {data?.notes.length ? `(${data.notes.length})` : ''}<span>Private to your workspace</span></summary>
      <p>Notes stay with your team. Customers, AI providers and outbound webhooks do not receive them. Showing the latest 100 notes.</p>
      <div className="team-note-list">{data?.notes.map(item => <article key={item.id}><small>{item.author_name} · {new Date(item.created_at).toLocaleString()}</small><p>{item.body}</p></article>)}</div>
      <form onSubmit={addNote}><label>Private note<textarea aria-label="Private team note" value={note} maxLength={4000} disabled={busy} placeholder="Leave context for your teammates…" onChange={e => setNote(e.target.value)} /></label><button disabled={busy || !data || !note.trim()}>{busy ? 'Saving…' : 'Add private note'}</button></form>
    </details>{error && <p role="alert">{error}</p>}
  </section>;
}
