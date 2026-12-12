import type { Metadata } from 'next';

export const SITE_URL = 'https://chessperiment.app';

export const OG_IMAGES = {
    home: '/images/seo/og-home.png',
    editor: '/images/seo/og-editor.png',
    game: '/images/seo/og-game.png',
} as const;

interface SocialOptions {
    locale: string;
    /**
     * Path without the locale prefix, e.g. "/marketplace". Leave unset for invite
     * links: some platforms link to og:url, which would drop the room id.
     */
    path?: string;
    title: string;
    description: string;
    /** Leave unset when the route has its own opengraph-image file. */
    image?: string;
    /** Only needed when X should show a different image than the other platforms. */
    twitterImage?: string;
}

/**
 * Next.js replaces (does not merge) `openGraph` and `twitter` objects from parent
 * layouts, so every page that sets them has to provide the complete object.
 */
export function socialMetadata({ locale, path, title, description, image, twitterImage }: SocialOptions): Pick<Metadata, 'openGraph' | 'twitter'> {
    const images = image ? [{ url: image, width: 1200, height: 630, alt: title }] : undefined;
    const xImage = twitterImage ?? image;

    return {
        openGraph: {
            type: 'website',
            siteName: 'Chessperiment',
            locale: locale === 'de' ? 'de_DE' : 'en_US',
            ...(path !== undefined && { url: `${SITE_URL}/${locale}${path}` }),
            title,
            description,
            // The key must be absent (not undefined) for file-based images to apply.
            ...(images && { images }),
        },
        twitter: {
            card: 'summary_large_image',
            title,
            description,
            ...(xImage && { images: [{ url: xImage, alt: title }] }),
        },
    };
}
