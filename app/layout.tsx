import type { Metadata, Viewport } from 'next'
import { Analytics } from '@vercel/analytics/next'
import './globals.css'
// The picture in link previews is fetched from outside, so it needs the public address.
// Vercel provides it; NEXT_PUBLIC_SITE_URL is for another host or domain.
const site = process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000'
const onVercel = process.env.VERCEL_PROJECT_PRODUCTION_URL
export const metadata: Metadata = {
 metadataBase: new URL(onVercel && site.startsWith('http://localhost') ? `https://${onVercel}` : site),
 icons: { icon: [{ url: '/icon.svg', type: 'image/svg+xml' }, { url: '/icon-dark-32x32.png', sizes: '32x32', type: 'image/png' }], apple: '/apple-icon.png' },
 title: 'Tuaha Shaikh',
 description: 'Tuaha Shaikh. Software engineering, full-stack development, and artificial intelligence. An interactive exploration.',
 appleWebApp: { capable: true, statusBarStyle: 'black-translucent' },
 other: { 'mobile-web-app-capable': 'yes' },
 openGraph: { title: 'Tuaha Shaikh — Software Engineer', description: 'Building thoughtful software. Full Stack / AI / Experiments.', type: 'website', images: [{ url: '/opengraph-image', width: 1200, height: 630, alt: 'Tuaha Shaikh — Software Engineer' }] },
 twitter: { card: 'summary_large_image', title: 'Tuaha Shaikh — Software Engineer', images: ['/opengraph-image'] },
}
export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover', themeColor: '#a0a5b1' }
// Counts visits for the Analytics page on Vercel. Its script exists only there, so other hosts leave it out.
const countVisits = Boolean(process.env.VERCEL)
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
 return <html lang="en" data-theme="light" suppressHydrationWarning><head><script dangerouslySetInnerHTML={{ __html: `try{document.documentElement.dataset.theme=localStorage.getItem('portfolio-theme')==='dark'?'dark':'light'}catch(e){document.documentElement.dataset.theme='light'}history.scrollRestoration='manual';window.scrollTo(0,0);window.addEventListener('pageshow',function(){window.scrollTo({top:0,left:0,behavior:'instant'})},{once:true});` }} /></head><body>{children}{countVisits && <Analytics />}</body></html>
}
