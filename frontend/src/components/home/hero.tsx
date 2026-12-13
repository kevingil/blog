import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { gsap } from 'gsap'
import { atom, useSetAtom } from 'jotai'

/** True while the home intro is playing; the navbar hides its logo until the name lands there. */
export const heroIntroActiveAtom = atom(false)

const PLAYED_KEY = 'kg-intro-played'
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

function shouldPlayIntro() {
  if (typeof window === 'undefined') return false
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false
  try {
    return sessionStorage.getItem(PLAYED_KEY) !== '1'
  } catch {
    return true
  }
}

/**
 * Home intro: "Kevin Gil" animates in with the tagline, then shrinks and
 * collapses into the KG logo in the navbar while the tagline slides away.
 * Plays once per browser session and never with reduced motion.
 */
export const HeroSection = () => {
  const setIntroActive = useSetAtom(heroIntroActiveAtom)
  const [playing, setPlaying] = useState(false)
  const nameRef = useRef<HTMLHeadingElement>(null)
  const taglineRef = useRef<HTMLParagraphElement>(null)

  // Decide before paint so the navbar logo never flashes in first.
  useLayoutEffect(() => {
    if (!shouldPlayIntro()) return
    setPlaying(true)
    setIntroActive(true)
    return () => setIntroActive(false)
  }, [setIntroActive])

  useEffect(() => {
    if (!playing) return
    const name = nameRef.current
    const tagline = taglineRef.current
    if (!name || !tagline) return

    let cancelled = false
    let tl: gsap.core.Timeline | null = null

    const finish = () => {
      try {
        sessionStorage.setItem(PLAYED_KEY, '1')
      } catch {
        // Private mode: the intro just plays again next time.
      }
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

      const logo = document.querySelector<HTMLElement>(LOGO_SELECTOR)
      const chars = Array.from(name.querySelectorAll<HTMLElement>('[data-char]'))
      const extras = Array.from(name.querySelectorAll<HTMLElement>('[data-collapse]'))
      if (!logo) {
        finish()
        return
      }

      // Measure where "KG" will sit once the extra letters are gone (FLIP).
      const widths = extras.map((el) => el.getBoundingClientRect().width)
      gsap.set(extras, { width: 0 })
      const collapsed = name.getBoundingClientRect()
      gsap.set(extras, { width: (i: number) => widths[i] })
      const target = logo.getBoundingClientRect()
      const scale =
        parseFloat(getComputedStyle(logo).fontSize) / parseFloat(getComputedStyle(name).fontSize)
      const dx = target.left - collapsed.left
      const dy = target.top + target.height / 2 - (collapsed.top + (collapsed.height * scale) / 2)

      gsap.set(name, { opacity: 1 })
      tl = gsap.timeline({ onComplete: finish })
      tl.from(chars, {
        opacity: 0,
        y: 28,
        filter: 'blur(8px)',
        duration: 0.8,
        ease: 'power3.out',
        stagger: 0.05,
      })
        .fromTo(tagline, { opacity: 0, y: 12 }, { opacity: 1, y: 0, duration: 0.6, ease: 'power2.out' }, '-=0.4')
        .addLabel('merge', '+=1.1')
        .to(tagline, { opacity: 0, y: -16, filter: 'blur(4px)', duration: 0.5, ease: 'power2.in' }, 'merge')
        .to(extras, { width: 0, opacity: 0, duration: 0.8, ease: 'power3.inOut' }, 'merge')
        .to(name, { x: dx, y: dy, scale, duration: 1, ease: 'power3.inOut' }, 'merge+=0.05')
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
      {/* Keeps room above the articles for the galaxy. */}
      <div aria-hidden className="h-[26rem]" />
      {playing && (
        <div className="pointer-events-none fixed inset-x-0 top-0 z-[60]" aria-hidden>
          <div className="mx-auto max-w-7xl px-4 pt-28 sm:px-6 sm:pt-32">
            <h1
              ref={nameRef}
              className="w-fit origin-top-left whitespace-nowrap font-gloria text-5xl leading-tight text-foreground opacity-0 sm:text-7xl"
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
            <p ref={taglineRef} className="mt-3 text-base tracking-tight text-muted-foreground opacity-0 sm:text-lg">
              Software Engineer based in San Francisco
            </p>
          </div>
        </div>
      )}
      <h1 className="sr-only">Kevin Gil, Software Engineer based in San Francisco</h1>
    </>
  )
}
