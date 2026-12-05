/**
 * Computes the unified horizontal container max-width shared by the Header (Navbar),
 * Studio shells, and Footer so vertical grid edges stay aligned across every route.
 */
export function getSiteContainerMaxWidth(pathname: string | null): string {
  const path = pathname || '/';
  const isStudioRoute =
    path === '/admin' ||
    path.startsWith('/admin/') ||
    path === '/instructor' ||
    path.startsWith('/instructor/');

  if (isStudioRoute && path.includes('/builder')) {
    return 'max-w-[1600px]';
  }
  if (isStudioRoute) {
    return 'max-w-[1440px]';
  }
  return 'max-w-6xl';
}
