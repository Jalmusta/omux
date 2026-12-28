import Foundation
import OmuxSessions
import Testing
@testable import Omux

@MainActor
@Test func sidebarRecognizesAgentLaunchers() {
    #expect(SidebarAgent.identify("/opt/homebrew/bin/codex") == .codex)
    #expect(SidebarAgent.identify("claude") == .claude)
    #expect(SidebarAgent.identify("/home/user/.local/share/claude/versions/2.1.0") == .claude)
    #expect(SidebarAgent.identify("agy") == .antigravity)
    #expect(SidebarAgent.identify("antigravity") == .antigravity)
    #expect(SidebarAgent.script("/opt/homebrew/bin/gemini") == .gemini)
    #expect(SidebarAgent.script("/opt/lib/@anthropic-ai/claude-code/cli.js") == .claude)
    #expect(SidebarAgent.identify("aider") == .other)
    #expect(SidebarAgent.identify("custom-ai-cli") == .other)
    #expect(SidebarAgent.identify("ssh-agent") == nil)
    #expect(SidebarAgent.identify("node") == nil)
    #expect(SidebarAgent.script("/tmp/codex-project/test.js") == nil)
    #expect(SidebarAgent.identify("git") == nil)
    for agent in SidebarAgent.allCases where agent != .other {
        #expect(agent.image?.isValid == true)
    }
}

@MainActor
@Test func sidebarFollowsLiveAgentsAndCountsAllTabs() throws {
    let directory = FileManager.default.temporaryDirectory
    let id = UUID()
    let hub = SessionHub()
    let command = WorkspaceConnection.Command(executable: "/bin/sleep", arguments: ["60"])
    let first = TerminalSession(directory: directory, workspaceID: id, hub: hub, localCommand: command)
    let second = TerminalSession(directory: directory, workspaceID: id, hub: hub, localCommand: command)
    defer { first.close(); second.close() }
    let left = Pane(Surface(content: .terminal(first)))
    let right = Pane(Surface(content: .terminal(second)))
    let tree = PaneTree.split(UUID(), .right, .leaf(left), .leaf(right))
    let workspace = Workspace(id: id, folder: directory, tree: tree)
    func indicators() -> WorkspaceIndicators {
        WorkspaceIndicators(tabs: workspace.tree.panes.flatMap(\.tabs), focusedID: workspace.focusedPane.selectedID)
    }

    first.setTerminalTitle(source: first.view, title: "Codex")
    #expect(indicators().agents.isEmpty)
    #expect(WorkspaceIndicators(tabs: left.tabs, focusedID: left.selectedID).summary.isEmpty)
    first.view.feed(text: "\u{1b}]7501;state=working:app=codex\u{7}")
    let sessionID = UUID().uuidString
    func hook(_ kind: AgentHookEvent.Kind) {
        second.reportAgentEvent(.init(provider: .claude, kind: kind, sessionID: sessionID, directory: nil))
    }
    hook(.sessionStart)
    #expect(indicators().summary == "Codex, Claude Code, 2 tabs")
    workspace.focusedPaneID = right.id
    hook(.stop)
    #expect(indicators().agents == [.claude, .codex])
    let file = try FileDocument(url: URL(fileURLWithPath: #filePath))
    right.add(Surface(content: .file(file)))
    #expect(indicators().summary == "Codex, Claude Code, 3 tabs")
    hook(.sessionEnd)
    #expect(indicators().agents == [.codex])
    second.reportAgentEvent(.init(provider: .codex, kind: .sessionStart, sessionID: sessionID, directory: nil))
    #expect(indicators().agents == [.codex])
    second.reportAgentEvent(.init(provider: .codex, kind: .sessionEnd, sessionID: sessionID, directory: nil))
    first.view.feed(text: "\u{1b}]7501;state=clear\u{7}")
    #expect(indicators().summary == "3 tabs")
    hook(.sessionStart)
    second.close()
    #expect(indicators().agents.isEmpty)
}

@MainActor
@Test func sidebarDetectsForegroundAgentWithoutHooksAndClearsOnExit() async throws {
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString, directoryHint: .isDirectory)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false)
    defer { try? FileManager.default.removeItem(at: directory) }
    try Data("import time\ntime.sleep(30)\n".utf8).write(to: directory.appending(path: "agy"))
    let terminal = TerminalSession(directory: directory, workspaceID: UUID(), hub: SessionHub(),
                                   localCommand: .init(executable: "/bin/zsh", arguments: ["-f"]))
    defer { terminal.close() }
    terminal.send(Data("sleep 1; /usr/bin/python3 ./agy\r".utf8))
    for _ in 0..<100 where terminal.sidebarAgent == nil { try await Task.sleep(for: .milliseconds(30)) }
    #expect(terminal.sidebarAgent == .antigravity)
    terminal.send(Data([3]))
    for _ in 0..<100 where terminal.sidebarAgent != nil { try await Task.sleep(for: .milliseconds(30)) }
    #expect(terminal.isRunning)
    #expect(terminal.sidebarAgent == nil)
}

@MainActor
@Test func nestedShellClearsDepartedAgentLogo() async throws {
    let terminal = TerminalSession(directory: FileManager.default.temporaryDirectory,
                                   workspaceID: UUID(), hub: SessionHub(),
                                   localCommand: .init(executable: "/bin/zsh", arguments: ["-f"]))
    defer { terminal.close() }
    terminal.send(Data("/bin/bash --noprofile --norc -i\r".utf8))
    try await Task.sleep(for: .milliseconds(500))
    terminal.reportAgentEvent(.init(provider: .codex, kind: .sessionStart,
                                    sessionID: UUID().uuidString, directory: nil))
    #expect(terminal.sidebarAgent == .codex)
    terminal.send(Data("echo ready\r".utf8))
    for _ in 0..<100 where terminal.sidebarAgent != nil { try await Task.sleep(for: .milliseconds(30)) }
    #expect(terminal.isRunning)
    #expect(terminal.sidebarAgent == nil)
}
