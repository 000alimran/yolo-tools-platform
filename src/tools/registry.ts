/**
 * Every tool on tools.theyolostudio.com, in display order.
 * Add a tool here: give it a slug (its URL), a lazy component, and where it shows on the homepage.
 */
import { lazy, type ComponentType, type LazyExoticComponent } from 'react'
import { AudioLines, Calculator, Download, Globe2, Gauge, HeartPulse, MessageCircle, Palette, Stamp, Tag, Target, TrendingUp, Truck, Users } from 'lucide-react'

export type ToolProps = { close: () => void; initialLink?: string }
export type Tool = {
  slug: string
  legacyHash?: string
  title: string
  seoTitle: string
  description: string
  category: string
  icon: typeof Globe2
  status: 'live' | 'team' | 'soon'
  cta?: string
  component?: LazyExoticComponent<ComponentType<ToolProps>>
}

const named = <K extends string>(loader: () => Promise<Record<K, ComponentType<ToolProps>>>, name: K) =>
  lazy(() => loader().then((m) => ({ default: m[name] })))

export const TOOLS: Tool[] = [
  {
    slug: 'facebook-video-downloader',
    legacyHash: 'facebook-downloader',
    title: 'Facebook Video Downloader',
    seoTitle: 'Facebook Video & MP3 Downloader — free, no sign-up',
    description: 'Paste a public video or reel link. Save it as an HD MP4, or pull just the sound as MP3.',
    category: 'Content & media',
    icon: Download,
    status: 'live',
    cta: 'Open downloader',
    component: named(() => import('../FacebookDownloader'), 'FacebookDownloader'),
  },
  {
    slug: 'website-grader',
    title: 'Website Grader',
    seoTitle: 'Website Grader — free speed, SEO & marketing check',
    description: 'Score any website on speed, SEO, mobile, trust and marketing readiness — and see what to fix first.',
    category: 'Web & SEO',
    icon: Gauge,
    status: 'live',
    cta: 'Grade a website',
    component: named(() => import('./WebsiteGrader'), 'WebsiteGrader'),
  },
  {
    slug: 'ecommerce-profit-calculator',
    title: 'E-commerce Profit Calculator',
    seoTitle: 'E-commerce Profit Calculator for Bangladesh (COD, returns, ads)',
    description: 'Real profit per order after courier, COD fee, returns and ad cost — built for Bangladeshi online sellers.',
    category: 'E-commerce',
    icon: Calculator,
    status: 'live',
    cta: 'Calculate profit',
    component: named(() => import('./ProfitCalculator'), 'ProfitCalculator'),
  },
  {
    slug: 'roas-calculator',
    title: 'ROAS & Break-even Calculator',
    seoTitle: 'ROAS & Break-even ROAS Calculator for Bangladesh (COD, returns)',
    description: 'The ROAS and cost per order your ads must hit to make money once returns and delivery are counted.',
    category: 'E-commerce',
    icon: TrendingUp,
    status: 'live',
    cta: 'Check my ROAS',
    component: named(() => import('./RoasCalculator'), 'RoasCalculator'),
  },
  {
    slug: 'product-pricing-calculator',
    title: 'Product Pricing Calculator',
    seoTitle: 'Product Pricing Calculator Bangladesh — selling price from cost & margin',
    description: 'The selling price that keeps your margin after courier, COD fee, returns, ads and discounts.',
    category: 'E-commerce',
    icon: Tag,
    status: 'live',
    cta: 'Price a product',
    component: named(() => import('./PricingCalculator'), 'PricingCalculator'),
  },
  {
    slug: 'courier-charge-compare',
    title: 'Courier Charge Compare',
    seoTitle: 'Courier Charge Compare Bangladesh — Pathao, Steadfast, RedX, Paperfly, eCourier',
    description: 'Delivery, COD fee and return cost for the same parcel across couriers — for your own order mix.',
    category: 'E-commerce',
    icon: Truck,
    status: 'live',
    cta: 'Compare couriers',
    component: named(() => import('./CourierCompare'), 'CourierCompare'),
  },
  {
    slug: 'whatsapp-link-generator',
    title: 'WhatsApp Link & QR',
    seoTitle: 'WhatsApp Link & QR Code Generator — with pre-filled message',
    description: 'Click-to-chat link with a ready message, a printable QR and a website chat button.',
    category: 'Leads & sales',
    icon: MessageCircle,
    status: 'live',
    cta: 'Make a link',
    component: named(() => import('./WhatsAppLink'), 'WhatsAppLink'),
  },
  {
    slug: 'brand-kit',
    title: 'Brand Kit from URL',
    seoTitle: 'Brand Kit from URL — logo, colours & fonts of any website',
    description: 'Paste a website, get its logo, brand colours, fonts and social links on one sheet.',
    category: 'Branding',
    icon: Palette,
    status: 'live',
    cta: 'Get a brand kit',
    component: named(() => import('./BrandKit'), 'BrandKit'),
  },
  {
    slug: 'watermark',
    title: 'Client Preview Watermarker',
    seoTitle: 'Watermark images in bulk — client preview watermarker',
    description: 'Stamp a whole batch of previews before the client pays. Runs in your browser — nothing is uploaded.',
    category: 'Design',
    icon: Stamp,
    status: 'live',
    cta: 'Watermark images',
    component: named(() => import('./Watermarker'), 'Watermarker'),
  },
  {
    slug: 'website-cost-calculator',
    legacyHash: 'website-cost-calculator',
    title: 'Website Cost Calculator',
    seoTitle: 'Website Cost Calculator Bangladesh — price & timeline',
    description: 'A realistic investment range, timeline and the right technology for your next website.',
    category: 'Web & product',
    icon: Globe2,
    status: 'live',
    cta: 'Open calculator',
    component: named(() => import('./WebsiteCostCalculator'), 'WebsiteCostCalculator'),
  },
  {
    slug: 'call-transcript',
    title: 'Call Transcript',
    seoTitle: 'Call Transcript — YOLO team',
    description: 'Upload a call or meeting recording — get a Bangla/English transcript with each speaker labelled.',
    category: 'Internal · Team only',
    icon: AudioLines,
    status: 'team',
    cta: 'Transcribe a call',
    component: named(() => import('./CallTranscript'), 'CallTranscript'),
  },
  {
    slug: 'team-downloader',
    legacyHash: 'team-downloader',
    title: 'Team Downloader',
    seoTitle: 'Team Downloader — YOLO team',
    description: 'Facebook, Instagram, TikTok, YouTube, X, Reddit and more — merged HD MP4 or MP3.',
    category: 'Internal · Team only',
    icon: Users,
    status: 'team',
    cta: 'Open with team key',
    component: named(() => import('../TeamDownloader'), 'TeamDownloader'),
  },
  {
    slug: 'brand-health-score',
    title: 'Brand Health Score',
    seoTitle: 'Brand Health Score',
    description: 'Measure clarity, consistency, trust and growth readiness across your brand.',
    category: 'Brand strategy',
    icon: Target,
    status: 'soon',
  },
  {
    slug: 'doctor-presence-score',
    title: 'Doctor Digital Presence Score',
    seoTitle: 'Doctor Digital Presence Score',
    description: 'Find the gaps costing your practice patient trust, visibility and appointments.',
    category: 'Healthcare growth',
    icon: HeartPulse,
    status: 'soon',
  },
]

export const findTool = (slug: string) => TOOLS.find((t) => t.component && t.slug === slug)
export const findLegacy = (hash: string) => TOOLS.find((t) => t.component && (t.legacyHash === hash || t.slug === hash))
