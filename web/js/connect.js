// Connect screen for the hosted studio: setup steps per AI app, plus a live check that finds the local
// server, sees the AI app attach over MCP and confirms the first tool call.
import { SERVER, PORT, setPort, serverStatus } from './server.js';

const PH = '<path-to-folder>';
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const json = (o) => JSON.stringify(o, null, 2);
const std = (root) => json({ mcpServers: { mcstructure: { command: 'node', args: [`${root}/mcp/server.js`] } } });
const APPS = [
  { id: 'code', name: 'Claude Code', where: 'Run this in a terminal. Inside the project folder it also works with no setup, because the folder includes .mcp.json.', code: (r) => `claude mcp add mcstructure --scope user -- node "${r}/mcp/server.js"` },
  { id: 'desktop', name: 'Claude Desktop', where: 'Settings, Developer, Edit Config. Add this to claude_desktop_config.json, then restart Claude Desktop.', code: std },
  { id: 'anti', name: 'Antigravity', where: 'Agent panel menu, MCP Servers, Manage MCP Servers, View raw config. Add this to mcp_config.json.', code: std },
  { id: 'cursor', name: 'Cursor', where: 'Add this to ~/.cursor/mcp.json (Windsurf: ~/.codeium/windsurf/mcp_config.json, Gemini CLI: ~/.gemini/settings.json).', code: std },
  { id: 'vscode', name: 'VS Code', where: 'Create .vscode/mcp.json in your workspace (GitHub Copilot agent mode).', code: (r) => json({ servers: { mcstructure: { type: 'stdio', command: 'node', args: [`${r}/mcp/server.js`] } } }) },
  { id: 'codex', name: 'Codex', where: 'Add this to ~/.codex/config.toml.', code: (r) => `[mcp_servers.mcstructure]\ncommand = "node"\nargs = ["${r}/mcp/server.js"]` },
];
const INSTALL = 'git clone https://github.com/devsuki404/mcstructure-mcbe.git\ncd mcstructure-mcbe\nnpm install';
const TEST_PROMPT = 'Use the mcstructure tools to build a small stone tower with a torch on top.';
const ago = (t) => { const s = Math.round((Date.now() - t) / 1000); return s < 60 ? 'just now' : s < 3600 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`; };
const ICON = {
  copy: '<svg viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>',
  ok: '<svg viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>',
};

export class Connect {
  constructor() {
    this.app = localStorage.getItem('mcb-app') || 'code';
    this.status = null; this.root = PH; this.timer = null; this.resolve = null;
    this.el = document.createElement('div');
    this.el.className = 'connect hidden';
    document.body.appendChild(this.el);
    this.render();
    this.el.addEventListener('click', (e) => this.onClick(e));
    this.el.addEventListener('change', (e) => { if (e.target.id === 'cxPort') { const v = Number(e.target.value); if (v > 0 && v < 65536 && v !== PORT) setPort(v); } });
  }

  /** Show the screen until the server answers and the user opens the studio. Skips it for returning users. */
  async run() {
    const st = await serverStatus();
    if (st && localStorage.getItem('mcb-opened')) return st;
    this.show(false);
    return new Promise((res) => { this.resolve = res; });
  }

  show(canClose = true) {
    this.canClose = canClose;
    this.el.classList.remove('hidden');
    this.poll();
  }
  hide() { this.el.classList.add('hidden'); clearTimeout(this.timer); }

  async poll() {
    clearTimeout(this.timer);
    this.status = await serverStatus();
    if (this.status?.root) this.root = this.status.root;
    this.renderStatus();
    if (!this.el.classList.contains('hidden')) this.timer = setTimeout(() => this.poll(), 2000);
  }

  onClick(e) {
    const t = e.target.closest('[data-app],[data-copy],[data-act]'); if (!t) return;
    if (t.dataset.app) { this.app = t.dataset.app; localStorage.setItem('mcb-app', this.app); this.renderApp(); }
    if (t.dataset.copy) {
      const text = t.dataset.copy === 'install' ? INSTALL : t.dataset.copy === 'prompt' ? TEST_PROMPT : this.snippet();
      navigator.clipboard?.writeText(text); t.classList.add('done'); setTimeout(() => t.classList.remove('done'), 1200);
    }
    if (t.dataset.act === 'open' && this.status) {
      localStorage.setItem('mcb-opened', '1'); this.hide();
      if (this.resolve) { this.resolve(this.status); this.resolve = null; }
    }
    if (t.dataset.act === 'close' && this.canClose) this.hide();
  }

  snippet() { return APPS.find((a) => a.id === this.app).code(this.root); }

  render() {
    this.el.innerHTML = `
    <div class="cx">
      <header class="cx-top">
        <div class="brand"><span class="mark"><svg><use href="#i-cube"/></svg></span><span>MCStructure <em>Studio</em></span></div>
        <a class="cx-link" href="https://github.com/devsuki404/mcstructure-mcbe" target="_blank" rel="noopener">GitHub</a>
        <button class="btn cx-close" data-act="close">Back to studio</button>
      </header>
      <div class="cx-body">
        <section class="cx-steps">
          <div class="cx-label">Connect your AI</div>
          <h1>Build Minecraft structures by chatting with AI</h1>
          <p class="cx-lead">MCStructure Studio runs on your computer and connects to your AI app over MCP. This page finds it and shows every build live.</p>

          <div class="cx-step"><span class="num">1</span><div>
            <h3>Install it once</h3>
            <p>You need <a href="https://nodejs.org" target="_blank" rel="noopener">Node.js</a> 18 or newer and <a href="https://git-scm.com" target="_blank" rel="noopener">Git</a>. Then run:</p>
            <div class="cx-code"><pre>${esc(INSTALL)}</pre><button class="copy" data-copy="install" title="Copy">${ICON.copy}${ICON.ok}</button></div>
          </div></div>

          <div class="cx-step"><span class="num">2</span><div>
            <h3>Add it to your AI app</h3>
            <div class="seg cx-apps">${APPS.map((a) => `<button data-app="${a.id}">${a.name}</button>`).join('')}</div>
            <p class="cx-where"></p>
            <div class="cx-code"><pre class="cx-snippet"></pre><button class="copy" data-copy="snippet" title="Copy">${ICON.copy}${ICON.ok}</button></div>
            <p class="cx-hint"></p>
          </div></div>

          <div class="cx-step"><span class="num">3</span><div>
            <h3>Start your AI app</h3>
            <p>Your AI app starts the server by itself. To use the studio without an AI app, run <code>npm start</code> in the project folder.</p>
          </div></div>
        </section>

        <aside class="cx-status">
          <div class="cx-card">
            <h3>Connection</h3>
            <ul class="cx-checks">
              <li id="cxServer"><i></i><div><b>Server on this computer</b><span></span></div></li>
              <li id="cxClient"><i></i><div><b>AI app connected</b><span></span></div></li>
              <li id="cxVerify"><i></i><div><b>First tool call</b><span></span></div></li>
            </ul>
            <div class="cx-test">
              <p>To verify, send this to your AI:</p>
              <div class="cx-code small"><pre>${esc(TEST_PROMPT)}</pre><button class="copy" data-copy="prompt" title="Copy">${ICON.copy}${ICON.ok}</button></div>
            </div>
            <button class="btn primary cx-open" data-act="open" disabled>Open studio</button>
            <label class="cx-port">Port <input id="cxPort" class="input" type="number" min="1" max="65535" value="${PORT}"></label>
          </div>
          <p class="cx-note">Installed before? Run <code>git pull</code> in the project folder: the online studio needs version 0.4.0 or newer.</p>
          <p class="cx-note">If your browser asks to let this site use apps or devices on your computer, choose Allow. Works in Chrome, Edge and Firefox. Safari blocks connections to apps on your computer.</p>
        </aside>
      </div>
    </div>`;
    this.renderApp(); this.renderStatus();
  }

  renderApp() {
    const a = APPS.find((x) => x.id === this.app) || APPS[0];
    this.el.querySelectorAll('[data-app]').forEach((b) => b.classList.toggle('active', b.dataset.app === a.id));
    this.el.querySelector('.cx-where').textContent = a.where;
    this.el.querySelector('.cx-snippet').textContent = a.code(this.root);
    this.el.querySelector('.cx-hint').textContent = this.root === PH ? `Replace ${PH} with the full path of the cloned folder. Once the server is running, this page fills it in for you.` : 'Your folder path is filled in.';
  }

  renderStatus() {
    const st = this.status, m = st?.mcp || {};
    const set = (id, state, text) => { const li = this.el.querySelector('#' + id); li.className = state; li.querySelector('span').textContent = text; };
    set('cxServer', st ? 'ok' : 'wait', st ? `Found version ${st.version} at ${SERVER.replace('http://', '')}` : `Looking at ${SERVER.replace('http://', '')}...`);
    set('cxClient', m.client ? 'ok' : st ? 'wait' : 'off', m.client ? `${m.client}` : st ? 'Waiting for your AI app. Restart it after step 2.' : 'Needs the server first');
    set('cxVerify', m.lastCall ? 'ok' : st ? 'wait' : 'off', m.lastCall ? `Verified, ${m.calls} call${m.calls === 1 ? '' : 's'}, last ${ago(m.lastCall)}` : st ? 'Waiting for a build from your AI' : 'Needs the server first');
    this.el.querySelector('.cx-open').disabled = !st;
    this.el.querySelector('.cx-close').classList.toggle('hidden', !this.canClose);
    this.el.querySelector('.cx-test').classList.toggle('hidden', !!m.lastCall);
    if (this.root !== PH) this.renderApp();
  }
}
