import { getMarketplaceItem } from '@/lib/marketplace-data';
import { getReviews } from '@/app/actions/marketplace';
import ClientPage from './ClientPage';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { socialMetadata, SITE_URL } from '@/lib/seo';

interface Props {
    params: Promise<{
        id: string;
        locale: string;
    }>;
}

export async function generateMetadata({ params }: Props) {
    const { id, locale } = await params;
    const item = await getMarketplaceItem(id);
    if (!item) return { title: 'Item Not Found' };

    const t = await getTranslations({ locale, namespace: 'SEO.Social' });
    const description = item.description || t('itemDescription', { type: t(`type.${item.type}`), creator: item.creator_handle });
    return {
        title: item.title,
        description,
        alternates: { canonical: `${SITE_URL}/${locale}/marketplace/${id}` },
        // The image comes from ./opengraph-image.tsx
        ...socialMetadata({ locale, path: `/marketplace/${id}`, title: item.title, description }),
    };
}

export default async function Page({ params }: Props) {
    const { id } = await params;
    const [item, reviews] = await Promise.all([
        getMarketplaceItem(id),
        getReviews(id),
    ]);

    if (!item) {
        notFound();
    }

    const serializedItem = JSON.parse(JSON.stringify(item));
    const serializedReviews = JSON.parse(JSON.stringify(reviews));

    return <ClientPage item={serializedItem} reviews={serializedReviews} />;
}