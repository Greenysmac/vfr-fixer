// vfr-addmeta: copy a source movie's timed metadata tracks (iPhone mebx:
// location, camera data) and file-level tags onto its FFmpeg conform.
// FFmpeg writes mebx tracks broken; AVFoundation keeps them (checked on an iPhone
// clip with location and camera tracks). Usage: vfr-addmeta <conformed> <source> <out>
// Prints "ok" on success. Mac only.
// `vfr-addmeta --source-hash` prints the SHA-256 of the native/addmeta.swift this binary was built from. The build
// (scripts/build-addmeta.sh) puts the hash in the constant below, and the release check compares it with the file in the repo.
import AVFoundation
let addmetaSourceHash = "__SOURCE_HASH__"
let a = CommandLine.arguments
if a.count == 2 && a[1] == "--source-hash" { print(addmetaSourceHash); exit(0) }
if a.count != 4 { print("usage: vfr-addmeta <conformed> <source> <out>"); exit(2) }
let conformed = AVURLAsset(url: URL(fileURLWithPath: a[1]))
let source = AVURLAsset(url: URL(fileURLWithPath: a[2]))
let outURL = URL(fileURLWithPath: a[3])
let comp = AVMutableComposition()
let sem = DispatchSemaphore(value: 0)
var failed = false
Task {
  do {
    let dur = try await conformed.load(.duration)
    for t in try await conformed.load(.tracks) {
      let ct = comp.addMutableTrack(withMediaType: t.mediaType, preferredTrackID: kCMPersistentTrackID_Invalid)!
      // Each track goes in at its own start (an audio track that starts 80 ms after the picture stays 80 ms after it).
      // The track's time range is on the movie's timeline, so an edit list's leading offset is in its start.
      let tr = try await t.load(.timeRange)
      try ct.insertTimeRange(tr, of: t, at: tr.start)
      if t.mediaType == .video { ct.preferredTransform = try await t.load(.preferredTransform) }
    }
    // Where a track's media really starts on the movie's timeline. A track's time range counts a leading empty edit
    // (an offset such as a movie that starts at 5 s) as part of the range, so the first non-empty segment is used.
    func mediaStart(_ t: AVAssetTrack) async throws -> CMTime {
      let segs = try await t.load(.segments)
      if let s = segs.first(where: { !$0.isEmpty }) { return s.timeMapping.target.start }
      return try await t.load(.timeRange).start
    }
    // The metadata keeps its place against the picture: it goes in at (its start - the source picture's start + the
    // conform's picture start). The conform's own start can differ from the source's (FFmpeg starts a file at zero).
    var sourceVideoStart = CMTime.zero
    var conformVideoStart = CMTime.zero
    if let v = try await source.loadTracks(withMediaType: .video).first { sourceVideoStart = try await mediaStart(v) }
    if let v = try await conformed.loadTracks(withMediaType: .video).first { conformVideoStart = try await mediaStart(v) }
    let shift = CMTimeSubtract(conformVideoStart, sourceVideoStart)
    for t in try await source.loadTracks(withMediaType: .metadata) {
      let tr = try await t.load(.timeRange)
      var start = try await mediaStart(t)
      var at = CMTimeAdd(start, shift)
      if CMTimeCompare(at, .zero) < 0 {
        // Metadata from before the conform's start can't be placed; leave that part out.
        start = CMTimeSubtract(start, at)
        at = .zero
      }
      var length = CMTimeSubtract(CMTimeRangeGetEnd(tr), start)
      if CMTimeCompare(CMTimeAdd(at, length), dur) > 0 { length = CMTimeSubtract(dur, at) }
      if CMTimeCompare(length, .zero) <= 0 { continue }
      let ct = comp.addMutableTrack(withMediaType: .metadata, preferredTrackID: kCMPersistentTrackID_Invalid)!
      try ct.insertTimeRange(CMTimeRange(start: start, duration: length), of: t, at: at)
    }
    let ex = AVAssetExportSession(asset: comp, presetName: AVAssetExportPresetPassthrough)!
    ex.metadata = try await source.load(.metadata)
    try await ex.export(to: outURL, as: .mov)
    print("ok")
  } catch { print("error: \(error)"); failed = true }
  sem.signal()
}
sem.wait()
exit(failed ? 1 : 0)
