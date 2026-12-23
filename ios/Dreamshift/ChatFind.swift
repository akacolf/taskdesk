import SwiftUI

/// Find text in an open chat (port of web/find.ts and web/ChatFind.tsx).
enum ChatFind {
    /// The one search rule (SearchMatch.fold, docs/search.md): case and accents do not count, ß is ss. Line breaks stay, so
    /// two lines never join, and plain ASCII is folded right here: find reads every loaded message on each key.
    static func fold(_ s: String) -> String {
        var out: [UInt8] = []
        out.reserveCapacity(s.utf8.count)
        var rest: [UInt8] = []
        func flush() {
            guard !rest.isEmpty else { return }
            out.append(contentsOf: SearchMatch.fold(String(decoding: rest, as: UTF8.self)).utf8)
            rest.removeAll(keepingCapacity: true)
        }
        for u in s.utf8 {
            if u >= 0x80 { rest.append(u); continue }
            flush()
            out.append((0x41 ... 0x5A).contains(u) ? u + 32 : u)
        }
        flush()
        return String(decoding: out, as: UTF8.self)
    }

    private static let linkOrCode = try! NSRegularExpression(pattern: #"(`[^`\n]*`)|!?\[((?:[^\[\]`\n]|`[^`\n]*`)*)\]\((?:[^()\n]|\([^()\n]*\))*\)"#)
    private static let code = try! NSRegularExpression(pattern: #"`([^`\n]*)`"#)
    private static let underscores = try! NSRegularExpression(pattern: #"(^|[^\p{L}\p{N}_])(__?)(?=\S)(.+?)(?<=\S)\2(?![\p{L}\p{N}_])"#)

    /// A message as the chat shows it, without its Markdown marks (web/headline.ts `noMarks`): "Run `pnpm test` before" is
    /// "Run pnpm test before", a link is its text. Inline code keeps every sign it holds.
    static func noMarks(_ text: String) -> String {
        func replace(_ re: NSRegularExpression, _ s: String, _ with: String) -> String {
            re.stringByReplacingMatches(in: s, range: NSRange(location: 0, length: (s as NSString).length), withTemplate: with)
        }
        func plain(_ part: String) -> String {
            (part.contains("_") ? replace(underscores, part, "$1$3") : part).replacingOccurrences(of: "*", with: "").replacingOccurrences(of: "`", with: "")
        }
        let linked = text.contains("](") ? replace(linkOrCode, text, "$1$2") : text
        let ns = linked as NSString
        var out = ""
        var at = 0
        for m in code.matches(in: linked, range: NSRange(location: 0, length: ns.length)) {
            out += plain(ns.substring(with: NSRange(location: at, length: m.range.location - at))) + ns.substring(with: m.range(at: 1))
            at = m.range.location + m.range.length
        }
        return out + plain(ns.substring(from: at))
    }

    /// A text folded as written and as the chat shows it (nil: the same). Kept, as the open chat asks again on each draw.
    private final class Folded {
        let written: String
        let shown: String?
        init(_ text: String) {
            written = ChatFind.fold(text)
            shown = text.contains(where: { $0 == "*" || $0 == "_" || $0 == "`" || $0 == "[" }) ? ChatFind.fold(ChatFind.noMarks(text)) : nil
        }
    }

    private static let folded: NSCache<NSString, Folded> = {
        let c = NSCache<NSString, Folded>()
        c.totalCostLimit = 8_000_000
        return c
    }()

    /// Whether an event has `q` (folded): as written, or as the chat shows it.
    private static func hits(_ e: ChatEvent, _ q: String) -> Bool {
        let text = searchableText(e)
        let key = text as NSString
        let f = folded.object(forKey: key) ?? {
            let made = Folded(text)
            folded.setObject(made, forKey: key, cost: text.utf8.count * 3)
            return made
        }()
        return f.written.contains(q) || f.shown?.contains(q) == true
    }

    /// Searchable text of one event (messages, cards, status, tool summaries).
    static func searchableText(_ e: ChatEvent) -> String {
        var parts: [String] = []
        if let t = e.text, !t.isEmpty { parts.append(t) }
        if let q = e.question, !q.isEmpty { parts.append(q) }
        if let c = e.context, !c.isEmpty { parts.append(c) }
        if let s = e.summary, !s.isEmpty { parts.append(s) }
        if let l = e.label, !l.isEmpty { parts.append(l) }
        if let r = e.reason, !r.isEmpty { parts.append(r) }
        if let opts = e.options {
            for o in opts {
                parts.append(o.label)
                if let d = o.description { parts.append(d) }
            }
        }
        return parts.joined(separator: "\n")
    }

    /// Whether a single chat row (or any row inside a folded turn) matches `q`.
    private static func rowMatches(_ r: ChatRow, query q: String) -> Bool {
        switch r {
        case let .event(e):
            return hits(e, q)
        case let .tools(list):
            return list.contains(where: { hits($0, q) })
        case let .turn(_, inner, _, _, _):
            return inner.contains(where: { rowMatches($0, query: q) })
        case let .fileOverlaps(alerts):
            return alerts.contains(where: { hits($0, q) })
        }
    }

    /// IDs of rows/events that contain `query`, in reading order (oldest to newest).
    static func matchingRowIds(in rows: [ChatRow], query: String) -> [String] {
        let q = fold(query).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty else { return [] }
        return rows.filter { rowMatches($0, query: q) }.map(\.id)
    }

    /// Next match index wrapping around; -1 when there is no match.
    static func step(current: Int, count: Int, by delta: Int) -> Int {
        guard count > 0 else { return -1 }
        if current < 0 { return delta >= 0 ? 0 : count - 1 }
        return ((current + delta) % count + count) % count
    }

    /// Counter text: "3 of 12", "No results", or empty while query is blank.
    static func countLabel(current: Int, count: Int, query: String) -> String {
        guard !query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return "" }
        if count == 0 { return tr("No results") }
        return tr("{n} of {count}", ["n": current + 1, "count": count])
    }
}

/// Find bar shown at the top of an open chat when "Find in chat" is active.
struct ChatFindBar: View {
    @Binding var query: String
    let current: Int
    let total: Int
    let onStep: (Int) -> Void
    let onClose: () -> Void
    @FocusState private var focused: Bool

    var body: some View {
        let counter = ChatFind.countLabel(current: current, count: total, query: query)
        HStack(spacing: 8) {
            HStack(spacing: 6) {
                Image(systemName: "magnifyingglass").font(.footnote).foregroundStyle(Palette.inkMuted)
                TextField(tr("Find in this chat"), text: $query)
                    .font(.subheadline)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .submitLabel(.search)
                    .focused($focused)
                    .onSubmit { onStep(-1) }
                if !counter.isEmpty {
                    Text(counter)
                        .font(.caption.monospacedDigit())
                        .foregroundStyle(total == 0 ? Palette.danger : Palette.inkMuted)
                }
            }
            .padding(.horizontal, 10).padding(.vertical, 7)
            .background(Palette.surface, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).stroke(Palette.line, lineWidth: 1))

            Button { onStep(-1) } label: {
                Image(systemName: "chevron.up").font(.subheadline.weight(.semibold))
                    .frame(width: 30, height: 30)
            }
            .disabled(total == 0)
            .accessibilityLabel(tr("Older match"))

            Button { onStep(1) } label: {
                Image(systemName: "chevron.down").font(.subheadline.weight(.semibold))
                    .frame(width: 30, height: 30)
            }
            .disabled(total == 0)
            .accessibilityLabel(tr("Newer match"))

            Button(action: onClose) {
                Image(systemName: "xmark").font(.subheadline.weight(.semibold))
                    .frame(width: 30, height: 30)
            }
            .accessibilityLabel(tr("Close find"))
        }
        .foregroundStyle(Palette.ink)
        .padding(.horizontal, 12).padding(.vertical, 8)
        .background(Palette.bg)
        .overlay(alignment: .bottom) { Divider() }
        .onAppear { focused = true }
    }
}
