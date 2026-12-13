import { getTranslations } from 'next-intl/server';
import { getMarketplaceItem } from '@/lib/marketplace-data';
import { itemArtwork, logoArtwork, renderCard, OG_SIZE } from '@/lib/og/card';

export const size = OG_SIZE;
export const contentType = 'image/png';
export const alt = 'Chessperiment Marketplace';

export default async function Image({ params }: { params: Promise<{ locale: string; id: string }> }) {
    const { locale, id } = await params;
    const t = await getTranslations({ locale, namespace: 'SEO.Social' });
    const item = await getMarketplaceItem(id);

    if (!item) {
        return renderCard({ eyebrow: 'Marketplace', title: 'Chessperiment', artwork: await logoArtwork() });
    }

    return renderCard({
        eyebrow: t(`type.${item.type}`),
        title: item.title,
        subtitle: t('by', { creator: item.creator_handle }),
        footer: item.stars_count > 0 ? t('rating', { rating: item.rating.toFixed(1), count: item.stars_count }) : undefined,
        artwork: await itemArtwork(item),
    });
}
