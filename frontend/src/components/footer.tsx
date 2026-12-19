import { Link } from "@tanstack/react-router";

const navLinks = [
  { to: "/blog", label: "Blog" },
  { to: "/projects", label: "Projects" },
  { to: "/about", label: "About" },
];

const socialLinks = [
  { href: "https://github.com/kevingil", label: "Github" },
  { href: "https://linkedin.com/in/kevingil", label: "LinkedIn" },
];

const linkClass = "text-sm text-muted-foreground transition-colors hover:text-foreground w-fit";
const labelClass = "text-xs font-semibold uppercase tracking-widest text-muted-foreground/80";

/** Quiet footer in the same style as the home page: no card, thin dividers, muted text. */
export const FooterSection = () => {
  return (
    <footer id="footer" className="public-footer z-10 mx-auto mt-auto flex min-h-[50vh] w-full max-w-7xl flex-col justify-end px-4 pt-24 sm:px-6">
      <div className="border-t border-border/50 py-10">
        <div className="grid grid-cols-2 gap-10 sm:grid-cols-3">
          <div className="col-span-2 space-y-2 sm:col-span-1">
            <p className="text-sm font-medium text-foreground/90">Kevin Gil</p>
            <p className="text-sm text-muted-foreground">Software engineer in San Francisco</p>
          </div>

          <nav className="flex flex-col gap-2.5" aria-label="Footer">
            <h4 className={labelClass}>Navigate</h4>
            {navLinks.map((link) => (
              <Link key={link.to} to={link.to} className={linkClass}>
                {link.label}
              </Link>
            ))}
            <Link to="/privacy" className={linkClass}>Privacy Policy</Link>
          </nav>

          <div className="flex flex-col gap-2.5">
            <h4 className={labelClass}>Connect</h4>
            {socialLinks.map((link) => (
              <a key={link.href} href={link.href} target="_blank" rel="noopener noreferrer" className={linkClass}>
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
            className="text-xs text-muted-foreground transition-colors hover:text-foreground"
          >
            kevingil/blog
          </a>
          <span className="text-xs text-muted-foreground">&copy; {new Date().getFullYear()} Kevin Gil</span>
        </div>
      </div>
    </footer>
  );
};
