import { getTranslations } from 'next-intl/server';
import { getCreatorProfileByHandle } from '@/app/actions/creator';
import { getCreatorMarketplaceItems } from '@/lib/marketplace-data';
import { loadImage, logoArtwork, renderCard, OG_SIZE } from '@/lib/og/card';

export const size = OG_SIZE;
export const contentType = 'image/png';
export const alt = 'Chessperiment creator profile';

export default async function Image({ params }: { params: Promise<{ locale: string; handle: string }> }) {
    const { locale, handle } = await params;
    const t = await getTranslations({ locale, namespace: 'SEO.Social' });
    const profile = await getCreatorProfileByHandle(`@${handle}`);

    if (!profile) {
        return renderCard({ eyebrow: t('creator'), title: 'Chessperiment', artwork: await logoArtwork() });
    }

    const items = await getCreatorMarketplaceItems(profile.handle);
    // Google serves a 96px avatar by default, too small for the card.
    const avatar = await loadImage(profile.photoUrl?.replace(/=s96-c$/, '=s400-c'));

    return renderCard({
        eyebrow: t('creator'),
        title: profile.displayName || profile.handle,
        subtitle: profile.handle,
        footer: t('creations', { count: items.length }),
        artwork: avatar
            ? <img src={avatar} width={400} height={400} style={{ borderRadius: 400, objectFit: 'cover', border: '8px solid #f59e0b' }} />
            : await logoArtwork(),
    });
}
