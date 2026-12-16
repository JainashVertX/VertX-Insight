import { NextResponse, type NextRequest } from 'next/server';

// Snelle controle of er een sessiecookie is. De echte controle gebeurt op de server
// (requireUser); dit stuurt alleen niet-ingelogde bezoekers naar het inlogscherm.
// API-routes vallen hier bewust buiten: die controleren zelf of je bent ingelogd, en middleware
// kapt grote uploads (zoals audio) af op 10 MB, waardoor het uploaden mislukt.
const PUBLIC = ['/login', '/register', '/api/auth/login', '/api/auth/register'];

export function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  if (PUBLIC.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return NextResponse.next();
  if (req.cookies.get('vxi_session')) return NextResponse.next();
  if (pathname.startsWith('/api/')) return NextResponse.json({ error: 'Je bent niet ingelogd.' }, { status: 401 });
  const url = new URL('/login', req.url);
  if (pathname !== '/') url.searchParams.set('next', pathname + search);
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ['/((?!api/|_next/|favicon.ico).*)'],
};
