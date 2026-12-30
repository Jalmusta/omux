'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');

function identify(file, script = '') {
  const base = value => path.win32.basename(value).toLowerCase().replace(/\.(exe|cmd|bat)$/, '');
  let name = base(file);
  if (/^(node|bun|deno|python(?:3(?:\.\d+)?)?)$/.test(name)) {
    if (!script || script.startsWith('-')) return null;
    const normalized = script.replaceAll('\\','/');
    if (normalized.includes('/@anthropic-ai/claude-code/')) return 'claudecode';
    if (normalized.includes('/@google/gemini-cli/')) return 'gemini';
    if (normalized.includes('/pi-coding-agent/')) return 'pi';
    name = base(script).replace(/\.(m?js|cjs|py)$/, '');
  }
  if (/^codex(?:-cli|-(?:aarch64|x86_64)-(?:unknown-linux-(?:gnu|musl)|pc-windows-msvc))?$/.test(name)) return 'codex';
  if (/^claude(?:-?code)?$/.test(name)) return 'claudecode';
  if (['agy','antigravity','antigravity-cli'].includes(name)) return 'antigravity';
  if (['gemini','gemini-cli'].includes(name)) return 'gemini';
  if (['opencode','amp','pi'].includes(name)) return name;
  if (name === 'cursor-agent') return 'cursor';
  if (['copilot','github-copilot'].includes(name)) return 'githubcopilot';
  if (/(^|-)(ai-cli|coding-agent)$/.test(name) ||
      ['aider','goose','qwen','qwen-code','kiro-cli','droid','vibe','grok','cline','kilo','crush','forgecode','openhands'].includes(name)) return 'other';
  return null;
}

async function linuxAgent(pid, read = fs.readFile) {
  // Field 8 is the foreground process group. The command in parentheses can contain spaces.
  const stat = await read('/proc/'+pid+'/stat', 'utf8');
  const group = Number(stat.slice(stat.lastIndexOf(')')+2).split(' ')[5]);
  if (!Number.isSafeInteger(group) || group <= 0) return null;
  const [file, script] = (await read('/proc/'+group+'/cmdline','utf8')).split('\0',2);
  return identify(file, script);
}

// Batch the shell PIDs into one hidden, read-only query. Only return the executable
// and first launcher argument for interpreters, never the user's prompt.
async function windowsAgents(pids, run = promisify(execFile)) {
  const powershell = path.join(process.env.SystemRoot || 'C:\\Windows','System32/WindowsPowerShell/v1.0/powershell.exe');
  const command = String.raw`
    $ErrorActionPreference='Stop'
    [Console]::OutputEncoding=[Text.Encoding]::UTF8
    $rows=@()
    $parents=@{}
    foreach ($p in $env:OMUX_PARENTS.Split(',')) { $parents[[int]$p]=[int]$p }
    foreach ($depth in 1..2) {
      if (!$parents.Count) { break }
      $filter=($parents.Keys | ForEach-Object { "ParentProcessId=$_" }) -join ' OR '
      $next=@{}
      foreach ($child in Get-CimInstance Win32_Process -Filter $filter) {
        $root=$parents[[int]$child.ParentProcessId]
        $script=''
        if ($child.Name -match '^(node|bun|deno|python[0-9.]*)\.exe$' -and
            $child.CommandLine -match '^\s*(?:"[^"]+"|\S+)\s+(?:"([^"]+)"|(\S+))') {
          $script=$Matches[1]+$Matches[2]
        }
        if ($child.Name -eq 'cmd.exe') { $next[[int]$child.ProcessId]=$root }
        $rows+=,@($root,$child.Name,$script)
      }
      $parents=$next
    }
    ConvertTo-Json -InputObject $rows -Compress
  `;
  const {stdout} = await run(powershell,['-NoProfile','-NonInteractive','-Command',command],{
    windowsHide:true,timeout:6000,env:{...process.env,OMUX_PARENTS:pids.join(',')}
  });
  const found = new Map();
  for (const [parent,file,script] of JSON.parse(stdout)) {
    const agent = identify(file,script);
    if (agent) found.set(parent,agent);
  }
  return found;
}

module.exports = {identify, linuxAgent, windowsAgents};
