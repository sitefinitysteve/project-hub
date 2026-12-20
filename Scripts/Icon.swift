import AppKit

// Draw the terminal prompt and branch at each native icon resolution.
let variant = Int(CommandLine.arguments.dropFirst(2).first ?? "1") ?? 1
typealias Point = (CGFloat, CGFloat)
func rgb(_ hex: Int) -> NSColor {
  NSColor(
    srgbRed: CGFloat(hex >> 16) / 255, green: CGFloat((hex >> 8) & 255) / 255,
    blue: CGFloat(hex & 255) / 255, alpha: 1)
}
func point(_ p: Point) -> CGPoint { CGPoint(x: p.0, y: p.1) }
func path(_ points: [Point]) -> NSBezierPath {
  let p = NSBezierPath()
  p.move(to: point(points[0]))
  for v in points.dropFirst() { p.line(to: point(v)) }
  p.lineJoinStyle = .round
  p.lineCapStyle = .round
  return p
}
func line(_ points: [Point], _ color: Int, _ width: CGFloat = 65) {
  let p = path(points)
  p.lineWidth = width
  rgb(color).setStroke()
  p.stroke()
}
func shape(_ points: [Point], _ color: Int, _ width: CGFloat = 16) {
  let p = path(points)
  p.close()
  rgb(color).set()
  p.lineWidth = width
  p.fill()
  p.stroke()
}
func dot(_ pos: Point, _ color: Int, _ radius: CGFloat = 42) {
  rgb(color).setFill()
  NSBezierPath(
    ovalIn: NSRect(x: pos.0 - radius, y: pos.1 - radius, width: radius * 2, height: radius * 2)
  ).fill()
}
func box(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat, _ radius: CGFloat, _ hex: Int) {
  rgb(hex).setFill()
  NSBezierPath(
    roundedRect: NSRect(x: x, y: y, width: w, height: h), xRadius: radius, yRadius: radius
  ).fill()
}
func design(_ variant: Int) {
  switch variant {
  case 2:
    box(191, 245, 642, 534, 88, 0x082642)
    for i in 0...2 { dot((268 + CGFloat(i) * 63, 708), [0xff756e, 0xffce59, 0x64e6b3][i], 20) }
    line([(313, 572), (455, 467), (313, 362)], 0x66f5dd, 62)
    line([(532, 362), (696, 362)], 0xffffff, 57)
  case 3:
    box(197, 295, 389, 452, 61, 0xffbc52)
    box(197, 275, 630, 393, 53, 0xffb242)
    box(222, 294, 580, 332, 36, 0xfff3d6)
    shape([(204, 553), (820, 553), (783, 272), (241, 272)], 0xffd367, 52)
    line([(366, 474), (461, 408), (366, 342)], 0x392323, 48)
    line([(529, 342), (647, 342)], 0x392323, 48)
  case 4:
    line([(344, 728), (344, 468), (675, 298)], 0xffebdc, 64)
    line([(344, 298), (344, 468), (675, 676)], 0xffffff, 64)
    for pos: Point in [(344, 728), (344, 298), (675, 298), (675, 676)] {
      dot(pos, 0xffffff, 73)
      dot(pos, 0xc73531, 28)
    }
  case 5:
    line([(303, 716), (505, 512), (303, 308)], 0x91fff1, 89)
    line([(541, 716), (743, 512), (541, 308)], 0xffffff, 89)
  case 6:
    line([(324, 717), (576, 512), (324, 307)], 0x093d3b, 77)
    line([(576, 512), (735, 512)], 0x093d3b, 70)
    for pos: Point in [(324, 717), (324, 307), (735, 512)] {
      dot(pos, 0x093d3b, 78)
      dot(pos, 0x9affdf, 30)
    }
  case 7:
    for (offset, fill) in [
      (CGFloat(0), 0xff9bac), (CGFloat(143), 0xaf92ff), (CGFloat(286), 0x73e8ff),
    ] {
      shape(
        [(512, 220 + offset), (787, 364 + offset), (512, 508 + offset), (237, 364 + offset)], fill,
        32)
    }
    line([(455, 709), (551, 655), (455, 601)], 0x1f1942, 43)
  case 8:
    line([(355, 713), (216, 512), (355, 311)], 0xfff4ea, 58)
    line([(669, 713), (808, 512), (669, 311)], 0xfff4ea, 58)
    shape([(457, 639), (641, 512), (457, 385)], 0xff8562, 42)
  case 9:
    line([(286, 685), (477, 512), (286, 339)], 0x272934, 93)
    box(561, 291, 194, 93, 24, 0xfc571d)
    dot((699, 680), 0xfc571d, 55)
  case 10:
    shape([(512, 802), (769, 659), (512, 516), (255, 659)], 0xe6cfff, 28)
    shape([(239, 622), (494, 481), (494, 206), (239, 353)], 0xbd8cff, 26)
    shape([(530, 481), (785, 622), (785, 353), (530, 206)], 0x7d5aff, 26)
    line([(312, 487), (404, 386), (312, 364)], 0x251749, 39)
    line([(610, 332), (720, 394)], 0xffffff, 39)
  default: break
  }
}

let folder = URL(filePath: CommandLine.arguments[1])
for size in [16, 32, 128, 256, 512] {
  for scale in [1, 2] {
    let pixels = size * scale
    let bitmap = NSBitmapImageRep(
      bitmapDataPlanes: nil, pixelsWide: pixels, pixelsHigh: pixels,
      bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
      colorSpaceName: .deviceRGB,
      bytesPerRow: 0, bitsPerPixel: 0)!
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
    let transform = NSAffineTransform()
    transform.scale(by: CGFloat(pixels) / 1024)
    transform.concat()
    let rect = NSRect(x: 93, y: 93, width: 838, height: 838)
    let tile = NSBezierPath(roundedRect: rect, xRadius: 192, yRadius: 192)
    let mint = NSColor(srgbRed: 0.37, green: 0.95, blue: 0.79, alpha: 1)
    let dark = NSColor(srgbRed: 0.04, green: 0.07, blue: 0.1, alpha: 1)
    let top = NSColor(srgbRed: 0.17, green: 0.23, blue: 0.29, alpha: 1)
    NSGradient(starting: dark, ending: top)!.draw(in: tile, angle: 80)
    NSColor(white: 1, alpha: 0.18).setStroke()
    tile.lineWidth = 9
    tile.stroke()
    if variant > 1 {
      let colors = [
        (0, 0), (0x1669dc, 0x64ecfa), (0x312440, 0x696387), (0xbc2434, 0xff8246),
        (0x3726ae, 0x268cff), (0x20c7a1, 0xa2ffe3), (0x0f0c29, 0x34305d),
        (0x12141c, 0x403446), (0xd4d0c8, 0xfffdf8), (0x160e30, 0x5c348b),
      ]
      let palette = colors[variant - 1]
      NSGradient(starting: rgb(palette.0), ending: rgb(palette.1))!.draw(in: tile, angle: 80)
      tile.stroke()
      design(variant)
    } else {
      let prompt = NSBezierPath()
      prompt.move(to: CGPoint(x: 280, y: 660))
      prompt.line(to: CGPoint(x: 439, y: 512))
      prompt.line(to: CGPoint(x: 280, y: 364))
      prompt.lineWidth = 79
      prompt.lineCapStyle = .round
      prompt.lineJoinStyle = .round
      NSColor.white.setStroke()
      prompt.stroke()
      let branch = NSBezierPath()
      branch.move(to: CGPoint(x: 565, y: 340))
      branch.line(to: CGPoint(x: 565, y: 680))
      branch.move(to: CGPoint(x: 565, y: 390))
      branch.curve(
        to: CGPoint(x: 748, y: 590), controlPoint1: CGPoint(x: 565, y: 520),
        controlPoint2: CGPoint(x: 748, y: 458))
      branch.lineWidth = 53
      mint.setStroke()
      branch.stroke()
      for (x, y) in [(565, 340), (565, 680), (748, 590)] {
        mint.setFill()
        NSBezierPath(ovalIn: NSRect(x: x - 64, y: y - 64, width: 128, height: 128)).fill()
        dark.setFill()
        NSBezierPath(ovalIn: NSRect(x: x - 21, y: y - 21, width: 42, height: 42)).fill()
      }
    }
    let name = "icon_\(size)x\(size)" + (scale == 2 ? "@2x" : "") + ".png"
    try bitmap.representation(using: .png, properties: [:])!.write(to: folder.appending(path: name))
  }
}
