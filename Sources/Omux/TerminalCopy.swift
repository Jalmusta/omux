import Foundation

/// Keep the original selection and its geometry together. A TUI may repaint or
/// resize between mouse-up and Copy. Explain and repaint matching use the original.
struct TerminalCopy {
    enum Style { case normal, singleLine, verbatim }

    let original: String
    let columns: Int
    let startColumn: Int
    let endsAtNextRow: Bool
    let interactive: Bool

    func text(_ style: Style) -> String {
        if style == .verbatim { return original }
        // SwiftTerm has already joined soft wraps and removed wide-cell placeholders.
        // Do not split the buffer into physical rows again.
        var lines = original.split(separator: "\n", omittingEmptySubsequences: false)
        if endsAtNextRow, lines.last?.isEmpty == true { lines.removeLast() }
        var result = ""
        var previous: Substring?
        var previousGap = 0
        var continuesToken = false
        for (index, raw) in lines.enumerated() {
            var line = raw
            while line.last == " " { line.removeLast() }
            let content = line.drop(while: { $0 == " " })
            if style == .singleLine && content.isEmpty { continue }
            var join = ""
            if let previous {
                join = separator(after: previous, before: content, gap: previousGap,
                                 indent: line.count - content.count, continuesToken: continuesToken, style: style)
                continuesToken = join.isEmpty && !content.contains(" ")
            }
            result += join
            result += style == .singleLine || (previous != nil && join != "\n") ? content : line
            previous = line
            previousGap = columns - (index == 0 ? startColumn : 0) - line.count
        }
        return result
    }

    private func separator(after line: Substring, before next: Substring, gap: Int, indent: Int,
                           continuesToken: Bool, style: Style) -> String {
        guard interactive || style == .singleLine, !line.isEmpty, !next.isEmpty else { return "\n" }
        let token = line.lastIndex(of: " ").map { line[line.index(after: $0)...] } ?? line
        let link = token.hasPrefix("https://") || token.hasPrefix("http://")
        let path = token.hasPrefix("/") || token.hasPrefix("~/") || token.hasPrefix("./")
        // Agents hard-wrap long tokens and paint a fresh left gutter on each row.
        // A URL or path split at the right margin must not gain a space.
        if (link || path || continuesToken), (0...2).contains(gap),
           indent <= 4, next.first != "-", !next.hasPrefix("•") {
            return ""
        }
        if style == .singleLine { return " " }
        // Only reflow likely word wraps. Preserve blank lines, lists, changes
        // in code indentation and short lines even in a full-screen terminal.
        guard (0...12).contains(gap), indent <= 2,
              let last = line.last, last.isLetter || last.isNumber || last == ",",
              let first = next.first, first.isLowercase,
              line.split(separator: " ", maxSplits: 2).count >= 3,
              line.allSatisfy({ $0.isLetter || $0.isNumber || " ,.'’-".contains($0) }),
              let word = next.split(separator: " ", maxSplits: 1).first,
              word.count + 2 >= gap else { return "\n" }
        return " "
    }
}
