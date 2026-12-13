import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { gsap } from 'gsap'
import { atom, useSetAtom } from 'jotai'
import { TextPlugin } from 'gsap/TextPlugin'

gsap.registerPlugin(TextPlugin)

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

// Sequential animation component that applies typewriter then glitch
function SequentialAnimatedText({ 
  text, 
  className = "",
  delay = 0
}: { 
  text: string
  className?: string
  delay?: number
}) {
  const textRef = useRef<HTMLSpanElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const isAnimationComplete = useRef(false)

  useEffect(() => {
    const element = textRef.current
    const container = containerRef.current
    if (!element || !container) return

    // Check for reduced motion preference
    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    
    if (prefersReducedMotion) {
      gsap.set(element, { opacity: 1 })
      element.textContent = text
      return
    }

    // Create master timeline for sequential animations
    const tl = gsap.timeline({ delay })

    // Phase 1: Typewriter animation
    const cursor = document.createElement('span')
    cursor.textContent = '|'
    cursor.style.animation = 'blink 1s infinite'
    
    element.innerHTML = ''
    element.appendChild(cursor)

    tl.to({}, { duration: 0.5 }) // Initial pause
      .to(element, {
        text: {
          value: text,
          delimiter: ""
        },
        duration: text.length * 0.01, // Same speed as before
        ease: "none",
        onUpdate: () => {
          // Add natural typing variations
          if (Math.random() < 0.1) {
            tl.pause()
            setTimeout(() => tl.resume(), Math.random() * 100 + 50)
          }
        }
      })
      .to(cursor, {
        opacity: 0,
        duration: 0.3,
        delay: 0.5 // Shorter delay before glitch
      })
      // Phase 2: Glitch animation
      .call(() => {
        // Remove cursor and set up for glitch
        cursor.remove()
        element.textContent = text
      })
      .to(element, {
        duration: 0.1,
        repeat: 8,
        yoyo: true,
        ease: "power2.inOut",
        textShadow: "2px 0 #ff0000, -2px 0 #00ff00",
        filter: "blur(1px)",
        onUpdate: function() {
          if (Math.random() < 0.5) {
            const glitchChars = "!@#$%^&*(){}[]|\\:;<>?/~`"
            let glitchText = ""
            for (let i = 0; i < text.length; i++) {
              glitchText += Math.random() < 0.1 
                ? glitchChars[Math.floor(Math.random() * glitchChars.length)]
                : text[i]
            }
            element.textContent = glitchText
          }
        }
      })
      .to(element, {
        textShadow: "none",
        filter: "blur(0px)",
        duration: 0.2,
        onComplete: () => {
          element.textContent = text
          isAnimationComplete.current = true
          
          // Add hover glitch functionality after animation completes
          const addGlitchHover = () => {
            if (!isAnimationComplete.current) return
            
            const originalText = text
            let glitchTimeline: gsap.core.Timeline | null = null
            
            const startGlitch = () => {
              if (glitchTimeline) glitchTimeline.kill()
              
              glitchTimeline = gsap.timeline()
              glitchTimeline.to(element, {
                duration: 0.05,
                repeat: 12,
                yoyo: true,
                ease: "power2.inOut",
                textShadow: "2px 0 #ff0000, -2px 0 #00ff00",
                filter: "blur(1px)",
                onUpdate: function() {
                  if (Math.random() < 0.7) {
                    const glitchChars = "!@#$%^&*(){}[]|\\:;<>?/~`"
                    let glitchText = ""
                    for (let i = 0; i < originalText.length; i++) {
                      glitchText += Math.random() < 0.15 
                        ? glitchChars[Math.floor(Math.random() * glitchChars.length)]
                        : originalText[i]
                    }
                    element.textContent = glitchText
                  }
                }
              })
              .to(element, {
                textShadow: "none",
                filter: "blur(0px)",
                duration: 0.1,
                onComplete: () => {
                  element.textContent = originalText
                }
              })
            }
            
            const stopGlitch = () => {
              if (glitchTimeline) {
                glitchTimeline.kill()
                gsap.set(element, {
                  textShadow: "none",
                  filter: "blur(0px)"
                })
                element.textContent = originalText
              }
            }
            
            element.addEventListener('mouseenter', startGlitch)
            element.addEventListener('mouseleave', stopGlitch)
            
            // Store cleanup function
            ;(element as any)._glitchCleanup = () => {
              element.removeEventListener('mouseenter', startGlitch)
              element.removeEventListener('mouseleave', stopGlitch)
              if (glitchTimeline) glitchTimeline.kill()
            }
          }
          
          addGlitchHover()
        }
      })

    // Cleanup function
    return () => {
      tl.kill()
      if (element) {
        // Clean up glitch hover if it exists
        if ((element as any)._glitchCleanup) {
          (element as any)._glitchCleanup()
        }
        gsap.set(element, { clearProps: "all" })
      }
    }
  }, [text, delay])

  return (
    <div ref={containerRef} className="inline-block">
      <span ref={textRef} className={`${className} cursor-pointer`} />
    </div>
  )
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
 * Home intro: "Kevin Gil" animates in at the logo's spot, then collapses into
 * the KG logo. The tagline types in beside the galaxy and glitches.
 * Plays once per browser session and never with reduced motion.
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
        .addLabel('merge', '+=0.8')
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
      {/* Keeps room above the articles for the galaxy; the tagline sits left of it. */}
      <div className="relative h-[26rem]">
        <p className="px-2 pt-10 text-sm tracking-tight text-muted-foreground sm:px-0 lg:pt-[16rem]">
          <SequentialAnimatedText
            text="Software Engineer based in San Francisco"
            delay={playIntro ? 2 : 0.3}
          />
        </p>
      </div>
      {playing && (
        <div className="pointer-events-none fixed inset-x-0 top-0 z-[60]" aria-hidden>
          <div className="mx-auto max-w-7xl px-4 pt-2 sm:px-6">
            <h1
              ref={nameRef}
              className="w-fit origin-top-left whitespace-nowrap font-gloria text-3xl leading-tight text-foreground opacity-0 sm:text-4xl"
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
