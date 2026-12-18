import { createFileRoute } from '@tanstack/react-router';
import { glassCardClass } from '@/components/blog/ArticleRow';
import { cn } from '@/lib/utils';

export const Route = createFileRoute('/_publicLayout/privacy')({
  component: PrivacyPage,
});

function PrivacyPage() {
  return (
    <div className="py-8">
      <article className={cn('mx-auto max-w-4xl p-5 sm:p-8', glassCardClass)}>
        <h1 className="mb-4 text-4xl font-bold">Privacy Policy</h1>
        <p className="mb-6 text-sm text-muted-foreground">
          <time dateTime="2026-12-17">December 17, 2026</time>
        </p>
        <div className="blog-post max-w-none">
          <p className="mb-4 leading-relaxed">
            This policy describes how we collect, use and share information when you
            visit kevingil.com. You can read the blog without creating an account.
          </p>

          <h2>Cookies and analytics</h2>
          <p className="mb-4 leading-relaxed">
            We use cookies and similar technologies to recognize returning visitors,
            keep you signed in and understand how people use the site.
          </p>
          <p className="mb-4 leading-relaxed">
            We use site analytics, including{' '}
            <a href="https://policies.google.com/privacy" className="underline underline-offset-4">
              Google Analytics
            </a>
            , to measure traffic and readership. This includes information about pages
            viewed, visit times, referring websites, device characteristics and
            approximate geographic region.
          </p>

          <h2>Google sign-in</h2>
          <p className="mb-4 leading-relaxed">
            If you choose to sign in with Google, Google shares your email address
            and basic profile with WorkOS, our authentication provider. We use your
            name, verified email address and account information from WorkOS to
            create or identify your account and manage access to the site.
            Google sign-in does not grant access to your Gmail messages or Google
            Drive files.
          </p>

          <h2>Data retention and sharing</h2>
          <p className="mb-4 leading-relaxed">
            We retain account information while your account is active. Our hosting,
            storage and authentication providers process information to operate the
            site. We encrypt data in transit and do not sell Google account information.
          </p>

          <h2>Your choices</h2>
          <p className="mb-4 leading-relaxed">
            You can manage cookies and clear site data in your browser settings.
            Clearing site data will sign you out. You can also{' '}
            <a
              href="https://myaccount.google.com/connections"
              className="underline underline-offset-4"
            >
              revoke Google access
            </a>{' '}
            at any time without deleting your blog account.
          </p>
          <p className="mb-4 leading-relaxed">
            For privacy questions or to request a copy, correction or deletion of
            your information,{' '}
            <a href="https://linkedin.com/in/kevingil" className="underline underline-offset-4">
              contact Kevin Gil privately on LinkedIn
            </a>
            .
          </p>
        </div>
      </article>
    </div>
  );
}
