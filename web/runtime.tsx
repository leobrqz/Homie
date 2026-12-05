import { useState, type ComponentType } from 'react';
import { hydrateRoot } from 'react-dom/client';
import i18next from 'i18next';
import { siteCopy } from './site-copy';

type Lang = 'pt-BR' | 'en';
type Props = { lang: Lang; onLanguageChange: (lang: Lang) => void };

export function hydratePreview(Component: ComponentType<Props>) {
  void i18next.init({ lng: 'pt-BR', fallbackLng: 'pt-BR', resources: siteCopy, ns: ['site'], defaultNS: 'site', initAsync: false });
  const page = document.documentElement.dataset.page;
  const updateSiteLanguage = (language: string) => {
    const lang: Lang = language === 'en' ? 'en' : 'pt-BR';
    document.documentElement.lang = lang;
    if (page) {
      document.title = i18next.t(`${page}.title`, { ns: 'site', lng: lang });
      document.querySelector<HTMLMetaElement>('meta[name="description"]')?.setAttribute('content', i18next.t(`${page}.description`, { ns: 'site', lng: lang }));
      document.querySelector<HTMLMetaElement>('meta[property="og:title"]')?.setAttribute('content', i18next.t(`${page}.title`, { ns: 'site', lng: lang }));
      document.querySelector<HTMLMetaElement>('meta[property="og:description"]')?.setAttribute('content', i18next.t(`${page}.description`, { ns: 'site', lng: lang }));
    }
  };
  i18next.on('languageChanged', updateSiteLanguage);
  function App() {
    const [lang, setLang] = useState<Lang>(i18next.language === 'en' ? 'en' : 'pt-BR');
    const onLanguageChange = (next: Lang) => {
      void i18next.changeLanguage(next).then(() => setLang(i18next.language === 'en' ? 'en' : 'pt-BR'));
    };
    return <Component lang={lang} onLanguageChange={onLanguageChange} />;
  }
  hydrateRoot(document.getElementById('root')!, <App />);
}
