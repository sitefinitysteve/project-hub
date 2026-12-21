import { ArrowLeftRight } from 'lucide-react'
import { useRef, useState, type ReactNode } from 'react'
import './ImageDiff.css'

export type Images = { before: string | null; after: string | null }
type Size = { width: number; height: number }
type Mode = 'Swipe' | 'Fade' | 'Side by side' | 'Image' | 'Source'

function label(name: string, size?: Size) {
  return (
    <span>
      {name}
      {size && (
        <small>
          {size.width} × {size.height}
        </small>
      )}
    </span>
  )
}

export default function ImageDiff({
  images,
  path,
  hasSource,
  children,
}: {
  images: Images
  path: string
  hasSource: boolean
  children: ReactNode
}) {
  const { before, after } = images
  const pair = !!before && !!after
  const modes: Mode[] = pair ? ['Swipe', 'Fade', 'Side by side'] : ['Image']
  if (hasSource) modes.push('Source')
  const [selected, setSelected] = useState<Mode>('Swipe')
  const mode = modes.includes(selected) ? selected : modes[0]
  const [sizes, setSizes] = useState<{ before?: Size; after?: Size }>({})
  const [failed, setFailed] = useState<Images>()
  const overlay = useRef<HTMLImageElement>(null)
  const divider = useRef<HTMLDivElement>(null)
  const split = mode === 'Side by side'
  const width = Math.max(sizes.before?.width ?? 0, sizes.after?.width ?? 0)
  const height = Math.max(sizes.before?.height ?? 0, sizes.after?.height ?? 0)
  const ratio = width && height ? (width * (split ? 2 : 1)) / height : 1

  function picture(side: 'before' | 'after') {
    const src = images[side]
    if (!src) return null
    return (
      <img
        ref={side === 'after' ? overlay : undefined}
        alt={`${side === 'before' ? 'Before' : 'After'} · ${path}`}
        src={src}
        draggable={false}
        onError={() => setFailed(images)}
        onLoad={({ currentTarget }) => {
          const { naturalWidth, naturalHeight } = currentTarget
          setSizes((prev) => ({ ...prev, [side]: { width: naturalWidth, height: naturalHeight } }))
        }}
      />
    )
  }

  if (failed === images)
    return (
      <>
        <div className="notice">Could not display this image. Showing the Git diff.</div>
        {children}
      </>
    )

  return (
    <>
      <div className="image-toolbar">
        {before && label('Before', sizes.before)}
        {modes.length > 1 && (
          <div className="segments" role="group" aria-label="Image view">
            {modes.map((item) => (
              <button
                key={item}
                aria-pressed={mode === item}
                className={mode === item ? 'selected' : ''}
                onClick={() => setSelected(item)}
              >
                {item}
              </button>
            ))}
          </div>
        )}
        {after && label('After', sizes.after)}
      </div>
      {mode === 'Source' ? (
        children
      ) : (
        <div className="image-diff" key={mode}>
          <div className="image-viewport">
            <div
              className={split ? 'image-canvas side-by-side' : 'image-canvas'}
              style={{ aspectRatio: ratio, width: `min(100cqw, ${ratio * 100}cqh)` }}
            >
              {picture('before')}
              {picture('after')}
              {mode === 'Swipe' && (
                <>
                  <div className="image-divider" ref={divider}>
                    <ArrowLeftRight />
                  </div>
                  <input
                    type="range"
                    aria-label="Before and after divider"
                    defaultValue={50}
                    step={0.1}
                    onInput={({ currentTarget }) => {
                      const position = currentTarget.valueAsNumber
                      overlay.current!.style.clipPath = `inset(0 0 0 ${position}%)`
                      divider.current!.style.transform = `translateX(${position}%)`
                    }}
                  />
                </>
              )}
            </div>
          </div>
          {mode === 'Fade' && (
            <div className="image-fade">
              Before
              <input
                type="range"
                aria-label="After opacity"
                defaultValue={50}
                onInput={({ currentTarget }) => {
                  overlay.current!.style.opacity = String(currentTarget.valueAsNumber / 100)
                }}
              />
              After
            </div>
          )}
        </div>
      )}
    </>
  )
}
