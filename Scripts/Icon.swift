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
// Terminal prompt and source control marks, variations on icon 1.
func drawBranchMark(_ variant: Int) {
  let mint = 0x5ff3c9
  let white = 0xf8fcff
  func prompt(_ x: CGFloat, _ y: CGFloat, _ length: CGFloat, _ color: Int, _ weight: CGFloat) {
    line([(x, y + length), (x + length, y), (x, y - length)], color, weight)
  }
  func nodes(
    _ positions: [Point], _ color: Int, _ radius: CGFloat, _ hole: CGFloat = 0,
    _ inset: Int = 0x111927
  ) {
    for pos in positions {
      dot(pos, color, radius)
      if hole > 0 { dot(pos, inset, hole) }
    }
  }
  func fork(_ x: CGFloat, _ bottom: CGFloat, _ side: Point, _ color: Int, _ weight: CGFloat) {
    let p = NSBezierPath()
    p.move(to: point((x, bottom)))
    let mid = (side.1 + bottom) / 2
    p.curve(
      to: point(side), controlPoint1: point((x, mid + 38)), controlPoint2: point((side.0, mid - 38))
    )
    rgb(color).setStroke()
    p.lineWidth = weight
    p.stroke()
  }
  switch variant {
  case 11:
    prompt(275, 512, 146, white, 97)
    line([(573, 320), (573, 704)], mint, 65)
    line([(573, 423), (756, 606)], mint, 65)
    nodes([(573, 320), (573, 704), (756, 606)], mint, 67, 24, 0x092b2b)
  case 12:
    let blue = 0x6ae2ff
    prompt(257, 512, 171, white, 58)
    line([(528, 685), (528, 596), (644, 481), (760, 596), (760, 685)], blue, 44)
    line([(644, 481), (644, 320)], blue, 44)
    nodes([(528, 685), (760, 685), (644, 320)], blue, 61, 25)
  case 13:
    prompt(260, 512, 159, white, 74)
    line([(549, 328), (549, 700)], 0xb39aff, 54)
    fork(549, 382, (745, 618), 0xb39aff, 54)
    nodes([(549, 328), (549, 700)], 0xb39aff, 69, 29, 0x25194a)
    dot((745, 618), 0xf9a5e4, 70)
  case 14:
    let coral = 0xff714e
    prompt(277, 512, 150, white, 80)
    line([(571, 321), (571, 699)], coral, 56)
    let arm = NSBezierPath()
    arm.move(to: point((571, 499)))
    arm.line(to: point((659, 499)))
    arm.curve(
      to: point((758, 598)), controlPoint1: point((716, 499)), controlPoint2: point((758, 541)))
    arm.line(to: point((758, 657)))
    rgb(coral).setStroke()
    arm.lineWidth = 56
    arm.stroke()
    nodes([(571, 321), (571, 699), (758, 657)], coral, 64)
  case 15:
    let ink = 0x082e36
    prompt(278, 512, 146, ink, 85)
    line([(564, 334), (564, 690)], ink, 59)
    fork(564, 389, (750, 607), ink, 59)
    nodes([(564, 334), (564, 690), (750, 607)], ink, 70, 26, 0x71f4d3)
  case 16:
    prompt(293, 566, 154, white, 78)
    line([(458, 333), (751, 333)], mint, 53)
    let arm = NSBezierPath()
    arm.move(to: point((489, 333)))
    arm.curve(
      to: point((711, 622)), controlPoint1: point((635, 333)), controlPoint2: point((534, 622)))
    rgb(mint).setStroke()
    arm.lineWidth = 53
    arm.stroke()
    nodes([(458, 333), (751, 333), (711, 622)], mint, 60, 22)
  case 17:
    line([(432, 512), (552, 512)], mint, 59)
    let arms = NSBezierPath()
    for y: CGFloat in [327, 697] {
      arms.move(to: point((552, 512)))
      arms.curve(
        to: point((738, y)), controlPoint1: point((685, 512)), controlPoint2: point((605, y)))
    }
    arms.lineWidth = 53
    rgb(mint).setStroke()
    arms.stroke()
    nodes([(738, 327), (738, 697)], mint, 68, 25)
    prompt(286, 512, 167, white, 85)
  case 18:
    let neon = 0x60ffb3
    NSGraphicsContext.saveGraphicsState()
    let glow = NSShadow()
    glow.shadowColor = rgb(neon).withAlphaComponent(0.55)
    glow.shadowBlurRadius = 33 * NSGraphicsContext.current!.cgContext.ctm.a
    glow.shadowOffset = .zero
    glow.set()
    line([(555, 332), (555, 692)], neon, 39)
    fork(555, 383, (757, 615), neon, 39)
    nodes([(555, 332), (555, 692), (757, 615)], neon, 56)
    NSGraphicsContext.restoreGraphicsState()
    nodes([(555, 332), (555, 692), (757, 615)], 0x0b211e, 24)
    prompt(268, 512, 158, white, 61)
  default: break
  }
}

// Terminal window treatments, variations on icon 2.
func drawConsole(_ variant: Int) {
  func window(_ rect: NSRect, _ radius: CGFloat, _ low: Int, _ high: Int, _ rim: CGFloat = 6) {
    let frame = NSBezierPath(roundedRect: rect, xRadius: radius, yRadius: radius)
    NSGradient(starting: rgb(low), ending: rgb(high))!.draw(in: frame, angle: 80)
    NSColor.white.withAlphaComponent(0.23).setStroke()
    frame.lineWidth = rim
    frame.stroke()
  }
  func lights(
    _ x: CGFloat, _ y: CGFloat, _ radius: CGFloat = 21,
    _ colors: [Int] = [0xff685f, 0xffc84a, 0x4dd885]
  ) {
    for (index, color) in colors.enumerated() {
      dot((x + CGFloat(index) * radius * 3.2, y), color, radius)
    }
  }
  func prompt(
    _ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat, _ color: Int, _ weight: CGFloat
  ) {
    line([(x, y + h), (x + w, y), (x, y - h)], color, weight)
  }
  switch variant {
  case 19:
    window(NSRect(x: 164, y: 216, width: 696, height: 592), 94, 0x031b33, 0x093861)
    lights(253, 728)
    prompt(302, 464, 159, 121, 0xffffff, 75)
    line([(552, 343), (711, 343)], 0x61ffdb, 62)
  case 20:
    window(NSRect(x: 184, y: 244, width: 656, height: 536), 79, 0x100f2c, 0x33275c)
    lights(262, 710, 19, [0xff93cd, 0xffce89, 0x7bfee1])
    prompt(318, 464, 133, 116, 0xcbaaFF, 68)
    box(535, 317, 144, 236, 20, 0x88f8f2)
  case 21:
    window(NSRect(x: 138, y: 138, width: 748, height: 748), 154, 0x0a1017, 0x212c36)
    lights(257, 773, 26)
    line([(144, 669), (880, 669)], 0x394550, 7)
    prompt(292, 433, 162, 132, 0x6df3d1, 78)
    line([(541, 301), (716, 301)], 0xf8fcff, 68)
  case 22:
    window(NSRect(x: 183, y: 236, width: 658, height: 552), 84, 0xe5f2ff, 0xffffff)
    lights(265, 713, 21)
    line([(184, 646), (840, 646)], 0xd0e0ef, 8)
    prompt(312, 445, 141, 108, 0x152f57, 67)
    line([(545, 337), (697, 337)], 0x1775fa, 64)
  case 23:
    window(NSRect(x: 180, y: 236, width: 664, height: 552), 101, 0x230f2a, 0x492241)
    lights(268, 707, 20, [0xff8280, 0xffb162, 0xffdf9b])
    prompt(303, 465, 127, 107, 0xff8b6a, 62)
    prompt(462, 465, 127, 107, 0xffdea0, 62)
    line([(651, 358), (721, 358)], 0xfff7e5, 55)
  case 24:
    window(NSRect(x: 266, y: 318, width: 576, height: 469), 72, 0x72c6cf, 0xd8fffa)
    window(NSRect(x: 187, y: 236, width: 576, height: 469), 72, 0x091d2d, 0x123948)
    lights(264, 638, 18)
    prompt(295, 431, 123, 95, 0x72feda, 60)
    line([(489, 336), (640, 336)], 0xffffff, 54)
  case 25:
    window(NSRect(x: 173, y: 222, width: 678, height: 580), 88, 0x0b1538, 0x1d3368)
    lights(257, 725, 20)
    prompt(293, 467, 141, 110, 0xffffff, 65)
    line([(545, 357), (722, 357)], 0x5cf7da, 39)
    line([(590, 357), (708, 502), (708, 554)], 0x5cf7da, 39)
    for pos: Point in [(545, 357), (722, 357), (708, 554)] {
      dot(pos, 0x5cf7da, 44)
      dot(pos, 0x142855, 15)
    }
  case 26:
    window(NSRect(x: 171, y: 210, width: 682, height: 604), 127, 0x211914, 0x403128)
    lights(283, 721, 21, [0xffac43, 0xe67f32, 0xae592a])
    shape(
      [(286, 612), (452, 484), (452, 435), (286, 306), (286, 394), (372, 460), (286, 525)],
      0xffbf58, 6)
    box(514, 310, 194, 72, 9, 0xffdb8c)
  default: break
  }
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
  case 11...18: drawBranchMark(variant)
  case 19...26: drawConsole(variant)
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
        (0x06191e, 0x144043), (0x071330, 0x194785), (0x1a1239, 0x513f81), (0x131317, 0x393840),
        (0x35cfae, 0xabffed), (0x0b1525, 0x304457), (0x0a1823, 0x203847), (0x040a0d, 0x192c2e),
        (0x0463e6, 0x79f7ff), (0x5031ae, 0xce9cff), (0x333b48, 0x82909c), (0x1858d8, 0x87ddff),
        (0xe34864, 0xffc160), (0x078980, 0x82ffe3), (0x282bc2, 0x559dff), (0xaf5423, 0xffd074),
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
