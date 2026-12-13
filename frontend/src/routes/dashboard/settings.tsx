import { createFileRoute, redirect } from '@tanstack/react-router';

/** Account settings live on the profile page, which the sidebar links as Settings. */
export const Route = createFileRoute('/dashboard/settings')({
  beforeLoad: () => {
    throw redirect({ to: '/dashboard/profile' });
  },
});
