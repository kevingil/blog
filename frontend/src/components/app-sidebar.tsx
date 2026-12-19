import * as React from "react"
import {
  IconBook,
  IconBulb,
  IconCamera,
  IconFileDescription,
  IconFileWord,
  IconFolder,
  IconHome,
  IconLink,
  IconUsers,
  IconUpload,
} from "@tabler/icons-react"

import { NavDocuments } from "@/components/nav-documents"
import { NavMain } from "@/components/nav-main"
import {
  Sidebar,
  SidebarContent,
  SidebarHeader,
  SidebarTrigger,
} from "@/components/ui/sidebar"
import { useInfiniteQuery } from "@tanstack/react-query"
import { getArticles } from "@/services/blog"
import { useAuth } from "@/services/auth/auth"


const navigationData = {
  navMain: [
    {
      title: "Home",
      url: "/dashboard",
      icon: IconHome,
    },
    {
      title: "Articles",
      url: "/dashboard/blog",
      icon: IconFileDescription,
      items: [
        {
          title: "All Articles",
          url: "/dashboard/blog",
        },
        {
          title: "Draft Articles",
          url: "/dashboard/blog?status=draft",
        },
        {
          title: "Published Articles",
          url: "/dashboard/blog?status=published",
        },
        {
          title: "New Article",
          url: "/dashboard/blog/new",
        },
      ],
    },
    {
      title: "Reads",
      url: "/dashboard/reads",
      icon: IconBook,
    },
    {
      title: "Pages",
      url: "/dashboard/pages",
      icon: IconFileWord,
      items: [
        {
          title: "All Pages",
          url: "/dashboard/pages",
        },
        {
          title: "New Page",
          url: "/dashboard/pages/new",
        },
      ],
    },
    {
      title: "Projects",
      url: "/dashboard/projects",
      icon: IconFolder,
      items: [
        {
          title: "All Projects",
          url: "/dashboard/projects",
        },
        {
          title: "New Project",
          url: "/dashboard/projects/new",
        },
      ],
    },
    {
      title: "Insights",
      url: "/dashboard/insights",
      icon: IconBulb,
      items: [
        {
          title: "All Insights",
          url: "/dashboard/insights",
        },
      ],
    },
    {
      title: "Sources",
      url: "/dashboard/sources",
      icon: IconLink,
    },
    {
      title: "Uploads",
      url: "/dashboard/uploads",
      icon: IconUpload,
    },
    {
      title: "Settings",
      url: "/dashboard/profile",
      icon: IconUsers,
    },
  ],
  navClouds: [
    {
      title: "Content",
      icon: IconFileDescription,
      isActive: true,
      url: "#",
      items: [
        {
          title: "Draft Articles",
          url: "/dashboard/blog?status=draft",
        },
        {
          title: "Published Articles",
          url: "/dashboard/blog?status=published",
        },
      ],
    },
    {
      title: "Media",
      icon: IconCamera,
      url: "/dashboard/uploads",
      items: [
        {
          title: "Images",
          url: "/dashboard/uploads?type=images",
        },
        {
          title: "Documents",
          url: "/dashboard/uploads?type=documents",
        },
      ],
    },
  ],
  documents: [
    {
      name: "Articles",
      url: "/dashboard/blog",
      icon: IconFileDescription,
      items: [
        {
          title: "All Articles",
          url: "/dashboard/blog",
        },
        {
          title: "Draft Articles",
          url: "/dashboard/blog?status=draft",
        },
        {
          title: "Published Articles",
          url: "/dashboard/blog?status=published",
        },
        {
          title: "New Article",
          url: "/dashboard/blog/new",
        },
      ],
    },
    {
      name: "Uploads",
      url: "/dashboard/uploads",
      icon: IconUpload,
    },
  ],
}

export function AppSidebar({ ...props }: React.ComponentProps<typeof Sidebar>) {
  const { user } = useAuth()
  const dashboardTitle = user?.name?.trim() || user?.email || ""

  // Fetch articles for the sidebar with infinite scrolling
  const {
    data,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  } = useInfiniteQuery({
    queryKey: ['sidebar-articles', 'all'],
    queryFn: ({ pageParam = 1 }) => getArticles(pageParam, null, 'all', 20),
    getNextPageParam: (lastPage, allPages) => {
      const currentPage = allPages.length;
      return currentPage < lastPage.total_pages ? currentPage + 1 : undefined;
    },
    initialPageParam: 1,
  });

  // Flatten all articles from all pages
  const allArticles = data?.pages.flatMap(page => page.articles) || [];

  return (
    <Sidebar collapsible="icon" {...props}>
      <SidebarHeader className="flex-row items-center gap-1 px-2 pt-3 pb-1 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0">
        {dashboardTitle ? (
          <p className="flex h-10 min-w-0 flex-1 items-center truncate font-wordmark text-[1.35rem] leading-none tracking-tight text-sidebar-foreground group-data-[collapsible=icon]:hidden">
            {dashboardTitle}
          </p>
        ) : null}
        <SidebarTrigger className="ml-auto shrink-0 group-data-[collapsible=icon]:ml-0" />
      </SidebarHeader>
      <SidebarContent>
        <NavMain items={navigationData.navMain} />
        <NavDocuments 
          articles={allArticles}
          fetchNextPage={fetchNextPage}
          hasNextPage={hasNextPage}
          isFetchingNextPage={isFetchingNextPage}
          />
      </SidebarContent>
    </Sidebar>
  )
}
