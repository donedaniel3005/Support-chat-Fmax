const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { serviceReadiness } = require('../server/workspace-data');
test('preview remains disposable and blocks billing and credential integrations even with inherited provider configuration', { timeout: 20000 }, async t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'support-preview-test-'));
  const child = spawn(process.execPath, ['server/index.js'], { cwd: path.join(__dirname, '..'), stdio: 'pipe', env: {
    ...process.env, PORT:'4198', NODE_ENV:'production', DEPLOYMENT_MODE:'preview', DATABASE_PATH:path.join(dir,'test.sqlite'),
    ADMIN_EMAIL:'admin@example.com', ADMIN_PASSWORD:'admin12345', WHOP_API_KEY:'inherited-key-not-usable', WHOP_WEBHOOK_SECRET:'inherited-secret', SMTP_HOST:'example.invalid'
  } });
  let output = ''; child.stdout.on('data', d => output += d); child.stderr.on('data', d => output += d);
  t.after(async () => { if (child.exitCode === null) { child.kill(); await new Promise(resolve => child.once('exit', resolve)); } rmSync(dir,{recursive:true,force:true}); });
  const base = 'http://127.0.0.1:4198'; let ready = false;
  for (let i=0; i<100; i++) { try { ready = (await fetch(base+'/health')).ok; } catch {} if (ready) break; await new Promise(r => setTimeout(r,100)); }
  assert.ok(ready, output);
  assert.deepEqual(await (await fetch(base+'/api/runtime')).json(), { mode:'preview', temporaryData:true });
  const options = await (await fetch(base+'/api/billing/options')).json();
  assert.equal(Object.values(options.plans).some(Boolean), false);
  for (const [url, method] of [['/api/billing/checkout','POST'],['/api/projects/current/ai','PUT'],['/api/projects/current/webhooks','POST'],['/api/conversations/sample/ai-draft','POST']]) {
    assert.equal((await fetch(base+url, {method,headers:{'Content-Type':'application/json'},body:'{}'})).status,403);
  }
  assert.equal((await fetch(base+'/api/auth/forgot-password',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'sample@example.invalid'})})).status,503);
  const state = serviceReadiness({ DEPLOYMENT_MODE:'preview', STORAGE_DURABILITY:'persistent', SMTP_HOST:'smtp',SMTP_USER:'user',SMTP_PASSWORD:'secret',MAIL_FROM:'from',INTEGRATION_ENCRYPTION_KEY:'ab'.repeat(32) });
  assert.equal(state.storage,'ephemeral'); assert.equal(state.emailRecovery,false); assert.equal(state.encryptedIntegrations,false);
  assert.equal((await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'admin@example.com',password:'admin12345'})})).status,401);
});
