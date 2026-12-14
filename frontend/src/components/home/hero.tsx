import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { gsap } from 'gsap'
import { atom, useSetAtom } from 'jotai'


/** True while the home intro is playing; the navbar hides its logo until the name lands there. */
export const heroIntroActiveAtom = atom(false)

// Set once the intro has played, so moving between pages doesn't replay it.
// A full page load (including a reload) starts fresh and plays it again.
let introPlayed = false
const LOGO_SELECTOR = '#site-logo > span'

// "Kevin Gil": K and G stay and become the logo; the rest collapses away.
const NAME_PARTS: { text: string; keep: boolean }[] = [
  { text: 'K', keep: true },
  { text: 'evin', keep: false },
  { text: ' ', keep: false },
  { text: 'G', keep: true },
  { text: 'il', keep: false },
]

// Floating particle system for background enhancement
function FloatingParticles() {
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    // Check for reduced motion and performance preferences
    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const isLowPerformance = navigator.hardwareConcurrency < 4 || window.devicePixelRatio < 2
    
    if (prefersReducedMotion) return

    // Adjust particle count based on performance
    const particleCount = isLowPerformance ? 8 : 20

    // Create particles with optimized DOM manipulation
    const fragment = document.createDocumentFragment()
    const particles: HTMLDivElement[] = []
    
    for (let i = 0; i < particleCount; i++) {
      const particle = document.createElement('div')
      particle.className = 'absolute w-1 h-1 bg-blue-500/20 rounded-full'
      particle.style.willChange = 'transform'
      particle.setAttribute('aria-hidden', 'true') // Hide from screen readers
      fragment.appendChild(particle)
      particles.push(particle)
    }
    
    container.appendChild(fragment)

    // Animate particles with performance optimizations
    particles.forEach((particle, i) => {
      gsap.set(particle, {
        x: Math.random() * window.innerWidth,
        y: Math.random() * window.innerHeight,
        scale: Math.random() * 0.5 + 0.5,
        force3D: true // Force hardware acceleration
      })

      gsap.to(particle, {
        x: `+=${Math.random() * 200 - 100}`,
        y: `+=${Math.random() * 200 - 100}`,
        rotation: 360,
        duration: Math.random() * 10 + 10,
        repeat: -1,
        yoyo: true,
        ease: "sine.inOut",
        delay: i * 0.1,
        force3D: true
      })
    })

    return () => {
      particles.forEach(particle => {
        gsap.killTweensOf(particle)
        particle.remove()
      })
    }
  }, [])

  return <div ref={containerRef} className="fixed inset-0 pointer-events-none z-0" />
}

const GLITCH_CHARS = '!@#$%^&*(){}[]|\\:;<>?/~`01'
const GLITCH_SHADOW = '1.5px 0 rgba(255,0,80,0.75), -1.5px 0 rgba(0,220,255,0.75)'

/** Splits text roughly the way a tokenizer would: short words whole, long words in chunks. */
function tokenize(text: string): string[] {
  const tokens: string[] = []
  for (const word of text.match(/\s*\S+/g) ?? []) {
    const lead = word.match(/^\s*/)![0]
    const body = word.slice(lead.length)
    if (body.length <= 5) {
      tokens.push(word)
      continue
    }
    for (let i = 0; i < body.length; i += 4) {
      tokens.push((i === 0 ? lead : '') + body.slice(i, i + 4))
    }
  }
  return tokens
}

/**
 * Mock LLM output: tokens stream in one at a time, each arriving as glitched
 * characters that resolve over a short window, so the start of the phrase
 * settles while later tokens are still arriving.
 */
function TokenStreamText({ text, className = '', delay = 0 }: { text: string; className?: string; delay?: number }) {
  const ref = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    const root = ref.current
    if (!root) return

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      root.textContent = text
      return
    }

    const tokens = tokenize(text)
    const settleMs = 320
    // Irregular arrival times, like a model streaming tokens, with one stall
    // partway through.
    const stallAt = Math.floor(tokens.length * (0.4 + Math.random() * 0.2))
    const starts: number[] = []
    let t = 0
    for (let i = 0; i < tokens.length; i++) {
      starts.push(t)
      t += 22 + Math.random() * 38 + (i === stallAt ? 260 + Math.random() * 160 : 0)
    }

    root.textContent = ''
    const spans = tokens.map(() => {
      const span = document.createElement('span')
      span.style.whiteSpace = 'pre'
      root.appendChild(span)
      return span
    })

    let frame = 0
    let begin = 0
    const end = starts[starts.length - 1] + settleMs

    const render = (now: number) => {
      if (!begin) begin = now
      const elapsed = now - begin
      tokens.forEach((token, i) => {
        const span = spans[i]
        const age = elapsed - starts[i]
        if (age < 0) {
          span.textContent = ''
          return
        }
        if (age >= settleMs) {
          if (span.textContent !== token) span.textContent = token
          span.style.textShadow = ''
          span.style.opacity = ''
          return
        }
        let out = ''
        for (let j = 0; j < token.length; j++) {
          const char = token[j]
          // Characters inside a token resolve left to right.
          const settleAt = settleMs * (0.35 + (0.65 * j) / Math.max(1, token.length))
          out += char === ' ' || age >= settleAt || Math.random() < 0.2
            ? char
            : GLITCH_CHARS[Math.floor(Math.random() * GLITCH_CHARS.length)]
        }
        span.textContent = out
        const strength = 1 - age / settleMs
        span.style.textShadow = Math.random() < strength ? GLITCH_SHADOW : ''
        span.style.opacity = String(0.55 + 0.45 * (1 - strength))
      })
      if (elapsed < end) frame = requestAnimationFrame(render)
      else enableHoverGlitch()
    }

    // Once the text has settled, hovering glitches only the letters near the
    // cursor. Each letter gets a fixed-width box so swapping in a glitch
    // character doesn't nudge its neighbours.
    let removeHover = () => {}
    const enableHoverGlitch = () => {
      root.textContent = ''
      const chars: HTMLSpanElement[] = []
      for (const part of text.split(/(\s+)/)) {
        if (!part) continue
        if (/^\s+$/.test(part)) {
          root.appendChild(document.createTextNode(part))
          continue
        }
        const word = document.createElement('span')
        word.style.whiteSpace = 'nowrap'
        for (const char of part) {
          const span = document.createElement('span')
          span.textContent = char
          span.dataset.char = char
          word.appendChild(span)
          chars.push(span)
        }
        root.appendChild(word)
      }
      for (const span of chars) {
        span.style.width = `${span.getBoundingClientRect().width}px`
        span.style.display = 'inline-block'
        span.style.textAlign = 'center'
      }

      const heat = new Float32Array(chars.length)
      const RADIUS = 14
      const COOL_MS = 280
      let hoverFrame = 0
      let last = 0
      const tick = (now: number) => {
        const dt = last ? now - last : 16
        last = now
        let active = false
        chars.forEach((span, i) => {
          if (heat[i] <= 0) return
          heat[i] = Math.max(0, heat[i] - dt / COOL_MS)
          const original = span.dataset.char ?? ''
          if (heat[i] > 0 && Math.random() < 0.35 + 0.65 * heat[i]) {
            span.textContent = GLITCH_CHARS[Math.floor(Math.random() * GLITCH_CHARS.length)]
            span.style.textShadow = Math.random() < heat[i] ? GLITCH_SHADOW : ''
            span.style.opacity = String(0.55 + 0.45 * (1 - heat[i]))
          } else {
            span.textContent = original
            span.style.textShadow = ''
            span.style.opacity = ''
          }
          if (heat[i] > 0) active = true
        })
        hoverFrame = active ? requestAnimationFrame(tick) : 0
        if (!active) last = 0
      }
      const onMove = (event: PointerEvent) => {
        let hit = false
        chars.forEach((span, i) => {
          const rect = span.getBoundingClientRect()
          const dx = Math.max(rect.left - event.clientX, 0, event.clientX - rect.right)
          const dy = Math.max(rect.top - event.clientY, 0, event.clientY - rect.bottom)
          if (dx * dx + dy * dy <= RADIUS * RADIUS) {
            heat[i] = 1
            hit = true
          }
        })
        if (hit && !hoverFrame) hoverFrame = requestAnimationFrame(tick)
      }
      root.addEventListener('pointermove', onMove)
      removeHover = () => {
        root.removeEventListener('pointermove', onMove)
        cancelAnimationFrame(hoverFrame)
      }
    }

    const timer = window.setTimeout(() => {
      frame = requestAnimationFrame(render)
    }, delay * 1000)

    return () => {
      window.clearTimeout(timer)
      cancelAnimationFrame(frame)
      removeHover()
      root.textContent = ''
    }
  }, [text, delay])

  return <span ref={ref} className={className} aria-label={text} />
}

function shouldPlayIntro() {
  if (typeof window === 'undefined') return false
  if (introPlayed) return false
  return !window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/**
 * Home intro: "Kevin Gil" animates in at the logo's spot, then collapses into
 * the KG logo. The tagline streams in beside the galaxy like model output.
 * Plays once per page load and never with reduced motion.
 */
export const HeroSection = () => {
  const setIntroActive = useSetAtom(heroIntroActiveAtom)
  const [playIntro] = useState(shouldPlayIntro)
  const [playing, setPlaying] = useState(playIntro)
  const nameRef = useRef<HTMLHeadingElement>(null)

  // Hide the navbar logo before paint so it never flashes in first.
  useLayoutEffect(() => {
    if (!playIntro) return
    setIntroActive(true)
    return () => setIntroActive(false)
  }, [playIntro, setIntroActive])

  useEffect(() => {
    if (!playing) return
    const name = nameRef.current
    if (!name) return

    let cancelled = false
    let tl: gsap.core.Timeline | null = null

    const finish = () => {
      introPlayed = true
      setIntroActive(false)
      setPlaying(false)
    }

    const run = async () => {
      // Measurements depend on the handwritten font being loaded.
      try {
        await document.fonts?.ready
      } catch {
        // Measure with whatever font is there.
      }
      if (cancelled) return

      // The navbar fills in its logo text after mount; give it a few frames.
      let logo: HTMLElement | null = null
      for (let i = 0; i < 30 && !cancelled; i++) {
        logo = document.querySelector<HTMLElement>(LOGO_SELECTOR)
        if (logo?.textContent) break
        await new Promise((resolve) => requestAnimationFrame(resolve))
      }
      if (cancelled) return
      const chars = Array.from(name.querySelectorAll<HTMLElement>('[data-char]'))
      const extras = Array.from(name.querySelectorAll<HTMLElement>('[data-collapse]'))
      if (!logo) {
        finish()
        return
      }

      // Line the name's first glyph up with the logo's first glyph so the
      // collapse only removes letters and nothing shifts. Text ranges give the
      // glyphs' content boxes, which match exactly for the same font and size.
      const glyphRect = (el: Element) => {
        const node = Array.from(el.childNodes).find((child) => child.nodeType === Node.TEXT_NODE && child.textContent)
        if (!node) return el.getBoundingClientRect()
        const range = document.createRange()
        range.setStart(node, 0)
        range.setEnd(node, 1)
        return range.getBoundingClientRect()
      }
      const from = glyphRect(chars[0])
      const to = glyphRect(logo)
      gsap.set(name, { x: to.left - from.left, y: to.top - from.top })

      gsap.set(name, { opacity: 1 })
      tl = gsap.timeline({ onComplete: finish })
      // A softened version of the original hero's letter reveal.
      tl.fromTo(
        chars,
        {
          opacity: 0,
          y: 3,
          rotationZ: () => gsap.utils.random(-10, 10),
          rotationX: -15,
          transformOrigin: '50% 50% -50px',
          filter: 'blur(6px)',
        },
        {
          opacity: 1,
          y: 0,
          rotationZ: 0,
          rotationX: 0,
          filter: 'blur(0px)',
          duration: 1.17,
          ease: 'elastic.out(1, 0.8)',
          stagger: { amount: 0.54, from: 'start' },
        },
      )
        .addLabel('merge', '-=0.2')
        .to(extras, { width: 0, opacity: 0, duration: 0.56, ease: 'power3.inOut' }, 'merge')
    }

    run()
    return () => {
      cancelled = true
      tl?.kill()
    }
  }, [playing, setIntroActive])

  return (
    <>
      <FloatingParticles />
      {/* Keeps room above the articles for the galaxy; the tagline sits left of it. */}
      <div className="relative h-[27.5rem]">
        <p className="px-2 pt-10 text-xs tracking-tight text-muted-foreground sm:px-0 lg:pl-[24%] lg:pt-[10rem]">
          <TokenStreamText
            text="Hi, I'm Kevin, a software engineer in San Francisco."
            delay={playIntro ? 2.8 : 0.3}
          />
        </p>
      </div>
      {playing && (
        <div className="pointer-events-none fixed inset-x-0 top-0 z-[60]" aria-hidden>
          <div className="mx-auto max-w-7xl px-4 py-3 sm:px-6">
            <h1
              ref={nameRef}
              className="w-fit origin-top-left whitespace-nowrap font-gloria text-2xl font-bold text-foreground opacity-0"
            >
              {NAME_PARTS.map((part, i) =>
                part.keep ? (
                  <span key={i} data-char className="inline-block">
                    {part.text}
                  </span>
                ) : (
                  <span key={i} data-collapse className="inline-block overflow-hidden align-bottom">
                    {Array.from(part.text).map((char, j) => (
                      <span key={j} data-char className="inline-block">
                        {char}
                      </span>
                    ))}
                  </span>
                ),
              )}
            </h1>
          </div>
        </div>
      )}
      <h1 className="sr-only">Kevin Gil</h1>
    </>
  )
}
