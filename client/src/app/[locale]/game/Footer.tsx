import { useTranslations } from 'next-intl';

export default function Footer() {
    const t = useTranslations('Game');
    return (
        <footer className="mt-8 flex flex-col gap-1">
            <a href="https://de.vecteezy.com/gratis-vektor/schachfigur">{t('attribution')}</a>
            <a href="https://github.com/nmrugg/stockfish.js" target="_blank" rel="noopener noreferrer">{t('stockfishNotice')}</a>
        </footer>
    )
}