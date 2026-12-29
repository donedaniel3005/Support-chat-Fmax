import React, { useEffect, useState } from 'react';
export function DeploymentNotice({ api }) {
  const [runtime, setRuntime] = useState(null);
  useEffect(() => {
    let active = true;
    api('/api/runtime').then(data => { if (active) setRuntime(data); }).catch(() => {});
    return () => { active = false; };
  }, []);
  if (!runtime?.temporaryData) return null;
  return <aside className="runtime-notice" aria-label="Deployment status"><strong>{runtime.mode === 'preview' ? 'Free preview' : 'Temporary storage'}</strong><span>Use sample data. Workspaces and conversations may reset.{runtime.mode === 'preview' ? ' Payments and external integrations are disabled.' : ''}</span></aside>;
}
export default function WorkspaceData({ api, apiUrl, token }) {
  const [readiness, setReadiness] = useState(null), [status, setStatus] = useState(''), [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    api('/api/projects/current/readiness', {}, token).then(data => { if (active) setReadiness(data); }).catch(error => { if (active) setStatus(error.error || 'Could not load service status.'); });
    return () => { active = false; };
  }, [token]);
  async function download() {
    if (busy) return;
    setBusy(true); setStatus('Preparing your workspace archive…');
    let url;
    try {
      const response = await fetch(apiUrl + '/api/projects/current/export', { headers: { Authorization: `Bearer ${token}` } });
      if (!response.ok) { const error = await response.json(); throw new Error(error.error || 'Could not download the export.'); }
      const file = await response.blob();
      if (!file.size) throw new Error('The export was empty. Please try again.');
      url = URL.createObjectURL(file);
      const link = document.createElement('a'); link.href = url; link.download = 'support-workspace-' + new Date().toISOString().slice(0,10) + '.json';
      document.body.appendChild(link); link.click(); link.remove();
      const objectUrl = url; setTimeout(() => URL.revokeObjectURL(objectUrl), 60000); url = null;
      setStatus('Archive downloaded. Keep it somewhere private; it includes customer conversations and private team notes.');
    } catch (error) { setStatus(error.message || 'The download was interrupted. Please retry.'); }
    finally { if (url) URL.revokeObjectURL(url); setBusy(false); }
  }
  return <section data-settings="data" className="workspace-data">
    <h2>Your workspace, in your hands.</h2><p>Download conversations, images, customer details, private notes, assignments, saved replies and branding as a JSON archive.</p>
    <p>Only workspace administrators can export. Passwords, session tokens, integration keys and billing records are excluded. This archive is for records and migration; database recovery still requires a full database backup.</p>
    <button type="button" className="sound-test" disabled={busy} onClick={download}>{busy ? 'Preparing archive…' : 'Download workspace archive'}</button>
    {status && <p role="status">{status}</p>}
    <h2>Service readiness</h2><p>These indicators check configuration. They do not confirm email delivery, successful payments or a tested database restore.</p>
    {readiness && <dl className="readiness-list">
      <div><dt>Password recovery email</dt><dd>{readiness.emailRecovery ? 'Configured — test delivery' : 'Not configured'}</dd></div>
      <div><dt>Automatic payments</dt><dd>{readiness.automaticPayments ? `Configured (${readiness.paymentEnvironment}) — test checkout` : 'Not configured'}</dd></div>
      <div><dt>Encrypted integration storage</dt><dd>{readiness.encryptedIntegrations ? 'Configured' : 'Not configured'}</dd></div>
      <div><dt>Database durability</dt><dd>{readiness.storage === 'persistent' ? 'Declared persistent — verify restore' : readiness.storage === 'ephemeral' ? 'Temporary storage — data can reset' : 'Persistence not verified'}</dd></div>
    </dl>}
  </section>;
}
