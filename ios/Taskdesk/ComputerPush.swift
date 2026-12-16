/// The two computer notifications that open Your computer. Neither is a pending approval in ApprovalCenter,
/// so both need a banner even while the app is open. Keep the foreground and tap routes in sync.
enum ComputerPush {
    case pair, relink

    init?(_ info: [AnyHashable: Any]) {
        guard info["open"] as? String == "mac", let grant = info["grant"] as? String else { return nil }
        if grant.hasPrefix("relink-") { self = .relink }
        else if grant.hasPrefix("pair-") { self = .pair }
        else { return nil }
    }

    static func usesApprovalPopup(_ info: [AnyHashable: Any]) -> Bool {
        let open = info["open"] as? String
        return open == "vault" || (open == "mac" && ComputerPush(info) == nil)
    }
}
