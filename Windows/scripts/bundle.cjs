const path = require('node:path');

function bundleFiles(root) {
  const app = [
    'mobile-screen.js', 'codex-status.js', 'project-actions.cjs', 'mobile-review.cjs', 'updates.js', 'updates.cjs', 'account.cjs', 'phone-files.cjs', 'phone-host.cjs', 'phone-transport.cjs', 'mobile.js',
    'local-preview.cjs', 'local-preview.js', 'local-preview-smoke.cjs',
    'main.cjs', 'assets.cjs', 'readiness.cjs', 'desktop-workspace.cjs', 'workspace.cjs', 'terminal.cjs', 'session-host.cjs', 'session-client.cjs',
    'wsl.cjs', 'preview-smoke.cjs', 'preload.cjs', 'index.html', 'renderer.js', 'terminal-replay.js', 'styles.css'
  ];
  return {
    'terminal-agents.cjs': path.join(root,'src/terminal-agents.cjs'),
    'terminal-tools.js': path.join(root,'src/terminal-tools.js'),
    ...Object.fromEntries(['codex','claudecode','antigravity','gemini','amp','opencode','pi','cursor','githubcopilot']
      .map(name => ['agent-'+name+'.svg', path.resolve(root,'../Sources/Omux/AgentIcons/'+name+'.svg')])),
    'LobeIcons-LICENSE.txt': path.resolve(root,'../Sources/Omux/AgentIcons/LobeIcons-LICENSE.txt'),
    ...Object.fromEntries(app.map(name => [name, path.join(root, 'src', name)])),
    'CommandRules.json': path.resolve(root, '../Sources/OmuxSessions/Resources/CommandRules.json'),
    'DesignPicker.txt': path.resolve(root, '../Sources/OmuxSessions/Resources/DesignPicker.txt'),
    'omux-icon.png': path.resolve(root, '../docs/branding/omux-icon.png'),
    'qrcode.js': path.join(root, 'node_modules/qrcode-generator/qrcode.js'),
    'xterm.js': path.join(root, 'node_modules/@xterm/xterm/lib/xterm.js'),
    'xterm.css': path.join(root, 'node_modules/@xterm/xterm/css/xterm.css'),
    'fit.js': path.join(root, 'node_modules/@xterm/addon-fit/lib/addon-fit.js'),
    'xterm-LICENSE': path.join(root, 'node_modules/@xterm/xterm/LICENSE'),
    'xterm-fit-LICENSE': path.join(root, 'node_modules/@xterm/addon-fit/LICENSE')
  };
}

module.exports = { bundleFiles };
