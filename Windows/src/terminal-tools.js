'use strict';

const terminalTools = (() => {
  const names = new Map(Object.entries({
    codex:'Codex', claudecode:'Claude Code', antigravity:'Antigravity', gemini:'Gemini CLI',
    opencode:'OpenCode', amp:'Amp', pi:'Pi', cursor:'Cursor Agent', githubcopilot:'GitHub Copilot', other:'AI CLI'
  }));

  function indicators(models, active, panes) {
    const ordered = models.map(model => panes.get(model.id));
    const agents = new Set();
    for (const pane of [panes.get(active), ...ordered]) {
      if (!pane?.session) continue;
      const agent = pane.codex ? 'codex' : pane.agent;
      if (names.has(agent)) agents.add(agent);
    }
    const details = Array.from(agents, agent => names.get(agent));
    if (models.length > 1) details.push(models.length + ' panes');
    return {agents:[...agents], detail:details.join(', ')};
  }

  function capture(terminal, agent) {
    const original = terminal.getSelection();
    if (!original) return null;
    const range = terminal.getSelectionPosition();
    return {original, cols:terminal.cols, start:range?.start.x ?? 0,
      nextRow:range?.end.x === 0 && range.end.y > range.start.y,
      interactive:!!agent || terminal.buffer.active.type === 'alternate' || terminal.modes.mouseTrackingMode !== 'none'};
  }

  // xterm already joins soft wraps. Only repair likely hard wraps drawn by a TUI.
  function copyText(selection, style = 'normal') {
    if (!selection) return '';
    const {original, cols, start, nextRow, interactive} = selection;
    if (style === 'verbatim') return original;
    const single = style === 'single';
    const newline = original.includes('\r\n') ? '\r\n' : '\n';
    const lines = original.split(/\r?\n/);
    if (nextRow && lines.at(-1) === '') lines.pop();
    let result = '', previous, gap, continued = false;
    for (const [index, raw] of lines.entries()) {
      let end = raw.length;
      while (end && raw[end-1] === ' ') end--;
      const line = raw.slice(0,end);
      const content = line.replace(/^ +/, '');
      if (single && !content) continue;
      const indent = line.length - content.length;
      let separator = newline;
      if (previous !== undefined) {
        const token = previous.slice(previous.lastIndexOf(' ') + 1);
        const path = /^(https?:\/\/|[~.]?\/|[a-z]:[\\/]|\\\\|\.\\)/i.test(token);
        if ((interactive || single) && content && (path || continued) && gap >= 0 && gap <= 2 &&
            indent <= 4 && !/^(-|•)/.test(content)) {
          separator = '';
        } else if (single || (interactive && gap >= 0 && gap <= 12 && indent <= 2 &&
            /^\p{Ll}/u.test(content) && content.split(' ', 1)[0].length + 2 >= gap &&
            /^[\p{L}\p{N} ,.'’-]*[\p{L}\p{N},]$/u.test(previous) && previous.trimStart().split(/ +/,3).length === 3)) {
          separator = ' ';
        }
        result += separator;
      }
      result += single || separator !== newline ? content : line;
      continued = separator === '' && !content.includes(' ');
      previous = line;
      gap = cols - (index === 0 ? start : 0) - Array.from(line).length;
    }
    return result;
  }
  return {indicators, capture, copyText};
})();

if (typeof module !== 'undefined') module.exports = terminalTools;
