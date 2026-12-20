import Foundation

/// The app's deep links under both names (Taskdesk is being renamed to Dreamshift; web/deeplink.cases.json, the web's
/// and the desktop app's `canonicalLink`): a `dreamshift://` link is the same link as its `taskdesk://` form, so every
/// handler (onOpenURL, Pairing, NetLinks) sees `taskdesk://` only. `taskdesk://` is accepted forever. DeepLinkTests
/// runs every case; Android's DeepLink.kt is the same rule.
enum DeepLink {
    /// The scheme of the links this app makes (`NetLinks.shareLink`). It stays `taskdesk` until every app in use knows
    /// `dreamshift://` (older apps only open `taskdesk://`): the one place to switch it later.
    static let linkScheme = "taskdesk"
    /// The form every handler compares against.
    private static let canonicalPrefix = "taskdesk://"
    /// The new name's scheme, an alias of `taskdesk://`.
    private static let aliasPrefix = "dreamshift://"

    /// Either app scheme (in any case, after leading white space, which is kept) as `taskdesk://…`;
    /// anything else as it is (a link inside other text is left to that text's own rule).
    static func canonical(_ s: String) -> String {
        let lead = s.prefix(while: { $0.isWhitespace })
        let rest = s[lead.endIndex...]
        guard let prefix = [canonicalPrefix, aliasPrefix].first(where: {
            rest.prefix($0.count).lowercased() == $0
        }) else { return s }
        return String(lead) + canonicalPrefix + String(rest.dropFirst(prefix.count))
    }

    /// The same for a URL (onOpenURL, a scanned or pasted code).
    static func canonical(_ url: URL) -> URL {
        let s = url.absoluteString
        let c = canonical(s)
        return c == s ? url : URL(string: c) ?? url
    }
}
