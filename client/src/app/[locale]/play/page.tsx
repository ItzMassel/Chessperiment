import PageClient from './PageClient';
import { getTranslations } from 'next-intl/server';
import { getMarketplaceItem } from '@/lib/marketplace-data';
import { socialMetadata, ogImage } from '@/lib/seo';

interface PageProps {
    params: Promise<{
        locale: string;
    }>;
    searchParams: Promise<{
        marketplaceId?: string;
        projectId?: string;
        mode?: string;
        roomId?: string;
    }>;
}

export async function generateMetadata({ params, searchParams }: PageProps) {
    const { locale } = await params;
    const { marketplaceId, roomId } = await searchParams;
    const t = await getTranslations({ locale, namespace: 'SEO.Social' });
    const item = marketplaceId ? await getMarketplaceItem(marketplaceId) : null;

    const title = item
        ? t(roomId ? 'inviteItemTitle' : 'playItemTitle', { name: item.title })
        : t(roomId ? 'inviteTitle' : 'playTitle');
    const description = t(roomId ? 'inviteDescription' : 'playDescription');
    const image = item ? `/${locale}/marketplace/${encodeURIComponent(item.id)}/opengraph-image` : ogImage('game', locale);

    return {
        title,
        description,
        robots: { index: false, follow: false },
        // Drops the layout's canonical (the home page), which would swallow the invite.
        alternates: {},
        ...socialMetadata({ locale, title, description, image }),
    };
}

export default async function Page({ searchParams }: PageProps) {
    const { marketplaceId, projectId, mode, roomId } = await searchParams;

    // Determine the target ID and context
    const id = marketplaceId || projectId;
    const isMarketplace = !!marketplaceId;

    return <PageClient id={id || ''} isMarketplace={isMarketplace} mode={mode as any} roomId={roomId} />;
}
