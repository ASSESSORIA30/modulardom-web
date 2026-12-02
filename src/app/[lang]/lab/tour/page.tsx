import type { Metadata } from 'next';
import { TourLab } from '@/components/tour/TourLab';
import { dictionaries, type Locale } from '@/content/i18n';

/* The engine comparison page. Not linked from anywhere, never indexed, not part of the public site. */
export const metadata: Metadata = { title: 'Laboratori del recorregut · ModularDom', robots: { index: false, follow: false } };

export default async function Page({ params }: { params: Promise<{ lang: string }> }) {
  const lang = (await params).lang as Locale;
  return <TourLab dict={dictionaries[lang]} lang={lang} />;
}
