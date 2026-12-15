import { useRef } from 'react';
import { Skeleton } from '../../components/ui/skeleton';
import { cn } from '@/lib/utils';
import { glassCardClass } from '@/components/blog/ArticleRow';
import { createFileRoute } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { Mail, Globe } from 'lucide-react';
import { SocialLinkIcon } from '../../components/social-link-icon';
import { getPublicProfile } from '../../services/profile';
import { getPageBySlug } from '../../services/pages';
import { BlurhashImage } from '../../components/media/BlurhashImage';
import { webSrc } from '@/lib/media';

export const Route = createFileRoute('/_publicLayout/about')({
  component: AboutPage,
});

function AboutPage() {
  const { data: profile, isLoading } = useQuery({
    queryKey: ['publicProfile'],
    queryFn: getPublicProfile,
    staleTime: 5000,
  });
  const { data: aboutPage, isLoading: pageLoading } = useQuery({
    queryKey: ['page-by-slug', 'about'],
    queryFn: () => getPageBySlug('about'),
    staleTime: 5000,
  });

  const aboutPageRef = useRef<HTMLDivElement | null>(null);

  const socialLinks = profile?.social_links || {};
  const hasSocialLinks = Object.keys(socialLinks).length > 0;
  const showSocial = aboutPage?.meta_data?.show_social_links !== false;
  const aboutCopy = aboutPage?.content?.trim() ? aboutPage.content : profile?.bio;
  const loading = isLoading || pageLoading;

  return (
    <div className="py-8" ref={aboutPageRef}>
      {loading ? (
        <div className={cn("mx-auto max-w-4xl p-5 sm:p-8", glassCardClass)}>
          <div className="grid grid-cols-1 gap-8 md:grid-cols-3">
            <Skeleton className="aspect-square w-full" />
            <div className="space-y-3 md:col-span-2">
              <Skeleton className="h-9 w-40" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-5/6" />
              <Skeleton className="h-4 w-4/6" />
            </div>
          </div>
        </div>
      ) : !profile ? (
        <div className={cn("mx-auto max-w-4xl px-8 py-12 text-center", glassCardClass)}>
          <p className="text-muted-foreground">
            No public profile has been configured yet.
          </p>
        </div>
      ) : (
        <div className={cn("mx-auto max-w-4xl p-5 sm:p-8", glassCardClass)}>
          <div className="grid grid-cols-1 gap-8 md:grid-cols-3">
            {/* Profile Image / Logo */}
            {profile.image_url && (
              <div className="md:col-span-1">
                <div className="relative overflow-hidden">
                  <BlurhashImage
                    src={webSrc(profile.image, profile.image_url)}
                    alt={profile.type === 'organization' ? 'Logo' : 'Profile'}
                    blurhash={profile.image?.blurhash}
                    className="aspect-square w-full"
                    imgClassName="h-full w-full object-cover"
                  />
                </div>
                {profile.image?.blurhash ? (
                  <p className="mt-2 font-mono text-xs text-muted-foreground break-all" data-testid="about-blurhash">
                    blurhash {profile.image.blurhash}
                  </p>
                ) : null}
              </div>
            )}

            {/* Bio Content */}
            <div className={profile.image_url ? 'md:col-span-2' : 'md:col-span-3'}>
              <h1 className="mb-6 text-3xl font-bold">
                {aboutPage?.title || (profile.type === 'organization' ? profile.name : 'About')}
              </h1>
              <div className="prose prose-gray max-w-none dark:prose-invert">
                {aboutCopy ? (
                  aboutCopy.split('\n').map((paragraph, index) => (
                    paragraph.trim() && (
                      <p key={index} className="mb-4 leading-relaxed">
                        {paragraph}
                      </p>
                    )
                  ))
                ) : (
                  <p className="text-muted-foreground">
                    {profile.type === 'organization'
                      ? 'Learn more about our organization.'
                      : 'Passionate software engineer specializing in AI agents and autonomous systems. I build intelligent applications that push the boundaries of what\'s possible.'
                    }
                  </p>
                )}
              </div>

              {/* Contact Information */}
              {showSocial && (profile.email_public || hasSocialLinks || profile.website_url) && (
                <div className="mt-8 border-t border-border/50 pt-6">
                  <h2 className="mb-4 text-xs font-semibold uppercase tracking-widest text-muted-foreground">
                    Get in Touch
                  </h2>
                  <div className="flex flex-wrap gap-x-6 gap-y-3 text-sm">
                    {profile.email_public && (
                      <a
                        href={`mailto:${profile.email_public}`}
                        className="flex items-center gap-2 text-muted-foreground transition-colors hover:text-foreground"
                      >
                        <Mail className="h-4 w-4" />
                        {profile.email_public}
                      </a>
                    )}
                    {profile.website_url && (
                      <a
                        href={profile.website_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center gap-2 text-muted-foreground transition-colors hover:text-foreground"
                      >
                        <Globe className="h-4 w-4" />
                        {profile.website_url}
                      </a>
                    )}
                    {hasSocialLinks && Object.entries(socialLinks).map(([platform, url]) => (
                      <a
                        key={platform}
                        href={url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center gap-2 text-muted-foreground transition-colors hover:text-foreground"
                      >
                        <SocialLinkIcon platform={platform} size={16} />
                        {platform.charAt(0).toUpperCase() + platform.slice(1)}
                      </a>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
