import { createFileRoute, redirect } from '@tanstack/react-router';

/** Article sources now live as a tab under /dashboard/blog. */
export const Route = createFileRoute('/dashboard/sources/')({
  beforeLoad: () => {
    throw redirect({ to: '/dashboard/blog/sources' });
  },
});
