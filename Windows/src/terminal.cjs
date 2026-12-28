const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { MAX_PANES, isID, isProfile } = require('./workspace.cjs');
const { createWSLProfiles, wslDistribution } = require('./wsl.cjs');
const { linuxAgent, windowsAgents } = require('./terminal-agents.cjs');

function resolveShell(profile, env = process.env, exists = fs.existsSync) {
  if (process.platform === 'linux') {
    return profile === 'bash' && exists('/bin/bash')
      ? {name:'Bash',file:'/bin/bash',args:['-i']}
      : {name:'System shell',file:'/bin/sh',args:['-i']};
  }
  const systemRoot = env.SystemRoot || 'C:\\Windows';
  if (profile === 'cmd') {
    const file = path.win32.join(systemRoot, 'System32', 'cmd.exe');
    if (!exists(file)) throw new Error('Windows could not find cmd.exe. Restore Command Prompt, then choose Restart Shell.');
    return { name: 'Command Prompt', file, args: ['/d'] };
  }
  const programFiles = env.ProgramW6432 || env.ProgramFiles || 'C:\\Program Files';
  const pwsh = path.win32.join(programFiles, 'PowerShell', '7', 'pwsh.exe');
  if (profile === 'powershell' && exists(pwsh)) return { name: 'PowerShell 7', file: pwsh, args: ['-NoLogo'] };
  return {
    name: 'Windows PowerShell',
    file: path.win32.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    args: ['-NoLogo']
  };
}

function isDirectory(folder) {
  try { return fs.statSync(folder).isDirectory(); } catch { return false; }
}

function validSize(cols, rows) {
  return Number.isInteger(cols) && cols >= 2 && cols <= 500 && Number.isInteger(rows) && rows >= 1 && rows <= 300;
}

async function inspectAgents(pids) {
  if (process.platform === 'win32') return windowsAgents(pids);
  // An unreadable /proc entry is unknown, not a confirmed departure.
  const found = new Map();
  await Promise.all(pids.map(async pid => {
    try { found.set(pid, await linuxAgent(pid)); }
    catch { found.set(pid, undefined); }
  }));
  return found;
}

function terminalSessions(owner, {
  inspect = ['linux','win32'].includes(process.platform) ? inspectAgents : null,
  spawn = (...args) => require('node-pty').spawn(...args), shell = resolveShell, wsl = createWSLProfiles()
} = {}) {
  const live = new Map();
  const pendingExits = new Set();
  let timer, scanDue, scanning = false, failures = 0;
  const needsScan = entry => entry.retryAgent || entry.agent || entry.discoverUntil > Date.now();
  function discover(entry) {
    if (!inspect || entry.controller || !Number.isSafeInteger(entry.process?.pid)) return;
    entry.checkAgent = true;
    entry.discoverUntil = Date.now() + 12000;
    scheduleScan();
  }
  function scheduleScan(delay = 400) {
    if (scanning) return;
    const due = Date.now() + delay;
    if (timer && scanDue <= due) return;
    scanDue = due;
    clearTimeout(timer);
    timer = setTimeout(scanAgents, delay);
    timer.unref();
  }
  async function scanAgents() {
    timer = null;
    const candidates = [...live.values()].filter(entry =>
      entry.checkAgent || needsScan(entry));
    if (!candidates.length) return;
    scanning = true;
    for (const entry of candidates) {
      entry.checkAgent = false;
      // Only a completed observation can clear this, even after the discovery deadline.
      entry.retryAgent = true;
    }
    try {
      const found = await inspect(candidates.map(entry => entry.process.pid));
      failures = 0;
      for (const entry of candidates) {
        const pid = entry.process.pid;
        const agent = found.has(pid) ? found.get(pid) : null;
        if (agent === undefined) continue;
        entry.retryAgent = false;
        if (agent && !entry.checkAgent) entry.discoverUntil = 0;
        if (entry.agent !== agent) {
          entry.agent = agent;
          entry.send('terminal:agent', agent);
        }
      }
    } catch {
      // Preserve pending observations and back off while the shared inspector is unavailable.
      failures = Math.min(failures + 1, 5);
    } finally {
      scanning = false;
      if ([...live.values()].some(entry => entry.checkAgent)) scheduleScan();
      else if ([...live.values()].some(needsScan)) {
        scheduleScan(Math.min(60000, 4000 * 2 ** Math.max(0, failures - 1)));
      } else failures = 0;
    }
  }
  function close(id) {
    const entry = live.get(id);
    if (!entry) return;
    live.delete(id);
    entry.controller?.abort();
    try { entry.process?.kill(); } catch (error) {
      console.error('[Omux terminal] Could not close terminal:', error.message);
    }
  }
  return {
    wslProfiles: wsl.profiles,
    async start(request, folder) {
      const { id, profile, cols, rows } = request ?? {};
      if (!isID(id) || live.has(id) || !isProfile(profile) || !validSize(cols, rows) || live.size >= MAX_PANES) {
        throw new Error('Invalid terminal session request.');
      }
      const distribution = wslDistribution(profile);
      // The Windows launcher uses a local cwd. WSL chooses its Linux cwd via --cd.
      const cwd = distribution ? os.homedir() : folder ?? os.homedir();
      if (!isDirectory(cwd)) throw new Error('The project folder is unavailable. Choose Open Folder to continue.');
      const controller = distribution ? new AbortController() : null;
      const entry = { cols, rows, controller, directory: folder || os.homedir() };
      live.set(id, entry);
      try {
        const selected = distribution ? await wsl.shell(distribution, folder, controller.signal) : shell(profile);
        if (live.get(id) !== entry) return null;
        const env = { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor', TERM_PROGRAM: 'omux' };
        if (process.env.CODEX_CI === '1' && (process.env.TERM === 'dumb' || process.env.TERM_PROGRAM === 'omux')) {
          delete env.CODEX_CI;
          if (env.NO_COLOR === '1') delete env.NO_COLOR;
        }
        const term = spawn(selected.file, selected.args, {
          name: 'xterm-256color', cwd, cols: entry.cols, rows: entry.rows, env,
          useConpty: true, useConptyDll: true
        });
        entry.process = term;
        const { promise: exited, resolve } = Promise.withResolvers();
        const send = (event, value) => {
          if (live.get(id) === entry && !owner.isDestroyed()) owner.send(event, id, value);
        };
        entry.send = send;
        entry.agent = null;
        discover(entry);
        term.onExit(({ exitCode }) => {
          try {
            send('terminal:exit', exitCode);
          } finally {
            if (live.get(id) === entry) live.delete(id);
            pendingExits.delete(exited);
            resolve();
          }
        });
        pendingExits.add(exited);
        term.onData(data => send('terminal:output', data));
        return { name: selected.name, notice: selected.notice ?? '' };
      } catch (error) {
        if (controller?.signal.aborted) return null;
        close(id);
        throw error;
      }
    },
    directory: id => live.get(id)?.directory,
    instance: id => live.get(id),
    running: id => !!live.get(id)?.process,
    runningOrStarting: id => live.has(id),
    hasLive: () => live.size > 0,
    write(id, value) {
      if (typeof value !== 'string' || value.length > 64 * 1024) return;
      const entry = live.get(id);
      entry?.process?.write(value);
      if (entry?.process && !entry.controller && /[\r\n\x03\x04]/.test(value)) {
        discover(entry);
      }
    },
    resize(id, cols, rows) {
      const entry = live.get(id);
      if (!entry || !validSize(cols, rows) || (entry.cols === cols && entry.rows === rows)) return;
      entry.process?.resize(cols, rows);
      entry.cols = cols;
      entry.rows = rows;
      return true;
    },
    close,
    closeAll() {
      for (const id of live.keys()) close(id);
      return Promise.all(pendingExits);
    }
  };
}

module.exports = { isDirectory, resolveShell, terminalSessions };
