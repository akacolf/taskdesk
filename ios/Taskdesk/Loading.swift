import SwiftUI

// The one loading look of the iPhone app (docs/ui.md, "Loading and motion"; the web's Skeleton, Shimmer and
// <Button busy> in web/css/motion.css, Android's Loading.kt). Whenever something still loads, a light moves over grey
// shapes or over the waiting text: never a blank area, never a turning ProgressView, never a plain "Loading…".
//
//   Skeleton            a grey block with the shimmer, the shape of what comes (a line, a chip, a picture)
//   SkeletonRows        rows of lines, for a list or a section that still loads
//   ShimmerMark         a small shimmering square: a row's or a button's own wait (instead of a small spinner)
//   ShimmerText         a text that waits ("Connecting…", "Checking the code…"): its letters shimmer
//   .shimmer(on)        the light itself, over any view (a row in the shape of what comes, a step that runs)
//   .busy(on)           a button that waits for the answer of its own click: its label shimmers, no second tap
//
// Determinate progress (a download at 40 %) stays a PartProgress bar. design-lint's `spinner` rule fails on a new
// indeterminate ProgressView. Self-contained (system colours only), so the extensions can use it too.

/// The grey of a placeholder: the token surface-strong in light and dark, written as the ink at 10 %.
private let skeletonFill = Color.primary.opacity(0.1)

private struct Shimmer: ViewModifier {
    var on: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var x: CGFloat = -1

    func body(content: Content) -> some View {
        if on && !reduceMotion {
            content
                .overlay {
                    GeometryReader { g in
                        LinearGradient(colors: [.clear, Color(uiColor: .systemBackground).opacity(0.75), .clear], startPoint: .leading, endPoint: .trailing)
                            .frame(width: max(g.size.width * 0.5, 40))
                            .offset(x: x * g.size.width)
                    }
                    .mask(content)
                    .allowsHitTesting(false)
                }
                .onAppear {
                    x = -1
                    withAnimation(.linear(duration: 1.3).repeatForever(autoreverses: false)) { x = 1.5 }
                }
        } else if on {
            // Reduced motion: no light that moves, a softer tone says it waits.
            content.opacity(0.6)
        } else {
            content
        }
    }
}

extension View {
    /// The loading light over this view (the shapes or the text of what still loads).
    func shimmer(_ on: Bool = true) -> some View { modifier(Shimmer(on: on)) }

    /// A button (or any control) that waits for the answer of its own tap: the label shimmers, a second tap does nothing.
    func busy(_ on: Bool) -> some View {
        shimmer(on)
            .disabled(on)
            .accessibilityValue(on ? Text(Loading.waitLabel) : Text(""))
    }
}

enum Loading {
    static var waitLabel: String { tr("Loading…") }
}

/// A grey block with the shimmer: the shape of what comes. `width: nil` fills the row.
struct Skeleton: View {
    var width: CGFloat? = nil
    var height: CGFloat = 13
    var radius: CGFloat = 5

    var body: some View {
        RoundedRectangle(cornerRadius: radius, style: .continuous)
            .fill(skeletonFill)
            .frame(width: width, height: height)
            .frame(maxWidth: width == nil ? .infinity : nil, alignment: .leading)
            .shimmer()
            .accessibilityHidden(true)
    }
}

/// Rows of lines for a list or a section that still loads: each row a title line and a shorter second line.
/// Inside a List each row is its own cell; elsewhere they stack.
struct SkeletonRows: View {
    var count = 3
    var label: String? = nil
    private static let widths: [CGFloat] = [0.72, 0.55, 0.84, 0.62, 0.78, 0.5]

    var body: some View {
        ForEach(0..<count, id: \.self) { i in
            VStack(alignment: .leading, spacing: 8) {
                GeometryReader { g in
                    Skeleton(width: g.size.width * Self.widths[i % Self.widths.count], height: 14)
                }
                .frame(height: 14)
                GeometryReader { g in
                    Skeleton(width: g.size.width * Self.widths[(i + 3) % Self.widths.count] * 0.6, height: 11)
                }
                .frame(height: 11)
            }
            .padding(.vertical, 4)
            .accessibilityElement()
            .accessibilityLabel(Text(label ?? Loading.waitLabel))
            .accessibilityHidden(i > 0)
        }
    }
}

/// A small shimmering square: a row's or a button's own wait (where a small spinner stood before).
struct ShimmerMark: View {
    var size: CGFloat = 14

    var body: some View {
        RoundedRectangle(cornerRadius: size / 4, style: .continuous)
            .fill(Color.primary.opacity(0.18))
            .frame(width: size, height: size)
            .shimmer()
            .accessibilityLabel(Text(Loading.waitLabel))
    }
}

/// A text that waits ("Connecting…", "Checking the code…"): its letters shimmer.
struct ShimmerText: View {
    let text: String
    var font: Font = .subheadline

    init(_ text: String, font: Font = .subheadline) {
        self.text = text
        self.font = font
    }

    var body: some View {
        Text(text).font(font).foregroundStyle(.secondary).shimmer()
    }
}
