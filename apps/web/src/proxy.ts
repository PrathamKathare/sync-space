import { NextResponse, type NextRequest } from 'next/server';

/**
 * Fast redirect for signed-out visitors using the non-sensitive `ss_session` hint cookie. This is a
 * UX optimisation only: every request is authorised by the API.
 */
export function proxy(req: NextRequest) {
  const hasSession = req.cookies.has('ss_session');
  const { pathname, search } = req.nextUrl;
  const isApp = pathname.startsWith('/w') || pathname.startsWith('/settings');
  const isAuthPage = pathname === '/login' || pathname === '/register';
  if (isApp && !hasSession) {
    const url = req.nextUrl.clone();
    url.pathname = '/login';
    url.search = `?next=${encodeURIComponent(pathname + search)}`;
    return NextResponse.redirect(url);
  }
  if (isAuthPage && hasSession && !req.nextUrl.searchParams.has('switch')) {
    const next = req.nextUrl.searchParams.get('next');
    const url = req.nextUrl.clone();
    url.pathname = next && next.startsWith('/') && !next.startsWith('//') ? next : '/w';
    url.search = '';
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = { matcher: ['/w/:path*', '/settings/:path*', '/login', '/register'] };
