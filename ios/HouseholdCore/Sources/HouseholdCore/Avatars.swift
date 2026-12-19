import Foundation

/// Profile faces and colours. Same lists and rules as core/src/avatars.js and core/src/profiles.js, so a profile looks
/// the same on the TV and on the phone. The faces are drawn by tools/make-avatars.js into the app's assets
/// (Avatar-<id>); profiles made before 0.3.8 keep their animal id and `resolve` gives the matching face.
public enum Avatars {
    /// Pictures (2026-12-19): twelve cosy cinema animals with their own dark blue background (the profile's colour is not
    /// drawn under them), first in the list. Assets Avatar-<id>, copied by tools/make-avatars.js from webos/app/img/av.
    public static let pics = ["cozy-cat", "cozy-fox", "cozy-bear", "cozy-panda", "cozy-bunny", "cozy-owl", "cozy-penguin", "cozy-raccoon",
                              "cozy-corgi", "cozy-redpanda", "cozy-shiba", "cozy-hamster"]
    public static let drawn = ["smile", "grin", "wink", "glasses", "wow", "cool", "sleepy", "tongue", "cat", "bear", "robot", "stars"]
    public static let ids = pics + drawn
    /// Winter versions (2026-12-19): from 1 December to 15 January a picture that has one is drawn from Avatar-<id>-winter;
    /// after that the usual one comes back by itself. Same list and dates as core/src/avatars.js.
    public static let winter = pics   // all 12 have one (the user's winter set)
    public static func winterOn(_ d: Date = Date(), calendar: Calendar = .current) -> Bool {
        let m = calendar.component(.month, from: d), day = calendar.component(.day, from: d)
        return m == 12 || (m == 1 && day <= 15)
    }
    /// The asset to draw for a stored avatar id on that day.
    public static func assetName(_ id: String?, on d: Date = Date()) -> String {
        let r = resolve(id)
        return "Avatar-" + r + (winter.contains(r) && winterOn(d) ? "-winter" : "")
    }
    public static let names = ["smile": "Zâmbet", "grin": "Râs", "wink": "Cu ochiul", "glasses": "Ochelari", "wow": "Uimit", "cool": "Ochelari de soare",
                               "sleepy": "Somnoros", "tongue": "Cu limba", "cat": "Pisică", "bear": "Ursuleț", "robot": "Robot", "stars": "Steluțe",
                               "cozy-cat": "Pisică cu popcorn", "cozy-fox": "Vulpe cu pernă", "cozy-bear": "Urs cu ochelari 3D", "cozy-panda": "Panda cu telecomanda",
                               "cozy-bunny": "Iepuraș cu ciocolată", "cozy-owl": "Bufniță regizor", "cozy-penguin": "Pinguin în fotoliu", "cozy-raccoon": "Raton cu popcorn",
                               "cozy-corgi": "Corgi cu bilet", "cozy-redpanda": "Panda roșu cu nachos", "cozy-shiba": "Shiba cu căști", "cozy-hamster": "Hamster cu bomboane"]
    public static let legacy = ["fox": "smile", "owl": "glasses", "cat": "cat", "panda": "bear", "robot": "robot", "rocket": "cool", "star": "stars",
                                "wave": "grin", "leaf": "wink", "moon": "sleepy"]
    public static let colors = ["#e5484d", "#f76b15", "#ffc53d", "#46a758", "#12a594", "#3e63dd", "#8e4ec6", "#d6409f"]

    public static func isPic(_ id: String?) -> Bool { id.map { pics.contains($0) } ?? false }

    /// The avatar to draw for a stored id: a known id as it is, an old animal id mapped, anything else the first drawn face.
    public static func resolve(_ id: String?) -> String {
        guard let id else { return drawn[0] }
        if ids.contains(id) { return id }
        return legacy[id] ?? drawn[0]
    }

    /// A face and a colour no profile has yet; when all are taken, the one used least (the first of those).
    public static func suggest(_ profiles: [Record]) -> (avatar: String, color: String) {
        let live = profiles.filter { ($0["deleted"] as? Bool) != true }
        func least(_ list: [String], _ used: [String]) -> String {
            let n = list.map { x in used.filter { $0 == x }.count }
            return list[n.firstIndex(of: n.min() ?? 0) ?? 0]
        }
        return (least(ids, live.map { resolve($0["avatar"] as? String) }), least(colors, live.compactMap { $0["color"] as? String }))
    }
}
