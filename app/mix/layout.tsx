import type { Metadata, Viewport } from 'next'
import { fraunces, instrumentSans } from '@/app/fonts'
import './mix.css'
import './start.css'

export const metadata: Metadata = {
  title: 'The Mix · Kanthink',
  description: 'One prompt makes a cloud of design ingredients. Every postcard, sign and ad is baked from it.',
}

export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover' }

export default function MixLayout({ children }: { children: React.ReactNode }) {
  return <div className={`mix ${instrumentSans.variable} ${fraunces.variable}`}>{children}</div>
}
