import PageClient from './PageClient';
import { getTranslations } from 'next-intl/server';
import { socialMetadata, ogImage } from '@/lib/seo';

interface PageProps {
    params: Promise<{
        locale: string;
        projectId: string;
    }>;
}

export async function generateMetadata({ params, searchParams }: PageProps & { searchParams: Promise<{ roomId?: string }> }) {
    const { locale } = await params;
    const { roomId } = await searchParams;
    const t = await getTranslations({ locale, namespace: 'SEO.Social' });
    const title = t(roomId ? 'inviteTitle' : 'playTitle');
    const description = t(roomId ? 'inviteDescription' : 'playDescription');
    return {
        title,
        description,
        robots: { index: false, follow: false },
        // Drops the layout's canonical (the home page), which would swallow the invite.
        alternates: {},
        ...socialMetadata({ locale, title, description, image: ogImage('game', locale) }),
    };
}

export default async function Page({ params }: PageProps) {
    const { projectId } = await params;
    // Pass only projectId, fetch data on client
    return <PageClient projectId={projectId} />;
}
