import AppKit
import OmuxSessions
import SwiftUI

enum SidebarAgent: String, CaseIterable {
    case codex, claude = "claudecode", antigravity, gemini, opencode, amp, pi, cursor
    case copilot = "githubcopilot"
    case other

    init(_ provider: AgentProvider) {
        switch provider {
        case .codex: self = .codex
        case .claude: self = .claude
        case .opencode: self = .opencode
        case .amp: self = .amp
        case .pi: self = .pi
        }
    }

    var title: String {
        switch self {
        case .codex: "Codex"
        case .claude: "Claude Code"
        case .antigravity: "Antigravity"
        case .gemini: "Gemini CLI"
        case .opencode: "OpenCode"
        case .amp: "Amp"
        case .pi: "Pi"
        case .cursor: "Cursor Agent"
        case .copilot: "GitHub Copilot"
        case .other: "AI CLI"
        }
    }

    static func identify(_ executable: String) -> Self? {
        // The native Claude installer can resolve the launcher to a version-numbered file.
        if executable.contains("/claude/versions/") { return .claude }
        let name = (executable as NSString).lastPathComponent.lowercased()
        switch name {
        case "codex", "codex-cli", "codex-aarch64-apple-darwin", "codex-x86_64-apple-darwin": return .codex
        case "claude", "claude-code", "claudecode": return .claude
        case "agy", "antigravity", "antigravity-cli": return .antigravity
        case "gemini", "gemini-cli": return .gemini
        case "opencode": return .opencode
        case "amp": return .amp
        case "pi": return .pi
        case "cursor-agent": return .cursor
        case "copilot", "github-copilot": return .copilot
        case "aider", "goose", "qwen", "qwen-code", "kiro-cli", "droid", "vibe", "grok",
             "cline", "kilo", "crush", "forgecode", "openhands", "ai-cli", "coding-agent": return .other
        default:
            if name.hasSuffix("-ai-cli") || name.hasSuffix("-coding-agent") { return .other }
            return nil
        }
    }

    // Only consider the launcher script, never prompt arguments, titles or terminal output.
    static func script(_ path: String) -> Self? {
        guard !path.hasPrefix("-") else { return nil }
        if path.contains("/@anthropic-ai/claude-code/") { return .claude }
        if path.contains("/@google/gemini-cli/") { return .gemini }
        if path.contains("/@mariozechner/pi-coding-agent/") { return .pi }
        let script = path as NSString
        switch script.pathExtension {
        case "js", "mjs", "cjs", "py": return identify(script.deletingPathExtension)
        case "": return identify(path)
        default: return nil
        }
    }

    static func foreground(pid: pid_t, name: String) -> Self? {
        if let known = identify(name) { return known }
        if name.first?.isNumber == true {
            var path = [UInt8](repeating: 0, count: Int(MAXPATHLEN))
            guard proc_pidpath(pid, &path, UInt32(path.count)) > 0 else { return nil }
            return identify(String(decoding: path.prefix { $0 != 0 }, as: UTF8.self))
        }
        let runtime = name.lowercased()
        guard ["node", "bun", "deno", "python", "python3"].contains(runtime) || runtime.hasPrefix("python3.") else {
            return nil
        }
        // KERN_PROCARGS2 starts with argc, the executable path, padding, then argv.
        var mib = [CTL_KERN, KERN_PROCARGS2, pid]
        var length = 8192
        var buffer = [UInt8](repeating: 0, count: length)
        guard sysctl(&mib, 3, &buffer, &length, nil, 0) == 0, length > MemoryLayout<Int32>.size,
              buffer.withUnsafeBytes({ $0.loadUnaligned(as: Int32.self) }) >= 2 else { return nil }
        let fields = buffer.prefix(length).dropFirst(MemoryLayout<Int32>.size)
            .split(separator: 0, maxSplits: 3)
        guard fields.count >= 3 else { return nil }
        return script(String(decoding: fields[2], as: UTF8.self))
    }

    // Adapted from @lobehub/icons-static-svg 1.107.0. See AgentIcons/LobeIcons-LICENSE.txt.
    private static var images: [Self: NSImage] = [:]

    var image: NSImage? {
        guard self != .other else { return nil }
        if let image = Self.images[self] { return image }
        let bundle = Bundle.main.bundleURL.pathExtension == "app" ? Bundle.main : Bundle.module
        guard let url = bundle.url(forResource: rawValue, withExtension: "svg", subdirectory: "AgentIcons"),
              let image = NSImage(contentsOf: url) else { return nil }
        Self.images[self] = image
        return image
    }
}

struct WorkspaceIndicators {
    let tabCount: Int
    let agents: [SidebarAgent]

    init(tabs: [Surface], focusedID: UUID) {
        tabCount = tabs.count
        var distinct: [SidebarAgent] = []
        for tab in tabs {
            guard case .terminal(let terminal) = tab.content, let agent = terminal.sidebarAgent else { continue }
            if tab.id == focusedID {
                distinct.removeAll { $0 == agent }
                distinct.insert(agent, at: 0)
            } else if !distinct.contains(agent) {
                distinct.append(agent)
            }
        }
        agents = distinct
    }

    var summary: String {
        (agents.map(\.title) + (tabCount > 1 ? ["\(tabCount) tabs"] : [])).joined(separator: ", ")
    }
}

struct SidebarAgentLogo: View {
    let agent: SidebarAgent

    var body: some View {
        Group {
            if let image = agent.image {
                Image(nsImage: image).renderingMode(.original).resizable().scaledToFit()
            } else {
                // A command prompt with a four-point spark in place of the cursor.
                ZStack {
                    RoundedRectangle(cornerRadius: 3).strokeBorder(lineWidth: 1.25)
                        .frame(height: 14)
                    Path { path in
                        path.move(to: CGPoint(x: 3.5, y: 6))
                        path.addLine(to: CGPoint(x: 6.5, y: 9))
                        path.addLine(to: CGPoint(x: 3.5, y: 12))
                    }.stroke(style: StrokeStyle(lineWidth: 1.5, lineCap: .round, lineJoin: .round))
                    Image(systemName: "sparkle").font(.system(size: 8, weight: .bold)).offset(x: 3)
                }
            }
        }
        .frame(width: 18, height: 18)
        .accessibilityHidden(true)
    }
}

struct SidebarTabCount: View {
    let count: Int
    let active: Bool

    var body: some View {
        Text(String(count))
            .font(.system(size: 9, weight: .semibold).monospacedDigit())
            .foregroundStyle(active ? .white : Palette.text)
            .padding(.horizontal, 4)
            .frame(minWidth: 15, minHeight: 13)
            .background(.white.opacity(active ? 0.22 : 0.14), in: RoundedRectangle(cornerRadius: 3))
            .background {
                RoundedRectangle(cornerRadius: 3)
                    .trim(from: 0.36, to: 0.84)
                    .stroke(active ? .white : Palette.muted, lineWidth: 1)
                    .offset(x: -2, y: -2)
            }
            .padding(.leading, 2)
            .fixedSize()
            .accessibilityHidden(true)
    }
}
