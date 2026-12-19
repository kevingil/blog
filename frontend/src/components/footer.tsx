import { Link } from "@tanstack/react-router";
import { cn } from "@/lib/utils";

const exploreLinks = [
  { to: "/blog", label: "Blog" },
  { to: "/reads", label: "Reads" },
  { to: "/projects", label: "Projects" },
];

const infoLinks = [
  { to: "/about", label: "About" },
  { to: "/privacy", label: "Privacy" },
];

const socialLinks = [
  { href: "https://github.com/kevingil", label: "Github" },
  { href: "https://linkedin.com/in/kevingil", label: "LinkedIn" },
];

const linkClass = "text-sm text-muted-foreground transition-colors hover:text-foreground w-fit";
const labelClass = "text-xs font-semibold uppercase tracking-widest text-muted-foreground/80";

/** Quiet footer in the same style as the home page: no card, thin dividers, muted text. */
export const FooterSection = ({ earthBackdrop = false }: { earthBackdrop?: boolean }) => {
  const earthLinkClass = earthBackdrop
    ? "text-sm text-foreground/80 transition-colors hover:text-foreground w-fit dark:[text-shadow:0_1px_10px_rgba(2,4,14,0.85)]"
    : linkClass;
  const earthLabelClass = earthBackdrop
    ? "text-xs font-semibold uppercase tracking-widest text-foreground/65 dark:[text-shadow:0_1px_10px_rgba(2,4,14,0.85)]"
    : labelClass;
  const earthMetaClass = earthBackdrop
    ? "text-xs text-foreground/70 transition-colors hover:text-foreground dark:[text-shadow:0_1px_8px_rgba(2,4,14,0.85)]"
    : "text-xs text-muted-foreground transition-colors hover:text-foreground";

  return (
    <footer
      id="footer"
      className={cn(
        "z-10 mx-auto mt-auto w-full px-4 sm:px-6",
        earthBackdrop ? "max-w-3xl pt-36 sm:pt-48" : "max-w-7xl pt-24",
      )}
    >
      <div className={cn("py-10", !earthBackdrop && "border-t border-border/50")}>
        <div className="grid grid-cols-2 gap-8 sm:grid-cols-4 sm:gap-10">
          <div className="col-span-2 space-y-2 sm:col-span-1">
            <p className={cn("text-sm font-medium text-foreground/95", earthBackdrop && "dark:[text-shadow:0_1px_10px_rgba(2,4,14,0.85)]")}>
              Kevin Gil
            </p>
            <p className={cn("text-sm", earthBackdrop ? "text-foreground/75 dark:[text-shadow:0_1px_10px_rgba(2,4,14,0.85)]" : "text-muted-foreground")}>
              Software engineer in San Francisco
            </p>
          </div>

          <nav className="flex flex-col gap-2.5" aria-label="Explore">
            <h4 className={earthLabelClass}>Navigate</h4>
            {exploreLinks.map((link) => (
              <Link key={link.to} to={link.to} className={earthLinkClass}>
                {link.label}
              </Link>
            ))}
          </nav>

          <nav className="flex flex-col gap-2.5" aria-label="Info">
            <h4 className={earthLabelClass}>More</h4>
            {infoLinks.map((link) => (
              <Link key={link.to} to={link.to} className={earthLinkClass}>
                {link.label}
              </Link>
            ))}
          </nav>

          <div className="flex flex-col gap-2.5">
            <h4 className={earthLabelClass}>Connect</h4>
            {socialLinks.map((link) => (
              <a key={link.href} href={link.href} target="_blank" rel="noopener noreferrer" className={earthLinkClass}>
                {link.label}
              </a>
            ))}
          </div>
        </div>

        <div className="mt-10 flex flex-col items-center justify-between gap-2 border-t border-border/50 pt-6 sm:flex-row">
          <a
            target="_blank"
            rel="noopener noreferrer"
            href="https://github.com/kevingil/blog"
            className={earthMetaClass}
          >
            kevingil/blog
          </a>
          <span className={cn("text-xs", earthBackdrop ? "text-foreground/70 dark:[text-shadow:0_1px_8px_rgba(2,4,14,0.85)]" : "text-muted-foreground")}>
            &copy; {new Date().getFullYear()} Kevin Gil
          </span>
        </div>
      </div>
    </footer>
  );
};

