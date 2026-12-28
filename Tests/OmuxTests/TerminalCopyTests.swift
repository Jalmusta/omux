import AppKit
import Testing
@testable import Omux

@MainActor
@Test func terminalCopyPreservesShellStructureAndSoftWraps() {
    let view = ShellView(frame: NSRect(x: 0, y: 0, width: 680, height: 400))
    let board = NSPasteboard.withUniqueName()
    defer { board.releaseGlobally() }
    view.getTerminal().resize(cols: 20, rows: 12)
    let command = "printf 'a  b' && echo long-text 👋"
    view.feed(text: "\u{1b}[32m\(command)\u{1b}[0m\r\n\r\n  alpha    beta    \r\n    next   ")
    view.selectAll()
    view.copySelection(to: board)
    #expect(board.string(forType: .string) == "\(command)\n\n  alpha    beta\n    next")
    view.copySelection(to: board, style: .singleLine)
    #expect(board.string(forType: .string) == "\(command) alpha    beta next")
    view.copySelection(to: board, style: .verbatim)
    #expect(board.string(forType: .string) == view.getSelection())
}

@MainActor
@Test func terminalCopyRepairsAgentWrapsAcrossRedraw() throws {
    let view = ShellView(frame: NSRect(x: 0, y: 0, width: 680, height: 400))
    let board = NSPasteboard.withUniqueName()
    defer { board.releaseGlobally() }
    view.codexActive = true
    view.getTerminal().resize(cols: 20, rows: 10)
    view.feed(text: "https://example.com/\r\n  some/path   \r\n  A very long line  \r\n  that wraps here\r\nnext")
    view.selection.setSelection(start: .init(col: 0, row: 4), end: .init(col: 0, row: 0))
    let event = try #require(NSEvent.mouseEvent(with: .leftMouseUp, location: .init(x: 2, y: 380),
        modifierFlags: [], timestamp: 0, windowNumber: 0, context: nil, eventNumber: 0, clickCount: 1, pressure: 0))
    view.mouseUp(with: event)
    let original = view.getSelection()
    view.dataReceived(slice: Array("\rupdated".utf8)[...])
    view.copySelection(to: board)
    #expect(board.string(forType: .string) == "https://example.com/some/path\n  A very long line that wraps here")
    #expect(view.selectedCommand == original)
    view.copySelection(to: board, style: .verbatim)
    #expect(board.string(forType: .string) == original)
}

@MainActor
@Test func terminalCopyJoinsLongAgentURLsFromPartialFirstRow() {
    let source = "https://example.com/\n  abcdefghijklmnopqrst\n  uvw?query=1\n\n  next paragraph"
    let copy = TerminalCopy(original: source, columns: 22, startColumn: 2, endsAtNextRow: false, interactive: true)
    #expect(copy.text(.normal) == "https://example.com/abcdefghijklmnopqrstuvw?query=1\n\n  next paragraph")
    #expect(copy.text(.verbatim) == source)
}

@MainActor
@Test func terminalCopyKeepsCodeListsAndRealNewlines() {
    let source = "let x = 2\n    print(x)\n\n• first\n• second\nhttps://example.com/\n  some/path"
    let shell = TerminalCopy(original: source, columns: 20, startColumn: 0, endsAtNextRow: false, interactive: false)
    #expect(shell.text(.normal) == source)
    let agent = TerminalCopy(original: source, columns: 20, startColumn: 0, endsAtNextRow: false, interactive: true)
    #expect(agent.text(.normal) == source.replacingOccurrences(of: "/\n  some/path", with: "/some/path"))
}

@MainActor
@Test func terminalCopyUsesFinalRowCellsAndPreservesShellBoundaries() {
    func copy(_ text: String, _ style: TerminalCopy.Style = .normal, start: Int = 0) -> String {
        TerminalCopy(original: text, columns: 20, startColumn: start, endsAtNextRow: false,
                     interactive: true).text(style)
    }
    let url = "https://example.com/" + String(repeating: "a", count: 19)
    let wide = "/tmp/" + String(repeating: "界", count: 7)
    for style in [TerminalCopy.Style.normal, .singleLine] {
        for prefix in [url, wide, url + "b"] {
            #expect(copy(prefix + "\n  file", style) == prefix + "file")
        }
        let partial = String(url.dropLast(2))
        #expect(copy(partial + "\n  file", style, start: 2) == partial + "file")
        #expect(copy("   ", style) == "   ")
    }
    let marks = "/tmp/" + String(repeating: "a\u{301}", count: 7) + "\n  file"
    #expect(copy(marks) == marks)
    #expect(copy("https://example.com/\n  if") == "https://example.com/if")
    let shell = "cd /some/long/path/\nif test -f README"
    #expect(copy(shell) == shell)
    let block = "if test -f README\nthen\n  echo ok\nfi"
    #expect(copy(block) == block)
    #expect(copy(block, .singleLine) == "if test -f README then echo ok fi")
    #expect(copy(block, .verbatim) == block)
}
