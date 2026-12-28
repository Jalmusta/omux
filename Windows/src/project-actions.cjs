'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');

async function smallFile(file) {
  try {
    const stat = await fs.lstat(file);
    if (stat.isFile() && stat.size <= 65536) return await fs.readFile(file,'utf8');
  } catch { /* Project configuration is optional. */ }
  return '';
}
async function commands(folder) {
  if (!folder) return [];
  const raw = await smallFile(path.join(folder,'omux.json'));
  let items;
  try { items = JSON.parse(raw).commands; } catch { return []; }
  if (!Array.isArray(items)) return [];
  const names = new Set();
  const valid = s => typeof s === 'string' && s.trim() && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(s);
  return items.slice(0,48).filter(item => {
    if (!valid(item?.name) || !valid(item.command) || item.name.length > 60 || Buffer.byteLength(item.command)>2048) return false;
    const key = item.name.toLowerCase();
    if (names.has(key)) return false;
    names.add(key);
    return true;
  }).map(({name,command})=>({name,command}));
}
function ghostty(config) {
  const options = {}, theme = {};
  const colors = new Map([['background','background'],['foreground','foreground'],['cursor-color','cursor'],['selection-background','selectionBackground']]);
  const palette = 'black red green yellow blue magenta cyan white brightBlack brightRed brightGreen brightYellow brightBlue brightMagenta brightCyan brightWhite'.split(' ');
  for (const line of config.split(/\r?\n/)) {
    const [key,...rest] = line.split('=');
    const value = rest.join('=').trim().replace(/^"(.*)"$/,'$1');
    const name = key.trim();
    if (name === 'font-size' && +value >= 8 && +value <= 48) options.fontSize = +value;
    if (name === 'font-family' && /^[\w .-]{1,80}$/.test(value)) options.fontFamily = value + ', monospace';
    if (colors.has(name) && /^#[\da-f]{6}$/i.test(value)) theme[colors.get(name)] = value;
    const match = name === 'palette' && /^(\d|1[0-5])\s*=\s*(#[\da-f]{6})$/i.exec(value);
    if (match) theme[palette[+match[1]]] = match[2];
  }
  if (Object.keys(theme).length) options.theme = theme;
  return options;
}
async function appearance() {
  return ghostty(await smallFile(path.join(require('node:os').homedir(),'.config','ghostty','config')));
}
module.exports = {commands, appearance, ghostty};

module.exports.diff = async (folder, staged) => {
  if (!folder) throw Error('Open a project folder first.');
  const run = require('node:util').promisify(require('node:child_process').execFile);
  try {
    const args = ['-C',folder,'-c','core.fsmonitor=false','diff','--no-ext-diff','--no-textconv','--no-color'];
    if (staged === true) args.push('--cached');
    const {stdout} = await run('git', [...args,'--'], {maxBuffer:512*1024,timeout:10000,windowsHide:true});
    if (stdout.split('\n').length > 5000) throw Error();
    return stdout;
  } catch {
    throw Error('Check that Git is installed, the folder is a repository and the diff fits within 512 KB and 5,000 lines.');
  }
};

module.exports.issues = async (folder,state,page) => {
  if (!folder || !['open','closed','all'].includes(state) || !Number.isSafeInteger(page) || page<1)
    throw Error('Select a repository first.');
  const run = require('node:util').promisify(require('node:child_process').execFile);
  try {
    const {stdout} = await run('gh',['api','repos/{owner}/{repo}/issues?per_page=50&state='+state+'&page='+page],
      {cwd:folder,maxBuffer:8000000,timeout:20000,windowsHide:true,env:{...process.env,GH_PROMPT_DISABLED:'1',GH_HOST:'github.com'}});
    const data = JSON.parse(stdout);
    return {more:data.length===50,items:data.filter(r=>!r.pull_request).map(r=>({
      id:r.html_url,url:require('./account.cjs').workLink({kind:'GitHub',id:r.html_url}),
      title:r.title,status:'#'+r.number+' · '+r.state
    }))};
  } catch { throw Error('Check the repository and GitHub CLI sign-in, then refresh.'); }
};

module.exports.workspaceMenu = ({pinned,up,down,number}) => [
  {id:'pin',label:pinned ? 'Unpin Workspace' : 'Pin Workspace'},
  {type:'separator'},
  {id:'rename',label:'Rename Workspace…'},
  {id:'details',label:'Edit Workspace Details…'},
  {id:'build',label:'Build Status and Log…'},
  {id:'pr',label:'Pull Request Status…'},
  {id:'open',label:Number.isSafeInteger(number) ? 'Open PR #'+number : 'Open PR'},
  {type:'separator'},
  {id:'up',label:'Move Up',enabled:!!up},
  {id:'down',label:'Move Down',enabled:!!down}
];

module.exports.activity = async (folder,kind,run = require('node:util').promisify(require('node:child_process').execFile)) => {
  if (!folder || !['pr','build'].includes(kind)) throw Error('Choose a Git repository first.');
  const options = {cwd:folder,timeout:15000,windowsHide:true,maxBuffer:1024*1024,
    env:{...process.env,GH_PROMPT_DISABLED:'1',GH_HOST:'github.com'}};
  const build = kind === 'build';
  try {
    const currentBranch = async () => (await run('git',['branch','--show-current'],options)).stdout.trim();
    const branch = await currentBranch();
    if (!branch) throw Error();
    // Let gh resolve fork ownership. A local branch can track a differently named remote ref.
    const upstream = build ? '' : (await run('git',['for-each-ref','--format=%(upstream:remoteref)',
      'refs/heads/'+branch],options)).stdout.trim().replace(/^refs\/heads\//,'');
    const args = build
      ? ['run','list','--branch='+branch,'--limit=30','--json','name,displayTitle,status,conclusion,url']
      : ['pr','view','--json','number,title,state,reviewDecision,statusCheckRollup,url,headRefName'];
    const result = JSON.parse((await run('gh',args,options)).stdout);
    const row = build ? (result.find(item=>/\bbuild\b/i.test(item.name)) ?? result[0]) : result;
    if (!build && (row.headRefName !== (upstream || branch) || await currentBranch() !== branch)) {
      throw Error('Checkout changed during PR lookup.');
    }
    const path = build ? 'actions/runs/\\d+' : 'pull/'+row.number;
    if ((!build && !Number.isSafeInteger(row.number)) ||
        !new RegExp('^https://github\\.com/[\\w.-]+/[\\w.-]+/'+path+'$').test(row.url)) throw Error();
    const lines = build ? [row.name,row.displayTitle,row.conclusion || row.status]
      : ['#'+row.number+' '+row.title,row.state,row.reviewDecision,
         ...(row.statusCheckRollup || []).map(c => (c.name || c.context)+' · '+(c.conclusion || c.status || c.state))];
    return {branch,number:row.number,url:row.url,text:[branch,...lines].filter(Boolean).join('\n')};
  } catch {
    throw Error('No '+(build?'workflow run':'pull request')+' available for this branch. Check the repository and GitHub CLI sign-in.');
  }
};
