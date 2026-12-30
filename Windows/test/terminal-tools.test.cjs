const {test} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {setTimeout: delay} = require('node:timers/promises');
const {terminalSessions} = require('../src/terminal.cjs');
const {identify, linuxAgent, windowsAgents} = require('../src/terminal-agents.cjs');
const {agentChanged, liveOutput, capture, copyText, indicators} = require('../src/terminal-tools.js');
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

test('copy uses the final row of terminal cells and preserves shell boundaries', () => {
  const copy = (original, style, start = 0) => copyText({original,cols:20,start,interactive:true},style);
  const url = 'https://example.com/' + 'a'.repeat(19);
  const wide = '/tmp/' + '界'.repeat(7);
  for (const style of ['normal','single']) {
    for (const prefix of [url, wide, url+'b']) {
      assert.equal(copy(prefix+'\n  file',style),prefix+'file');
    }
    assert.equal(copy(url.slice(0,-2)+'\n  file',style,2),url.slice(0,-2)+'file');
    assert.equal(copy('   ',style),'   ');
  }
  const marks = '/tmp/' + 'a\u0301'.repeat(7) + '\n  file';
  assert.equal(copy(marks),marks);
  assert.equal(copy('https://example.com/\n  if'),'https://example.com/if');
  const shell = 'cd /some/long/path/\nif test -f README';
  assert.equal(copy(shell),shell);
  const block = 'if test -f README\nthen\n  echo ok\nfi';
  assert.equal(copy(block),block);
  assert.equal(copy(block,'single'),'if test -f README then echo ok fi');
  assert.equal(copy(block,'verbatim'),block);
});

test('only departure of an observed Codex process invalidates its OSC logo', () => {
  const pane = {codex:true, attention:true};
  agentChanged(pane, null);
  assert.equal(pane.codex,true);
  agentChanged(pane,'codex');
  agentChanged(pane,'claudecode');
  assert.deepEqual(pane,{codex:false,agent:'claudecode',attention:true});
  agentChanged(pane,'codex');
  pane.codex = true;
  agentChanged(pane,null);
  assert.equal(pane.codex,false);
});

test('selection buffers discard departed Codex logos before accepting fresh status', () => {
  const writes = [];
  const output = liveOutput({write:(data, done) => writes.push({data, done})});
  const pane = {agent:'codex', codex:true, output, pendingOutput:()=>queue};
  const queue = ['old'];
  agentChanged(pane, null);
  queue.push('new');
  output.flush(queue);
  assert.deepEqual(writes.map(w => w.data), ['old','new']);
  assert.equal(output.acceptsStatus(),false);
  writes[0].done();
  assert.equal(output.acceptsStatus(),true);
});

test('startup detection retries missing agents, survives a failed batch and stops polling idle panes', async t => {
  t.mock.timers.enable({apis:['Date','setTimeout']});
  const events = [], scans = [];
  let pid = 0;
  const sessions = terminalSessions({isDestroyed:()=>false,send:(_,id,value)=>events.push([id,value])},{
    shell:()=>({file:'shell',args:[]}),
    spawn:()=>({pid:++pid,onData(){},onExit(){},write(){},kill(){}}),
    inspect:async pids=>{
      scans.push(pids);
      if (scans.length === 1) return new Map([[1,'codex']]);
      if (scans.length === 2) throw Error('PowerShell timeout');
      if (scans.length === 3) return new Map([[2,'antigravity']]);
      return new Map();
    }
  });
  const first = randomUUID(), second = randomUUID();
  const profile = process.platform === 'linux' ? 'bash' : 'powershell';
  for (const id of [first,second]) await sessions.start({id,profile,cols:80,rows:24});
  const tick = async ms => { t.mock.timers.tick(ms); await Promise.resolve(); };
  // Repeated input in the second pane must not postpone the first pane's scan.
  for (let i=0;i<3;i++) {
    await tick(100);
    sessions.write(second,'agent\r');
  }
  await tick(100);
  assert.deepEqual(events,[[first,'codex']]);
  await tick(4000);
  assert.deepEqual(events,[[first,'codex']]);
  await tick(4000);
  assert.deepEqual(scans,[[1,2],[1,2],[1,2]]);
  assert.deepEqual(events.slice(1),[[first,null],[second,'antigravity']]);
  await tick(4000);
  assert.deepEqual(scans.at(-1),[2]);
  sessions.write(first,'agent\r');
  await tick(400);
  for (let i=0;i<5;i++) await tick(4000);
  assert.deepEqual(scans.slice(4),[[1],[1],[1]]);
  sessions.close(first);
  sessions.close(second);
});

test('unlabeled panes recover after an inspection outage longer than the discovery window', async t => {
  t.mock.timers.enable({apis:['Date','setTimeout']});
  let attempts = 0;
  const events = [];
  const sessions = terminalSessions({isDestroyed:()=>false,send:(_,id,value)=>events.push([id,value])},{
    shell:()=>({file:'shell',args:[]}),
    spawn:()=>({pid:42,onData(){},onExit(){},write(){},kill(){}}),
    inspect:async () => {
      if (++attempts <= 3) throw Error('busy');
      return new Map([[42,'codex']]);
    }
  });
  const id = randomUUID();
  await sessions.start({id,profile:process.platform === 'linux' ? 'bash' : 'powershell',cols:80,rows:24});
  for (const ms of [400,4000,8000,16000]) {
    t.mock.timers.tick(ms);
    await Promise.resolve();
  }
  assert.deepEqual(events,[[id,'codex']]);
  sessions.close(id);
});
