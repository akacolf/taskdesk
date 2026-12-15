import SwiftUI

/// An orchestrator note in the chat: one short muted step line at the body size (icon + label, like a step); the reason
/// and the text only when opened. Web `OrchestratorNote` in Chat.tsx, Android `OrchestratorRow`.
struct OrchestratorRow: View {
    let event: ChatEvent
    @State private var open = false

    static func label(_ action: String?) -> String {
        switch action {
        case "continue": return tr("Orchestrator: went on")
        case "answer": return tr("Orchestrator answered for you")
        default: return tr("Orchestrator: needs you")
        }
    }

    private var reason: String { event.reason?.trimmingCharacters(in: .whitespacesAndNewlines) ?? "" }
    private var text: String { event.text?.trimmingCharacters(in: .whitespacesAndNewlines) ?? "" }

    var body: some View {
        let more = !reason.isEmpty || !text.isEmpty
        VStack(alignment: .leading, spacing: 6) {
            Button { if more { withAnimation(.snappy) { open.toggle() } } } label: {
                HStack(spacing: 6) {
                    Image(systemName: "arrow.triangle.branch").font(.footnote)
                    Text(Self.label(event.action)).font(.callout).lineLimit(1)
                    if more {
                        Image(systemName: "chevron.right").font(.system(size: 9, weight: .bold)).rotationEffect(.degrees(open ? 90 : 0))
                    }
                }
                .foregroundStyle(Palette.inkFaint)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityHint(more ? tr("Shows why") : "")
            if open {
                VStack(alignment: .leading, spacing: 6) {
                    if !reason.isEmpty { Text(reason).foregroundStyle(Palette.inkMuted) }
                    if !text.isEmpty { Markdown(text: text) }
                }
                .font(.callout)
                .padding(.horizontal, 12).padding(.vertical, 8)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Palette.surfaceHover, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                .padding(.leading, 20)
            }
        }
    }
}
