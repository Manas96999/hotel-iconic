// Central white-label configuration for multi-hotel deployments.
// Edge-runtime & client-bundle safe: no node:* imports, and every NEXT_PUBLIC_* var is
// accessed statically so Next.js/Turbopack inlines them into client code at build time.
//
// To deploy a new hotel with zero code changes:
//   Set the NEXT_PUBLIC_HOTEL_* variables in Vercel (see .env.example).
// Or to change defaults locally across the entire app:
//   Edit the fallback strings right here in this single file.

const clean = (val: string | undefined, fallback: string): string => {
  const trimmed = typeof val === 'string' ? val.trim() : '';
  return trimmed || fallback;
};

const name = clean(process.env.NEXT_PUBLIC_HOTEL_NAME, 'Hotel White Bliss');
const shortName = clean(process.env.NEXT_PUBLIC_HOTEL_SHORT_NAME, name);
const words = name.split(/\s+/).filter(Boolean);
const nameFirstWord = words[0] || name;
const nameRestWords = words.slice(1).join(' ');

const addressLine1 = clean(process.env.NEXT_PUBLIC_HOTEL_ADDRESS_1, 'Dnyaneshwar Nagar, Pathardi Phata');
const addressLine2 = clean(process.env.NEXT_PUBLIC_HOTEL_ADDRESS_2, 'Nashik, Maharashtra 422010');
const city = clean(process.env.NEXT_PUBLIC_HOTEL_CITY, 'Nashik');
const fullAddress = clean(process.env.NEXT_PUBLIC_HOTEL_FULL_ADDRESS, `${addressLine1}, ${addressLine2}`);
const phone = clean(process.env.NEXT_PUBLIC_HOTEL_PHONE, '+91 7499934257');
const rawPhone = phone.replace(/\D/g, '').slice(-10) || '7499934257';

const aboutImage = clean(process.env.NEXT_PUBLIC_ABOUT_IMAGE, '/hotel-white-bliss.jpg');
const heroImage = clean(process.env.NEXT_PUBLIC_HERO_IMAGE, '/hero-bg.jpg');
const ogImage = clean(process.env.NEXT_PUBLIC_OG_IMAGE, aboutImage);

const siteUrl = clean(process.env.NEXT_PUBLIC_SITE_URL, 'https://food-qr-gilt.vercel.app').replace(/\/+$/, '');
const googleReviewUrl = clean(
  process.env.NEXT_PUBLIC_GOOGLE_REVIEW_URL,
  `https://www.google.com/search?q=${encodeURIComponent(`${name} ${city}`)}`
);

const initials = words
  .slice(0, 2)
  .map((w) => w.charAt(0).toUpperCase())
  .join('') || 'HB';

export const BRAND = {
  name,
  shortName,
  upperName: name.toUpperCase(),
  initials,
  nameFirstWord,
  nameRestWords,
  slug: name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'hotel',
  filePrefix: name.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '') || 'Hotel',

  tagline: clean(process.env.NEXT_PUBLIC_HOTEL_TAGLINE, 'Pure Veg • Multicuisine • Banquets'),
  cuisineSummary: clean(
    process.env.NEXT_PUBLIC_HOTEL_CUISINE_SUMMARY,
    'authentic North Indian, Chinese, Continental, and Tandoor delicacies with fresh local ingredients'
  ),
  menuSubtitle: clean(
    process.env.NEXT_PUBLIC_HOTEL_MENU_SUBTITLE,
    'Explore freshly prepared signature starters, rich curries, tandoor breads & biryanis.'
  ),
  description: clean(
    process.env.NEXT_PUBLIC_HOTEL_DESCRIPTION,
    `Experience luxury dining and banquets at ${name}, ${city}. Scan QR, order food, and make table reservations.`
  ),

  addressLine1,
  addressLine2,
  city,
  fullAddress,
  phone,
  rawPhone,
  email: clean(process.env.NEXT_PUBLIC_HOTEL_EMAIL, ''),
  hours: clean(process.env.NEXT_PUBLIC_HOTEL_HOURS, '11:00 AM – 11:00 PM'),
  gstin: clean(process.env.NEXT_PUBLIC_HOTEL_GSTIN, ''),
  fssai: clean(process.env.NEXT_PUBLIC_HOTEL_FSSAI, ''),

  upiId: clean(process.env.NEXT_PUBLIC_UPI_VPA, `${rawPhone}@okaxis`),
  siteUrl,
  googleReviewUrl,

  heroImage,
  aboutImage,
  ogImage,

  // Existing deployment defaults to true for backwards compatibility.
  // Set NEXT_PUBLIC_USE_SAMPLE_MENU=false on new hotels so they start with an empty menu.
  useSampleMenu: process.env.NEXT_PUBLIC_USE_SAMPLE_MENU !== 'false',
  defaultVendor: clean(process.env.NEXT_PUBLIC_DEFAULT_VENDOR, `${city} Mandi Direct`),
} as const;
