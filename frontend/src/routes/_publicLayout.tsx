import { FooterSection } from "@/components/footer";
import { Navbar } from "@/components/navbar";
// import Aurora from '@/components/home/aurora';
import { Suspense, useEffect } from 'react';
import { createFileRoute, Outlet, useLocation } from '@tanstack/react-router';
import './_publicLayout/projects/index'
import { SpiralGalaxy } from "@/components/galaxy";
import { useTheme } from "@/components/theme-provider";

function PublicLayout() {
  const location = useLocation();
  const { theme } = useTheme();

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [location.pathname]);

  // Reserve the scrollbar's space on every public page, so the layout doesn't
  // shift sideways when moving between a short page and a long one.
  useEffect(() => {
    document.documentElement.classList.add("public-scrollbar-gutter");
    return () => document.documentElement.classList.remove("public-scrollbar-gutter");
  }, []);

  const isHome = location.pathname === "/";

  return (
    <div className="min-h-[100dvh] flex flex-col relative">
      <Suspense fallback={<div>Loading...</div>}>
        {/* <Aurora /> */}
        {/* "system" renders dark, as before. */}
        <SpiralGalaxy theme={theme === "light" ? "light" : "dark"} journey={isHome} />
        <Navbar />
        <main className="z-[1] mx-auto flex w-full max-w-7xl flex-1 flex-col px-2 sm:px-6" data-vaul-drawer-wrapper="">
          <Outlet />
        </main>
        <FooterSection earthBackdrop={isHome} />
      </Suspense>
    </div>
  );
}

export const Route = createFileRoute('/_publicLayout')({
  component: PublicLayout,
}); 
