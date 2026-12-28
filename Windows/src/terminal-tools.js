'use strict';

const terminalTools = (() => {
  const names = new Map(Object.entries({
    codex:'Codex', claudecode:'Claude Code', antigravity:'Antigravity', gemini:'Gemini CLI',
    opencode:'OpenCode', amp:'Amp', pi:'Pi', cursor:'Cursor Agent', githubcopilot:'GitHub Copilot', other:'AI CLI'
  }));

  // Only confirmed process changes reach the renderer. Keep permission state separate.
  function agentChanged(pane, agent) {
    if (pane.agent === 'codex' && agent !== 'codex') {
      pane.codex = false;
      pane.output?.departed(pane.pendingOutput());
    }
    pane.agent = agent;
  }

  // xterm parses writes asynchronously. Mark the last buffered byte from the
  // old process so a delayed OSC cannot restore its logo after a selection.
  function liveOutput(terminal) {
    let boundary = null;
    return {
      acceptsStatus() { return !boundary; },
      departed(queue) {
        const current = boundary = {};
        const drained = () => { if (boundary === current) boundary = null; };
        if (queue) queue.push(drained);
        else terminal.write('', drained);
      },
      flush(queue, done) {
        let start = 0;
        for (let i = 0; i < queue.length; i++) {
          if (typeof queue[i] !== 'function') continue;
          terminal.write(queue.slice(start, i).join(''), queue[i]);
          start = i + 1;
        }
        if (start < queue.length || done) terminal.write(queue.slice(start).join(''), done);
      }
    };
  }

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

  const graphemes = new Intl.Segmenter(undefined, {granularity:'grapheme'});
  const shellBoundary = /^(?:then|elif|else|fi|do|done|esac|if|for|while|until|case)(?:[\s;]|$)/;
  function remainingCells(line, cols, start) {
    if (/^[\x00-\x7f]*$/.test(line)) return (cols - (start + line.length) % cols) % cols;
    let column = start;
    for (const {segment} of graphemes.segment(line)) {
      if (/^[\p{M}\p{Cf}]+$/u.test(segment)) continue;
      // East Asian wide/fullwidth and emoji clusters occupy two terminal cells.
      const wide = /[\p{Emoji_Presentation}\ufe0f\u1100-\u115f\u2329\u232a\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe10-\ufe19\ufe30-\ufe6f\uff01-\uff60\uffe0-\uffe6\u{1b000}-\u{1b2ff}\u{20000}-\u{3fffd}]/u.test(segment);
      const width = wide ? 2 : 1;
      if (column + width > cols) column = 0;
      column += width;
    }
    return cols - column;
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
        const pathSegment = /[\\/]$/.test(token) && !/[\s;]/.test(content);
        if (!single && !pathSegment && shellBoundary.test(content)) {
          separator = newline;
        } else if ((interactive || single) && content && (path || continued) && gap >= 0 && gap <= 2 &&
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
      gap = remainingCells(line, cols, index === 0 ? start : 0);
    }
    return result || original;
  }
  return {agentChanged, liveOutput, indicators, capture, copyText};
})();

if (typeof module !== 'undefined') module.exports = terminalTools;
