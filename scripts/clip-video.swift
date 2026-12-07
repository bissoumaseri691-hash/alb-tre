// Montage des vidéos du site (macOS uniquement, AVFoundation intégré : rien à installer).
// Compiler : swiftc -O scripts/clip-video.swift -o /tmp/clip-video
// Infos   : /tmp/clip-video info <fichier>...
// Extrait SANS SON, 360x640, sans métadonnées : /tmp/clip-video cut <entrée> public/videos/<nom>.mp4 <début_s> <durée_s>
// Image d'attente : une capture de la première seconde, en JPEG (< 200 Ko), à côté de la vidéo.
// Voir src/content/videos.ts.
import AVFoundation
import Foundation

func fail(_ m: String) -> Never { FileHandle.standardError.write((m + "\n").data(using: .utf8)!); exit(1) }

func info(_ path: String) async throws {
  let asset = AVURLAsset(url: URL(fileURLWithPath: path))
  let duration = try await asset.load(.duration).seconds
  let videos = try await asset.loadTracks(withMediaType: .video)
  let audios = try await asset.loadTracks(withMediaType: .audio)
  var size = CGSize.zero; var fps: Float = 0
  if let v = videos.first {
    let natural = try await v.load(.naturalSize)
    let t = try await v.load(.preferredTransform)
    size = natural.applying(t); fps = try await v.load(.nominalFrameRate)
  }
  print(String(format: "%@ | %.1f s | %.0fx%.0f | %.0f im/s | pistes audio: %d", (path as NSString).lastPathComponent, duration, abs(size.width), abs(size.height), fps, audios.count))
}

func cut(_ input: String, _ output: String, _ start: Double, _ length: Double, _ preset: String) async throws {
  let asset = AVURLAsset(url: URL(fileURLWithPath: input))
  guard let src = try await asset.loadTracks(withMediaType: .video).first else { fail("pas de piste vidéo") }
  let total = try await asset.load(.duration)
  let begin = CMTime(seconds: start, preferredTimescale: 600)
  var len = CMTime(seconds: length, preferredTimescale: 600)
  if CMTimeCompare(CMTimeAdd(begin, len), total) > 0 { len = CMTimeSubtract(total, begin) }
  let comp = AVMutableComposition()
  guard let dst = comp.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid) else { fail("composition impossible") }
  try dst.insertTimeRange(CMTimeRange(start: begin, duration: len), of: src, at: .zero)
  dst.preferredTransform = try await src.load(.preferredTransform)  // garde l'orientation
  // Aucune piste audio ajoutée : la sortie est muette.
  guard let export = AVAssetExportSession(asset: comp, presetName: preset) else { fail("préréglage inconnu : \(preset)") }
  let out = URL(fileURLWithPath: output)
  try? FileManager.default.removeItem(at: out)
  export.shouldOptimizeForNetworkUse = true          // lecture progressive (fast start)
  export.metadataItemFilter = AVMetadataItemFilter.forSharing()  // retire lieu et appareil
  try await export.export(to: out, as: .mp4)
  print("ok \(output)")
}

let a = CommandLine.arguments
guard a.count >= 3 else { fail("usage : clip info <fichiers…> | clip cut <entrée> <sortie> <début> <durée> [preset]") }
let sema = DispatchSemaphore(value: 0)
Task {
  do {
    if a[1] == "info" { for p in a.dropFirst(2) { try await info(p) } }
    else if a[1] == "cut", a.count >= 6 { try await cut(a[2], a[3], Double(a[4])!, Double(a[5])!, a.count > 6 ? a[6] : AVAssetExportPreset640x480) }
    else { fail("commande inconnue") }
  } catch { fail("erreur : \(error)") }
  sema.signal()
}
sema.wait()
