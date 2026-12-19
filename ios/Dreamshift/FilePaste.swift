import ObjectiveC
import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// Paste images and documents straight into a text box: with a photo, a screenshot or a file (a PDF, a document copied
/// in Files, Mail or another app) on the clipboard, the text box's own Paste (the callout menu, ⌘V on an iPad keyboard)
/// attaches it, as the paperclip's "Paste" does.
/// A SwiftUI TextField with `axis: .vertical` is a UITextView, and a UITextView offers Paste only for text. So UITextView's
/// paste checks are extended once: while a text box that takes files has the focus (`handler` is set) and the clipboard
/// has images or files, Paste shows and attaches them; everything else goes to UIKit as before.
@MainActor
enum FilePaste {
    /// Set while a text box that takes files has the focus.
    static var handler: (@MainActor ([NSItemProvider]) -> Void)?
    /// Whose handler it is, so a text box that loses the focus clears only its own.
    static var owner: ObjectIdentifier?
    private static var installed = false

    static func install() {
        guard !installed else { return }
        installed = true
        swap(#selector(UIResponder.canPerformAction(_:withSender:)), #selector(UITextView.td_canPerformAction(_:withSender:)))
        swap(#selector(UIResponder.paste(_:)), #selector(UITextView.td_paste(_:)))
    }

    /// Swaps a UITextView method with its td_ version (added on UITextView first when only a superclass has it).
    private static func swap(_ original: Selector, _ replacement: Selector) {
        let cls: AnyClass = UITextView.self
        guard let m1 = class_getInstanceMethod(cls, original), let m2 = class_getInstanceMethod(cls, replacement) else { return }
        if class_addMethod(cls, original, method_getImplementation(m2), method_getTypeEncoding(m2)) {
            class_replaceMethod(cls, replacement, method_getImplementation(m1), method_getTypeEncoding(m1))
        } else {
            method_exchangeImplementations(m1, m2)
        }
    }

    /// The text box attaches instead of pasting text: images, or files while there is no plain text on the clipboard
    /// (copied text often carries rich-text types too, and text stays text).
    static var offersFiles: Bool { handler != nil && (Clipboard.hasImages || (Clipboard.hasFiles && !Clipboard.hasPlainText)) }
}

/// What the clipboard holds. Only its types are read, so checking shows no paste prompt.
@MainActor
enum Clipboard {
    static var hasImages: Bool { UIPasteboard.general.hasImages }
    static var hasPlainText: Bool { UIPasteboard.general.types.contains { UTType($0)?.conforms(to: .plainText) == true } }
    static var hasFiles: Bool { UIPasteboard.general.types.contains(where: isFile) }
    /// Something the paperclip's Paste can attach.
    static var hasAttachments: Bool { hasImages || hasFiles }

    /// A document type (PDF, Office, archive, audio, video, any data file); not text, a link or an image, and not the
    /// rich-text and web forms copied text comes in.
    nonisolated static func isFile(_ identifier: String) -> Bool {
        guard let t = UTType(identifier) else { return false }
        guard t.conforms(to: .data) || t.conforms(to: .package) else { return false }
        let notFiles: [UTType] = [.text, .url, .image, .rtfd, .flatRTFD, .webArchive]
        return !notFiles.contains { t.conforms(to: $0) }
    }
}

extension UITextView {
    // After the swap, calling td_… runs UIKit's original method.
    @objc func td_canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
        if action == #selector(UIResponder.paste(_:)), isFirstResponder, FilePaste.offersFiles { return true }
        return td_canPerformAction(action, withSender: sender)
    }

    @objc func td_paste(_ sender: Any?) {
        if isFirstResponder, let handler = FilePaste.handler, FilePaste.offersFiles {
            let providers = UIPasteboard.general.itemProviders
            if !providers.isEmpty {
                handler(providers)
                return
            }
        }
        td_paste(sender)
    }
}

extension View {
    /// While `focused`, pasting into this view's text box attaches the clipboard's images and files to `files`.
    @MainActor func pastesFiles(into files: AttachmentDraft, api: API?, focused: Bool) -> some View {
        onChange(of: focused, initial: true) { _, isFocused in
            FilePaste.install()
            let me = ObjectIdentifier(files)
            if isFocused {
                FilePaste.owner = me
                FilePaste.handler = { [weak files] providers in files?.addPasted(providers, api: api) }
            } else if FilePaste.owner == me {
                FilePaste.owner = nil
                FilePaste.handler = nil
            }
        }
        .onDisappear {
            if FilePaste.owner == ObjectIdentifier(files) { FilePaste.owner = nil; FilePaste.handler = nil }
        }
    }
}
