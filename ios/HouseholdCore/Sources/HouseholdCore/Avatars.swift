import Foundation

/// Profile faces and colours. Same lists and rules as core/src/avatars.js and core/src/profiles.js, so a profile looks
/// the same on the TV and on the phone. The faces are drawn by tools/make-avatars.js into the app's assets
/// (Avatar-<id>); profiles made before 0.3.8 keep their animal id and `resolve` gives the matching face.
public enum Avatars {
    public static let ids = ["smile", "grin", "wink", "glasses", "wow", "cool", "sleepy", "tongue", "cat", "bear", "robot", "stars"]
    public static let names = ["smile": "Zâmbet", "grin": "Râs", "wink": "Cu ochiul", "glasses": "Ochelari", "wow": "Uimit", "cool": "Ochelari de soare",
                               "sleepy": "Somnoros", "tongue": "Cu limba", "cat": "Pisică", "bear": "Ursuleț", "robot": "Robot", "stars": "Steluțe"]
    public static let legacy = ["fox": "smile", "owl": "glasses", "cat": "cat", "panda": "bear", "robot": "robot", "rocket": "cool", "star": "stars",
                                "wave": "grin", "leaf": "wink", "moon": "sleepy"]
    public static let colors = ["#e5484d", "#f76b15", "#ffc53d", "#46a758", "#12a594", "#3e63dd", "#8e4ec6", "#d6409f"]

    /// The face to draw for a stored avatar id: a face id as it is, an old animal id mapped, anything else the first face.
    public static func resolve(_ id: String?) -> String {
        guard let id else { return ids[0] }
        if ids.contains(id) { return id }
        return legacy[id] ?? ids[0]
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
