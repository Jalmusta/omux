const {test} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {setTimeout: delay} = require('node:timers/promises');
const {terminalSessions} = require('../src/terminal.cjs');
const {identify, linuxAgent, windowsAgents} = require('../src/terminal-agents.cjs');
const {capture, copyText, indicators} = require('../src/terminal-tools.js');
const {codexStatus} = require('../src/codex-status.js');
const {assetForURL} = require('../src/assets.cjs');
const {bundleFiles} = require('../scripts/bundle.cjs');

test('native agents and interpreter launchers resolve only from the executable or script', () => {
  assert.equal(identify('C:\\Tools\\claude.exe'), 'claudecode');
  assert.equal(identify('node.exe','C:\\Program Files\\@google\\gemini-cli\\dist\\index.js'), 'gemini');
  assert.equal(identify('/usr/local/bin/agy'), 'antigravity');
  assert.equal(identify('codex-x86_64-pc-windows-msvc.exe'), 'codex');
  assert.equal(identify('python3','/usr/bin/aider'), 'other');
  assert.equal(identify('custom-ai-cli.exe'), 'other');
  assert.equal(identify('ssh-agent.exe'), null);
  assert.equal(identify('node','/home/codex/project.js'), null);
  assert.equal(identify('git','claude'), null);
});

test('Windows batches child process checks and keeps agent identities separate', async () => {
  const agents = await windowsAgents([17,24,35], async (_file,args,options) => {
    assert.equal(options.env.OMUX_PARENTS, '17,24,35');
    assert.ok(options.windowsHide);
    assert.ok(args.includes('-NoProfile'));
    return {stdout:JSON.stringify([[17,'node.exe','C:\\Tools\\codex.js'],[24,'claude.exe',''],[35,'git.exe','']])};
  });
  assert.deepEqual([...agents], [[17,'codex'],[24,'claudecode']]);
  const original = 'C:\\projects\\workspace\\\r\n  src\\main.js';
  assert.equal(copyText({original,cols:22,start:0,interactive:true}),'C:\\projects\\workspace\\src\\main.js');
});

test('Linux checks the foreground job, ignoring unrelated arguments', async () => {
  const files = {'/proc/23/stat':'23 (user ) shell) S 1 23 23 40 78 0', '/proc/78/cmdline':'node\0/usr/bin/pi\0codex\0'};
  assert.equal(await linuxAgent(23, async key => files[key]), 'pi');
});

test('Linux PTY emits an agent change and clears it after Ctrl+C',
  {skip:process.platform !== 'linux',timeout:15000}, async t => {
    const events = [];
    const id = randomUUID();
    const sessions = terminalSessions({isDestroyed:()=>false, send(event, key, data) {
      if (event === 'terminal:agent') events.push([key,data]);
    }});
    t.after(() => sessions.closeAll());
    await sessions.start({id,profile:'bash',cols:80,rows:24});
    sessions.write(id,'(exec -a agy sleep 10)\r');
    for (let i=0;i<60 && !events.length;i++) await delay(50);
    assert.deepEqual(events,[[id,'antigravity']]);
    sessions.write(id,'\x03');
    for (let i=0;i<60 && events.length<2;i++) await delay(50);
    assert.deepEqual(events.at(-1),[id,null]);
    assert.ok(sessions.running(id));
  });

test('workspace counts all panes and lists distinct live agents, focused first', () => {
  const models = [1,2,3,4].map(id=>({id}));
  const panes = new Map([[1,{session:1,agent:'claudecode'}],[2,{session:2,codex:true}],
    [3,{session:3,agent:'claudecode'}],[4,{session:null,agent:'other'}]]);
  assert.deepEqual(indicators(models,2,panes),{agents:['codex','claudecode'],detail:'Codex, Claude Code, 4 panes'});
  assert.equal(indicators([models[3]],4,panes).detail,'');
  const state = codexStatus();
  state.update('status','state=idle:app=codex');
  assert.equal(state.active(),true);
  state.update('status','state=clear');
  assert.equal(state.active(),false);
});

test('only bundled logos resolve as image resources', () => {
  const files = bundleFiles(require('node:path').resolve(__dirname,'..'));
  const logos = Object.keys(files).filter(name=>name.endsWith('.svg'));
  assert.equal(logos.length,9);
  for (const name of logos) assert.equal(assetForURL('omux://app/'+name, '.').type,'image/svg+xml');
  assert.equal(assetForURL('omux://app/agent-unknown.svg','.'),null);
});

for (const newline of ['\r\n','\n']) {
  test('copy retains original selection through redraw and repairs wrapped links '+JSON.stringify(newline),()=>{
    const original = ['https://example.com/','  abcdefghijklmnopqrst','  uvw   ',''].join(newline);
    const terminal = {cols:22,getSelection:()=>original,
      getSelectionPosition:()=>({start:{x:2,y:1},end:{x:0,y:4}})};
    const selection = capture(terminal, 'codex');
    terminal.cols = 80;
    terminal.getSelection = () => '';
    assert.equal(copyText(selection),'https://example.com/abcdefghijklmnopqrstuvw');
    assert.equal(copyText(selection,'verbatim'),original);
    assert.equal(capture(terminal), null);
  });
}

test('agent prose, indented code, emoji, and one-line mode', () => {
  const selection = {original:'  A very long line  \n  that wraps here\n\n    print("a  b") 👋',cols:20,start:0,interactive:true};
  assert.equal(copyText(selection),'  A very long line that wraps here\n\n    print("a  b") 👋');
  assert.equal(copyText({...selection,interactive:false}),'  A very long line\n  that wraps here\n\n    print("a  b") 👋');
  assert.equal(copyText(selection,'single'),'A very long line that wraps here print("a  b") 👋');
});
